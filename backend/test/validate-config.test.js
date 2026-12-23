'use strict';

// Startup check of .env: it says which variable is wrong, never its value.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const FILE = path.join(__dirname, '../src/lib/validate-config.js');
const GOOD = { NODE_ENV: 'production', SESSION_SECRET: 'a1'.repeat(32), APP_SECRET_KEY: 'b2'.repeat(32), APP_BASE_URL: 'https://portal.example.com' };

// In a child process: validateConfig() ends the process on an error
const run = (env) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(FILE)}).validateConfig()`], { env: { ...GOOD, ...env }, encoding: 'utf8' });
  return { status, output: stdout + stderr };
};

test('a valid configuration starts', () => {
  assert.strictEqual(run({}).status, 0);
});

test('each error names the variable and never shows its value', () => {
  const wrong = {
    SESSION_SECRET: 'leakedsession',
    APP_SECRET_KEY: 'leakedkey',
    ADMIN_BOOTSTRAP_EMAIL: 'leakedadmin',
    APP_BASE_URL: 'leakedurl',
    TRUSTED_PROXIES: '10.0.0.1, leakedproxy',
    DATABASE_URL: 'leakeddatabase',
  };
  for (const [name, value] of Object.entries(wrong)) {
    const { status, output } = run({ [name]: value });
    assert.strictEqual(status, 1, name);
    assert.match(output, new RegExp(name));
    assert.ok(!output.includes('leaked'), `${name}: value printed`);
  }
});

test('an address over HTTP is a warning, without the address', () => {
  const { status, output } = run({ APP_BASE_URL: 'http://portal.example.com' });
  assert.strictEqual(status, 0);
  assert.match(output, /APP_BASE_URL uses HTTP/);
  assert.ok(!output.includes('portal.example.com'));
});

test('an invisible character is reported', () => {
  assert.match(run({ APP_BASE_URL: 'http://portak\bl' }).output, /APP_BASE_URL .*invisible characters/);
  assert.doesNotMatch(run({ APP_BASE_URL: 'portal' }).output, /invisible characters/);
});
