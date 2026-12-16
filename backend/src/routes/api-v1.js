'use strict';

// Public API, version 1: applications and categories for scripts and external
// tools. Documented in docs/api.md and docs/openapi.yaml: keep both in step
// with this file.
//
// Unlike the rest of /api (used by the interface), it knows no session cookie:
// only "Authorization: Bearer <token>". A page from another site cannot make a
// browser send that header, which is why the X-Requested-With check of the
// interface does not apply here (server.js mounts this router before it).
//
// Order of the checks, for every request:
//   1. the API is switched on (administration, API screen), otherwise 404 as
//      for an address that does not exist;
//   2. the token is valid, not expired, and accepted from this address;
//   3. at most REQUESTS_PER_MINUTE requests per token;
//   4. a "read" token may only read (GET).
// Every change is written to the audit log under the name of the token.

const express = require('express');
const tokens = require('../lib/api-tokens');
const catalog = require('../lib/catalog');
const { connectionAddress } = require('../lib/client-address');
const { limit } = require('../lib/rate-limit-pg-store');
const { log } = require('../lib/audit');
const { UserError } = require('../lib/errors');
const { logoUpload, saveUpload } = require('../lib/upload');

const REQUESTS_PER_MINUTE = 120;
const router = express.Router();

const notFound = (res) => res.status(404).json({ error: 'Not found', code: 'not_found' });

// Wraps a handler: UserError → its status, anything else → 500 without detail
const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    next(err);
  }
};

// 1 and 2 — switched on, then the token
router.use(async (req, res, next) => {
  try {
    if (!(await tokens.isEnabled())) return notFound(res);
    const result = await tokens.authenticate(req.get('authorization'), connectionAddress(req));
    if (result.error) {
      if (result.status === 401) res.set('WWW-Authenticate', 'Bearer');
      return res.status(result.status).json({ error: result.error, code: result.code });
    }
    req.apiToken = result.token;
    next();
  } catch (err) {
    next(err);
  }
});

// 3 — rate, per token
router.use(limit('api-token:', 60_000, REQUESTS_PER_MINUTE, 'Too many requests for this token, please wait.', {
  keyGenerator: (req) => `token:${req.apiToken.id}`,
}));

// 4 — scope
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.apiToken.scope === 'write') return next();
  res.status(403).json({ error: 'This token can only read', code: 'read_only_token' });
});

router.use(express.json({ limit: '100kb' }));

// Who is acting, for the audit log
const actor = (req) => ({ email: `api:${req.apiToken.prefix}`, name: `API token "${req.apiToken.name}"` });
const audit = (req, action, detail) => void log(actor(req), action, { ...detail, via: 'api' });

// Path ids: a positive integer, otherwise the object does not exist
function idOf(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw new UserError('Not found', 404, 'not_found');
  return id;
}

// ── Token ────────────────────────────────────────────────────────────────────

// GET /api/v1/token — the token in use (to test a token from a script)
router.get('/token', (req, res) => {
  const { name, prefix, scope, expires_at } = req.apiToken;
  res.json({ name, prefix, scope, expires_at });
});

// ── Applications ─────────────────────────────────────────────────────────────

router.get('/apps', handle(async (req, res) => {
  const raw = req.query.category_id;
  let categoryId;
  if (raw === 'none') categoryId = null;
  else if (raw !== undefined) {
    categoryId = Number(raw);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      throw new UserError('category_id: a category id, or "none"', 400, 'invalid_query');
    }
  }
  res.json(await catalog.listApps({ categoryId }));
}));

router.get('/apps/:id', handle(async (req, res) => {
  res.json(await catalog.getApp(idOf(req)));
}));

router.post('/apps', handle(async (req, res) => {
  const app = await catalog.createApp(req.body);
  audit(req, 'app.create', { appId: app.id, name: app.name });
  res.status(201).location(`/api/v1/apps/${app.id}`).json(app);
}));

const updateApp = (replace) => handle(async (req, res) => {
  const app = await catalog.updateApp(idOf(req), req.body, { replace });
  audit(req, 'app.update', { appId: app.id, name: app.name });
  res.json(app);
});
router.put('/apps/:id', updateApp(true));
router.patch('/apps/:id', updateApp(false));

router.delete('/apps/:id', handle(async (req, res) => {
  const id = idOf(req);
  const { name } = await catalog.deleteApp(id);
  audit(req, 'app.delete', { appId: id, name });
  res.status(204).end();
}));

// PUT /api/v1/apps/{id}/logo — multipart/form-data, file in the "logo" field
// (PNG, JPEG, SVG, WebP or GIF, 5 MB at most)
router.put('/apps/:id/logo', logoUpload.single('logo'), handle(async (req, res) => {
  const id = idOf(req);
  await catalog.getApp(id);
  if (!req.file) throw new UserError('Send the image in a multipart/form-data field named "logo"', 400, 'invalid_body');
  const app = await catalog.setLogo(id, await saveUpload(req.file.buffer, req.file.mimetype));
  audit(req, 'app.update', { appId: id, name: app.name, logo: true });
  res.json(app);
}));

router.delete('/apps/:id/logo', handle(async (req, res) => {
  const app = await catalog.setLogo(idOf(req), '');
  audit(req, 'app.update', { appId: app.id, name: app.name, logo: false });
  res.json(app);
}));

// ── Categories ───────────────────────────────────────────────────────────────

router.get('/categories', handle(async (req, res) => {
  res.json(await catalog.listCategories());
}));

router.get('/categories/:id', handle(async (req, res) => {
  res.json(await catalog.getCategory(idOf(req)));
}));

router.post('/categories', handle(async (req, res) => {
  const category = await catalog.createCategory(req.body);
  audit(req, 'category.create', { id: category.id, name: category.name });
  res.status(201).location(`/api/v1/categories/${category.id}`).json(category);
}));

const updateCategory = (replace) => handle(async (req, res) => {
  const category = await catalog.updateCategory(idOf(req), req.body, { replace });
  audit(req, 'category.update', { id: category.id, name: category.name });
  res.json(category);
});
router.put('/categories/:id', updateCategory(true));
router.patch('/categories/:id', updateCategory(false));

router.delete('/categories/:id', handle(async (req, res) => {
  const id = idOf(req);
  const { name } = await catalog.deleteCategory(id);
  audit(req, 'category.delete', { id, name });
  res.status(204).end();
}));

// Any other address under /api/v1
router.use((req, res) => notFound(res));

// Errors: what the caller can fix gets a clear answer, the rest stays in the logs
router.use((err, req, res, _next) => {
  if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The body is not valid JSON', code: 'invalid_json' });
  if (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Too large', code: 'too_large' });
  }
  if (err.name === 'MulterError' || /^File type not allowed/.test(err.message)) {
    return res.status(400).json({ error: err.message, code: 'invalid_file' });
  }
  console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'api_error', error: err.message, path: req.path }));
  res.status(500).json({ error: 'Internal error' });
});

module.exports = router;
