'use strict';

// Processor check (1.15.3): install.sh is published alone and keeps its own
// copy of missing_cpu_features (ops/lib-cpu.sh): both must stay identical.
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
  const start = text.indexOf('missing_cpu_features() {');
  assert.ok(start >= 0, `function not found in ${file}`);
  return text.slice(start, text.indexOf('\n}\n', start) + 2);
};

test('install.sh and ops/lib-cpu.sh hold the same function', () => {
  assert.equal(fn('install.sh'), fn('ops/lib-cpu.sh'));
});

// uname is replaced: the result does not depend on the machine running the test
function missing(flags, machine = 'x86_64') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crispy-cpu-'));
  try {
    const file = path.join(dir, 'cpuinfo');
    fs.writeFileSync(file, flags === null ? 'processor\t: 0\n' : `processor\t: 0\nflags\t\t: ${flags}\n`);
    return execFileSync('sh', ['-c', `uname() { echo ${machine}; }\n${fn('ops/lib-cpu.sh')}\nmissing_cpu_features`],
      { env: { ...process.env, CPUINFO: file } }).toString();
  } finally { fs.rmSync(dir, { recursive: true }); }
}

test('a recent processor is accepted', () => {
  assert.equal(missing('fpu sse sse2 ssse3 cx16 sse4_1 sse4_2 popcnt lahf_lm avx2'), '');
});

test('the generic "kvm64" processor is refused, with the missing features', () => {
  assert.equal(missing('fpu sse sse2 cx16 lahf_lm'), 'popcnt sse4_1 sse4_2 ssse3');
});

test('ARM64 and an unreadable processor description are not refused', () => {
  assert.equal(missing('fp asimd', 'aarch64'), '');
  assert.equal(missing(null), '');
});
