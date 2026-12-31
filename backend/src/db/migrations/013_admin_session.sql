-- Limits of the administrators' sessions (lib/admin-session.js). Columns rather
-- than values in "sess": they are written with one UPDATE that cannot bring a
-- closed session back, and they use the clock of the database, the same for
-- every node. Sessions already open start counting now.
ALTER TABLE session ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE session ADD COLUMN IF NOT EXISTS seen_at    TIMESTAMPTZ NOT NULL DEFAULT now();
