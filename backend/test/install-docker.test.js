'use strict';

// Docker installation by install.sh: the script is downloaded completely, then
// run. curl is replaced: nothing is downloaded or installed by this test.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const text = fs.readFileSync(path.join(__dirname, '../../install.sh'), 'utf8');
const start = text.indexOf('install_docker() {');
assert.ok(start >= 0, 'install_docker not found in install.sh');
const fn = text.slice(start, text.indexOf('\n}\n', start) + 2);

// The whole script goes through the standard input, as with "curl … | sudo sh"
function run(downloaded, curlStatus) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crispy-docker-'));
  try {
    fs.writeFileSync(path.join(dir, 'published'), downloaded);
    const input = `
err() { echo "ERR $1"; }
die() { echo "DIE $1"; exit 1; }
curl() { while [ "$1" != "-o" ]; do shift; done; cat "${dir}/published" > "$2"; return ${curlStatus}; }
CLEANUP=""
${fn}
install_docker; echo "status $?"
rm -rf $CLEANUP
echo "end of install.sh"
`;
    return spawnSync('sh', [], { input, encoding: 'utf8', env: { ...process.env, TMPDIR: dir } }).stdout;
  } finally { fs.rmSync(dir, { recursive: true }); }
}

test('the downloaded script runs, and cannot read the rest of install.sh', () => {
  const out = run('echo "docker script"\ncat\n', 0);
  assert.equal(out, 'docker script\nstatus 0\nend of install.sh\n');
});

test('an interrupted download runs nothing', () => {
  const out = run('echo "half of the script"\n', 18);
  assert.doesNotMatch(out, /^half/m);
  assert.match(out, /^ERR .*nothing was run\nstatus 1$/m);
});

test('a failure of the script is reported', () => {
  assert.match(run('exit 7\n', 0), /^status 7$/m);
});
