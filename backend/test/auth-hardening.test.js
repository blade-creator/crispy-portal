'use strict';

// Sign-in hardening (1.12.0), without a database: the db module is replaced by
// an in-memory imitation before the code under test loads it.
// Covers: the return path after SSO, tile visibility, the hourly check of SSO
// admin rights, the refusal of the SSO provider that is not selected, and SAML
// without APP_BASE_URL. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');

// ── Imitation of src/db ───────────────────────────────────────────────────────
const fakeDb = {
  settings: { auth_mode: 'oidc' },
  apps: new Map(),        // id → { id, name, url, groups: [] }
  favorites: new Set(),   // "sub:appId"
  getSetting: async (key) => fakeDb.settings[key] ?? null,
  getSettings: async (keys) => Object.fromEntries(keys.map((k) => [k, fakeDb.settings[k] ?? null])),
  pool: {
    query: async (sql, params) => {
      if (/FROM apps a WHERE a\.id/.test(sql)) {
        const app = fakeDb.apps.get(params[0]);
        return { rows: app ? [{ id: app.id, name: app.name, url: app.url, kind: 'link', available: !app.expired }] : [] };
      }
      if (/^SELECT 1 FROM user_favorites/.test(sql)) {
        return { rows: fakeDb.favorites.has(`${params[0]}:${params[1]}`) ? [{}] : [] };
      }
      if (/^DELETE FROM user_favorites/.test(sql)) { fakeDb.favorites.delete(`${params[0]}:${params[1]}`); return { rows: [] }; }
      if (/^INSERT INTO user_favorites/.test(sql)) { fakeDb.favorites.add(`${params[0]}:${params[1]}`); return { rows: [] }; }
      if (/FROM app_visibility WHERE app_id/.test(sql)) {
        const app = fakeDb.apps.get(params[0]);
        return { rows: (app?.groups || []).map((g) => ({ group_name: g })) };
      }
      return { rows: [] };
    },
  },
};
const dbPath = path.join(__dirname, '../src/db/index.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

const { safeReturnPath } = require('../src/lib/return-path');
const { canSee, visibleApp } = require('../src/lib/visibility');
const { checkSsoAdmin, requireAdmin, ADMIN_RECHECK_MS } = require('../src/auth/middleware');

// ── Return path ───────────────────────────────────────────────────────────────
test('return path: only a path of this portal', () => {
  assert.equal(safeReturnPath('/admin?tab=system'), '/admin?tab=system');
  assert.equal(safeReturnPath('/'), '/');
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'admin', '',
    undefined, null, ['/admin'], '/a b', '/admin\r\nSet-Cookie: x', `/${'a'.repeat(300)}`]) {
    assert.equal(safeReturnPath(bad), '/', String(bad));
  }
});

// ── Visibility ────────────────────────────────────────────────────────────────
test('visibility: groups, everyone, administrators', async () => {
  assert.equal(canSee({ groups: [] }, []), true);
  assert.equal(canSee({ groups: ['ops'] }, ['ops', 'dev']), true);
  assert.equal(canSee({ groups: ['sales'] }, ['ops']), false);
  assert.equal(canSee({ isAdmin: true, groups: [] }, ['ops']), true);
  assert.equal(canSee(undefined, ['ops']), false);

  fakeDb.apps.set(1, { id: 1, name: 'Grafana', url: 'https://grafana', groups: ['ops'] });
  fakeDb.apps.set(2, { id: 2, name: 'Wiki', url: 'https://wiki', groups: [] });
  assert.equal(await visibleApp({ groups: ['sales'] }, 1), null);
  assert.equal((await visibleApp({ groups: ['ops'] }, 1)).name, 'Grafana');
  assert.equal((await visibleApp({ groups: [] }, 2)).name, 'Wiki');
  assert.equal(await visibleApp({ groups: ['ops'] }, 99), null);
  // Past its end date: hidden from users, still there for administrators
  fakeDb.apps.set(3, { id: 3, name: 'Old', url: 'https://old', groups: [], expired: true });
  assert.equal(await visibleApp({ groups: ['ops'] }, 3), null);
  assert.equal((await visibleApp({ isAdmin: true, groups: [] }, 3)).name, 'Old');
  assert.equal(await visibleApp({ groups: ['ops'] }, Number('abc')), null);
});

// ── Hourly check of SSO admin rights ──────────────────────────────────────────
function run(middleware, req) {
  let status = 200; let body = null; let nextCalled = false;
  const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; }, send(b) { body = b; return this; } };
  middleware(req, res, () => { nextCalled = true; });
  return { status, body, nextCalled };
}

test('SSO admin: trusted for one hour after sign-in', () => {
  const fresh = { session: { user: { isAdmin: true, adminCheckedAt: Date.now() - 5 * 60_000 } }, originalUrl: '/api/settings' };
  run(checkSsoAdmin, fresh);
  assert.equal(fresh.session.user.isAdmin, true);
  assert.equal(run(requireAdmin, fresh).nextCalled, true);

  const old = { session: { user: { isAdmin: true, adminCheckedAt: Date.now() - ADMIN_RECHECK_MS - 1000 } }, originalUrl: '/api/settings' };
  run(checkSsoAdmin, old);
  assert.equal(old.session.user.isAdmin, false);
  assert.equal(old.session.user.adminRecheck, true);
  const refused = run(requireAdmin, old);
  assert.equal(refused.nextCalled, false);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'admin_recheck');
});

