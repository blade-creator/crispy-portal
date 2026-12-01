'use strict';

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

function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  res.redirect('/login');
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.user && req.session.user.isAdmin) return next();
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(403).json({ error: 'Access denied' });
  }
  res.status(403).send('Access denied');
}

function computeIsAdmin(groups, adminGroups) {
  if (!Array.isArray(groups) || !Array.isArray(adminGroups)) return false;
  return groups.some((g) => adminGroups.includes(g));
}

module.exports = { checkLocalSession, requireAuth, requireAdmin, computeIsAdmin };
