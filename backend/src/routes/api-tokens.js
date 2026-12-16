'use strict';

// Administration of the public API (API screen): the on/off switch and the
// tokens. Uses the administrator's session like the rest of the interface;
// the API itself is routes/api-v1.js.

const express = require('express');
const { z } = require('zod');
const tokens = require('../lib/api-tokens');
const { requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError, UserError } = require('../lib/errors');

const router = express.Router();
router.use(requireAdmin);

const NewToken = z.object({
  name: z.string().trim().min(1, 'Give the token a name').max(80),
  scope: z.enum(['read', 'write']),
  days: z.number().int(),
  allowedIps: z.string().max(2000).optional().default(''),
}).strict();

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
    serverError(res, err);
  }
};

router.get('/', handle(async (req, res) => {
  res.json({
    enabled: await tokens.isEnabled(),
    tokens: await tokens.list(),
    lifetimes: tokens.EXPIRY_DAYS,
    limits: { tokens: tokens.MAX_TOKENS, addresses: tokens.MAX_ADDRESSES },
  });
}));

router.put('/enabled', handle(async (req, res) => {
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
  if (!parsed.success) throw new UserError('Invalid request');
  await tokens.setEnabled(parsed.data.enabled);
  void log(req.session.user, parsed.data.enabled ? 'api.enable' : 'api.disable', {});
  res.json({ enabled: parsed.data.enabled });
}));

// The answer carries the token itself: the only time it is ever shown
router.post('/', handle(async (req, res) => {
  const parsed = NewToken.safeParse(req.body);
  if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
  const user = req.session.user;
  const created = await tokens.create(parsed.data, user.email || user.sub || null);
  void log(user, 'api_token.create', {
    name: created.name, prefix: created.prefix, scope: created.scope,
    expires: created.expires_at, addresses: created.allowed_ips,
  });
  res.status(201).json(created);
}));

// Deleting revokes the token at once
router.delete('/:id', handle(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new UserError('Not found', 404);
  const { name, prefix } = await tokens.remove(id);
  void log(req.session.user, 'api_token.delete', { name, prefix });
  res.status(204).end();
}));

module.exports = router;
