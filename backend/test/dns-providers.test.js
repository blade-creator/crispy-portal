'use strict';

// Domain host APIs against in-memory imitations: request shapes, zone lookup,
// creation, removal of only what the portal created. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dnsApi = require('../src/lib/dns-providers');

const RECORDS = [
  { record: '_acme-challenge.portal.example.com', value: 'value-a' },
  { record: '_acme-challenge.example.com', value: 'value-b' },          // *.example.com
  { record: '_acme-challenge.example.com', value: 'value-c' },          // example.com
];

// Imitation: routes [method, RegExp, handler(match, body, headers)] → { status, data }
function fake(routes) {
  const calls = [];
  const http = async (method, url, { body, headers = {} } = {}) => {
    const parsed = typeof body === 'string' ? JSON.parse(body || 'null') : body;
    calls.push({ method, url, body: parsed, raw: body, headers });
    for (const [m, pattern, handler] of routes) {
      const match = method === m && url.match(pattern);
      if (match) {
        const { status = 200, data = null } = handler(match, parsed, headers) || {};
        return { status, data, text: typeof data === 'object' ? JSON.stringify(data) : String(data) };
      }
    }
    return { status: 404, data: { message: 'not found' }, text: 'not found' };
  };
  return { http, calls };
}

test('zone candidates and longest zone', () => {
  assert.deepEqual(dnsApi.zoneCandidates('_acme-challenge.a.b.example.com'), ['a.b.example.com', 'b.example.com', 'example.com']);
  assert.equal(dnsApi.zoneOf('_acme-challenge.a.example.com', ['example.com', 'a.example.com', 'other.com']), 'a.example.com');
  assert.throws(() => dnsApi.zoneOf('_acme-challenge.a.example.org', ['example.com']), /No DNS zone/);
});

test('Cloudflare: token, quoted content, removal by id', async () => {
  const records = new Map();
  let next = 1;
  const { http, calls } = fake([
    ['GET', /\/zones\?name=([^&]+)$/, (m) => ({ data: { success: true, result: m[1] === 'example.com' ? [{ id: 'z1' }] : [] } })],
    ['POST', /\/zones\/z1\/dns_records$/, (m, body) => { const id = `r${next++}`; records.set(id, body); return { data: { success: true, result: { id } } }; }],
    ['DELETE', /\/zones\/z1\/dns_records\/(\w+)$/, (m) => { records.delete(m[1]); return { data: { success: true } }; }],
  ]);
  const created = await dnsApi.add('cloudflare', { token: 'tok' }, RECORDS, http);
  assert.equal(created.length, 3);
  assert.equal(calls[0].headers.Authorization, 'Bearer tok');
  assert.deepEqual([...records.values()][0], { type: 'TXT', name: '_acme-challenge.portal.example.com', content: '"value-a"', ttl: 120 });
  await dnsApi.remove('cloudflare', { token: 'tok' }, created, http);
  assert.equal(records.size, 0);
});

test('Cloudflare: zone not reachable with this token', async () => {
  const { http } = fake([['GET', /\/zones\?name=/, () => ({ data: { success: true, result: [] } })]]);
  await assert.rejects(dnsApi.add('cloudflare', { token: 't' }, RECORDS, http), /No Cloudflare zone/);
});

test('Gandi: one list per name, other values kept', async () => {
  const rrsets = new Map([['example.com _acme-challenge', ['"someone-else"']]]);
  const { http, calls } = fake([
    ['GET', /\/livedns\/domains\/([^/]+)$/, (m) => (m[1] === 'example.com' ? { data: { fqdn: 'example.com' } } : { status: 404 })],
    ['GET', /\/domains\/([^/]+)\/records\/([^/]+)\/TXT$/, (m) => {
      const v = rrsets.get(`${m[1]} ${decodeURIComponent(m[2])}`);
      return v ? { data: { rrset_values: v } } : { status: 404 };
    }],
    ['PUT', /\/domains\/([^/]+)\/records\/([^/]+)\/TXT$/, (m, body) => { rrsets.set(`${m[1]} ${decodeURIComponent(m[2])}`, body.rrset_values); return { status: 201 }; }],
    ['DELETE', /\/domains\/([^/]+)\/records\/([^/]+)\/TXT$/, (m) => { rrsets.delete(`${m[1]} ${decodeURIComponent(m[2])}`); return { status: 204 }; }],
  ]);
  const created = await dnsApi.add('gandi', { token: 'pat' }, RECORDS, http);
  assert.equal(calls[0].headers.Authorization, 'Bearer pat');
  assert.deepEqual(rrsets.get('example.com _acme-challenge'), ['someone-else', 'value-b', 'value-c']);
  assert.deepEqual(rrsets.get('example.com _acme-challenge.portal'), ['value-a']);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.rrset_ttl, 300);
  await dnsApi.remove('gandi', { token: 'pat' }, created, http);
  assert.deepEqual(rrsets.get('example.com _acme-challenge'), ['someone-else']);
  assert.equal(rrsets.has('example.com _acme-challenge.portal'), false);
});

