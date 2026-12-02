'use strict';

// Management of the local administrator accounts and of the anti brute force

const express = require('express');
const { z } = require('zod');
const admins = require('../lib/local-admins');
const { MIN_LENGTH, MAX_LENGTH } = require('../lib/password');
const { requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError } = require('../lib/errors');

const router = express.Router();
router.use(requireAdmin);

const password = z.string().min(MIN_LENGTH, `The password needs at least ${MIN_LENGTH} characters`).max(MAX_LENGTH);
const NewAdmin = z.object({
  email: z.string().trim().email('Invalid email address').max(200),
  name: z.string().trim().max(100).optional().default(''),
  password,
});
const range = ([min, max]) => z.number().int().min(min).max(max);
const Policy = z.object({
  enabled: z.boolean(),
  maxAttempts: range(admins.POLICY_LIMITS.maxAttempts),
  lockMinutes: range(admins.POLICY_LIMITS.lockMinutes),
});

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new admins.UserError(result.error.issues[0].message);
  return result.data;
}

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof admins.UserError) return res.status(err.status).json({ error: err.message, code: err.code });
    serverError(res, err);
  }
};

// Action on one account, recorded in the audit log
const onAccount = (action, fn) => handle(async (req, res) => {
  const id = parse(z.coerce.number().int().positive(), req.params.id);
  const { email } = await fn(id, req);
  void log(req.session.user, action, { account: email });
  res.status(204).end();
});

router.get('/', handle(async (req, res) => {
  res.json({ admins: await admins.list(), policy: await admins.getPolicy(), limits: admins.POLICY_LIMITS });
}));

router.post('/', handle(async (req, res) => {
  const account = await admins.create(parse(NewAdmin, req.body));
  void log(req.session.user, 'admin.local.create', { account: account.email });
  res.status(201).json(account);
}));

router.put('/policy', handle(async (req, res) => {
  const policy = parse(Policy, req.body);
  await admins.setPolicy(policy);
  void log(req.session.user, 'admin.local.policy', policy);
  res.status(204).end();
}));

router.delete('/:id', onAccount('admin.local.delete', (id) => admins.remove(id)));
router.post('/:id/reset-otp', onAccount('admin.local.reset_otp', (id) => admins.resetOtp(id)));
router.post('/:id/unlock', onAccount('admin.local.unlock', (id) => admins.unlock(id)));
router.post('/:id/reset-password', onAccount('admin.local.reset_password',
  (id, req) => admins.resetPassword(id, parse(password, req.body?.password))));

module.exports = router;
