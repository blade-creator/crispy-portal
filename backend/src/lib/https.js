'use strict';

// HTTPS of the portal. HAProxy terminates it; the application keeps the
// certificate in the database (shared by the nodes, key encrypted), hands it to
// the HAProxy of its node, and applies the HTTP redirect and HSTS options.

const tls = require('node:tls');
const { pool, getSettings, setSetting } = require('../db');
const { encrypt, decrypt } = require('./crypto');
const { describe, generateSelfSigned } = require('./certificates');
const haproxy = require('./haproxy-cert');
const { UserError } = require('./errors');

const SYNC_INTERVAL_MS = 10_000;
const OPTIONS_TTL_MS = 5_000;
const HSTS_MAX_AGE = 31536000;
const HTTPS_PORT = 443;

const logEvent = (event, detail) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...detail }));

let applied = null;       // content HAProxy confirmed it uses
let queue = Promise.resolve();
// One certificate change at a time (periodic check and uploads)
const serialised = (fn) => {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
};

function usable(pem) {
  try { tls.createSecureContext({ cert: pem, key: pem }); return true; } catch { return false; }
}

// Called before waiting for the database: HAProxy, which carries the database
// connection, only starts once this file exists
async function ensureLocalCertificate(env = process.env) {
  if (!haproxy.available()) return logEvent('tls_unavailable', { reason: 'no certificate directory' });
  let fallback = haproxy.read(haproxy.DEFAULT);
  if (!fallback || !usable(fallback)) {
    let host = null;
    try { host = new URL(env.APP_BASE_URL).hostname.replace(/^\[|\]$/g, ''); } catch {}
    const names = [host, env.VIP_IP, env.NODE_IP, env.NODE1_IP, env.NODE2_IP, env.NODE3_IP].filter(Boolean);
    fallback = haproxy.bundle(await generateSelfSigned(names));
    haproxy.write(haproxy.DEFAULT, fallback);
  }
  const active = haproxy.read(haproxy.ACTIVE);
  if (!active || !usable(active)) haproxy.write(haproxy.ACTIVE, fallback);
}

async function storedCertificate() {
  const { rows } = await pool.query('SELECT cert, key, source, reminded, updated_at, updated_by FROM tls_certificate');
  return rows[0] || null;
}

async function save({ cert, key }, source, user) {
  await pool.query(
    `INSERT INTO tls_certificate (cert, key, source, updated_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET cert = EXCLUDED.cert, key = EXCLUDED.key, source = EXCLUDED.source,
       updated_by = EXCLUDED.updated_by, updated_at = now(), reminded = '[]'`,
    [cert, encrypt(key), source, user]
  );
}

async function apply(pem) {
  if (!haproxy.available() || pem === applied) return;
  const confirmed = await haproxy.push(pem);
  haproxy.write(haproxy.ACTIVE, pem);
  if (confirmed) {
    applied = pem;
    logEvent('tls_certificate_applied', {});
  }
}

// Database → HAProxy of this node. The first node to run stores its
// self-signed certificate, so that all nodes present the same one.
async function syncNow() {
  let row = await storedCertificate();
  if (!row) {
    const pem = haproxy.available() && haproxy.read(haproxy.DEFAULT);
    if (!pem) return;
    const cert = pem.slice(0, pem.indexOf('-----BEGIN PRIVATE KEY'));
    await pool.query(
      `INSERT INTO tls_certificate (cert, key, source) VALUES ($1, $2, 'self-signed') ON CONFLICT (id) DO NOTHING`,
      [cert, encrypt(pem.slice(cert.length))]
    );
    row = await storedCertificate();
  }
  await apply(haproxy.bundle({ cert: row.cert, key: decrypt(row.key) }));
}
const sync = () => serialised(syncNow);

function startSync() {
  const tick = () => sync().catch((err) => logEvent('tls_sync_failed', { error: err.message }));
  void tick();
  setInterval(tick, SYNC_INTERVAL_MS).unref();
}

// ── Redirect and HSTS ────────────────────────────────────────────────────────
// tls_hsts: '1' sent, 'off' withdrawn (browsers are told to forget), '0' never used
let cache = null;
async function getOptions({ fresh = false } = {}) {
  if (!fresh && cache && cache.expires > Date.now()) return cache.value;
  const s = await getSettings(['tls_redirect', 'tls_hsts', 'tls_port']);
  const value = {
    redirect: s.tls_redirect === '1', hsts: s.tls_hsts === '1', hstsWithdrawn: s.tls_hsts === 'off',
    port: Number(s.tls_port) || HTTPS_PORT,   // as browsers reach it (port forwarding)
  };
  cache = { value, expires: Date.now() + OPTIONS_TTL_MS };
  return value;
}

