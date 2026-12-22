'use strict';

/**
 * Fail-fast validation of the .env file at startup.
 * Called at the top of boot() in server.js.
 *
 * Rules:
 *  - ERROR  → process.exit(1) with a clear message
 *  - WARN   → continues but logs a warning
 */

const isProduction = process.env.NODE_ENV === 'production';

function fmt(level, msg) {
  return JSON.stringify({ ts: new Date().toISOString(), event: `config.${level}`, msg });
}

function validateConfig() {
  const errors = [];
  const warnings = [];

  // ── Required secrets ───────────────────────────────────────────────────────
  const SESSION_SECRET = process.env.SESSION_SECRET || '';
  const APP_SECRET_KEY = process.env.APP_SECRET_KEY || '';

  if (!SESSION_SECRET) {
    errors.push('SESSION_SECRET missing — generate with: openssl rand -hex 32');
  } else if (SESSION_SECRET.length < 32) {
    errors.push(`SESSION_SECRET too short (${SESSION_SECRET.length} chars, min 32) — generate with: openssl rand -hex 32`);
  } else if (SESSION_SECRET.length < 64 && isProduction) {
    warnings.push('SESSION_SECRET < 64 hex chars — recommended: openssl rand -hex 32 (produces 64 chars)');
  }

  if (!APP_SECRET_KEY) {
    errors.push('APP_SECRET_KEY missing — generate with: openssl rand -hex 32');
  } else if (APP_SECRET_KEY.length < 32) {
    errors.push(`APP_SECRET_KEY too short (${APP_SECRET_KEY.length} chars, min 32) — generate with: openssl rand -hex 32`);
  } else if (APP_SECRET_KEY.length < 64 && isProduction) {
    warnings.push('APP_SECRET_KEY < 64 hex chars — recommended: openssl rand -hex 32 (produces 64 chars)');
  }

  if (SESSION_SECRET && APP_SECRET_KEY && SESSION_SECRET === APP_SECRET_KEY) {
    errors.push('SESSION_SECRET and APP_SECRET_KEY are identical — they must be different');
  }

  // ── Placeholder values left unchanged ─────────────────────────────────────
  const CHANGE_ME_PATTERN = /CHANGE_ME|change_me|your[-_]secret|placeholder/i;
  if (CHANGE_ME_PATTERN.test(SESSION_SECRET)) errors.push('SESSION_SECRET contains a placeholder value (CHANGE_ME…)');
  if (CHANGE_ME_PATTERN.test(APP_SECRET_KEY))  errors.push('APP_SECRET_KEY contains a placeholder value (CHANGE_ME…)');

  // ── Admin bootstrap ────────────────────────────────────────────────────────
  const ADMIN_EMAIL = process.env.ADMIN_BOOTSTRAP_EMAIL || '';
  if (ADMIN_EMAIL && !ADMIN_EMAIL.includes('@')) {
    errors.push(`ADMIN_BOOTSTRAP_EMAIL ${JSON.stringify(ADMIN_EMAIL)} is not a valid email address`);
  }

  // ── Base URL (SSO callbacks) ───────────────────────────────────────────────
  const BASE_URL = process.env.APP_BASE_URL || '';
  if (isProduction && !BASE_URL) {
    warnings.push('APP_BASE_URL not set — SSO callbacks (OIDC/SAML) will not work');
  }
  if (BASE_URL) {
    try {
      const u = new URL(BASE_URL);
      if (isProduction && u.protocol === 'http:') {
        warnings.push(`APP_BASE_URL uses HTTP in production (${BASE_URL}) — switch to HTTPS`);
      }
    } catch {
      // JSON.stringify: an invisible character (Backspace…) shows as \b
      errors.push(`APP_BASE_URL ${JSON.stringify(BASE_URL)} is not a valid URL (e.g. https://dashboard.example.com)`);
    }
  }

  // ── HTTPS / cookie consistency ─────────────────────────────────────────────
  const SECURE_COOKIES = process.env.SECURE_COOKIES;
  if (isProduction && SECURE_COOKIES === 'true' && BASE_URL && BASE_URL.startsWith('http://')) {
    warnings.push('SECURE_COOKIES=true but APP_BASE_URL is HTTP — cookies will not be transmitted');
  }

  // ── Reverse proxies in front of the portal ─────────────────────────────────
  const { createClientAddress } = require('./client-address');
  const { invalid } = createClientAddress({ env: process.env, interfaces: {} });
  if (invalid.length) {
    // The values are not echoed: environment contents never go to the logs.
    errors.push(`TRUSTED_PROXIES: ${invalid.length} entr${invalid.length > 1 ? 'ies are' : 'y is'} not an address or network (expected e.g. 10.0.0.5 or 10.0.0.0/24, comma-separated)`);
  }

  // ── DATABASE_URL parseable ─────────────────────────────────────────────────
  const DB_URL = process.env.DATABASE_URL || '';
  if (DB_URL) {
    try { new URL(DB_URL); } catch {
      // Never print the value: it holds the database password
      errors.push('DATABASE_URL is not a valid URL (postgresql://user:password@host:5432/database)');
    }
  }

  // ── Report ─────────────────────────────────────────────────────────────────
  if (warnings.length) {
    for (const w of warnings) console.warn(fmt('warn', w));
  }

  if (errors.length) {
    console.error('');
    console.error('╔═══════════════════════════════════════════════════╗');
    console.error('║   CONFIGURATION ERROR — Cannot start              ║');
    console.error('╚═══════════════════════════════════════════════════╝');
    for (const e of errors) {
      console.error(fmt('error', e));
      console.error(`  ✘  ${e}`);
    }
    console.error('');
    console.error('  Fix the .env file then restart: sudo docker compose up -d');
    console.error('');
    process.exit(1);
  }

  if (!isProduction) {
    console.log(fmt('ok', '.env configuration valid (development mode)'));
  } else {
    console.log(fmt('ok', '.env configuration valid'));
  }
}

module.exports = { validateConfig };
