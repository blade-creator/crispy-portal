-- SAML request and assertion IDs, shared by every node (see lib/saml-cache.js)
CREATE TABLE IF NOT EXISTS saml_cache (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS saml_cache_expires_idx ON saml_cache (expires_at);
