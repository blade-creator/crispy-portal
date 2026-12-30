-- File tiles (1.16.0): a tile opens an address (kind 'link') or gives a file
-- to download (kind 'file', its address is then empty). Any tile may have an
-- end date, after which users no longer see it.
ALTER TABLE apps ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'link' CHECK (kind IN ('link', 'file'));
ALTER TABLE apps ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- Not in "uploads": what is there (logos, backgrounds) is served to anyone who
-- knows its address, without signing in. See lib/files.js.
CREATE TABLE IF NOT EXISTS app_files (
  id           TEXT PRIMARY KEY,
  -- NULL: uploaded but not attached to a tile (yet); deleted after a day
  app_id       BIGINT UNIQUE REFERENCES apps(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  -- NULL while the upload is running, or when it was interrupted
  size         BIGINT,
  sha256       TEXT,
  has_password BOOLEAN NOT NULL DEFAULT false,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  detached_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The content, encrypted, in pieces: neither the upload nor the download ever
-- holds a whole file in memory
CREATE TABLE IF NOT EXISTS app_file_chunks (
  file_id TEXT NOT NULL REFERENCES app_files(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  bytes   BYTEA NOT NULL,
  PRIMARY KEY (file_id, seq)
);
-- Encrypted data does not compress: do not try
ALTER TABLE app_file_chunks ALTER COLUMN bytes SET STORAGE EXTERNAL;

-- Extensions an administrator may upload (lib/file-types.js)
INSERT INTO settings (key, value) VALUES ('file_extensions', 'rdp ica jnlp vnc remmina pdf')
ON CONFLICT (key) DO NOTHING;
