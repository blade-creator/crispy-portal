'use strict';

// Audit log retention (1.14.0), without a database: the db module is replaced
// by an in-memory imitation before the code under test loads it.
// Covers: the offered durations, the size projection shown in the
// administration, and the retention route (refuses anything else, records the
// change). Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');

const fakeDb = {
  settings: { audit_retention_days: '365' },
  logged: [],
  getSetting: async (k) => fakeDb.settings[k] ?? null,
  setSetting: async (k, v) => { fakeDb.settings[k] = v; },
  pool: {
    query: async (sql) => {
      if (/INSERT INTO audit_log/.test(sql)) { fakeDb.logged.push(sql); return { rows: [] }; }
      if (/count\(\*\)/.test(sql)) {
        // Like PostgreSQL: the columns of the log need the table (1.14.0 forgot it)
        if (!/FROM audit_log/.test(sql)) throw new Error('column "ts" does not exist');
        return { rows: [{ rows: '3000', oldest: new Date(Date.now() - 60 * 86_400_000), last30: '1500', bytes: '600000', db_bytes: '9000000' }] };
      }
      return { rows: [] };
    },
  },
};
const dbPath = path.join(__dirname, '../src/db/index.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

const { isRetention, project, retentionDays, RETENTION_CHOICES } = require('../src/lib/audit-retention');

test('retention: only the offered durations', () => {
  for (const d of RETENTION_CHOICES) assert.equal(isRetention(d), true, String(d));
  for (const bad of [1, 29, 366, -1, 365.5, '365', null, undefined, 99999]) assert.equal(isRetention(bad), false, String(bad));
});

test('retention: an unexpected stored value falls back to one year', async () => {
  fakeDb.settings.audit_retention_days = 'abc';
  assert.equal(await retentionDays(), 365);
  fakeDb.settings.audit_retention_days = '0';
  assert.equal(await retentionDays(), 0);
  fakeDb.settings.audit_retention_days = '365';
});

test('projection: growth per day and size for the chosen duration', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  // 60 days of history, 1500 rows in the last 30 days → 50 rows/day, 200 bytes/row
  const p = project({ rows: 3000, bytes: 600_000, last30: 1500, oldest: '2026-10-07T00:00:00Z', days: 365, now });
  assert.equal(p.perDay, 50);
  assert.equal(p.projectedRows, 50 * 365);
  assert.equal(p.projectedBytes, 50 * 365 * 200);
  // Unlimited: the size per year is shown
  assert.equal(project({ rows: 3000, bytes: 600_000, last30: 1500, oldest: '2026-10-07T00:00:00Z', days: 0, now }).horizonDays, 365);
  // Only 10 days of history: the rate is computed over those 10 days
  assert.equal(project({ rows: 100, bytes: 20_000, last30: 100, oldest: '2026-11-26T00:00:00Z', days: 90, now }).perDay, 10);
  // Empty log
  assert.deepEqual(project({ rows: 0, bytes: 8192, last30: 0, oldest: null, days: 365, now }),
    { perDayExact: 0, bytesPerRow: 0, perDay: 0, projectedRows: 0, projectedBytes: 0, horizonDays: 365 });
});

test('route: refuses another duration, records a change', async () => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { user: { email: 'admin@example.com', isAdmin: true, local: { id: 1 } } }; next(); });
  app.use('/api/audit', require('../src/routes/audit'));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/audit`;
  const put = (body) => fetch(`${base}/retention`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    for (const bad of [{ days: 10 }, { days: '365' }, {}, { days: 365.5 }]) {
      const r = await put(bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal((await r.json()).code, 'audit_retention_invalid');
    }
    assert.equal(fakeDb.settings.audit_retention_days, '365');
    const ok = await put({ days: 730 });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(fakeDb.settings.audit_retention_days, '730');
    assert.equal(body.days, 730);
    assert.equal(body.perDay, 50);
    assert.equal(fakeDb.logged.length, 1);   // audit.retention recorded
  } finally { server.close(); }
});
