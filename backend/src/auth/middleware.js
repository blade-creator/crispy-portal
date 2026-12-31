'use strict';

// Session checks run before the routes.
//
// - checkLocalSession: a local administrator's session ends when the account is
//   deleted or its password or OTP is reset (session_version in local_admins).
// - checkAdminSession (lib/admin-session.js): end of an administrator's session,
//   without activity or after its maximum duration.
// - checkSsoAdmin: the admin right of an SSO session is only trusted for
//   ADMIN_RECHECK_MS after the sign-in. The groups come from the identity
//   provider at sign-in time; someone removed from the admin group there would
//   otherwise keep the right for as long as their session lives (sessions are
//   renewed at each request). Past that delay the right is set aside and
//   "adminRecheck" is set: the interface sends the administrator through SSO
//   again, which reads the groups again. Usually invisible, as the identity
//   provider's own session is still open. Plain users are not affected.
// - requireAuth / requireAdmin: guards used by the routes.

const { pool } = require('../db');
const { serverError } = require('../lib/errors');

// Local administrator sessions end as soon as the account is deleted or its
// password or OTP is reset
async function checkLocalSession(req, res, next) {
  const user = req.session?.user;
  if (!user) return next();
  // Sessions opened by versions before 1.6.0 with the .env password
  if (user.sub === 'local-bootstrap') delete req.session.user;
  if (!user.local) return next();
  try {
    const { rows } = await pool.query('SELECT session_version FROM local_admins WHERE id = $1', [user.local.id]);
    if (rows[0]?.session_version !== user.local.version) delete req.session.user;
    next();
  } catch (err) {
    serverError(res, err);
  }
}

const ADMIN_RECHECK_MS = 60 * 60_000;

function checkSsoAdmin(req, _res, next) {
  const user = req.session?.user;
  if (user && user.isAdmin && !user.local) {
    // Sessions opened before 1.12.0 have no date: they are checked at once
    if (!(Date.now() - (user.adminCheckedAt || 0) < ADMIN_RECHECK_MS)) {
      user.isAdmin = false;
      user.adminRecheck = true;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(401).json(req.sessionEnded || { error: 'Not authenticated' });
  }
  res.redirect('/login');
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.user && req.session.user.isAdmin) return next();
  if (req.originalUrl.startsWith('/api/')) {
    if (req.sessionEnded) return res.status(401).json(req.sessionEnded);
    // The interface signs the administrator in again when it gets this code
    if (req.session?.user?.adminRecheck) {
      return res.status(403).json({ error: 'Sign in again to confirm your admin rights', code: 'admin_recheck' });
    }
    return res.status(403).json({ error: 'Access denied' });
  }
  res.status(403).send('Access denied');
}

function computeIsAdmin(groups, adminGroups) {
  if (!Array.isArray(groups) || !Array.isArray(adminGroups)) return false;
  return groups.some((g) => adminGroups.includes(g));
}

module.exports = { checkLocalSession, checkSsoAdmin, requireAuth, requireAdmin, computeIsAdmin, ADMIN_RECHECK_MS };
