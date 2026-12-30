'use strict';

// Certificate requests for an internal authority (lib/certificates.js,
// lib/csr.js) and the reminders before the end of a certificate
// (lib/certificate-expiry.js). A small authority is made with openssl; the
// database is replaced by a fake. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.APP_SECRET_KEY = process.env.APP_SECRET_KEY || 'k'.repeat(64);
const certificates = require('../src/lib/certificates');
const csr = require('../src/lib/csr');
const { expiryOf } = require('../src/lib/certificate-expiry');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csr-test-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
const read = (file) => fs.readFileSync(path.join(dir, file));

// Root authority → issuing authority, as in a company
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'root.key', '-out', 'root.crt', '-days', '900', '-subj', '/CN=Root');
openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'sub.key', '-out', 'sub.csr', '-subj', '/CN=Issuing');
fs.writeFileSync(path.join(dir, 'ca.ext'), 'basicConstraints=critical,CA:TRUE');
openssl('x509', '-req', '-in', 'sub.csr', '-CA', 'root.crt', '-CAkey', 'root.key', '-CAcreateserial', '-out', 'sub.crt', '-days', '800', '-extfile', 'ca.ext');

const sign = (request, { days = 300, copy = 'copyall' } = {}) => {
  fs.writeFileSync(path.join(dir, 'in.csr'), request);
  openssl('x509', '-req', '-in', 'in.csr', '-CA', 'sub.crt', '-CAkey', 'sub.key', '-CAcreateserial', '-out', 'out.crt', '-days', String(days), '-copy_extensions', copy);
};
const NAMES = ['portal.corp.local', 'portal', '10.20.30.40', '*.apps.lan'];
const SUBJECT = { organization: 'Dupont / Fils + Cie = "Été", \\SARL', unit: 'IT', city: 'Bordeaux', state: 'Gironde', country: 'FR' };

test('request: names, addresses and subject as typed, signed by its own key', async () => {
  const { key, csr: request } = await certificates.generateRequest({ names: NAMES, subject: SUBJECT, keyType: 'rsa2048' });
  assert.match(request, /^-----BEGIN CERTIFICATE REQUEST-----/);
  assert.match(key, /BEGIN PRIVATE KEY/);
  assert.equal(request.includes('PRIVATE'), false);
  sign(request);
  const leaf = new X509Certificate(read('out.crt'));
  assert.equal(leaf.subjectAltName, 'DNS:portal.corp.local, DNS:portal, IP Address:10.20.30.40, DNS:*.apps.lan');
  const text = openssl('x509', '-in', 'out.crt', '-noout', '-text', '-nameopt', 'utf8,sep_multiline,sname');
  assert.ok(text.includes(`O=${SUBJECT.organization}`), text.slice(0, 900));
  assert.match(text, /CN=portal\.corp\.local/);
  assert.match(text, /TLS Web Server Authentication/);
});

test('answer: PEM, DER and PKCS#7, put in order; another certificate is refused', async () => {
  const { key, csr: request } = await certificates.generateRequest({ names: NAMES, subject: {}, keyType: 'ec256' });
  sign(request);
  openssl('x509', '-in', 'out.crt', '-outform', 'DER', '-out', 'out.cer');
  openssl('crl2pkcs7', '-nocrl', '-certfile', 'root.crt', '-certfile', 'sub.crt', '-certfile', 'out.crt', '-out', 'out.p7b', '-outform', 'DER');
  openssl('crl2pkcs7', '-nocrl', '-certfile', 'root.crt', '-certfile', 'out.crt', '-certfile', 'sub.crt', '-out', 'pem.p7b');
  const leaf = new X509Certificate(read('out.crt')).toString().trim();
  const issuing = new X509Certificate(read('sub.crt')).toString().trim();
  for (const file of ['out.crt', 'out.cer']) {
    assert.equal(certificates.fromPem(await certificates.readCertificates(read(file)), key).cert.trim(), leaf, file);
  }
  for (const file of ['out.p7b', 'pem.p7b']) {
    const { cert } = certificates.fromPem(await certificates.readCertificates(read(file)), key);
    assert.ok(cert.startsWith(`${leaf}\n${issuing}\n`), file);
    assert.equal(cert.match(/BEGIN CERTIFICATE/g).length, 3);
  }
  await assert.rejects(certificates.readCertificates(Buffer.from('not a certificate')), { code: 'tls_invalid_cert' });
  const other = await certificates.generateRequest({ names: ['x'], subject: {}, keyType: 'ec256' });
  assert.throws(() => certificates.fromPem(leaf, other.key), { code: 'tls_key_mismatch' });
});

