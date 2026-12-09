'use strict';

// unsafe_folder (1.14.2): the check that keeps root from running scripts that
// another account could change. install.sh is published alone and keeps its
// own copy of the function in ops/lib-perms.sh: both must stay identical.
// Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const fn = (file) => {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const start = text.indexOf('unsafe_folder() {');
  return text.slice(start, text.indexOf('\n}\n', start) + 2);
};

test('install.sh and ops/lib-perms.sh hold the same function', () => {
  assert.ok(fn('install.sh').length > 100);
  assert.equal(fn('install.sh'), fn('ops/lib-perms.sh'));
});

// Prints the unsafe folder, or "safe"
const check = (dir) => execFileSync('sh', ['-c',
  `. "${path.join(root, 'ops/lib-perms.sh')}"; unsafe_folder "$1" || echo safe`, 'sh', dir]).toString().trim();

test('folders of root are safe, a sticky /tmp too', { skip: process.platform !== 'linux' }, () => {
  assert.equal(check('/'), 'safe');
  assert.equal(check('/usr'), 'safe');
  assert.equal(check('/tmp'), 'safe');
  assert.equal(check('/usr/does-not-exist/crispy'), 'safe');   // nearest existing folder
});

test('a folder of another account is refused', { skip: process.platform !== 'linux' || process.getuid() === 0 }, () => {
  const mine = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crispy-perm-')));
  try {
    assert.equal(check(path.join(mine, 'crispy')), mine);
  } finally { fs.rmSync(mine, { recursive: true }); }
});
