-- Certificate request (CSR) for an internal certification authority, waiting
-- for its answer (lib/csr.js). One at a time. The certificate in use is not
-- touched until the answer is installed.
CREATE TABLE IF NOT EXISTS tls_request (
  id         BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  csr        TEXT NOT NULL,
  key        TEXT NOT NULL,           -- encrypted with APP_SECRET_KEY, never sent to the browser
  names      TEXT[] NOT NULL,
  subject    JSONB NOT NULL DEFAULT '{}',
  key_type   TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT
);

-- Reminders already sent before the end of the certificate, in days
-- (lib/certificate-expiry.js); emptied when another certificate is installed
ALTER TABLE tls_certificate ADD COLUMN IF NOT EXISTS reminded JSONB NOT NULL DEFAULT '[]';
