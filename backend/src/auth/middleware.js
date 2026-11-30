'use strict';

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

function computeIsAdmin(groups, adminGroups, bootstrapEmail, userEmail) {
  if (bootstrapEmail && userEmail && userEmail === bootstrapEmail) return true;
  if (!Array.isArray(groups) || !Array.isArray(adminGroups)) return false;
  return groups.some((g) => adminGroups.includes(g));
}

module.exports = { requireAuth, requireAdmin, computeIsAdmin };
