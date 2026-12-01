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
const { serverError } = require('./lib/errors');
const { checkLocalSession } = require('./auth/middleware');
const localAdmins = require('./lib/local-admins');

const app = express();

app.set('trust proxy', 2);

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
// The client address comes from X-Forwarded-For, which a client can forge:
// this second limit counts every failed attempt, whatever its address
app.use(LOCAL_SIGN_IN, limit('local-all:', 15 * 60_000, 50, TOO_MANY_LOGINS, { ...failuresOnly, keyGenerator: () => 'all' }));
app.use('/api', limit('api:', 60_000, 200, TOO_MANY));

// Changes require a header that a page from another site cannot add (no CORS
// here): protects against cross-site requests, including from sibling sub-domains
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('X-Requested-With') === 'crispy-portal') return next();
  res.status(403).json({ error: 'Request refused (missing X-Requested-With header)' });
});

// ── Session ───────────────────────────────────────────────────────────────────
const SESSION_MAX_AGE = parseInt(process.env.SESSION_MAX_AGE_HOURS || '8', 10) * 3600_000;

const sessionStore = new ConnectPgSimple({
  pool,
  tableName: 'session',
  createTableIfMissing: false,
  pruneSessionInterval: 15 * 60,
});
function sessions(name, secure) {
  const handler = session({
    store: sessionStore,
    secret: process.env.SESSION_SECRET,   // presence checked by validateConfig()
    name,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, secure, sameSite: 'lax', maxAge: SESSION_MAX_AGE },
  });
  return (req, res, next) => { req.sessionCookieName = name; handler(req, res, next); };
}
// Over HTTPS the cookie is marked secure. It then needs its own name: a browser
// refuses that a plain HTTP page replaces a secure cookie (sign-in loop).
// SECURE_COOKIES=true forces secure cookies for every request.
const plainSession = process.env.SECURE_COOKIES === 'true' ? null : sessions('sso.sid', false);
const secureSession = sessions(plainSession ? 'sso.sids' : 'sso.sid', true);
app.use((req, res, next) => (plainSession && !req.secure ? plainSession : secureSession)(req, res, next));

app.use(['/auth', '/api'], checkLocalSession);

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
app.use('/auth', require('./routes/auth'));
app.use('/api/apps', require('./routes/apps'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/favorites', require('./routes/favorites'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/tls', require('./routes/tls'));
app.use('/api/backup', require('./routes/backup'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/system', require('./routes/system'));
app.use('/api/local-admins', require('./routes/local-admins'));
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
const PORT = parseInt(process.env.PORT || '3000', 10);

async function boot() {
  await https.ensureLocalCertificate();
  await waitForDatabase();
  await migrate();
  await localAdmins.bootstrap();
  https.startSync();

  app.listen(PORT, () =>
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'start', mode: 'http', port: PORT })));
}

boot().catch((err) => { console.error(err); process.exit(1); });
