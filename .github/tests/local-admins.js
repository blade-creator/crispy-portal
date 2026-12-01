// End-to-end test of the local administrator accounts against a running stack
// (CI). Destructive for these accounts: never run it on a real installation.
// Usage: node .github/tests/local-admins.js http://127.0.0.1 EMAIL PASSWORD
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { codeAt, base32Decode } = require('../../backend/src/lib/totp');

const [base, email, bootstrapPassword] = process.argv.slice(2);
const code = (secret, offset = 0) => codeAt(base32Decode(secret), Math.floor(Date.now() / 30000) + offset);
const cli = (...args) =>
  execFileSync('sudo', ['docker', 'compose', 'exec', '-T', 'app', 'node', 'src/cli-admin.js', ...args], { encoding: 'utf8' });

// A browser: keeps its cookie and has its own address (so its own rate limits)
function browser(address) {
  let cookie = '';
  return async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json', 'X-Requested-With': 'crispy-portal',
        'X-Forwarded-For': address, ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
}

const expect = (response, status, label) => {
  assert.equal(response.status, status, `${label}: ${response.status} ${JSON.stringify(response.data)}`);
  console.log(`✔ ${label}`);
  return response.data;
};

async function main() {
  const first = browser('10.9.0.1');
  const password = 'ci-new-password-123';

  assert.equal(expect(await first('GET', '/auth/local/available'), 200, 'availability').available, true);
  expect(await first('POST', '/auth/local/login', { email, password: 'wrong-password-123' }), 401, 'wrong password refused');
  assert.equal(expect(await first('POST', '/auth/local/login', { email: email.toUpperCase(), password: bootstrapPassword }),
    200, 'bootstrap account signs in').next, 'setup');
  expect(await first('GET', '/api/local-admins'), 403, 'nothing granted before the second factor');

  const setup = expect(await first('GET', '/auth/local/setup'), 200, 'setup shows a secret');
  assert.ok(setup.qr.startsWith('data:image/') && setup.mustChangePassword);
  expect(await first('POST', '/auth/local/setup', { code: code(setup.secret), newPassword: 'short' }), 400, 'short password refused');
  expect(await first('POST', '/auth/local/setup', { code: code(setup.secret), newPassword: bootstrapPassword }), 400, 'same password refused');
  const enrolCode = code(setup.secret);
  const { recoveryCodes } = expect(await first('POST', '/auth/local/setup', { code: enrolCode, newPassword: password }), 200, 'enrolment');
  assert.equal(recoveryCodes.length, 10);
  assert.equal(expect(await first('GET', '/auth/me'), 200, 'session open').isAdmin, true);

  const second = browser('10.9.0.2');
  assert.equal(expect(await second('POST', '/auth/local/login', { email, password }), 200, 'new password').next, 'otp');
  expect(await second('POST', '/auth/local/otp', { code: enrolCode }), 401, 'a code cannot be used twice');
  expect(await second('POST', '/auth/local/otp', { code: recoveryCodes[0] }), 200, 'recovery code accepted');
  expect(await second('POST', '/auth/local/login', { email, password }), 200, 'sign in again');
  expect(await second('POST', '/auth/local/otp', { code: recoveryCodes[0] }), 401, 'recovery code used only once');
  expect(await second('POST', '/auth/local/otp', { code: code(setup.secret, 1) }), 200, 'authenticator code accepted');

  const list = expect(await second('GET', '/api/local-admins'), 200, 'list');
  assert.equal(list.admins.length, 1);
  assert.equal(list.admins[0].recovery_codes_left, 9);
  expect(await second('DELETE', `/api/local-admins/${list.admins[0].id}`), 409, 'last administrator kept');

  expect(await second('PUT', '/api/local-admins/policy', { enabled: true, maxAttempts: 3, lockMinutes: 5 }), 204, 'policy saved');
  const other = { email: 'other@example.com', password: 'temporary-pass-1234' };
  const { id } = expect(await second('POST', '/api/local-admins', other), 201, 'second account');
  expect(await second('POST', '/api/local-admins', other), 409, 'duplicate refused');

  const attacker = browser('10.9.0.3');
  for (let i = 1; i <= 3; i++) {
    expect(await attacker('POST', '/auth/local/login', { email: other.email, password: 'wrong-password-123' }), 401, `failure ${i}`);
  }
  expect(await attacker('POST', '/auth/local/login', other), 401, 'locked account refuses the right password');
  const locked = expect(await second('GET', '/api/local-admins'), 200, 'list').admins.find((a) => a.id === id);
  assert.equal(locked.locked, true);
  expect(await second('POST', `/api/local-admins/${id}/unlock`), 204, 'unlock');

  const third = browser('10.9.0.4');
  assert.equal(expect(await third('POST', '/auth/local/login', other), 200, 'unlocked').next, 'setup');
  const otherSetup = expect(await third('GET', '/auth/local/setup'), 200, 'setup');
  const done = expect(await third('POST', '/auth/local/setup',
    { code: code(otherSetup.secret), newPassword: 'other-new-password-1' }), 200, 'second enrolment');

  expect(await second('POST', `/api/local-admins/${id}/reset-password`, { password: 'reset-password-1234' }), 204, 'password reset');
  expect(await third('GET', '/auth/me'), 401, 'reset ends the open session');
  assert.equal(expect(await third('POST', '/auth/local/login', { email: other.email, password: 'reset-password-1234' }),
    200, 'temporary password').next, 'otp');
  assert.equal(expect(await third('POST', '/auth/local/otp', { code: done.recoveryCodes[0] }), 200, 'code').next, 'password');
  expect(await third('GET', '/auth/me'), 401, 'no session before the new password');
  expect(await third('POST', '/auth/local/password', { newPassword: 'final-password-12345' }), 200, 'password chosen');
  expect(await third('GET', '/auth/me'), 200, 'session open');

  // A tile without a category: the form sends an empty value
  const tile = expect(await third('POST', '/api/apps', { name: 'No category', url: 'https://example.com', category_id: '' }), 201, 'tile without category');
  expect(await third('PUT', `/api/apps/${tile.id}`, { name: 'No category', url: 'https://example.com', category_id: '' }), 200, 'tile update without category');
  expect(await third('DELETE', `/api/apps/${tile.id}`), 204, 'tile deleted');
  expect(await second('DELETE', `/api/local-admins/${id}`), 204, 'delete');
  expect(await third('GET', '/auth/me'), 401, 'deletion ends the session');

  assert.match(cli('list'), new RegExp(`${email}  otp=yes`));
  cli('unlock', email);
  cli('reset-otp', email);
  expect(await second('GET', '/auth/me'), 401, 'server reset-otp ends the session');
  const temporary = /: (\S+)\n/.exec(cli('reset-password', email))[1];
  const fourth = browser('10.9.0.5');
  assert.equal(expect(await fourth('POST', '/auth/local/login', { email, password: temporary }), 200, 'server reset-password').next, 'setup');
  console.log('All local administrator tests passed');
}

main().catch((err) => { console.error(err.message); process.exit(1); });
