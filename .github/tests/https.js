// End-to-end test of the HTTPS management against a running stack (CI), after
// local-admins.js. Destructive: never run it on a real installation.
// Usage: node .github/tests/https.js 127.0.0.1 EMAIL
// With ACME_DIRECTORY, ACME_CA and DNS_API: also the ACME certificate (Pebble).
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { codeAt, base32Decode } = require('../../backend/src/lib/totp');
const csr = require('./csr');

const [host, email] = process.argv.slice(2);
const sorted = (list) => [...list].sort((a, b) => a.localeCompare(b));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const docker = (...args) => execFileSync('sudo', ['docker', 'compose', ...args], { encoding: 'utf8' });
const cli = (...args) => docker('exec', '-T', 'app', 'node', 'src/cli-admin.js', ...args);

// One request on a new connection: status, headers, data and server certificate
function send(scheme, method, url, headers = {}, body = undefined) {
  return new Promise((resolve, reject) => {
    const req = (scheme === 'https' ? https : http).request(
      { host, method, path: url, headers, agent: false, rejectUnauthorized: false, timeout: 10000 },
      (res) => {
        const certificate = res.socket.getPeerCertificate?.().fingerprint256;
        let text = '';
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => {
          let data = null;
          try { data = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, data, certificate });
        });
      });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

// A browser: keeps its cookie and has its own address (so its own rate limits)
function browser(scheme, address) {
  let cookie = '';
  return async function call(method, url, body, extra = {}) {
    const headers = {
      'X-Requested-With': 'crispy-portal', 'X-Forwarded-For': address, ...(cookie ? { Cookie: cookie } : {}), ...extra,
    };
    let payload;
    if (body instanceof FormData) {
      const encoded = new Response(body);
      headers['Content-Type'] = encoded.headers.get('content-type');
      payload = Buffer.from(await encoded.arrayBuffer());
    } else if (body) {
      headers['Content-Type'] = 'application/json';
      payload = Buffer.from(JSON.stringify(body));
    }
    if (payload) headers['Content-Length'] = payload.length;
    const res = await send(scheme, method, url, headers, payload);
    const set = res.headers['set-cookie']?.[0];
    if (set) { cookie = set.split(';')[0]; call.setCookie = set; }
    return res;
  };
}

const expect = (response, status, label) => {
  assert.equal(response.status, status, `${label}: ${response.status} ${JSON.stringify(response.data)}`);
  console.log(`✔ ${label}`);
  return response;
};

async function until(label, check) {
  for (let i = 0; i < 40; i++) {
    if (await check().catch(() => false)) return console.log(`✔ ${label}`);
    await sleep(1000);
  }
  throw new Error(`Timeout: ${label}`);
}

// Test authority, two server certificates (one also as PFX) and a foreign key
function makeCertificates() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'https-test-'));
  const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const read = (file) => fs.readFileSync(path.join(dir, file));
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '30', '-subj', '/CN=CI authority');
  fs.writeFileSync(path.join(dir, 'ext'), 'subjectAltName=IP:127.0.0.1');
  for (const name of ['one', 'two']) {
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}.test`);
    openssl('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.crt`, '-days', '30', '-extfile', 'ext');
  }
  openssl('pkcs12', '-export', '-out', 'two.pfx', '-inkey', 'two.key', '-in', 'two.crt', '-certfile', 'ca.crt', '-passout', 'pass:ci pfx password');
  const fingerprint = (file) => new X509Certificate(read(file)).fingerprint256;
  return { read, one: fingerprint('one.crt'), two: fingerprint('two.crt') };
}

function form(fields) {
  const fd = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') fd.append(name, value);
    else fd.append(name, new Blob([value]), name);
  }
  return fd;
}

