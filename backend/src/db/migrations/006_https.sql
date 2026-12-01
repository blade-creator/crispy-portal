-- HTTPS managed from the administration: one certificate shared by the nodes
-- (private key encrypted with APP_SECRET_KEY), replaces the native TLS mode.
CREATE TABLE IF NOT EXISTS tls_certificate (
  id         BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  cert       TEXT NOT NULL,
  key        TEXT NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('self-signed', 'uploaded')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

DELETE FROM settings WHERE key = 'tls_mode';
INSERT INTO settings (key, value) VALUES ('tls_redirect', '0'), ('tls_hsts', '0')
ON CONFLICT (key) DO NOTHING;