test('renewal: asks again for what the certificate holds', async () => {
  for (const keyType of ['rsa2048', 'ec256']) {
    sign((await certificates.generateRequest({ names: NAMES, subject: SUBJECT, keyType })).csr);
    const again = certificates.requestFrom(read('out.crt').toString());
    assert.deepEqual({ ...again, names: csr.normaliseNames(again.names) }, { names: NAMES, subject: SUBJECT, keyType });
  }
});

test('names the authority left out are reported', async () => {
  const { csr: request } = await certificates.generateRequest({ names: ['portal.corp.local', '2001:db8::1'], subject: {}, keyType: 'ec256' });
  sign(request);
  const complete = read('out.crt').toString();
  assert.deepEqual(csr.missingNames(['portal.corp.local', '2001:db8::1'], complete), []);
  assert.deepEqual(csr.missingNames(['portal.corp.local', 'other.lan', '10.0.0.1', '*.lan'], complete), ['other.lan', '10.0.0.1', '*.lan']);
  sign(request, { copy: 'none' });
  assert.deepEqual(csr.missingNames(['portal.corp.local'], read('out.crt').toString()), ['portal.corp.local']);
});

test('names and subject: internal names accepted, anything else refused', () => {
  assert.deepEqual(csr.normaliseNames([' Portal ', 'portal.LAN.', '', 'fe80::1', '192.0.2.1']), ['portal', 'portal.lan', 'fe80::1', '192.0.2.1']);
  for (const bad of ['a b', 'x,DNS:evil', 'a\nb', '-a', '*', '*.', 'a.*.b', '300.1.1.1', 'é.fr', 'http://a']) {
    assert.throws(() => csr.normaliseNames([bad]), { code: 'csr_names' }, bad);
  }
  assert.throws(() => csr.normaliseNames([]), { code: 'csr_names' });
  assert.deepEqual(csr.normaliseSubject({ organization: ' A ', city: '', country: 'fr' }), { organization: 'A', country: 'FR' });
  assert.throws(() => csr.normaliseSubject({ country: 'France' }), { code: 'csr_subject' });
  assert.throws(() => csr.normaliseSubject({ country: '1a' }), { code: 'csr_country' });
  assert.throws(() => csr.normaliseSubject({ organization: 'a\nb' }), { code: 'csr_subject' });
});

test('reminders: 30, 14, 7, 3, 1 day(s), later for a short certificate', async () => {
  sign((await certificates.generateRequest({ names: ['a'], subject: {}, keyType: 'ec256' })).csr, { days: 300 });
  const long = read('out.crt').toString();
  const end = Date.parse(certificates.describe(long).validTo);
  const at = (cert, stop, days) => expiryOf(cert, stop - days * 86400_000 - 1000).due;
  assert.deepEqual(at(long, end, 31), []);
  assert.deepEqual(at(long, end, 30), [30]);
  assert.deepEqual(at(long, end, 5), [30, 14, 7]);
  assert.deepEqual(at(long, end, -2), [30, 14, 7, 3, 1, 0]);
  assert.equal(expiryOf(long, end + 1000).daysLeft, -1);
  sign((await certificates.generateRequest({ names: ['a'], subject: {}, keyType: 'ec256' })).csr, { days: 20 });
  const short = read('out.crt').toString();
  const stop = Date.parse(certificates.describe(short).validTo);
  assert.deepEqual(at(short, stop, 19), []);
  assert.deepEqual(at(short, stop, 6), [7]);
});