async function main() {
  const files = makeCertificates();
  const served = async () => (await send('https', 'GET', '/healthz')).certificate;
  const initial = expect(await send('https', 'GET', '/healthz'), 200, 'HTTPS answers at installation').certificate;

  // Sign in over HTTPS with a fresh local account state
  cli('reset-otp', email);
  const temporary = /: (\S+)\n/.exec(cli('reset-password', email))[1];
  const secure = browser('https', '10.9.1.1');
  expect(await secure('POST', '/auth/local/login', { email, password: temporary }), 200, 'sign in over HTTPS');
  assert.match(secure.setCookie, /^sso\.sids=.*Secure/);
  const { data: setup } = expect(await secure('GET', '/auth/local/setup'), 200, 'setup');
  const password = 'ci-https-password-1';
  const enrolled = expect(await secure('POST', '/auth/local/setup',
    { code: codeAt(base32Decode(setup.secret), Math.floor(Date.now() / 30000)), newPassword: password }), 200, 'enrolment');

  const plain = browser('http', '10.9.1.2');
  expect(await plain('POST', '/auth/local/login', { email, password }), 200, 'sign in over HTTP');
  assert.doesNotMatch(plain.setCookie, /Secure/);
  expect(await plain('POST', '/auth/local/otp', { code: enrolled.data.recoveryCodes[0] }), 200, 'second factor over HTTP');
  assert.equal(expect(await plain('PUT', '/api/tls/options', { redirect: true, hsts: false }), 409,
    'redirect cannot be enabled from HTTP').data.code, 'tls_need_https');

  const { data: before } = expect(await secure('GET', '/api/tls'), 200, 'status');
  assert.equal(before.secureConnection, true);
  assert.equal(before.certificate.selfSigned, true);
  assert.equal(expect(await secure('PUT', '/api/tls/options', { redirect: true, hsts: true }), 409,
    'no HSTS with a self-signed certificate').data.code, 'tls_need_real_cert');

  assert.equal(expect(await secure('POST', '/api/tls/cert',
    form({ cert: files.read('one.crt'), key: files.read('two.key') })), 400, 'foreign key refused').data.code, 'tls_key_mismatch');
  const chain = Buffer.concat([files.read('one.crt'), files.read('ca.crt')]);
  expect(await secure('POST', '/api/tls/cert', form({ cert: chain, key: files.read('one.key') })), 204, 'PEM upload');
  assert.equal(await served(), files.one, 'HAProxy serves the PEM certificate without restart');
  assert.equal(expect(await secure('POST', '/api/tls/cert',
    form({ pfx: files.read('two.pfx'), passphrase: 'wrong' })), 400, 'wrong PFX password').data.code, 'tls_passphrase');
  expect(await secure('POST', '/api/tls/cert',
    form({ pfx: files.read('two.pfx'), passphrase: 'ci pfx password' })), 204, 'PFX upload');
  assert.equal(await served(), files.two, 'HAProxy serves the PFX certificate');

  docker('restart', 'haproxy');
  await until('certificate kept after a HAProxy restart', async () => (await served()) === files.two);
  await until('admin socket usable after the restart', async () => {
    const res = await secure('POST', '/api/tls/cert', form({ cert: chain, key: files.read('one.key') }));
    return res.status === 204 && (await served()) === files.one;
  });

  expect(await secure('PUT', '/api/tls/options', { redirect: true, hsts: true }), 204, 'redirect and HSTS enabled');
  await until('HTTP redirected', async () => (await send('http', 'GET', '/login?a=1')).status === 307);
  assert.equal((await send('http', 'GET', '/login?a=1')).headers.location, `https://${host}/login?a=1`);
  expect(await send('http', 'GET', '/healthz'), 200, 'health check stays on HTTP');
  assert.equal((await send('https', 'GET', '/login')).headers['strict-transport-security'], 'max-age=31536000');
  execFileSync('sh', ['ops/smoke.sh', `http://${host}`], { stdio: 'inherit' });
  assert.equal(expect(await secure('DELETE', '/api/tls/cert'), 409, 'certificate kept while HSTS is on').data.code, 'tls_hsts_on');
  expect(await secure('PUT', '/api/settings', { tls_redirect: '0' }), 200, 'settings route');
  assert.equal((await secure('GET', '/api/tls')).data.redirect, true, 'HTTPS options not changed by the settings route');

  cli('https-redirect', 'off');
  await until('server command restores HTTP', async () => (await send('http', 'GET', '/login')).status === 200);
  assert.equal((await send('https', 'GET', '/login')).headers['strict-transport-security'], 'max-age=0');

  // HTTPS published on another port (port forwarding): the redirect follows it
  const forwarded = { Host: `${host}:8443` };
  assert.equal(expect(await secure('PUT', '/api/tls/options', { redirect: true, hsts: false, port: 8443 }), 409,
    'redirect refused from another port').data.code, 'tls_wrong_port');
  expect(await secure('PUT', '/api/tls/options', { redirect: true, hsts: false, port: 8443 }, forwarded), 204,
    'redirect enabled from the public port');
  await until('HTTP redirected to the public port',
    async () => (await send('http', 'GET', '/login')).headers.location === `https://${host}:8443/login`);
  cli('https-redirect', 'off');
  assert.equal((await secure('GET', '/api/tls')).data.port, 8443, 'port kept by the server command');
  expect(await secure('PUT', '/api/tls/options', { redirect: false, hsts: false, port: 443 }), 204, 'port restored');

  await csr({ secure, expect, form, served });

  if (process.env.ACME_DIRECTORY) await acme(secure, served);

  expect(await secure('DELETE', '/api/tls/cert'), 204, 'back to the self-signed certificate');
  assert.equal(await served(), initial);
  if (process.env.ACME_DIRECTORY) {
    assert.equal((await secure('GET', '/api/tls')).data.acme.enabled, false, 'self-signed certificate stops the ACME renewal');
  }
  console.log('All HTTPS tests passed');
}

