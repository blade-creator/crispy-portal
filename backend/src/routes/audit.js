'use strict';

const express = require('express');
const { requireAdmin } = require('../auth/middleware');
const { getRecent } = require('../lib/audit');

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

module.exports = router;
