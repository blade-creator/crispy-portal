// End-to-end test of the limits of the administrators' sessions against a
// running stack (CI): without activity, maximum duration, automatic requests of
// the interface, setting. The time that passes is written into the session table.
// Usage: node .github/tests/session.js http://127.0.0.1
// Without Docker (development): see files.js.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const [base] = process.argv.slice(2);
const docker = (...args) => execFileSync('/usr/bin/sudo', ['docker', 'compose', 'exec', '-T', ...args], { encoding: 'utf8' }).trim();
const pool = process.env.DATABASE_URL
  ? new (require('../../backend/node_modules/pg').Pool)({ connectionString: process.env.DATABASE_URL }) : null;
const secret = process.env.SESSION_SECRET || docker('app', 'printenv', 'SESSION_SECRET');

// One value back, as text
async function sql(query) {
  if (!pool) return docker('patroni', 'psql', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'dashboard', '-qtAc', query);
  const { rows } = await pool.query(query);
  return rows.length ? String(Object.values(rows[0])[0]) : '';
}

// A signed-in person. ago(): moves the last activity and the sign-in back, in minutes
async function person(name, isAdmin = true) {
  const sid = crypto.randomBytes(16).toString('hex');
  const sess = JSON.stringify({
    cookie: { originalMaxAge: 3600_000, httpOnly: true, path: '/' },
    user: { sub: name, email: `${name}@example.com`, name, groups: [], isAdmin, adminCheckedAt: Date.now() },
  });
  await sql(`INSERT INTO session (sid, sess, expire) VALUES ('${sid}', '${sess}', now() + interval '1 hour')`);
  const signature = crypto.createHmac('sha256', secret).update(sid).digest('base64').replace('=', '');
  const call = async (method, path, { body, background } = {}) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual', body: body && JSON.stringify(body),
      headers: {
        Cookie: `sso.sid=${encodeURIComponent(`s:${sid}.${signature}`)}`, 'X-Requested-With': 'crispy-portal',
        'Content-Type': 'application/json', ...(background ? { 'X-Background': '1' } : {}),
      },
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.ago = (seen, started = seen) => sql(`UPDATE session SET seen_at = now() - interval '${seen} minutes',
    started_at = now() - interval '${started} minutes' WHERE sid = '${sid}'`);
  call.exists = async () => (await sql(`SELECT count(*) FROM session WHERE sid = '${sid}'`)) === '1';
  return call;
}

const ok = (label) => console.log(`✔ ${label}`);
const timeouts = (name) => sql(`SELECT count(*) FROM audit_log WHERE action = 'auth.timeout' AND user_email = '${name}@example.com'`);

async function main() {
  await sql("DELETE FROM settings WHERE key = 'admin_idle_minutes'");
  await sql("DELETE FROM audit_log WHERE action = 'auth.timeout'");

  const working = await person('working');
  await working.ago(29, 100);
  assert.equal((await working('GET', '/api/settings')).status, 200);
  let left = (await working('GET', '/api/session')).data;
  assert.ok(left.idleLeft > 29 * 60 && left.idleLeft <= 30 * 60, JSON.stringify(left));
  assert.ok(left.maxLeft > 139 * 60 && left.maxLeft <= 140 * 60, JSON.stringify(left));
  ok('a request starts the 30 minutes again, not the 4 hours');

  await working.ago(20);
  left = (await working('GET', '/api/session', { background: true })).data;
  assert.ok(left.idleLeft <= 10 * 60, JSON.stringify(left));
  assert.equal((await working('GET', '/api/tls', { background: true })).status, 200);
  left = (await working('GET', '/api/session', { background: true })).data;
  assert.ok(left.idleLeft <= 10 * 60, JSON.stringify(left));
  ok('the automatic requests of the interface are not activity');

  const away = await person('away');
  await away.ago(31);
  const answers = await Promise.all(['/api/settings', '/api/apps', '/auth/me', '/api/audit'].map((path) => away('GET', path)));
  // Those that come after the end find no session at all: 403 on the admin routes
  assert.ok(answers.every((a) => a.status === 401 || a.status === 403), JSON.stringify(answers.map((a) => a.status)));
  assert.ok(answers.some((a) => a.data.code === 'session_idle' && a.data.local === false));
  assert.equal(await away.exists(), false);
  assert.equal((await away('PUT', '/api/settings', { body: { site_title: 'x' } })).status, 403);
  assert.equal(await away.exists(), false);
  assert.equal(await timeouts('away'), '1');
  ok('closed after 31 minutes, for good, with one line in the audit log');

  const long = await person('long');
  await long.ago(1, 241);
  const over = await long('GET', '/api/settings');
  assert.deepEqual([over.status, over.data.code], [401, 'session_max']);
  ok('closed after 4 hours, even in use');

  const plain = await person('plain', false);
  await plain.ago(300);
  assert.equal((await plain('GET', '/api/apps')).status, 200);
  assert.equal((await plain('GET', '/api/session')).data, null);
  ok('plain users are not concerned');

  const admin = await person('admin');
  for (const value of ['4', '241', '0', '-5', '10.5', 'never']) {
    const res = await admin('PUT', '/api/settings', { body: { admin_idle_minutes: value } });
    assert.deepEqual([res.status, res.data.code], [400, 'admin_idle'], value);
  }
  assert.equal((await admin('PUT', '/api/settings', { body: { admin_idle_minutes: '5' } })).status, 200);
  await admin.ago(6);
  assert.equal((await admin('GET', '/api/settings')).data.code, 'session_idle');
  ok('setting: from 5 to 240 minutes, applied at once');

  // Written by hand or imported: a bad value never means "no limit"
  await sql("UPDATE settings SET value = '99999' WHERE key = 'admin_idle_minutes'");
  const strange = await person('strange');
  await strange.ago(31);
  assert.equal((await strange('GET', '/api/settings')).data.code, 'session_idle');
  await sql("DELETE FROM settings WHERE key = 'admin_idle_minutes'");
  ok('a value that cannot be used gives the default');

  await pool?.end();
  console.log('Sessions of the administrators: all checks passed');
}

main().catch((err) => { console.error(err); process.exit(1); });