// ACME against Pebble, the test authority of Let's Encrypt (started by the CI):
// ACME_DIRECTORY its address, ACME_CA its TLS authority, DNS_API the management
// address of its DNS server (pebble-challtestsrv)
async function acme(secure, served) {
  const dnsApi = (route, body) => fetch(`${process.env.DNS_API}/${route}`, { method: 'POST', body: JSON.stringify(body) })
    .then((res) => assert.equal(res.status, 200, `DNS server: ${route}`));
  const publish = async (records, wrong = false) => {
    for (const { record } of records) await dnsApi('clear-txt', { host: `${record}.` });
    for (const { record, value } of records) await dnsApi('set-txt', { host: `${record}.`, value: wrong ? `x${value.slice(1)}` : value });
  };
  const status = async () => (await secure('GET', '/api/tls')).data;
  // The authority may still be checking: ask again
  const verify = async (label) => {
    for (let i = 0; i < 10; i++) {
      const res = await secure('POST', '/api/tls/acme/verify', { force: true });
      if (res.status !== 200 || !res.data.waiting) return expect(res, 200, label).data;
      await sleep(2000);
    }
    throw new Error(`${label}: still waiting`);
  };

  const names = ['portal.ci.test', '*.ci.test'];
  const settings = { directoryUrl: process.env.ACME_DIRECTORY, caCert: fs.readFileSync(process.env.ACME_CA, 'utf8'), names };
  assert.equal(expect(await secure('PUT', '/api/tls/acme', { ...settings, directoryUrl: 'pebble:14000/dir' }), 400,
    'ACME address without https refused').data.code, 'acme_invalid');
  assert.equal(expect(await secure('PUT', '/api/tls/acme', { ...settings, names: ['portal.ci.test', 'portal'] }), 400,
    'name without a domain refused').data.code, 'acme_names');
  expect(await secure('PUT', '/api/tls/acme', settings), 204, 'ACME settings saved');

  assert.deepEqual(expect(await secure('POST', '/api/tls/acme/request'), 200, 'certificate requested').data, { issued: false, published: false });
  let state = (await status()).acme;
  assert.equal(state.status, 'pending');
  assert.deepEqual(sorted(state.records.map((r) => r.record)), ['_acme-challenge.ci.test', '_acme-challenge.portal.ci.test']);
  assert.ok(!JSON.stringify(state).includes('PRIVATE KEY'), 'no secret in the status');
  const missing = expect(await secure('POST', '/api/tls/acme/verify', {}), 200, 'records not visible from the portal').data.missing;
  assert.equal(missing.length, 2);

  const uploaded = await served();
  await publish(state.records);
  assert.deepEqual(await verify('DNS records validated by the authority'), { issued: true });
  const { certificate, acme: issued } = await status();
  assert.equal(certificate.source, 'acme');
  assert.match(certificate.issuer, /Pebble/);
  assert.deepEqual(sorted(certificate.names), sorted(names));
  assert.equal(issued.status, 'idle');
  assert.ok(issued.renewAt < certificate.validTo);
  await until('HAProxy serves the ACME certificate', async () => (await served()) !== uploaded);
  const first = await served();

  // Renew now: new records (the test authority reuses no authorization)
  expect(await secure('POST', '/api/tls/acme/request'), 200, 'renewal requested');
  state = (await status()).acme;
  await publish(state.records);
  assert.deepEqual(await verify('renewal validated'), { issued: true });
  await until('HAProxy serves the renewed certificate', async () => (await served()) !== first);

  // A wrong record: refused, shown, the request is dropped
  expect(await secure('POST', '/api/tls/acme/request'), 200, 'third request');
  state = (await status()).acme;
  await publish(state.records, true);
  const refused = await secure('POST', '/api/tls/acme/verify', { force: true });
  assert.equal(refused.status, 502, 'wrong record refused');
  state = (await status()).acme;
  assert.equal(state.status, 'error');
  assert.ok(state.lastError);
  assert.equal(state.actionRequired, true);
  console.log(`✔ wrong record refused: ${state.lastError}`);

  expect(await secure('DELETE', '/api/tls/acme'), 204, 'automatic renewal stopped');
  assert.equal((await status()).acme.enabled, false);
  assert.equal((await status()).certificate.source, 'acme', 'certificate kept');
}

main().catch((err) => { console.error(err.message); process.exit(1); });
