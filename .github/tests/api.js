// End-to-end test of the public API (/api/v1) and of its tokens against a
// running stack (CI), after local-admins.js. Destructive: never run it on a
// real installation.
// Usage: node .github/tests/api.js http://127.0.0.1 EMAIL
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { codeAt, base32Decode } = require('../../backend/src/lib/totp');

const [base, email] = process.argv.slice(2);
const docker = (...args) => execFileSync('sudo', ['docker', 'compose', ...args], { encoding: 'utf8' });
const cli = (...args) => docker('exec', '-T', 'app', 'node', 'src/cli-admin.js', ...args);
const sql = (query) => docker('exec', '-T', 'patroni', 'psql', '-h', '/var/run/postgresql', '-U', 'postgres',
  '-d', 'dashboard', '-tAc', query).trim();

async function request(method, path, { body, headers = {} } = {}) {
  const init = { method, redirect: 'manual', headers: { ...headers } };
  if (body instanceof FormData) init.body = body;
  else if (typeof body === 'string') { init.body = body; init.headers['Content-Type'] = 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(base + path, init);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, data };
}

// A script holding a token
const client = (token) => (method, path, body) =>
  request(method, path, { body, headers: token ? { Authorization: `Bearer ${token}` } : {} });

const expect = (response, status, label) => {
  assert.equal(response.status, status, `${label}: ${response.status} ${JSON.stringify(response.data)}`);
  console.log(`✔ ${label}`);
  return response.data;
};

