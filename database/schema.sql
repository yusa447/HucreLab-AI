-- İlk şema. Sonraki yapısal değişiklikler sürümlü migration olarak eklenmelidir.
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
-- Hastane/branş ziyaret üzerinde tekrarlanmaz; doktor bağlantısından alınır.
-- NULL açıkça uygulanamayan yanıtı temsil eder. Gerçek 0 dakika korunur.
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

-- V1.0: Anonymous local research runs; no raw images or patient data stored.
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
