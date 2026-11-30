-- Full schema (PostgreSQL, fresh start — no SQLite migration)

CREATE TABLE IF NOT EXISTS apps (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo_url    TEXT NOT NULL DEFAULT '',
  open_new_tab SMALLINT NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  category_id BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_visibility (
  app_id     BIGINT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  PRIMARY KEY (app_id, group_name)
);

CREATE TABLE IF NOT EXISTS categories (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  color      TEXT NOT NULL DEFAULT '#6366f1'
);

ALTER TABLE apps
  ADD CONSTRAINT fk_apps_category
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS user_favorites (
  user_sub TEXT NOT NULL,
  app_id   BIGINT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  PRIMARY KEY (user_sub, app_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_email  TEXT,
  user_name   TEXT,
  user_groups TEXT,
  action      TEXT NOT NULL,
  detail      TEXT
);

-- Uploads stored as BYTEA (logos, backgrounds) — replaces data/uploads/ filesystem
CREATE TABLE IF NOT EXISTS uploads (
  id         TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  bytes      BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Session table for connect-pg-simple
CREATE TABLE IF NOT EXISTS session (
  sid    TEXT NOT NULL PRIMARY KEY,
  sess   JSONB NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expire_idx ON session (expire);

-- Rate-limit counters table
CREATE TABLE IF NOT EXISTS rate_limit_hits (
  key        TEXT PRIMARY KEY,
  hits       INTEGER NOT NULL DEFAULT 0,
  reset_time TIMESTAMPTZ NOT NULL
);

-- Default settings
INSERT INTO settings (key, value) VALUES
  ('auth_mode',                'oidc'),
  ('oidc_scope',               ''),
  ('tile_bg_color',            '#1e293b'),
  ('tile_bg_opacity',          '50'),
  ('tile_border_color',        '#334155'),
  ('tile_border_opacity',      '40'),
  ('tile_logo_size',           '48'),
  ('navbar_bg_color',          '#0f172a'),
  ('navbar_bg_opacity',        '70'),
  ('login_card_bg_color',      '#0f172a'),
  ('login_card_bg_opacity',    '80'),
  ('login_title_color',        '#ffffff'),
  ('login_subtitle',           'Connectez-vous via votre organisation'),
  ('login_card_border_color',  '#334155'),
  ('login_btn_color',          '#6366f1'),
  ('login_btn_text',           'Se connecter avec SSO'),
  ('site_title',               'SSO Dashboard'),
  ('site_bg_type',             'color'),
  ('site_bg_color',            '#0f172a'),
  ('site_accent_color',        '#6366f1'),
  ('tls_mode',                 'proxy'),
  ('saml_want_assertions_signed', '1'),
  ('syslog_enabled',           '0'),
  ('syslog_host',              ''),
  ('syslog_port',              '514'),
  ('syslog_protocol',          'udp'),
  ('admin_groups',             '[]')
ON CONFLICT (key) DO NOTHING;
