'use strict';

// The API refuses any change (POST, PUT, DELETE…) under /api without the
// X-Requested-With: crispy-portal header (server.js, protection against
// cross-site requests). The frontend's request() adds it; a direct fetch() must
// add it itself. From 1.4.0 to 1.13.2 the record of an opened tile was a direct
// fetch() without it: refused, nothing was written in the audit log.
// This test reads the frontend sources and checks every direct fetch() that
// changes something under /api. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../../frontend/src');

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.(jsx?|tsx?)$/.test(e.name) ? [p] : [];
  });
}

// Text of each fetch( … ) call, up to its closing parenthesis
function fetchCalls(code) {
  const calls = [];
  let i = code.indexOf('fetch(');
  while (i !== -1) {
    let depth = 0; let j = i + 5;
    for (; j < code.length; j++) {
      if (code[j] === '(') depth++;
      else if (code[j] === ')' && --depth === 0) break;
    }
    calls.push(code.slice(i, j + 1));
    i = code.indexOf('fetch(', j);
  }
  return calls;
}

test('every direct change under /api sends X-Requested-With', () => {
  const missing = [];
  let checked = 0;
  for (const file of sources(SRC)) {
    for (const call of fetchCalls(fs.readFileSync(file, 'utf8'))) {
      const changes = /method:\s*['"`](POST|PUT|PATCH|DELETE)/.test(call);
      // request() builds its URL from a variable: it adds the header itself
      if (!changes || !/['"`]\/api\//.test(call)) continue;
      checked++;
      if (!/X-Requested-With['"]?\s*:\s*['"]crispy-portal/.test(call)) {
        missing.push(`${path.relative(SRC, file)}: ${call.split('\n')[0]}`);
      }
    }
  }
  assert.ok(checked > 0, 'no direct fetch() changing /api found: the test reads the wrong folder');
  assert.deepEqual(missing, []);
});