test('IONOS: API key header, zone list, removal by id', async () => {
  const records = new Map();
  let next = 1;
  const { http, calls } = fake([
    ['GET', /\/dns\/v1\/zones$/, () => ({ data: [{ id: 'zz', name: 'example.com' }, { id: 'zo', name: 'other.com' }] })],
    ['POST', /\/zones\/zz\/records$/, (m, body) => {
      const out = body.map((r) => { const id = `i${next++}`; records.set(id, r); return { ...r, id }; });
      return { status: 201, data: out };
    }],
    ['DELETE', /\/zones\/zz\/records\/(\w+)$/, (m) => { records.delete(m[1]); return {}; }],
  ]);
  const credentials = { prefix: 'pre', secret: 'secret' };
  const created = await dnsApi.add('ionos', credentials, RECORDS, http);
  assert.equal(calls[0].headers['X-API-Key'], 'pre.secret', 'prefix and secret joined with a dot');
  assert.equal(calls.filter((c) => c.url.endsWith('/zones')).length, 1, 'zone list read once');
  assert.deepEqual([...records.values()][0], { name: '_acme-challenge.portal.example.com', type: 'TXT', content: 'value-a', ttl: 300, disabled: false });
  await dnsApi.remove('ionos', credentials, created, http);
  assert.equal(records.size, 0);
  // The whole key pasted as the secret is not doubled
  const again = fake([['GET', /\/dns\/v1\/zones$/, () => ({ data: [] })]]);
  await assert.rejects(dnsApi.add('ionos', { prefix: 'pre', secret: 'pre.secret' }, RECORDS, again.http), /No DNS zone/);
  assert.equal(again.calls[0].headers['X-API-Key'], 'pre.secret');
});

test('OVHcloud: signed requests, relative names, zone refreshed', async () => {
  const credentials = { endpoint: 'ovh-eu', applicationKey: 'AK', applicationSecret: 'AS', consumerKey: 'CK' };
  const records = new Map();
  let refreshed = 0;
  let next = 1;
  const { http, calls } = fake([
    ['GET', /\/auth\/time$/, () => ({ data: Math.floor(Date.now() / 1000) + 30 })],
    ['GET', /\/domain\/zone$/, () => ({ data: ['example.com'] })],
    ['POST', /\/domain\/zone\/example\.com\/record$/, (m, body) => { const id = next++; records.set(id, body); return { data: { id, ...body } }; }],
    ['POST', /\/domain\/zone\/example\.com\/refresh$/, () => { refreshed++; return {}; }],
    ['DELETE', /\/domain\/zone\/example\.com\/record\/(\d+)$/, (m) => { records.delete(Number(m[1])); return {}; }],
  ]);
  const created = await dnsApi.add('ovh', credentials, RECORDS, http);
  assert.deepEqual(records.get(1), { fieldType: 'TXT', subDomain: '_acme-challenge.portal', target: 'value-a', ttl: 60 });
  assert.equal(records.get(2).subDomain, '_acme-challenge');
  assert.equal(refreshed, 1);
  // Signature: "$1$" + sha1(secret+consumer+method+url+body+timestamp), with OVH's clock
  const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/record'));
  const h = post.headers;
  assert.ok(Math.abs(Number(h['X-Ovh-Timestamp']) - (Math.floor(Date.now() / 1000) + 30)) <= 1);
  const expected = '$1$' + crypto.createHash('sha1')
    .update(['AS', 'CK', 'POST', post.url, post.raw, h['X-Ovh-Timestamp']].join('+')).digest('hex');
  assert.equal(h['X-Ovh-Signature'], expected);
  assert.equal(h['X-Ovh-Application'], 'AK');
  await dnsApi.remove('ovh', credentials, created, http);
  assert.equal(records.size, 0);
  assert.equal(refreshed, 2);
});

test('refusals and network errors become DnsApiError with the reason', async () => {
  const refusing = fake([['GET', /\/zones\?name=/, () => ({ status: 403, data: { success: false, errors: [{ message: 'Authentication error' }] } })]]);
  await assert.rejects(dnsApi.add('cloudflare', { token: 'bad' }, RECORDS, refusing.http),
    (err) => err instanceof dnsApi.DnsApiError && /Authentication error/.test(err.message) && /403/.test(err.message));
  const down = async () => { throw new Error('getaddrinfo ENOTFOUND api.gandi.net'); };
  await assert.rejects(dnsApi.add('gandi', { token: 't' }, RECORDS, down), (err) => err instanceof dnsApi.DnsApiError && /ENOTFOUND/.test(err.message));
});

test('connection test creates then removes', async () => {
  const records = new Map();
  const { http } = fake([
    ['GET', /\/dns\/v1\/zones$/, () => ({ data: [{ id: 'zz', name: 'example.com' }] })],
    ['POST', /\/zones\/zz\/records$/, (m, body) => { records.set('x', body[0]); return { data: [{ id: 'x' }] }; }],
    ['DELETE', /\/zones\/zz\/records\/x$/, () => { records.delete('x'); return {}; }],
  ]);
  await dnsApi.test('ionos', { prefix: 'p', secret: 'k' }, [RECORDS[0]], http);
  assert.equal(records.size, 0);
});
