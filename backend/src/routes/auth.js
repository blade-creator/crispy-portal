'use strict';

const express = require('express');
const { getSetting, getSettings } = require('../db');
const { OidcProvider } = require('../auth/oidc');
const { SamlProvider } = require('../auth/saml');
const { computeIsAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');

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
    res.status(500).json({ error: 'OIDC not configured', detail: err.message });
  }
});

router.get('/oidc/callback', async (req, res) => {
  try {
    await finalizeLogin(req, res, () => oidcProvider.handleCallback(req));
  } catch (err) {
    res.status(500).json({ error: 'OIDC callback failed', detail: err.message });
  }
});

// ── SAML ──────────────────────────────────────────────────────────────────────
router.get('/saml/login', async (req, res) => {
  try {
    const { url } = await samlProvider.buildLoginRedirect(req);
    res.redirect(url);
  } catch (err) {
    res.status(500).json({ error: 'SAML not configured', detail: err.message });
  }
});

router.post('/saml/callback', express.urlencoded({ extended: false }), async (req, res) => {
  try {
    await finalizeLogin(req, res, () => samlProvider.handleCallback(req));
  } catch (err) {
    res.status(500).json({ error: 'SAML callback failed', detail: err.message });
  }
});

// ── Login local bootstrap ─────────────────────────────────────────────────────
router.post('/local/login', express.json(), (req, res) => {
  const bootstrapEmail = process.env.ADMIN_BOOTSTRAP_EMAIL;
  const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!bootstrapEmail || !bootstrapPassword) return res.status(403).json({ error: 'Local login not enabled' });
  const { email, password } = req.body || {};
  if (email !== bootstrapEmail || password !== bootstrapPassword) return res.status(401).json({ error: 'Incorrect credentials' });
  req.session.user = { sub: 'local-bootstrap', email: bootstrapEmail, name: 'Admin Bootstrap', groups: [], isAdmin: true };
  log(bootstrapEmail, 'auth.local_login');
  res.json({ ok: true });
});

// ── Bootstrap disponible ? ────────────────────────────────────────────────────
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
    res.status(500).json({ error: err.message });
  }
});

// ── Common ────────────────────────────────────────────────────────────────────
async function finalizeLogin(req, res, getProfile) {
  const profile = await getProfile();
  const s = await getSettings(['admin_groups', 'auth_mode']);
  const adminGroups = JSON.parse(s.admin_groups || '[]');
  const bootstrapEmail = process.env.ADMIN_BOOTSTRAP_EMAIL || '';
  const isAdmin = computeIsAdmin(profile.groups, adminGroups, bootstrapEmail, profile.email);
  req.session.user = { ...profile, isAdmin };
  log(profile, 'auth.login', { mode: s.auth_mode });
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
