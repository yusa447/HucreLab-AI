-- Hasta Sesi V1.0 Baseline — Anonim Demo PostgreSQL Export Dosyasi
-- Bu dosya gercek kullanici verisi, parola veya API anahtari icermez.
-- Bos bir test veritabanina yuklemek icin:
--   psql -h 127.0.0.1 -U hasta_sesi -d hasta_sesi_test -v ON_ERROR_STOP=1 -f database/export-demo.sql

BEGIN;

-- 1. Temel tablolar (schema.sql)
CREATE TABLE IF NOT EXISTS hospitals (
  id integer PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> '')
);
CREATE TABLE IF NOT EXISTS branches (
  id integer PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> '')
);
CREATE TABLE IF NOT EXISTS hospital_branches (
  hospital_id integer NOT NULL REFERENCES hospitals(id),
  branch_id integer NOT NULL REFERENCES branches(id),
  PRIMARY KEY (hospital_id, branch_id)
);
CREATE TABLE IF NOT EXISTS doctors (
  id integer PRIMARY KEY,
  hospital_id integer NOT NULL,
  branch_id integer NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  FOREIGN KEY (hospital_id, branch_id) REFERENCES hospital_branches(hospital_id, branch_id)
);
CREATE TABLE IF NOT EXISTS visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seed_key text UNIQUE,
  doctor_id integer NOT NULL REFERENCES doctors(id),
  visit_date date NOT NULL CHECK (visit_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Istanbul')::date),
  d1 smallint CHECK (d1 BETWEEN 1 AND 5),
  d2 smallint CHECK (d2 BETWEEN 1 AND 5),
  d3 smallint CHECK (d3 BETWEEN 1 AND 5),
  waiting_minutes integer CHECK (waiting_minutes >= 0),
  wayfinding smallint CHECK (wayfinding BETWEEN 1 AND 5),
  cleanliness smallint CHECK (cleanliness BETWEEN 1 AND 5),
  queue_visible boolean,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seed_key text UNIQUE,
  tracking_number text NOT NULL UNIQUE DEFAULT ('HS-' || upper(replace(gen_random_uuid()::text, '-', ''))),
  hospital_id integer NOT NULL,
  branch_id integer NOT NULL,
  category text NOT NULL CHECK (category IN ('bekleme', 'yonlendirme', 'temizlik', 'erisilebilirlik', 'diger')),
  title text NOT NULL CHECK (btrim(title) <> ''),
  description text NOT NULL CHECK (btrim(description) <> ''),
  status text NOT NULL DEFAULT 'alindi' CHECK (status IN ('alindi', 'inceleniyor', 'cozuldu')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (hospital_id, branch_id) REFERENCES hospital_branches(hospital_id, branch_id)
);
CREATE TABLE IF NOT EXISTS report_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES reports(id),
  status text NOT NULL CHECK (status IN ('alindi', 'inceleniyor', 'cozuldu')),
  explanation text NOT NULL CHECK (btrim(explanation) <> ''),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (report_id, status)
);
CREATE INDEX IF NOT EXISTS visits_doctor_date_idx ON visits(doctor_id, visit_date);
CREATE INDEX IF NOT EXISTS reports_hospital_idx ON reports(hospital_id, created_at);
CREATE INDEX IF NOT EXISTS report_events_timeline_idx ON report_events(report_id, created_at);

CREATE TABLE IF NOT EXISTS cell_analyses (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  model text NOT NULL,
  device text NOT NULL,
  cell_count integer NOT NULL CHECK (cell_count >= 0),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  inference_seconds double precision NOT NULL CHECK (inference_seconds >= 0),
  foreground_percent double precision NOT NULL CHECK (foreground_percent BETWEEN 0 AND 100)
);

-- 2. Uyelik, oturum, OAuth ve laboratuvarlar (001_auth_and_labs.sql)
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (btrim(username) <> '' AND char_length(username) BETWEEN 3 AND 40),
  email text UNIQUE CHECK (email IS NULL OR btrim(email) <> ''),
  password_hash text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  full_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  birth_date date,
  avatar_url text NOT NULL DEFAULT 'assets/nabiz/nabiz-fallback.png',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS user_sessions_expires_idx ON user_sessions(expires_at);
CREATE TABLE IF NOT EXISTS oauth_accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('google')),
  provider_user_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);
CREATE TABLE IF NOT EXISTS research_labs (
  id integer PRIMARY KEY,
  name text NOT NULL CHECK (btrim(name) <> ''),
  sample_count integer NOT NULL DEFAULT 0 CHECK (sample_count >= 0),
  established_date date NOT NULL,
  image_url text NOT NULL CHECK (btrim(image_url) <> ''),
  address text NOT NULL CHECK (btrim(address) <> ''),
  phone text NOT NULL CHECK (btrim(phone) <> ''),
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true
);
ALTER TABLE cell_analyses ADD COLUMN IF NOT EXISTS mean_cell_area_px double precision CHECK (mean_cell_area_px >= 0);
ALTER TABLE cell_analyses ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS cell_analyses_user_idx ON cell_analyses(user_id, id DESC);

-- 3. Anonim kurmaca laboratuvar ornekleri
INSERT INTO research_labs (id, name, sample_count, established_date, image_url, address, phone, description)
VALUES
  (1, 'Hasta Sesi Optik Mikroskopi Lab (Örnek)', 125, '2024-03-15', 'assets/cell/example.webp',
   'Örnek Kampüs, Biyomedikal Bina Kat:2, No:204, İstanbul', '0212 000 01 01',
   'CellposeDINO ViT-B temel segmentasyon ve hücre sayımı eğitim birimi.'),
  (2, 'Hücre Morfoloji Eğitim Birimi (Örnek)', 84, '2025-01-10', 'assets/cell/example.webp',
   'Örnek Teknoloji Yerleşkesi, Laboratuvar Blok B-12, Ankara', '0312 000 02 02',
   '2D mikroskop görüntüleri üzerinde piksel alanı ve kaplama oranı inceleme birimi.'),
  (3, 'Yapay Zekâ Görüntüleme Atölyesi (Örnek)', 42, '2025-09-01', 'assets/nabiz/nabiz-fallback.png',
   'Örnek Mühendislik Fakültesi, Araştırma Merkezi D-08, İzmir', '0232 000 03 03',
   'RTX 3050 4 GB VRAM üzerinde yerel derin öğrenme çıkarım (inference) test birimi.')
ON CONFLICT (id) DO NOTHING;

COMMIT;
