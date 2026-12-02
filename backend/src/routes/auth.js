'use strict';

const express = require('express');
const { getSetting, getSettings } = require('../db');
const { OidcProvider } = require('../auth/oidc');
const { SamlProvider } = require('../auth/saml');
const { computeIsAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError } = require('../lib/errors');
const { renewSession } = require('../lib/session');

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

// Public on purpose: the identity provider fetches it, and it holds nothing secret
router.get('/saml/metadata', async (req, res) => {
  try {
    res.type('application/xml').send(await samlProvider.buildMetadata(req));
  } catch (err) {
    serverError(res, err);
  }
});

// ── Local administrators ──────────────────────────────────────────────────────
router.use('/local', express.json(), require('./local-auth'));

// ── Common ────────────────────────────────────────────────────────────────────
async function finalizeLogin(req, res, mode, getProfile) {
  const { _idToken, ...profile } = await getProfile();
  const s = await getSettings(['admin_groups']);
  const adminGroups = JSON.parse(s.admin_groups || '[]');
  const isAdmin = computeIsAdmin(profile.groups, adminGroups);
  await renewSession(req, { user: { ...profile, isAdmin }, ...(_idToken ? { idToken: _idToken } : {}) });
  void log(profile, `auth.${mode}.login`);
  res.redirect('/');
}

router.post('/logout', async (req, res) => {
  const user = req.session.user;
  let logoutUrl = null;
  try {
    const mode = (await getSetting('auth_mode')) || 'oidc';
    if (mode === 'oidc' && user && !user.local) {
      logoutUrl = oidcProvider.buildLogoutUrl(req);
    }
  } catch (_) {}
  req.session.destroy(() => {
    res.clearCookie(req.sessionCookieName);
    void log(user?.email, 'auth.logout');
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
