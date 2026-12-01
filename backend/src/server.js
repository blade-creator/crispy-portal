'use strict';

// ── Startup validation ────────────────────────────────────────────────────────
const { validateConfig } = require('./lib/validate-config');
validateConfig();   // fail-fast: exit(1) with a clear message if .env is invalid

const isProduction = process.env.NODE_ENV === 'production';

const express = require('express');
const session = require('express-session');
const ConnectPgSimple = require('connect-pg-simple')(session);
const helmet = require('helmet');
const compression = require('compression');
const path = require('node:path');
const http = require('node:http');
const { pool, migrate, waitForDatabase, getSetting } = require('./db');
const { limit } = require('./lib/rate-limit-pg-store');
const { startHttps } = require('./https');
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
  hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
}));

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

app.use(session({
  store: new ConnectPgSimple({
    pool,
    tableName: 'session',
    createTableIfMissing: false,
    pruneSessionInterval: 15 * 60,
  }),
  secret: process.env.SESSION_SECRET,   // presence checked by validateConfig()
  name: 'sso.sid',
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: process.env.SECURE_COOKIES === 'true',
    sameSite: 'lax',
    maxAge: SESSION_MAX_AGE,
  },
}));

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
  await waitForDatabase();
  await migrate();
  await localAdmins.bootstrap();

  const tlsMode = (await getSetting('tls_mode')) || 'proxy';

  if (tlsMode === 'native') {
    try {
      const srv = await startHttps(app, PORT);
      srv.__meta = { app, port: PORT };
      console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'start', mode: 'https', port: PORT }));
    } catch (err) {
      console.error(`HTTPS failed (${err.message}), falling back to HTTP`);
      http.createServer(app).listen(PORT, () =>
        console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'start', mode: 'http-fallback', port: PORT }))
      );
    }
  } else {
    http.createServer(app).listen(PORT, () =>
      console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'start', mode: 'http', port: PORT }))
    );
  }
}

boot().catch((err) => { console.error(err); process.exit(1); });
