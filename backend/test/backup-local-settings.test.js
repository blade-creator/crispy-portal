'use strict';

// Configuration export and import (1.14.2), without a database: the db module
// and the admin guard are replaced by imitations before the route loads them.
// Covers: the last backup and scan of an installation never leave it in an
// export, and an import (even of an older export that carries them) never
// overwrites them. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');

process.env.APP_SECRET_KEY = process.env.APP_SECRET_KEY || 'k'.repeat(64);

const LOCAL = ['last_backup_at', 'last_backup_node', 'last_backup_file', 'last_scan_at', 'last_scan_result'];
const written = [];   // [key, value] of the settings an import writes
const fakeDb = {
  getSetting: async () => null,
  setSetting: async () => {},
  pool: {
    query: async (sql) => {
      if (/FROM settings/.test(sql)) {
        return { rows: [
          { key: 'site_title', value: 'Portal' },
          ...LOCAL.map((key) => ({ key, value: 'this installation' })),
        ] };
      }
      return { rows: [] };
    },
  },
  withTransaction: async (fn) => fn({
    query: async (sql, params) => {
      if (/INSERT INTO settings/.test(sql)) written.push(params);
      return { rows: [{ id: 1 }] };
    },
  }),
};
const dbPath = path.join(__dirname, '../src/db/index.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const guardPath = path.join(__dirname, '../src/auth/middleware.js');
const pass = (req, res, next) => next();
require.cache[guardPath] = { id: guardPath, filename: guardPath, loaded: true, exports: { requireAdmin: pass, requireAuth: pass } };

const express = require('express');
const { encrypt, decrypt } = require('../src/lib/crypto');
const router = require('../src/routes/backup');

function serve() {
  const app = express();
  app.use((req, res, next) => { req.session = { user: { email: 'admin@example.com' } }; next(); });
  app.use('/api/backup', router);
  return new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
}

function call(server, method, url, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, method, path: url,
      headers: body ? { 'Content-Type': 'text/plain' } : {} }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('export: the last backup and scan stay out of the file', async () => {
  const server = await serve();
  try {
    const res = await call(server, 'GET', '/api/backup/export');
    assert.equal(res.status, 200);
    const { settings } = JSON.parse(decrypt(res.body));
    assert.equal(settings.site_title, 'Portal');
    for (const key of LOCAL) assert.equal(key in settings, false, key);
  } finally { server.close(); }
});

test('import: an older export that carries them does not overwrite them', async () => {
  const server = await serve();
  try {
    written.length = 0;
    const settings = { site_title: 'Imported' };
    for (const key of LOCAL) settings[key] = 'other installation';
    const file = encrypt(JSON.stringify({ version: 2, apps: [], settings }));
    const res = await call(server, 'POST', '/api/backup/import', file);
    assert.equal(res.status, 200, res.body);
    const keys = written.map(([k]) => k);
    assert.ok(keys.includes('site_title'));
    for (const key of LOCAL) assert.equal(keys.includes(key), false, key);
  } finally { server.close(); }
});