// pagePort: port of the page that sends the request, as seen by the browser
async function setOptions({ redirect, hsts, port }, { secure, pagePort }) {
  const current = await getOptions({ fresh: true });
  port = port ?? current.port;
  if (hsts && !redirect) throw new UserError('HSTS needs the HTTPS redirect', 400, 'tls_hsts_needs_redirect');
  // Turning an option on from an HTTPS page proves that HTTPS works
  const redirectTargetChanges = redirect && (!current.redirect || port !== current.port);
  if ((redirectTargetChanges || (hsts && !current.hsts)) && !secure) {
    throw new UserError('Open the portal over HTTPS to enable this option', 409, 'tls_need_https');
  }
  // …and being on the redirect's port proves that it leads to the portal
  if (redirectTargetChanges && pagePort !== port) {
    throw new UserError('Open the portal on the public HTTPS port to enable the redirect', 409, 'tls_wrong_port');
  }
  if (hsts && !current.hsts) {
    const row = await storedCertificate();
    if (!row || describe(row.cert).selfSigned) {
      throw new UserError('HSTS cannot be used with a self-signed certificate', 409, 'tls_need_real_cert');
    }
  }
  await setSetting('tls_port', String(port));
  await setSetting('tls_redirect', redirect ? '1' : '0');
  await setSetting('tls_hsts', hsts ? '1' : current.hsts || current.hstsWithdrawn ? 'off' : '0');
  cache = null;
}

async function disableRedirect() {
  const current = await getOptions({ fresh: true });
  await setOptions({ redirect: false, hsts: false }, { secure: false });
  return current;
}

async function checkReplaceable(cert) {
  if ((await getOptions({ fresh: true })).hsts && describe(cert).selfSigned) {
    throw new UserError('Disable HSTS before using a self-signed certificate', 409, 'tls_hsts_on');
  }
}

// HAProxy of this node first: a certificate it refuses is not stored
// source: 'uploaded' (administrator) or 'acme' (certification authority)
const install = (certificate, user, source = 'uploaded') => serialised(async () => {
  await checkReplaceable(certificate.cert);
  try {
    await apply(haproxy.bundle(certificate));
  } catch (err) {
    if (!err.refused) throw err;
    logEvent('tls_certificate_refused', { error: err.message });
    throw new UserError('HAProxy refuses this certificate (see the application logs)', 400, 'tls_rejected');
  }
  await save(certificate, source, user);
});

const reset = () => serialised(async () => {
  if ((await getOptions({ fresh: true })).hsts) {
    throw new UserError('Disable HSTS before using a self-signed certificate', 409, 'tls_hsts_on');
  }
  await pool.query('DELETE FROM tls_certificate');
  await syncNow();
});

// Probes (HAProxy, Docker, monitoring) keep answering over HTTP
const PLAIN_HTTP_PATHS = new Set(['/healthz', '/readyz', '/version', '/api/system/version']);

// The redirect only leads to a name the portal is known by: the name of
// APP_BASE_URL, the virtual IP, the nodes, or the machine itself. The name the
// browser sent is kept when it is one of them; otherwise the APP_BASE_URL name
// is used, or no redirect at all when it is not set.
function redirectHost(requested, env = process.env) {
  let canonical = null;
  try { canonical = new URL(env.APP_BASE_URL).hostname.toLowerCase() || null; } catch {}
  const known = new Set([canonical, env.VIP_IP, env.NODE_IP, env.NODE1_IP, env.NODE2_IP, env.NODE3_IP,
    'localhost', '127.0.0.1', '[::1]'].filter(Boolean).map((h) => h.toLowerCase()));
  const name = String(requested || '').toLowerCase().replace(/:\d+$/, '');
  for (const host of known) if (host === name) return host;
  return canonical;
}

// Only the path and the query of the request are kept: a request line written as
// a full address ("GET http://other/…") must not choose where the browser goes
function redirectPath(url) {
  let parsed;
  try { parsed = new URL(String(url || '/'), 'https://portal.invalid'); } catch { return '/'; }
  const path = `${parsed.pathname}${parsed.search}`;
  return /^\/(?!\/)/.test(path) ? path : '/';
}

async function httpsPolicy(req, res, next) {
  if (PLAIN_HTTP_PATHS.has(req.path)) return next();
  let options;
  try {
    options = await getOptions();
  } catch {
    return next();   // database unavailable: serve the request as it came
  }
  if (req.secure) {
    if (options.hsts) res.set('Strict-Transport-Security', `max-age=${HSTS_MAX_AGE}`);
    else if (options.hstsWithdrawn) res.set('Strict-Transport-Security', 'max-age=0');
    return next();
  }
  const target = redirectHost(req.get('host'));
  if (!options.redirect || !target) return next();
  // 307: not remembered by the browser (the option can be turned off), method kept
  const port = options.port === HTTPS_PORT ? '' : `:${options.port}`;
  res.redirect(307, `https://${target}${port}${redirectPath(req.originalUrl)}`);
}

module.exports = {
  ensureLocalCertificate, startSync, sync, storedCertificate, install, reset,
  getOptions, setOptions, disableRedirect, httpsPolicy, redirectHost, redirectPath,
};
