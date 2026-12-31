'use strict';

// Sign-in routes (mounted on /auth).
//
// - /auth/sso/login: sends to the sign-in of the selected provider.
// - /auth/oidc/*  and /auth/saml/*: SSO sign-in with the identity provider.
//   Only the provider chosen in the settings (auth_mode) answers: the other
//   one is refused, even if it is still configured, so a forgotten or older
//   configuration cannot be used to sign in.
// - /auth/saml/metadata: this portal's SAML description, public on purpose
//   (the IdP fetches it; it holds nothing secret). It stays available whatever
//   auth_mode says, so SAML can be prepared on the IdP before switching.
// - /auth/local/*: local administrator accounts (routes/local-auth.js).
// - /auth/logout, /auth/me, /auth/me/claims: the current session.
//
// After an SSO sign-in the browser goes to "next" when the sign-in link gave
// one (checked by lib/return-path.js), otherwise to the home page. The
// administrators' second sign-in to confirm their rights uses it (see
// checkSsoAdmin in auth/middleware.js).

const express = require('express');
const { getSetting, getSettings } = require('../db');
const { OidcProvider } = require('../auth/oidc');
const { SamlProvider } = require('../auth/saml');
const { computeIsAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError, UserError } = require('../lib/errors');
const { renewSession } = require('../lib/session');
const { safeReturnPath } = require('../lib/return-path');
const { carriedStart, keepStart } = require('../lib/admin-session');

const router = express.Router();
const oidcProvider = new OidcProvider();
const samlProvider = new SamlProvider();

// Refuses the SSO provider that is not the one selected in the settings
const onlyIfSelected = (mode) => async (req, res, next) => {
  try {
    if (((await getSetting('auth_mode')) || 'oidc') === mode) return next();
    res.status(404).json({ error: 'This sign-in method is not enabled', code: 'auth_mode_disabled' });
  } catch (err) {
    serverError(res, err);
  }
};

// Errors meant for the administrator (UserError) are shown as they are
function signInError(res, err) {
  if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
  serverError(res, err);
}

// The sign-in of the selected provider, for pages that do not know which one
// it is (the administrators' second sign-in)
router.get('/sso/login', async (req, res) => {
  try {
    const mode = (await getSetting('auth_mode')) === 'saml' ? 'saml' : 'oidc';
    res.redirect(`/auth/${mode}/login?next=${encodeURIComponent(safeReturnPath(req.query.next))}`);
  } catch (err) {
    serverError(res, err);
  }
});

// ── OIDC ──────────────────────────────────────────────────────────────────────
router.get('/oidc/login', onlyIfSelected('oidc'), async (req, res) => {
  try {
    const { url, sessionData } = await oidcProvider.buildLoginRedirect(req);
    // The callback is a top-level GET: the session cookie comes back with it
    Object.assign(req.session, sessionData || {}, { loginNext: safeReturnPath(req.query.next), loginStart: carriedStart(req) });
    res.redirect(url);
  } catch (err) {
    signInError(res, err);
  }
});

router.get('/oidc/callback', onlyIfSelected('oidc'), async (req, res) => {
  try {
    const { loginNext, loginStart } = req.session;
    await finalizeLogin(req, res, 'oidc', () => oidcProvider.handleCallback(req), safeReturnPath(loginNext), loginStart);
  } catch (err) {
    signInError(res, err);
  }
});

// ── SAML ──────────────────────────────────────────────────────────────────────
router.get('/saml/login', onlyIfSelected('saml'), async (req, res) => {
  try {
    // The answer comes from another site, without the session cookie: the start
    // of the session goes with the page to open ("1767100000/admin?tab=tls")
    const relayState = `${carriedStart(req) ?? ''}${safeReturnPath(req.query.next)}`;
    const { url } = await samlProvider.buildLoginRedirect(req, { relayState });
    res.redirect(url);
  } catch (err) {
    signInError(res, err);
  }
});

router.post('/saml/callback', onlyIfSelected('saml'), express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const [, start, next] = /^(\d{10})?(\/.*)$/.exec(String(req.body?.RelayState ?? '')) || [];
    await finalizeLogin(req, res, 'saml', () => samlProvider.handleCallback(req), safeReturnPath(next), start && Number(start));
  } catch (err) {
    signInError(res, err);
  }
});

// Public on purpose: the identity provider fetches it, and it holds nothing secret
router.get('/saml/metadata', async (req, res) => {
  try {
    res.type('application/xml').send(await samlProvider.buildMetadata(req));
  } catch (err) {
    signInError(res, err);
  }
});

// ── Local administrators ──────────────────────────────────────────────────────
router.use('/local', express.json(), require('./local-auth'));

// ── Common ────────────────────────────────────────────────────────────────────
// adminCheckedAt: when the groups were read; checkSsoAdmin trusts the admin
// right for one hour after that. start: see keepStart
async function finalizeLogin(req, res, mode, getProfile, next = '/', start = null) {
  const { _idToken, ...profile } = await getProfile();
  const s = await getSettings(['admin_groups']);
  const adminGroups = JSON.parse(s.admin_groups || '[]');
  const isAdmin = computeIsAdmin(profile.groups, adminGroups);
  await renewSession(req, {
    user: { ...profile, isAdmin, adminCheckedAt: Date.now() },
    ...(_idToken ? { idToken: _idToken } : {}),
  });
  if (isAdmin) await keepStart(req.sessionID, start);
  void log(profile, `auth.${mode}.login`);
  res.redirect(next);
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
  if (!req.session.user) return res.status(401).json(req.sessionEnded || { error: 'Not authenticated' });
  const { sub: _, _rawClaims: __, adminCheckedAt: ___, ...safe } = req.session.user;
  res.json(safe);
});

router.get('/me/claims', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not authenticated' });
  if (!req.session.user.isAdmin) return res.status(403).json({ error: 'Admin only' });
  res.json({ groups: req.session.user.groups || [], isAdmin: req.session.user.isAdmin, rawClaims: req.session.user._rawClaims || null });
});

module.exports = router;
