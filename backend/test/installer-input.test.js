'use strict';

// Answers typed in the installers (install.sh and ops/install.sh). A terminal
// may send Backspace as a character the server stores instead of erasing: the
// screen looks right, but .env then holds an address the application refuses.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '../..');
const helpers = (file) => {
  const found = /^_erase=[\s\S]*?^read_typed\(\) \{[\s\S]*?^\}$/m.exec(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  assert.ok(found, `input helpers not found in ${file}`);
  return found[0];
};
const sh = (script, ...args) => spawnSync('sh', ['-c', script, 'sh', ...args], { encoding: 'utf8' });

test('both installers carry the same input helpers', () => {
  assert.strictEqual(helpers('install.sh'), helpers('ops/install.sh'));
});

test('a stored Backspace erases the character before it', () => {
  const clean = (typed) => sh(`${helpers('ops/install.sh')}\nclean_typed "$1"`, typed).stdout.replace(/\n$/, '');
  assert.strictEqual(clean('http://portaikl\b\bl/\b.demo.internal'), 'http://portail.demo.internal');
  assert.strictEqual(clean('yex\x7fs'), 'yes');
  assert.strictEqual(clean('\b\bab\b'), 'a');
  assert.strictEqual(clean('café\bè'), 'cafè');
  assert.strictEqual(clean('unchanged value'), 'unchanged value');
});

test('an arrow key is detected, normal text is not', () => {
  const control = (typed) => sh(`${helpers('ops/install.sh')}\nhas_control "$1"`, typed).status === 0;
  assert.ok(control('por\x1b[Dtal'));
  assert.ok(!control('https://portal.example.com/é'));
});

test('check-env.sh refuses an invisible character and never shows the value', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crispy-env-')), '.env');
  fs.writeFileSync(file, 'APP_BASE_URL=http://portaikl\b\bl.demo.internal\n');
  const { status, stdout } = spawnSync('sh', [path.join(ROOT, 'ops/check-env.sh'), file], { encoding: 'utf8' });
  fs.rmSync(path.dirname(file), { recursive: true });
  assert.strictEqual(status, 1);
  assert.match(stdout, /APP_BASE_URL contains invisible characters/);
  assert.ok(!stdout.includes('portaikl'));
});
