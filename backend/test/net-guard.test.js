'use strict';

// Outbound requests chosen by an administrator (1.14.5): fetchPinned, used to
// read SAML metadata from its address. Covers: loopback, "localhost", cloud
// metadata and other schemes are refused; a redirect is not followed; an
// answer over the size limit is refused. The test server listens on the
// machine's network address (loopback is refused by design).
// Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const { fetchPinned } = require('../src/lib/net-guard');

const lanAddress = Object.values(os.networkInterfaces()).flat()
  .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;

for (const [name, url] of [
  ['loopback', 'http://127.0.0.1/'],
  ['localhost', 'http://localhost/'],
  ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
  ['IPv4-mapped loopback', 'http://[::ffff:127.0.0.1]/'],
]) {
  test(`refused: ${name}`, async () => {
    await assert.rejects(fetchPinned(url), /not allowed/);
  });
}

test('refused: another scheme than http(s)', async () => {
  await assert.rejects(fetchPinned('ftp://example.com/'), /http:\/\/ or https:\/\//);
});

test('reads, does not follow redirects, limits the size', { skip: !lanAddress && 'no network address' }, async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://127.0.0.1/' }); res.end(); return; }
    if (req.url === '/big') { res.end('x'.repeat(5000)); return; }
    res.end(`host=${req.headers.host}`);
  });
  await new Promise((resolve) => server.listen(0, lanAddress, resolve));
  const base = `http://${lanAddress}:${server.address().port}`;
  try {
    const ok = await fetchPinned(`${base}/metadata`);
    assert.equal(ok.status, 200);
    assert.equal(ok.text, `host=${lanAddress}:${server.address().port}`);
    const redirect = await fetchPinned(`${base}/redirect`);
    assert.equal(redirect.status, 302);
    await assert.rejects(fetchPinned(`${base}/big`, { maxBytes: 1000 }), /too large/);
  } finally {
    server.close();
  }
});
