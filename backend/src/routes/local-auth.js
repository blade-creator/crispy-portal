'use strict';

// Sign-in of local administrators, in steps:
//   POST /login            email + password
//   POST /otp              authenticator or recovery code
//   GET|POST /setup        first sign-in: enrol the authenticator (and set a password)
//   POST /password         set a new password after an administrator reset it
// Nothing is granted before the last step: until then the session only holds
// "pending", which no other route accepts.

const express = require('express');
const qrcode = require('qrcode-generator');
const admins = require('../lib/local-admins');
const { hashPassword, verifyPassword, MIN_LENGTH, MAX_LENGTH } = require('../lib/password');
const { generateSecret, matchTotp, otpauthUrl } = require('../lib/totp');
const { encrypt, decrypt } = require('../lib/crypto');
const { renewSession } = require('../lib/session');
const { getSettings } = require('../db');
const { log } = require('../lib/audit');
const { serverError } = require('../lib/errors');

const router = express.Router();
const PENDING_TTL_MS = 10 * 60_000;

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof admins.UserError) return res.status(err.status).json({ error: err.message, code: err.code });
    serverError(res, err);
  }
};

const pendingState = (admin, step) =>
  ({ pending: { id: admin.id, version: admin.session_version, step, expires: Date.now() + PENDING_TTL_MS } });

// The account of the sign-in in progress, if it is at the expected step
async function pendingAdmin(req, step) {
  const pending = req.session.pending;
  if (pending?.step === step && pending.expires > Date.now()) {
    const admin = await admins.getById(pending.id);
    if (admin && admin.session_version === pending.version) return admin;
  }
  throw new admins.UserError('Sign-in expired: start again', 440);
}

async function signIn(req, admin) {
  await admins.recordLogin(admin.id);
  const user = {
    sub: `local-admin-${admin.id}`, email: admin.email, name: admin.name || admin.email,
    groups: [], isAdmin: true, local: { id: admin.id, version: admin.session_version },
  };
  await renewSession(req, { user });
  void log(user, 'auth.local.login');
}

function checkNewPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
    throw new admins.UserError(`The new password needs at least ${MIN_LENGTH} characters`, 400, 'password_short');
  }
}

async function newHashDifferentFromCurrent(admin, password) {
  checkNewPassword(password);
  if (await verifyPassword(password, admin.password_hash)) {
    throw new admins.UserError('The new password must differ from the temporary one', 400, 'password_same');
  }
  return hashPassword(password);
}

router.get('/available', handle(async (req, res) => {
  const s = await getSettings(['oidc_issuer', 'oidc_client_id', 'saml_entrypoint', 'saml_issuer']);
  res.json({
    available: (await admins.count()) > 0,
    sso_configured: !!(s.oidc_issuer && s.oidc_client_id) || !!(s.saml_entrypoint && s.saml_issuer),
  });
}));

router.post('/login', handle(async (req, res) => {
  const { email, password } = req.body || {};
  const admin = await admins.checkPassword(email, typeof password === 'string' ? password : '');
  if (!admin) {
    void log(typeof email === 'string' ? email.slice(0, 200) : 'unknown', 'auth.local.failed');
    // Same answer for a wrong password, an unknown and a locked account
    return res.status(401).json({ error: 'Incorrect credentials, or account temporarily locked' });
  }
  const step = admin.totp_secret ? 'otp' : 'setup';
  await renewSession(req, pendingState(admin, step));
  res.json({ next: step });
}));

router.post('/otp', handle(async (req, res) => {
  const admin = await pendingAdmin(req, 'otp');
  if (!(await admins.reserveAttempt(admin.id))) {
    return res.status(423).json({ error: 'Account temporarily locked' });
  }
  const method = await admins.checkSecondFactor(admin, req.body?.code);
  if (!method) {
    void log(admin.email, 'auth.local.failed', { step: 'otp' });
    if (await admins.isLocked(admin.id)) {
      void log(admin.email, 'auth.local.locked');
      return res.status(423).json({ error: 'Account temporarily locked' });
    }
    return res.status(401).json({ error: 'Incorrect code' });
  }
  if (method === 'recovery') void log(admin.email, 'auth.local.recovery_code');
  if (admin.must_change_password) {
    await admins.refundAttempt(admin.id);
    await renewSession(req, pendingState(admin, 'password'));
    return res.json({ next: 'password' });
  }
  await signIn(req, admin);
  res.json({ next: 'done' });
}));

router.get('/setup', handle(async (req, res) => {
  const admin = await pendingAdmin(req, 'setup');
  // Kept (encrypted) in the session: reloading the page shows the same QR code
  if (!req.session.pending.secret) req.session.pending.secret = encrypt(generateSecret());
  const secret = decrypt(req.session.pending.secret);
  const { site_title: title } = await getSettings(['site_title']);
  const qr = qrcode(0, 'M');
  qr.addData(otpauthUrl(secret, admin.email, title || 'Crispy Portal'));
  qr.make();
  res.set('Cache-Control', 'no-store');
  res.json({ email: admin.email, mustChangePassword: admin.must_change_password, secret, qr: qr.createDataURL(5, 10) });
}));

router.post('/setup', handle(async (req, res) => {
  const admin = await pendingAdmin(req, 'setup');
  if (!req.session.pending.secret) throw new admins.UserError('Sign-in expired: start again', 440);
  const secret = decrypt(req.session.pending.secret);
  const step = matchTotp(secret, req.body?.code);
  if (step === null) throw new admins.UserError('Incorrect code (check the time of your phone and of the server)', 400, 'setup_code');
  const newHash = admin.must_change_password
    ? await newHashDifferentFromCurrent(admin, req.body?.newPassword)
    : null;
  const recoveryCodes = await admins.enrolTotp(admin, secret, step, newHash);
  await signIn(req, admin);
  void log(admin.email, 'auth.local.otp_enrolled');
  res.json({ next: 'done', recoveryCodes });
}));

router.post('/password', handle(async (req, res) => {
  const admin = await pendingAdmin(req, 'password');
  await admins.changeOwnPassword(admin, await newHashDifferentFromCurrent(admin, req.body?.newPassword));
  await signIn(req, admin);
  res.json({ next: 'done' });
}));

module.exports = router;
