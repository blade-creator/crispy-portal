'use strict';

const express = require('express');
const { getSetting, getSettings } = require('../db');
const { OidcProvider } = require('../auth/oidc');
const { SamlProvider } = require('../auth/saml');
const { computeIsAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError } = require('../lib/errors');
const { createHash, timingSafeEqual } = require('node:crypto');

const router = express.Router();
const oidcProvider = new OidcProvider();
const samlProvider = new SamlProvider();

// ── OIDC ──────────────────────────────────────────────────────────────────────
router.get('/oidc/login', async (req, res) => {
  try {
    const { url, sessionData } = await oidcProvider.buildLoginRedirect(req);
    Object.assign(req.session, sessionData || {});
    res.redirect(url);
  } catch (err) {
    serverError(res, err);
  }
});

router.get('/oidc/callback', async (req, res) => {
  try {
    await finalizeLogin(req, res, 'oidc', () => oidcProvider.handleCallback(req));
  } catch (err) {
    serverError(res, err);
  }
});

// ── SAML ──────────────────────────────────────────────────────────────────────
router.get('/saml/login', async (req, res) => {
  try {
    const { url } = await samlProvider.buildLoginRedirect(req);
    res.redirect(url);
  } catch (err) {
    serverError(res, err);
  }
});

router.post('/saml/callback', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    await finalizeLogin(req, res, 'saml', () => samlProvider.handleCallback(req));
  } catch (err) {
    serverError(res, err);
  }
});

// ── Login local bootstrap ─────────────────────────────────────────────────────
// Constant-time comparison: the response time reveals nothing about the password
function sameSecret(a, b) {
  const digest = (v) => createHash('sha256').update(String(v ?? '')).digest();
  return timingSafeEqual(digest(a), digest(b));
}

router.post('/local/login', express.json(), async (req, res) => {
  const bootstrapEmail = process.env.ADMIN_BOOTSTRAP_EMAIL;
  const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!bootstrapEmail || !bootstrapPassword) return res.status(403).json({ error: 'Local login not enabled' });
  const { email, password } = req.body || {};
  const valid = sameSecret(email, bootstrapEmail) & sameSecret(password, bootstrapPassword);
  if (!valid) {
    log(typeof email === 'string' ? email.slice(0, 200) : 'unknown', 'auth.local.failed');
    return res.status(401).json({ error: 'Incorrect credentials' });
  }
  try {
    await startSession(req, { sub: 'local-bootstrap', email: bootstrapEmail, name: 'Admin Bootstrap', groups: [], isAdmin: true });
  } catch (err) {
    return serverError(res, err);
  }
  log(bootstrapEmail, 'auth.local.login');
  res.json({ ok: true });
});

// ── Is the bootstrap login available? ────────────────────────────────────────────────────
router.get('/local/available', async (req, res) => {
  try {
    const s = await getSettings(['oidc_issuer', 'oidc_client_id', 'saml_entrypoint', 'saml_issuer']);
    const oidcConfigured = !!(s.oidc_issuer && s.oidc_client_id);
    const samlConfigured = !!(s.saml_entrypoint && s.saml_issuer);
    res.json({
      available: !!(process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD),
      sso_configured: oidcConfigured || samlConfigured,
    });
  } catch (err) {
    serverError(res, err);
  }
});

// ── Common ────────────────────────────────────────────────────────────────────
// A new session ID at login: an ID planted before authentication becomes useless
function startSession(req, user, extra = {}) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, extra, { user });
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

async function finalizeLogin(req, res, mode, getProfile) {
  const { _idToken, ...profile } = await getProfile();
  const s = await getSettings(['admin_groups']);
  const adminGroups = JSON.parse(s.admin_groups || '[]');
  const bootstrapEmail = process.env.ADMIN_BOOTSTRAP_EMAIL || '';
  const isAdmin = computeIsAdmin(profile.groups, adminGroups, bootstrapEmail, profile.email);
  await startSession(req, { ...profile, isAdmin }, _idToken ? { idToken: _idToken } : {});
  log(profile, `auth.${mode}.login`);
  res.redirect('/');
}

router.post('/logout', async (req, res) => {
  const user = req.session.user;
  let logoutUrl = null;
  try {
    const mode = (await getSetting('auth_mode')) || 'oidc';
    if (mode === 'oidc' && user && user.sub !== 'local-bootstrap') {
      logoutUrl = oidcProvider.buildLogoutUrl(req);
    }
  } catch (_) {}
  req.session.destroy(() => {
    res.clearCookie('sso.sid');
    log(user?.email, 'auth.logout');
    res.redirect(logoutUrl || '/login');
  });
});

router.get('/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  const { sub: _, _rawClaims: __, ...safe } = req.session.user;
  res.json(safe);
});

router.get('/me/claims', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  if (!req.session.user.isAdmin) return res.status(403).json({ error: 'Admin only' });
  res.json({ groups: req.session.user.groups || [], isAdmin: req.session.user.isAdmin, rawClaims: req.session.user._rawClaims || null });
});

module.exports = router;
