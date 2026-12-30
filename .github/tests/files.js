// End-to-end test of the file tiles against a running stack (CI): upload,
// accepted types, rights of the download, end date, replacement, export and
// import. Destructive: never run it on a real installation.
// Usage: node .github/tests/files.js http://127.0.0.1
//
// There is no identity provider in CI: the sessions of the users (with their
// groups) are written straight into the session table and signed like the
// application does. Without Docker (development), give DATABASE_URL and
// SESSION_SECRET.
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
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

const ok = (label) => console.log(`✔ ${label}`);
const MB = 1024 * 1024;

async function user(name, { groups = [], isAdmin = false } = {}) {
  const sid = crypto.randomBytes(16).toString('hex');
  const sess = JSON.stringify({
    cookie: { originalMaxAge: 3600_000, httpOnly: true, path: '/' },
    user: { sub: name, email: `${name}@example.com`, name, groups, isAdmin, adminCheckedAt: Date.now() },
  });
  await sql(`INSERT INTO session (sid, sess, expire) VALUES ('${sid}', '${sess}', now() + interval '1 hour')`);
  const signature = crypto.createHmac('sha256', secret).update(sid).digest('base64').replace('=', '');
  const cookie = `sso.sid=${encodeURIComponent(`s:${sid}.${signature}`)}`;
  const call = async (method, path, { body, headers = {} } = {}) => {
    const init = { method, redirect: 'manual', headers: { Cookie: cookie, 'X-Requested-With': 'crispy-portal', ...headers } };
    if (body instanceof FormData || Buffer.isBuffer(body) || typeof body === 'string') init.body = body;
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
    const res = await fetch(base + path, init);
    const bytes = Buffer.from(await res.arrayBuffer());
    let data = null;
    try { data = JSON.parse(bytes.toString()); } catch {}
    return { status: res.status, headers: res.headers, bytes, data };
  };
  call.cookie = cookie;
  return call;
}

const upload = (as, name, body, headers = {}) => as('POST', '/api/files', {
  body, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), ...headers },
});
// Announces a size without sending the content: the answer must not wait for it
const announce = (as, size) => new Promise((resolve, reject) => {
  const req = http.request(`${base}/api/files`, { method: 'POST', headers: {
    Cookie: as.cookie, 'X-Requested-With': 'crispy-portal', 'Content-Type': 'application/octet-stream',
    'X-File-Name': 'a.pdf', 'Content-Length': size } }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => { req.destroy(); resolve({ status: res.statusCode, data: JSON.parse(text), bytes: Buffer.from(text) }); });
  });
  req.on('error', reject);
  req.flushHeaders();
});
const refused = async (promise, status, code, label) => {
  const res = await promise;
  assert.equal(res.status, status, `${label}: ${res.status} ${res.bytes.toString().slice(0, 200)}`);
  if (code) assert.equal(res.data?.code, code, label);
  ok(label);
};
function tile(fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, Array.isArray(v) ? JSON.stringify(v) : v);
  return fd;
}

