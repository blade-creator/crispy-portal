'use strict';

// Limits of the administrators' sessions (lib/admin-session.js), without a
// database: which sessions they apply to, and which values are accepted. The
// passing of time is tested against PostgreSQL by .github/tests/session.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const queries = [];
const dbPath = path.join(__dirname, '../src/db/index.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  getSetting: async () => null,
  pool: { query: async (sql, params) => { queries.push({ sql, params }); return { rows: [{ started: '1767100000.5', idle_left: '1799.9', max_left: '7200' }] }; } },
} };
const { checkAdminSession, carriedStart, idleMinutes, isAdminSession, keepStart } = require('../src/lib/admin-session');

test('minutes without activity: a value that cannot be used gives 30', () => {
  assert.deepEqual(['5', '45', '240'].map(idleMinutes), [5, 45, 240]);
  for (const bad of [null, undefined, '', '0', '4', '241', '99999', '-10', '10.5', 'never', ' 45']) {
    assert.equal(idleMinutes(bad), 30, String(bad));
  }
});

test('concerned: administrators, also when their right waits to be confirmed', () => {
  assert.equal(isAdminSession({ isAdmin: true }), true);
  assert.equal(isAdminSession({ isAdmin: false, adminRecheck: true }), true);
  assert.equal(isAdminSession({ local: { id: 1 } }), true);
  assert.equal(isAdminSession({ isAdmin: false }), false);
  assert.equal(isAdminSession(undefined), false);
});

test('an automatic request only reads; plain users are not looked up', async () => {
  const request = (user, background) => ({ sessionID: 's', session: { user }, get: () => background });
  const run = async (req) => { queries.length = 0; let passed = false; await checkAdminSession(req, {}, () => { passed = true; }); assert.ok(passed); return queries.map((q) => q.sql.split(' ')[0]); };
  const admin = request({ isAdmin: true });
  assert.deepEqual(await run(admin), ['UPDATE']);
  assert.deepEqual([admin.adminSession.idleLeft, carriedStart(admin)], [1799, 1767100000]);
  assert.deepEqual(await run(request({ isAdmin: true }, '1')), ['SELECT']);
  const plain = request({ isAdmin: false });
  assert.deepEqual(await run(plain), []);
  assert.equal(carriedStart(plain), null);
});

test('start carried over a sign-in: only a whole number of seconds', async () => {
  queries.length = 0;
  for (const bad of [null, undefined, NaN, 'now()', 1.5]) await keepStart('s', bad);
  assert.equal(queries.length, 0);
  await keepStart('s', 1767100000);
  assert.equal(queries.length, 1);
});
