-- Optional connection to the domain host: the portal creates and removes the
-- TXT records of the ACME challenge itself. Without it (dns_provider NULL), the
-- administrator creates them by hand. Credentials are encrypted with APP_SECRET_KEY.
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_provider TEXT
  CHECK (dns_provider IN ('ovh', 'cloudflare', 'gandi', 'ionos'));
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_credentials TEXT;           -- encrypted JSON
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_created JSONB;              -- what to remove afterwards
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_published TIMESTAMPTZ;      -- records created at
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_attempt TIMESTAMPTZ;
ALTER TABLE acme ADD COLUMN IF NOT EXISTS dns_error TEXT;
