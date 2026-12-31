// Certificate request (CSR) for an internal authority: part of https.js, which
// signs in and gives the function below what it needs. A two-level authority
// is made with openssl, and answers in the formats of Windows AD CS.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// secure(method, url, body): a signed-in administrator; expect(response, status,
// label); form(fields): a FormData; served(): fingerprint of the certificate
// HAProxy presents, or null where there is no HAProxy
module.exports = async function csr({ secure, expect, form, served }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csr-e2e-'));
  const openssl = (...args) => execFileSync('/usr/bin/openssl', args, { cwd: dir, stdio: 'pipe' });
  const read = (file) => fs.readFileSync(path.join(dir, file));
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'root.key', '-out', 'root.crt', '-days', '900', '-subj', '/CN=Company root');
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'sub.key', '-out', 'sub.csr', '-subj', '/CN=Company issuing authority');
  fs.writeFileSync(path.join(dir, 'ca.ext'), 'basicConstraints=critical,CA:TRUE');
  openssl('x509', '-req', '-in', 'sub.csr', '-CA', 'root.crt', '-CAkey', 'root.key', '-CAcreateserial', '-out', 'sub.crt', '-days', '800', '-extfile', 'ca.ext');
  // The authority: signs the request, for so many days, with or without its names
  const sign = (request, days, names = 'copyall') => {
    fs.writeFileSync(path.join(dir, 'in.csr'), request);
    openssl('x509', '-req', '-in', 'in.csr', '-CA', 'sub.crt', '-CAkey', 'sub.key', '-CAcreateserial', '-out', 'out.crt', '-days', String(days), '-copy_extensions', names);
    openssl('x509', '-in', 'out.crt', '-outform', 'DER', '-out', 'out.cer');
    openssl('crl2pkcs7', '-nocrl', '-certfile', 'root.crt', '-certfile', 'sub.crt', '-certfile', 'out.crt', '-outform', 'DER', '-out', 'out.p7b');
    return new X509Certificate(read('out.crt')).fingerprint256;
  };
  const status = async () => (await secure('GET', '/api/tls')).data;
  const code = async (response, httpStatus, wanted, label) => assert.equal(expect(await response, httpStatus, label).data.code, wanted);

  await code(secure('POST', '/api/tls/csr', { names: ['x,DNS:other.example'] }), 400, 'csr_names', 'CSR: name that would add another one refused');
  await code(secure('POST', '/api/tls/csr/cert', form({ cert: read('root.crt') })), 409, 'csr_none', 'CSR: no answer without a request');
  const names = ['portal.company.local', 'portal', '192.0.2.40'];
  const subject = { organization: 'Company / R&D', country: 'fr' };
  const created = expect(await secure('POST', '/api/tls/csr', { names, subject, keyType: 'rsa2048' }), 201, 'CSR: request created').data;
  const before = await status();
  assert.equal(before.request.csr, created.csr);
  assert.ok(!JSON.stringify(before).includes('PRIVATE KEY') && !('key' in before.request), 'the key is not shown');
  const inUse = await served();

  await code(secure('POST', '/api/tls/csr/cert', form({ cert: read('sub.crt') })), 400, 'csr_mismatch', 'CSR: certificate of the authority itself refused');
  let expected = sign(created.csr, 300);
  assert.equal(await served(), inUse, 'the certificate in use is not touched');
  assert.deepEqual(expect(await secure('POST', '/api/tls/csr/cert', form({ cert: read('out.p7b') })), 200, 'CSR: PKCS#7 answer installed').data, { missing: [] });
  let now = await status();
  assert.deepEqual([now.certificate.source, now.certificate.names, now.certificate.issuer, now.request, now.expiry],
    ['uploaded', ['portal.company.local', 'portal', '192.0.2.40'], 'Company issuing authority', null, null]);
  if (inUse) assert.equal(await served(), expected, 'HAProxy serves it');

  // Renewal: same names, new key; the authority forgets the names this time
  const renewed = expect(await secure('POST', '/api/tls/csr/renew'), 201, 'CSR: renewal prepared').data;
  assert.deepEqual([renewed.names, renewed.subject], [names, { organization: 'Company / R&D', country: 'FR' }]);
  assert.notEqual(renewed.csr, created.csr);
  await code(secure('POST', '/api/tls/csr/cert', form({ cert: read('out.cer') })), 400, 'csr_mismatch', 'CSR: answer to the former request refused');
  expected = sign(renewed.csr, 60, 'none');
  assert.deepEqual(expect(await secure('POST', '/api/tls/csr/cert', form({ cert: read('out.cer'), chain: read('sub.crt') })), 200,
    'CSR: DER answer with its intermediate certificate').data, { missing: names });
  if (inUse) assert.equal(await served(), expected, 'HAProxy serves the renewed certificate');

  // A certificate of 29 days: the reminders start at 14 days, not at once
  const last = expect(await secure('POST', '/api/tls/csr', { names, keyType: 'ec256' }), 201, 'CSR: elliptic curve key').data;
  sign(last.csr, 29);
  assert.equal(expect(await secure('GET', '/api/tls/expiry'), 200, 'expiry').data, null);
  expect(await secure('POST', '/api/tls/csr/cert', form({ cert: read('out.crt') })), 200, 'CSR: PEM answer installed');
  assert.equal((await status()).expiry, null, 'a short certificate is not announced at once');
  expect(await secure('POST', '/api/tls/csr', { names }), 201, 'CSR: new request');
  expect(await secure('DELETE', '/api/tls/csr'), 204, 'CSR: request cancelled');
  assert.equal((await status()).request, null);
  fs.rmSync(dir, { recursive: true, force: true });
};
