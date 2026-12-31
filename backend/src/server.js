'use strict';

// ── Startup validation ────────────────────────────────────────────────────────
const { validateConfig } = require('./lib/validate-config');
validateConfig();   // fail-fast: exit(1) with a clear message if .env is invalid

const express = require('express');
const session = require('express-session');
const ConnectPgSimple = require('connect-pg-simple')(session);
const helmet = require('helmet');
const compression = require('compression');
const path = require('node:path');
const { pool, migrate, waitForDatabase } = require('./db');
const { limit } = require('./lib/rate-limit-pg-store');
const https = require('./lib/https');
const acme = require('./lib/acme');
const certificateExpiry = require('./lib/certificate-expiry');
const auditRetention = require('./lib/audit-retention');
const files = require('./lib/files');
const { log: auditLog } = require('./lib/audit');
const { serverError } = require('./lib/errors');
const { checkLocalSession, checkSsoAdmin, requireAuth } = require('./auth/middleware');
const { checkAdminSession } = require('./lib/admin-session');
const localAdmins = require('./lib/local-admins');
const { sessionByProtocol } = require('./lib/session');
const clientAddress = require('./lib/client-address');

const app = express();

// Client address: X-Forwarded-For is believed only from an HAProxy (see
// lib/client-address.js), so a client cannot choose the address it is seen with
app.set('trust proxy', clientAddress.trust);

app.use(compression());

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcElem: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      styleSrcElem: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'http:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  hsts: false,   // chosen by the administrator: see lib/https.js
}));

// HTTP → HTTPS redirect and HSTS, when enabled in the administration
app.use(https.httpsPolicy);

// ── Rate limiting — shared store (PostgreSQL) ─────────────────────────────────
const TOO_MANY = 'Too many requests, please wait before retrying.';
const TOO_MANY_LOGINS = 'Too many login attempts. Please wait before retrying.';

app.use('/auth', limit('auth:', 60_000, 20, TOO_MANY));
// Only failed requests count: signing in takes several steps
const LOCAL_SIGN_IN = ['/auth/local/login', '/auth/local/otp', '/auth/local/setup', '/auth/local/password'];
const failuresOnly = { skipSuccessfulRequests: true };
app.use(LOCAL_SIGN_IN, limit('local:', 15 * 60_000, 10, TOO_MANY_LOGINS, failuresOnly));
// Spread over many addresses (a botnet), attempts would escape the limit above:
// this second limit counts every failed attempt, whatever its address
app.use(LOCAL_SIGN_IN, limit('local-all:', 15 * 60_000, 50, TOO_MANY_LOGINS, { ...failuresOnly, keyGenerator: () => 'all' }));
app.use('/api', limit('api:', 60_000, 200, TOO_MANY));

// Public API (scripts, external tools): a token in the Authorization header,
// never the session cookie, so neither the session nor the X-Requested-With
// check below apply to it. It answers itself every address under /api/v1.
app.use('/api/v1', require('./routes/api-v1'));

// Changes require a header that a page from another site cannot add (no CORS
// here): protects against cross-site requests, including from sibling sub-domains
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-Requested-With') === 'crispy-portal') return next();
  res.status(403).json({ error: 'Request refused (missing X-Requested-With header)' });
});

// ── Session ───────────────────────────────────────────────────────────────────
const SESSION_MAX_AGE = Number.parseInt(process.env.SESSION_MAX_AGE_HOURS || '8', 10) * 3600_000;

app.use(sessionByProtocol({
  createStore: (secure) => new ConnectPgSimple({
    pool,
    tableName: 'session',
    createTableIfMissing: false,
    pruneSessionInterval: secure ? 15 * 60 : false,   // one cleanup is enough
  }),
  secret: process.env.SESSION_SECRET,   // presence checked by validateConfig()
  maxAge: SESSION_MAX_AGE,
  forceSecure: process.env.SECURE_COOKIES === 'true',
}));

app.use(['/auth', '/api'], checkLocalSession);
app.use(['/auth', '/api'], checkAdminSession);
app.use(['/auth', '/api'], checkSsoAdmin);

// ── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));

// ── Upload service (logos, backgrounds stored in DB as BYTEA) ─────────────────
app.get('/uploads/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT mime, bytes FROM uploads WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).end();
    res.setHeader('Content-Type', rows[0].mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // An SVG opened directly must not run anything in the portal's origin
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(rows[0].bytes);
  } catch (err) {
    serverError(res, err);
  }
});

// ── Health endpoints ──────────────────────────────────────────────────────────
app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.get('/readyz', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: 'database unavailable' });
  }
});

// ── API routes ────────────────────────────────────────────────────────────────
// Seconds left before the end of an administrator's session (null for the
// others). Not under /auth: its request limit is meant for sign-ins.
app.get('/api/session', requireAuth, (req, res) => {
  const { idleLeft, maxLeft } = req.adminSession || {};
  res.set('Cache-Control', 'no-store').json(req.adminSession ? { idleLeft, maxLeft } : null);
});
app.use('/auth', require('./routes/auth'));
app.use('/api/apps', require('./routes/apps'));
app.use('/api/files', require('./routes/files'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/favorites', require('./routes/favorites'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/tls', require('./routes/tls'));
app.use('/api/backup', require('./routes/backup'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/system', require('./routes/system'));
app.use('/api/local-admins', require('./routes/local-admins'));
app.use('/api/api-tokens', require('./routes/api-tokens'));
// /version — public alias (no /api/ prefix, for simple external checks)
app.get('/version', (req, res) => res.redirect('/api/system/version'));

// ── Frontend SPA ──────────────────────────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, '../public');
app.use(express.static(PUBLIC_DIR, {
  etag: true,
  setHeaders: (res, filePath) => {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
app.use(['/api', '/auth'], (_req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
  console.error(JSON.stringify({ ts: new Date().toISOString(), error: err.message, path: req.path }));
  res.status(500).json({ error: 'Internal error' });
});

// ── Boot ──────────────────────────────────────────────────────────────────────
const PORT = Number.parseInt(process.env.PORT || '3000', 10);

async function boot() {
  await https.ensureLocalCertificate();
  await waitForDatabase();
  await migrate();
  await localAdmins.bootstrap();
  https.startSync();
  acme.startRenewal();
  certificateExpiry.start();
  auditRetention.startPurge(auditLog);
  files.startPurge();

  const server = app.listen(PORT, () =>
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'start', mode: 'http', port: PORT })));
  // Time to receive a whole request: a 100 MB file (lib/files.js) over a slow
  // connection or to a slow disk needs more than Node's 5 minutes. Silent
  // connections are cut by HAProxy after a minute.
  server.requestTimeout = 15 * 60_000;
}

boot().catch((err) => { console.error(err); process.exit(1); });
