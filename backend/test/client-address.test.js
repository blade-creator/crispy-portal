'use strict';

// Address of the client (1.15.0): X-Forwarded-For is believed only from an
// HAProxy, and only its last entry; TRUSTED_PROXIES adds one reverse proxy in
// front. Also the address lists of the API tokens.
// Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientAddress } = require('../src/lib/client-address');
const tokens = require('../src/lib/api-tokens');

// A container on the Docker network 172.20.0.0/16, in a cluster of 3 nodes
const interfaces = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, cidr: '127.0.0.1/8' }],
  eth0: [{ address: '172.20.0.5', family: 'IPv4', internal: false, cidr: '172.20.0.5/16' }],
};
const env = { NODE1_IP: '192.0.2.11', NODE2_IP: '192.0.2.12', NODE3_IP: '192.0.2.13' };
const request = (socket, forwarded) => ({
  socket: { remoteAddress: socket },
  headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
});

// What Express does with the trust function: walk back while it says "proxy"
function expressAddress(trust, req) {
  const chain = [req.socket.remoteAddress,
    ...String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean).reverse()];
  let i = 0;
  while (i < chain.length - 1 && trust(chain[i], i)) i++;
  return chain[i];
}

test('through the local HAProxy: the address HAProxy appended', () => {
  const { trust, connectionAddress } = createClientAddress({ env, interfaces });
  const req = request('::ffff:172.20.0.3', '203.0.113.9');
  assert.equal(connectionAddress(req), '203.0.113.9');
  assert.equal(expressAddress(trust, req), '203.0.113.9');
});

test('a client cannot choose its address by sending X-Forwarded-For', () => {
  const { trust, connectionAddress } = createClientAddress({ env, interfaces });
  // The client sent "10.0.0.1", HAProxy appended the real address
  const req = request('172.20.0.3', '10.0.0.1, 203.0.113.9');
  assert.equal(connectionAddress(req), '203.0.113.9');
  assert.equal(expressAddress(trust, req), '203.0.113.9');
});

test('through the HAProxy of another node', () => {
  const { connectionAddress } = createClientAddress({ env, interfaces });
  assert.equal(connectionAddress(request('192.0.2.12', '10.0.0.1, 203.0.113.9')), '203.0.113.9');
});

test('directly on port 3000: the header is ignored', () => {
  const { trust, connectionAddress } = createClientAddress({ env, interfaces });
  const req = request('198.51.100.20', '192.0.2.11, 10.0.0.1');
  assert.equal(connectionAddress(req), '198.51.100.20');
  assert.equal(expressAddress(trust, req), '198.51.100.20');
});

test('the Docker gateway (the host itself) is not an HAProxy', () => {
  const { isHaproxy } = createClientAddress({ env, interfaces });
  assert.equal(isHaproxy('172.20.0.1'), false);
  assert.equal(isHaproxy('172.20.0.3'), true);
});

test('TRUSTED_PROXIES: the visitor behind a declared reverse proxy', () => {
  const { trust, connectionAddress } = createClientAddress({ env: { ...env, TRUSTED_PROXIES: '10.1.0.0/24' }, interfaces });
  const req = request('172.20.0.3', '203.0.113.9, 10.1.0.4');
  assert.equal(expressAddress(trust, req), '203.0.113.9');
  // Not for the API address lists: they see the address HAProxy saw
  assert.equal(connectionAddress(req), '10.1.0.4');
  // A request that did not come through that proxy keeps its own address
  assert.equal(expressAddress(trust, request('172.20.0.3', '203.0.113.9, 198.51.100.1')), '198.51.100.1');
});

test('TRUSTED_PROXIES: invalid entries are reported', () => {
  const { invalid } = createClientAddress({ env: { TRUSTED_PROXIES: '10.0.0.1, nope, 10.0.0.0/40' }, interfaces: {} });
  assert.deepEqual(invalid, ['nope', '10.0.0.0/40']);
});

test('token address lists: parsing', () => {
  assert.deepEqual(tokens.parseAddresses('192.0.2.0/24\n198.51.100.7, 198.51.100.7 2001:db8::/32'),
    ['192.0.2.0/24', '198.51.100.7', '2001:db8::/32']);
  assert.deepEqual(tokens.parseAddresses(''), []);
  for (const bad of ['192.0.2.300', '10.0.0.0/33', 'example.com', '10.0.0.1/8/2']) {
    assert.throws(() => tokens.parseAddresses(bad), /not an address or a network/, bad);
  }
  assert.throws(() => tokens.parseAddresses(Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join(',')), /At most 20/);
});

test('token address lists: matching', () => {
  const list = '192.0.2.0/24\n198.51.100.7\n2001:db8::/32';
  assert.equal(tokens.allows(list, '192.0.2.200'), true);
  assert.equal(tokens.allows(list, '::ffff:198.51.100.7'), true);
  assert.equal(tokens.allows(list, '2001:db8::1'), true);
  assert.equal(tokens.allows(list, '198.51.100.8'), false);
  assert.equal(tokens.allows('', '203.0.113.1'), true, 'empty list: any address');
});

test('tokens: format, hash, refused before any database access', async () => {
  const token = tokens.newToken();
  assert.match(token, tokens.TOKEN_PATTERN);
  assert.notEqual(tokens.newToken(), token);
  assert.equal(tokens.hashOf(token).length, 64);
  assert.equal((await tokens.authenticate(undefined, '203.0.113.1')).code, 'token_missing');
  assert.equal((await tokens.authenticate('Basic abc', '203.0.113.1')).code, 'token_missing');
  assert.equal((await tokens.authenticate('Bearer not-a-token', '203.0.113.1')).code, 'token_invalid');
});
