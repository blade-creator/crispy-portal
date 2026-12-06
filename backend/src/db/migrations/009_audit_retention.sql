-- Retention of the audit log, in days (0 = unlimited). Rows older than that
-- are deleted every 6 hours by the application (lib/audit-retention.js).
-- 365 days: the upper end of the 6 months - 1 year usually kept for access
-- logs under data protection rules (the GDPR, for example).
INSERT INTO settings (key, value) VALUES ('audit_retention_days', '365')
ON CONFLICT (key) DO NOTHING;

-- The purge and the statistics select by date
CREATE INDEX IF NOT EXISTS audit_log_ts_idx ON audit_log (ts);
