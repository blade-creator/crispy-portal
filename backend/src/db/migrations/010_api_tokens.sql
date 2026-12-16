-- Tokens of the public API (/api/v1), created in the administration (API
-- screen). Only the SHA-256 of a token is stored: the token itself is shown
-- once, at creation. Deleting a row revokes the token at once.
CREATE TABLE IF NOT EXISTS api_tokens (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         TEXT NOT NULL,
  -- Start of the token ("cpt_AbCd"), shown to recognise it
  prefix       TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE,
  scope        TEXT NOT NULL CHECK (scope IN ('read', 'write')),
  -- Addresses or networks the token is accepted from, one per line; empty: any
  allowed_ips  TEXT NOT NULL DEFAULT '',
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  last_used_ip TEXT
);

-- The API answers only once an administrator has switched it on
INSERT INTO settings (key, value) VALUES ('api_enabled', '0')
ON CONFLICT (key) DO NOTHING;