async function signIn() {
  cli('reset-otp', email);
  const temporary = /: (\S+)\n/.exec(cli('reset-password', email))[1];
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await request(method, path, {
      body,
      headers: { 'X-Requested-With': 'crispy-portal', 'X-Forwarded-For': '10.9.2.1', ...(cookie ? { Cookie: cookie } : {}) },
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res;
  };
  expect(await call('POST', '/auth/local/login', { email, password: temporary }), 200, 'administrator signs in');
  const setup = expect(await call('GET', '/auth/local/setup'), 200, 'setup');
  expect(await call('POST', '/auth/local/setup', {
    code: codeAt(base32Decode(setup.secret), Math.floor(Date.now() / 30000)), newPassword: 'ci-api-password-1',
  }), 200, 'enrolment');
  call.cookie = () => cookie;
  return call;
}

async function main() {
  const admin = await signIn();

  // ── Tokens, from the administration ─────────────────────────────────────────
  const state = expect(await admin('GET', '/api/api-tokens'), 200, 'API screen');
  assert.equal(state.enabled, false, 'the API is off after installation');
  assert.deepEqual(state.lifetimes, [30, 90, 365]);

  const make = (body) => admin('POST', '/api/api-tokens', body);
  const write = expect(await make({ name: 'CI deploy', scope: 'write', days: 90 }), 201, 'write token created');
  assert.match(write.token, /^cpt_[A-Za-z0-9_-]{43}$/);
  assert.equal(write.prefix, write.token.slice(0, 8));
  const read = expect(await make({ name: 'CI inventory', scope: 'read', days: 30 }), 201, 'read token created');
  const elsewhere = expect(await make({ name: 'CI elsewhere', scope: 'write', days: 30, allowedIps: '192.0.2.0/24\n198.51.100.7' }),
    201, 'token limited to other addresses');
  assert.deepEqual(elsewhere.allowed_ips, ['192.0.2.0/24', '198.51.100.7']);
  const here = expect(await make({ name: 'CI here', scope: 'read', days: 365, allowedIps: '172.16.0.0/12, 10.0.0.0/8, 127.0.0.1' }),
    201, 'token limited to the test network');
  const expired = expect(await make({ name: 'CI expired', scope: 'read', days: 30 }), 201, 'token to expire');
  expect(await make({ name: 'CI', scope: 'write', days: 7 }), 400, 'unknown lifetime refused');
  expect(await make({ name: 'CI', scope: 'admin', days: 30 }), 400, 'unknown scope refused');
  assert.equal(expect(await make({ name: 'CI', scope: 'read', days: 30, allowedIps: '10.0.0.0/33' }), 400,
    'invalid network refused').code, 'api_bad_address');

  const listed = expect(await admin('GET', '/api/api-tokens'), 200, 'tokens listed');
  assert.equal(listed.tokens.length, 5);
  assert.ok(listed.tokens.every((t) => !('token' in t) && !('hash' in t)), 'the list never shows a token or its hash');
  assert.equal(sql(`SELECT count(*) FROM api_tokens WHERE hash = '${write.token}'`), '0', 'the token itself is not stored');

  // ── Off by default ──────────────────────────────────────────────────────────
  const deploy = client(write.token);
  expect(await deploy('GET', '/api/v1/apps'), 404, 'API off: answers like an unknown address');
  expect(await admin('PUT', '/api/api-tokens/enabled', { enabled: true }), 200, 'API switched on');

  // ── Authentication ──────────────────────────────────────────────────────────
  assert.equal(expect(await client()('GET', '/api/v1/apps'), 401, 'no token').code, 'token_missing');
  assert.equal(expect(await client('cpt_' + 'x'.repeat(43))('GET', '/api/v1/apps'), 401, 'unknown token').code, 'token_invalid');
  assert.equal(expect(await client('not-a-token')('GET', '/api/v1/apps'), 401, 'malformed token').code, 'token_invalid');
  const cookieOnly = await request('GET', '/api/v1/apps', { headers: { Cookie: admin.cookie() } });
  expect(cookieOnly, 401, 'the session cookie does not open the API');
  assert.equal(expect(await client(elsewhere.token)('GET', '/api/v1/apps'), 403, 'refused from another address').code,
    'address_not_allowed');
  expect(await client(here.token)('GET', '/api/v1/apps'), 200, 'accepted from an allowed network');
  // A forged X-Forwarded-For does not move the caller into an allowed network
  const forged = await request('GET', '/api/v1/apps', { headers: { Authorization: `Bearer ${elsewhere.token}`, 'X-Forwarded-For': '192.0.2.10' } });
  expect(forged, 403, 'a forged address is not believed');
  sql(`UPDATE api_tokens SET expires_at = now() - interval '1 minute' WHERE prefix = '${expired.prefix}'`);
  assert.equal(expect(await client(expired.token)('GET', '/api/v1/apps'), 401, 'expired token refused').code, 'token_expired');

  const me = expect(await deploy('GET', '/api/v1/token'), 200, 'token information');
  assert.equal(me.name, 'CI deploy');
  assert.equal(me.scope, 'write');

  // ── Categories ──────────────────────────────────────────────────────────────
  const category = expect(await deploy('POST', '/api/v1/categories', { name: 'CI tools', color: '#112233' }), 201, 'category created');
  assert.equal(category.app_count, 0);
  expect(await deploy('POST', '/api/v1/categories', { name: 'Bad', color: 'red' }), 400, 'invalid colour refused');
  const renamed = expect(await deploy('PATCH', `/api/v1/categories/${category.id}`, { name: 'CI tooling' }), 200, 'category renamed');
  assert.equal(renamed.color, '#112233', 'PATCH keeps the other fields');
  expect(await deploy('GET', '/api/v1/categories/999999'), 404, 'unknown category');

  // ── Applications ────────────────────────────────────────────────────────────
  const created = expect(await deploy('POST', '/api/v1/apps', {
    name: 'CI wiki', url: 'https://wiki.example.com', category_id: category.id, groups: ['team-a', 'team-a', 'team-b'],
  }), 201, 'application created');
  assert.deepEqual(created.groups, ['team-a', 'team-b'], 'groups without duplicates');
  assert.equal(created.open_new_tab, true);
  for (const [label, body] of [
    ['javascript: address refused', { name: 'x', url: 'javascript:alert(1)' }],
    ['unknown field refused', { name: 'x', url: 'https://x.example.com', admin: true }],
    ['unknown category refused', { name: 'x', url: 'https://x.example.com', category_id: 999999 }],
    ['logo address refused', { name: 'x', url: 'https://x.example.com', logo_url: 'javascript:alert(1)' }],
    ['missing name refused', { url: 'https://x.example.com' }],
  ]) {
    assert.equal(expect(await deploy('POST', '/api/v1/apps', body), 400, label).code, 'invalid_body');
  }
  assert.equal(expect(await deploy('POST', '/api/v1/apps', '{"name":'), 400, 'invalid JSON refused').code, 'invalid_json');

  const patched = expect(await deploy('PATCH', `/api/v1/apps/${created.id}`, { url: 'https://wiki2.example.com' }), 200, 'PATCH');
  assert.equal(patched.url, 'https://wiki2.example.com');
  assert.deepEqual(patched.groups, ['team-a', 'team-b'], 'PATCH keeps the groups');
  const replaced = expect(await deploy('PUT', `/api/v1/apps/${created.id}`, { name: 'CI wiki', url: 'https://wiki.example.com' }), 200, 'PUT');
  assert.deepEqual(replaced.groups, [], 'PUT replaces everything');
  assert.equal(replaced.category_id, null);
  expect(await deploy('PATCH', `/api/v1/apps/${created.id}`, { category_id: category.id }), 200, 'back in the category');

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const upload = new FormData();
  upload.append('logo', new Blob([png], { type: 'image/png' }), 'logo.png');
  const withLogo = expect(await deploy('PUT', `/api/v1/apps/${created.id}/logo`, upload), 200, 'logo uploaded');
  assert.match(withLogo.logo_url, /^\/uploads\/[0-9a-f]{32}$/);
  expect(await request('GET', withLogo.logo_url), 200, 'logo served');
  const text = new FormData();
  text.append('logo', new Blob(['<html>'], { type: 'text/html' }), 'logo.html');
  assert.equal(expect(await deploy('PUT', `/api/v1/apps/${created.id}/logo`, text), 400, 'other file types refused').code, 'invalid_file');

  const inCategory = expect(await deploy('GET', `/api/v1/apps?category_id=${category.id}`), 200, 'filter by category');
  assert.deepEqual(inCategory.map((a) => a.id), [created.id]);
  expect(await deploy('GET', '/api/v1/apps?category_id=abc'), 400, 'invalid filter refused');

  // ── Read-only token ─────────────────────────────────────────────────────────
  const inventory = client(read.token);
  const all = expect(await inventory('GET', '/api/v1/apps'), 200, 'read token reads');
  assert.ok(all.some((a) => a.id === created.id));
  assert.equal(expect(await inventory('DELETE', `/api/v1/apps/${created.id}`), 403, 'read token cannot delete').code, 'read_only_token');
  expect(await inventory('POST', '/api/v1/categories', { name: 'x' }), 403, 'read token cannot create');

  // ── Deletions, audit ────────────────────────────────────────────────────────
  expect(await deploy('DELETE', `/api/v1/categories/${category.id}`), 204, 'category deleted');
  assert.equal(expect(await deploy('GET', `/api/v1/apps/${created.id}`), 200, 'application kept').category_id, null);
  expect(await deploy('DELETE', `/api/v1/apps/${created.id}`), 204, 'application deleted');
  expect(await deploy('GET', `/api/v1/apps/${created.id}`), 404, 'application gone');
  expect(await deploy('GET', '/api/v1/unknown'), 404, 'unknown address');

  // The audit rows are written without waiting: compared as a sorted list
  const actions = sql(`SELECT string_agg(action, ',' ORDER BY action) FROM audit_log WHERE user_email = 'api:${write.prefix}'`);
  assert.equal(actions, 'app.create,app.delete,app.update,app.update,app.update,app.update,category.create,category.delete,category.update');
  console.log('✔ every change is in the audit log under the token');
  assert.ok(Number(sql(`SELECT count(*) FROM api_tokens WHERE prefix = '${write.prefix}' AND last_used_at IS NOT NULL`)) === 1,
    'last use recorded');

  // ── Revocation, switch off ──────────────────────────────────────────────────
  expect(await admin('DELETE', `/api/api-tokens/${write.id}`), 204, 'token deleted');
  expect(await deploy('GET', '/api/v1/apps'), 401, 'a deleted token stops at once');
  expect(await admin('PUT', '/api/api-tokens/enabled', { enabled: false }), 200, 'API switched off');
  expect(await inventory('GET', '/api/v1/apps'), 404, 'API off again');
  for (const t of [read, elsewhere, here, expired]) await admin('DELETE', `/api/api-tokens/${t.id}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
