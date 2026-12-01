-- Local administrator accounts (emergency access when SSO is unavailable)
CREATE TABLE IF NOT EXISTS local_admins (
  id                   SERIAL PRIMARY KEY,
  email                TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL DEFAULT '',
  password_hash        TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  totp_secret          TEXT,                 -- encrypted with APP_SECRET_KEY
  totp_last_step       BIGINT,               -- a code cannot be used twice
  failed_attempts      INTEGER NOT NULL DEFAULT 0,
  last_failed_at       TIMESTAMPTZ,
  locked_until         TIMESTAMPTZ,
  session_version      INTEGER NOT NULL DEFAULT 1,  -- raised to end open sessions
  last_login_at        TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS local_admin_recovery_codes (
  id        SERIAL PRIMARY KEY,
  admin_id  INTEGER NOT NULL REFERENCES local_admins(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS local_admin_recovery_codes_admin ON local_admin_recovery_codes (admin_id);

INSERT INTO settings (key, value) VALUES
  ('bruteforce_enabled',      '1'),
  ('bruteforce_max_attempts', '5'),
  ('bruteforce_lock_minutes', '15')
ON CONFLICT (key) DO NOTHING;
