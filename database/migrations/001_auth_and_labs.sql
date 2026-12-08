-- Migration 001: Gercek kullanici uyeligi, sunucu oturumlari, Google OAuth,
-- kullanici bazli analiz gecmisi ve kurmaca arastirma laboratuvari profil verileri.
-- Idempotent: mevcut tablolar ve kayitlar korunur.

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

-- Kurmaca arastirma laboratuvarlari (ALMS coklu veri tipi: metin, sayi, tarih, resim, adres, telefon)
-- Gercek hasta veya kisi bilgisi icermez.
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

ALTER TABLE cell_analyses
  ADD COLUMN IF NOT EXISTS mean_cell_area_px double precision CHECK (mean_cell_area_px >= 0);

ALTER TABLE cell_analyses
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS cell_analyses_user_idx ON cell_analyses(user_id, id DESC);
