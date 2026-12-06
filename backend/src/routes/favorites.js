'use strict';

const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../auth/middleware');

const { serverError } = require('../lib/errors');
const { visibleApp } = require('../lib/visibility');

const router = express.Router();

// GET /api/favorites — returns array of app_ids
router.get('/', requireAuth, async (req, res) => {
  try {
    const sub = req.session.user.sub;
    const { rows } = await pool.query('SELECT app_id FROM user_favorites WHERE user_sub = $1', [sub]);
    res.json(rows.map((r) => Number(r.app_id)));
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/favorites/:id — toggle
router.post('/:id', requireAuth, async (req, res) => {
  const sub = req.session.user.sub;
  const appId = Number(req.params.id);
  try {
    // A tile hidden from this user cannot become one of their favorites
    if (!(await visibleApp(req.session.user, appId))) return res.status(404).json({ error: 'Not found' });

    const { rows: fav } = await pool.query(
      'SELECT 1 FROM user_favorites WHERE user_sub = $1 AND app_id = $2', [sub, appId]
    );
    if (fav.length) {
      await pool.query('DELETE FROM user_favorites WHERE user_sub = $1 AND app_id = $2', [sub, appId]);
      res.json({ favorite: false });
    } else {
      await pool.query('INSERT INTO user_favorites (user_sub, app_id) VALUES ($1, $2)', [sub, appId]);
      res.json({ favorite: true });
    }
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
