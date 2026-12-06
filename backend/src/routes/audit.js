'use strict';

const express = require('express');
const { requireAdmin } = require('../auth/middleware');
const { getRecent, log } = require('../lib/audit');
const { isRetention, stats } = require('../lib/audit-retention');
const { setSetting } = require('../db');

const { serverError } = require('../lib/errors');

const router = express.Router();

router.get('/', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number.parseInt(req.query.limit || '100', 10), 500);
    res.json(await getRecent(limit));
  } catch (err) {
    serverError(res, err);
  }
});

// GET /api/audit/stats — what the audit log weighs (rows, size, growth) and
// the retention in force, for the Audit and System screens
router.get('/stats', requireAdmin, async (_req, res) => {
  try {
    res.json(await stats());
  } catch (err) {
    serverError(res, err);
  }
});

// PUT /api/audit/retention { days } — one of the offered durations (0 = unlimited).
// Its own route: the generic PUT /api/settings stores any text, this one checks.
router.put('/retention', requireAdmin, async (req, res) => {
  const days = req.body?.days;
  if (!isRetention(days)) return res.status(400).json({ error: 'Unexpected duration', code: 'audit_retention_invalid' });
  try {
    await setSetting('audit_retention_days', String(days));
    void log(req.session.user, 'audit.retention', { days });
    res.json(await stats());
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
