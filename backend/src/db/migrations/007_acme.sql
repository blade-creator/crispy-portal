-- Certificate obtained from a certification authority over ACME (Let's Encrypt
-- or another), proven by DNS records. One row: the settings, the account and the
-- order in progress. Secrets are encrypted with APP_SECRET_KEY.
CREATE TABLE IF NOT EXISTS acme (
  id             BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  enabled        BOOLEAN NOT NULL DEFAULT false,
  directory_url  TEXT NOT NULL,
  ca_cert        TEXT,                -- extra trusted certificate of an internal authority
  email          TEXT,
  eab_kid        TEXT,
  eab_hmac       TEXT,                -- encrypted
  names          TEXT[] NOT NULL,
  account_key    TEXT,                -- encrypted
  account_url    TEXT,
  account_of     TEXT,                -- directory the account belongs to
  order_url      TEXT,
  order_expires  TIMESTAMPTZ,
  challenges     JSONB,               -- [{name, record, value, url, authorization}]
  status         TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'pending', 'error')),
  last_error     TEXT,
  last_attempt   TIMESTAMPTZ,
  reminded       JSONB NOT NULL DEFAULT '[]',
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     TEXT
);

ALTER TABLE tls_certificate DROP CONSTRAINT IF EXISTS tls_certificate_source_check;
ALTER TABLE tls_certificate ADD CONSTRAINT tls_certificate_source_check
  CHECK (source IN ('self-signed', 'uploaded', 'acme'));