test('SSO admin: sessions from before 1.12.0 are checked at once', () => {
  const req = { session: { user: { isAdmin: true } }, originalUrl: '/api/apps' };
  run(checkSsoAdmin, req);
  assert.equal(req.session.user.isAdmin, false);
  assert.equal(req.session.user.adminRecheck, true);
});

test('local administrators and plain users are not affected', () => {
  const local = { session: { user: { isAdmin: true, local: { id: 1, version: 1 } } } };
  run(checkSsoAdmin, local);
  assert.equal(local.session.user.isAdmin, true);
  assert.equal(local.session.user.adminRecheck, undefined);

  const user = { session: { user: { isAdmin: false } }, originalUrl: '/api/settings' };
  run(checkSsoAdmin, user);
  assert.equal(user.session.user.adminRecheck, undefined);
  assert.equal(run(requireAdmin, user).body.code, undefined);
});

// ── Routes: provider not selected, SAML without APP_BASE_URL ──────────────────
async function withServer(fn) {
  const express = require('express');
  const app = express();
  app.use((req, _res, next) => { req.session = { save: (cb) => cb && cb() }; next(); });
  app.use('/auth', require('../src/routes/auth'));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

test('only the selected SSO provider answers', async () => {
  delete process.env.APP_BASE_URL;
  await withServer(async (base) => {
    fakeDb.settings.auth_mode = 'oidc';
    for (const [method, url] of [['GET', '/auth/saml/login'], ['POST', '/auth/saml/callback']]) {
      const res = await fetch(base + url, { method, redirect: 'manual' });
      assert.equal(res.status, 404, url);
      assert.equal((await res.json()).code, 'auth_mode_disabled');
    }
    fakeDb.settings.auth_mode = 'saml';
    for (const url of ['/auth/oidc/login', '/auth/oidc/callback']) {
      const res = await fetch(base + url, { redirect: 'manual' });
      assert.equal(res.status, 404, url);
    }
    // The dispatcher sends to the selected provider and keeps a safe "next" only
    let res = await fetch(`${base}/auth/sso/login?next=${encodeURIComponent('/admin?tab=auth')}`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), `/auth/saml/login?next=${encodeURIComponent('/admin?tab=auth')}`);
    res = await fetch(`${base}/auth/sso/login?next=${encodeURIComponent('//evil.example')}`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), '/auth/saml/login?next=%2F');
  });
});

test('SAML refuses to work without APP_BASE_URL (no address from the Host header)', async () => {
  delete process.env.APP_BASE_URL;
  fakeDb.settings.auth_mode = 'saml';
  fakeDb.settings.saml_entrypoint = 'https://idp.example/sso';
  fakeDb.settings.saml_cert = '';
  fakeDb.settings.saml_want_assertions_signed = '0';
  await withServer(async (base) => {
    for (const url of ['/auth/saml/login', '/auth/saml/metadata']) {
      const res = await fetch(base + url, { redirect: 'manual', headers: { Host: 'evil.example' } });
      assert.equal(res.status, 503, url);
      assert.equal((await res.json()).code, 'saml_base_url');
    }
    process.env.APP_BASE_URL = 'https://portal.example/';
    const res = await fetch(`${base}/auth/saml/metadata`, { headers: { Host: 'evil.example' } });
    const xml = await res.text();
    assert.match(xml, /https:\/\/portal\.example\/auth\/saml\/callback/);
    assert.doesNotMatch(xml, /evil\.example/);
  });
  delete process.env.APP_BASE_URL;
});

test('favorites: a hidden tile cannot be added, but an old favorite can be removed', async () => {
  const express = require('express');
  const app = express();
  let user = { sub: 'u1', groups: ['sales'] };
  app.use((req, _res, next) => { req.session = { user }; next(); });
  app.use('/api/favorites', require('../src/routes/favorites'));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/favorites`;
  try {
    fakeDb.apps.set(1, { id: 1, name: 'Grafana', url: 'https://grafana', groups: ['ops'] });
    let res = await fetch(`${base}/1`, { method: 'POST' });
    assert.equal(res.status, 404);
    assert.equal(fakeDb.favorites.has('u1:1'), false);

    user = { sub: 'u1', groups: ['ops'] };
    res = await fetch(`${base}/1`, { method: 'POST' });
    assert.deepEqual(await res.json(), { favorite: true });

    user = { sub: 'u1', groups: ['sales'] };   // removed from the group since
    res = await fetch(`${base}/1`, { method: 'POST' });
    assert.deepEqual(await res.json(), { favorite: false });
    assert.equal(fakeDb.favorites.has('u1:1'), false);
  } finally { server.close(); }
});