async function main() {
  const admin = await user('files-admin', { isAdmin: true, groups: ['admins'] });
  const inside = await user('files-in', { groups: ['ops'] });
  const outside = await user('files-out', { groups: ['sales'] });
  const count = () => sql('SELECT count(*) FROM app_files');
  const setTypes = (extensions) => admin('PUT', '/api/files/extensions', { body: { extensions } });
  assert.equal((await setTypes('rdp ica jnlp vnc remmina pdf')).status, 200);
  const before = await count();

  // ── Upload ────────────────────────────────────────────────────────────────
  const rdp = Buffer.from('\uFEFFfull address:s:srv1\r\npassword 51:b:01000000D08C9DDF\r\n', 'utf16le');
  await refused(upload(inside, 'a.rdp', rdp), 403, null, 'a user cannot upload');
  await refused(upload(admin, 'a.rdp', rdp, { 'X-Requested-With': '' }), 403, null, 'a page of another site cannot upload');
  await refused(upload(admin, 'a.exe', rdp), 400, 'file_type', 'a program is refused');
  await refused(upload(admin, 'a.docx', rdp), 400, 'file_type', 'an extension not in the list is refused');
  await refused(upload(admin, 'a.pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(3 * MB)])), 400, 'file_program', 'a renamed program is refused');
  await refused(upload(admin, 'a.pdf', Buffer.alloc(0)), 400, 'file_empty', 'an empty file is refused');
  await refused(upload(admin, 'noextension', rdp), 400, 'file_name', 'a name without extension is refused');
  await refused(announce(admin, 100 * MB + 1), 413, 'file_too_large', 'more than 100 MB is refused before it is sent');
  assert.equal(await count(), before);
  ok('refused files leave nothing in the database');

  const uploaded = await upload(admin, '../Accès srv1 €.rdp', rdp);
  assert.equal(uploaded.status, 201, uploaded.bytes.toString());
  assert.equal(uploaded.data.name, 'Accès srv1 €.rdp');
  assert.equal(uploaded.data.has_password, true);
  ok('RDP file uploaded, its saved password is reported');

  // ── Tile and rights ───────────────────────────────────────────────────────
  await refused(admin('POST', '/api/apps', { body: tile({ name: 'No file', kind: 'file' }) }), 400, 'file_missing', 'a file tile needs a file');
  const created = await admin('POST', '/api/apps', { body: tile({ name: 'Server 1', kind: 'file', file_id: uploaded.data.id, groups: ['ops'], url: 'https://ignored.example' }) });
  assert.equal(created.status, 201, created.bytes.toString());
  const id = Number(created.data.id);
  const path = `/api/files/tile/${id}`;
  await refused(admin('POST', '/api/apps', { body: tile({ name: 'Thief', kind: 'file', file_id: uploaded.data.id }) }), 400, 'file_missing', 'a file already on a tile cannot be put on another');
  assert.equal(await sql("SELECT count(*) FROM apps WHERE name = 'Thief'"), '0');

  const got = await inside('GET', path);
  assert.equal(got.status, 200);
  assert.ok(got.bytes.equals(rdp));
  assert.match(got.headers.get('content-disposition'), /^attachment; .*filename\*=UTF-8''Acc%C3%A8s%20srv1%20%E2%82%AC\.rdp/);
  assert.equal(got.headers.get('content-type'), 'application/octet-stream');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(got.headers.get('cache-control'), 'private, no-store');
  ok('the group downloads the file, always as an attachment');

  await refused(outside('GET', path), 404, null, 'another group gets "not found"');
  assert.equal((await outside('GET', path, { headers: { Accept: 'text/html' } })).headers.get('location'), '/?file=unavailable');
  const anonymous = await fetch(base + path, { redirect: 'manual' });
  assert.equal(anonymous.status, 401);
  assert.equal((await fetch(`${base}/uploads/${uploaded.data.id}`)).status, 404);
  ok('nothing without signing in, nor through the address of the logos');
  const listOf = async (as) => (await as('GET', '/api/apps')).data.find((a) => Number(a.id) === id);
  assert.equal(await listOf(outside), undefined);
  assert.deepEqual((await listOf(inside)).file, { name: 'Accès srv1 €.rdp', size: rdp.length });
  assert.equal((await listOf(admin)).file.has_password, true);
  ok('list: hidden from the other group, password warning for administrators only');
  assert.equal(await sql(`SELECT count(*) FROM app_file_chunks WHERE position('srv1'::bytea in bytes) > 0 OR position(decode('7300720076003100','hex') in bytes) > 0`), '0');
  ok('content encrypted in the database');

  // ── End date ──────────────────────────────────────────────────────────────
  const save = (fields) => admin('PUT', `/api/apps/${id}`, { body: tile({ name: 'Server 1', groups: ['ops'], ...fields }) });
  assert.equal((await save({ expires_at: new Date(Date.now() - 60_000).toISOString() })).status, 200);
  await refused(inside('GET', path), 404, null, 'after the end date: no download');
  assert.equal(await listOf(inside), undefined);
  assert.equal((await listOf(admin)).expired, true);
  assert.equal((await save({})).status, 200);
  assert.equal((await listOf(admin)).expired, true);
  ok('saving without an end date does not remove it');
  assert.equal((await save({ expires_at: '' })).status, 200);
  assert.ok(await listOf(inside));
  ok('end date removed: the tile is back');

  // ── Replacement by a large file, download cancelled ───────────────────────
  const large = crypto.randomBytes(25 * MB + 123);
  large.write('%PDF-1.7');
  const second = await upload(admin, 'Guide.pdf', large);
  assert.equal(second.status, 201, second.bytes.toString());
  assert.equal((await save({ file_id: second.data.id })).status, 200);
  assert.equal(await sql(`SELECT count(*) FROM app_files WHERE id = '${uploaded.data.id}'`), '0');
  assert.ok((await inside('GET', path)).bytes.equals(large));
  ok('replaced by a 25 MB file, identical once downloaded');
  assert.equal(await sql(`SELECT count(*) FROM audit_log WHERE action = 'file.download' AND user_email = 'files-in@example.com'`), '2');
  assert.equal(await sql(`SELECT count(*) FROM audit_log WHERE action = 'file.download' AND user_email = 'files-out@example.com'`), '0');
  ok('audit log: downloads recorded');

  // ── Accepted types ────────────────────────────────────────────────────────
  await refused(setTypes('pdf ps1'), 400, 'file_ext_blocked', 'a blocked type cannot be allowed');
  await refused(inside('PUT', '/api/files/extensions', { body: { extensions: 'pdf' } }), 403, null, 'a user cannot change the types');
  assert.deepEqual((await setTypes('.rdp pdf docx')).data.extensions, ['rdp', 'pdf', 'docx']);
  await admin('PUT', '/api/settings', { body: { file_extensions: 'exe' } });
  await sql("UPDATE settings SET value = value || ' exe' WHERE key = 'file_extensions'");
  assert.deepEqual((await admin('GET', '/api/files')).data.extensions, ['rdp', 'pdf', 'docx']);
  await refused(upload(admin, 'a.exe', rdp), 400, 'file_type', 'a blocked type stays blocked, even written in the settings');

  // ── Picture of the sign-in page ──────────────────────────────────────────
  const picture = (content, type) => {
    const fd = new FormData();
    fd.append('image', new Blob([content], { type }), 'picture');
    return fd;
  };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="80"><rect width="60" height="80" fill="#c00"/></svg>';
  assert.equal((await inside('POST', '/api/settings/login-image', { body: picture(svg, 'image/svg+xml') })).status, 403);
  await refused(admin('POST', '/api/settings/login-image', { body: picture('not a picture', 'image/png') }), 400, 'image_unreadable', 'sign-in page: unreadable picture refused');
  const shown = await admin('POST', '/api/settings/login-image', { body: picture(svg, 'image/svg+xml') });
  assert.equal(shown.status, 200);
  const open = await fetch(`${base}/api/settings/public`).then((res) => res.json());
  assert.equal(open.login_image_path, shown.data.path);
  assert.equal((await fetch(base + open.login_image_path)).headers.get('content-type'), 'image/webp');
  await admin('PUT', '/api/settings', { body: { login_image_path: '', login_image_text: '0' } });
  assert.deepEqual(await fetch(`${base}/api/settings/public`).then((res) => res.json()).then((s) => [s.login_image_path, s.login_image_text]), ['', '0']);
  await admin('PUT', '/api/settings', { body: { login_image_text: '1' } });
  ok('sign-in page: picture converted, shown without signing in, removed');

  // ── Public API: reads the tile, never replaces it by a link ───────────────
  assert.equal((await admin('PUT', '/api/api-tokens/enabled', { body: { enabled: true } })).status, 200);
  const { status: tokenStatus, data: made } = await admin('POST', '/api/api-tokens', { body: { name: 'files', scope: 'write', days: 30 } });
  assert.equal(tokenStatus, 201, JSON.stringify(made));
  const api = (method, body, target = id) => fetch(`${base}/api/v1/apps/${target}`, {
    method, headers: { Authorization: `Bearer ${made.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  }).then(async (res) => ({ status: res.status, data: await res.json() }));
  const seen = await api('GET');
  assert.deepEqual([seen.data.kind, seen.data.url, seen.data.file], ['file', '', { name: 'Guide.pdf', size: large.length }]);
  assert.equal((await api('PUT', { name: 'x', url: 'https://x.example' })).data.code, 'file_tile');
  assert.equal((await api('PATCH', { url: 'https://x.example' })).data.code, 'file_tile');
  assert.equal((await api('PATCH', { expires_at: '2020-01-01T00:00:00Z' })).status, 200);
  await refused(inside('GET', path), 404, null, 'API: end date set, the file is closed');
  assert.equal((await api('PATCH', { expires_at: null })).data.expires_at, null);
  const link = await admin('POST', '/api/apps', { body: tile({ name: 'Link', url: 'https://x.example', expires_at: '2030-01-01T00:00:00Z' }) });
  assert.equal((await api('PUT', { name: 'Link', url: 'https://y.example' }, link.data.id)).data.expires_at, '2030-01-01T00:00:00.000Z');
  ok('API: PUT does not turn a file into a link, and keeps the end date');
  await admin('PUT', '/api/api-tokens/enabled', { body: { enabled: false } });

  // ── Export and import ─────────────────────────────────────────────────────
  const exported = (await admin('GET', '/api/backup/export')).bytes.toString();
  assert.ok(exported.length < 20 * MB);
  const load = async () => (await admin('POST', '/api/backup/import', { body: exported, headers: { 'Content-Type': 'text/plain' } })).data;
  assert.equal((await load()).filesMissing, 0);
  const restored = (await inside('GET', '/api/apps')).data.find((a) => a.name === 'Server 1');
  assert.ok((await inside('GET', `/api/files/tile/${restored.id}`)).bytes.equals(large));
  ok('import: the file goes back to its tile');
  assert.equal((await admin('DELETE', `/api/apps/${restored.id}`)).status, 204);
  assert.equal(await sql('SELECT count(*) FROM app_file_chunks'), '0');
  ok('deleting the tile deletes the file');
  assert.equal((await load()).filesMissing, 1);
  const orphan = (await admin('GET', '/api/apps')).data.find((a) => a.name === 'Server 1');
  assert.equal(orphan.file, null);
  assert.equal((await inside('GET', '/api/apps')).data.some((a) => a.name === 'Server 1'), false);
  ok('import without the file: tile kept for administrators, hidden from users');
  await admin('DELETE', `/api/apps/${orphan.id}`);
  await setTypes('rdp ica jnlp vnc remmina pdf');
}

main().then(() => { console.log('File tiles: all checks passed'); return pool?.end(); })
  .catch((err) => { console.error(err); process.exit(1); });
