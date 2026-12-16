'use strict';

// Address of the client, as Express's "trust proxy" setting.
//
// Requests reach the application through HAProxy: the one of this node (on the
// Docker network) or, in a cluster, the one of another node (from its NODEx_IP).
// HAProxy appends the address it sees to X-Forwarded-For ("option forwardfor").
// What comes before that last entry was written by the client and proves
// nothing: a client can send its own X-Forwarded-For header.
//
// So the application believes X-Forwarded-For only when the connection comes
// from an HAProxy, and then only its last entry. A request that reaches port
// 3000 directly (bypassing HAProxy) keeps the address of its connection.
//
// TRUSTED_PROXIES (optional, comma-separated addresses or networks): reverse
// proxies placed in front of the portal (NGINX, Traefik, F5…). When the address
// HAProxy saw is one of them, the entry that proxy added before it is the
// visitor's address. The proxy must append to X-Forwarded-For or replace it.
//
// connectionAddress(req) ignores TRUSTED_PROXIES: it is the address HAProxy
// saw, which nothing in the request can change (used by the API address lists).

const net = require('node:net');
const os = require('node:os');

// "::ffff:10.0.0.1" (IPv4 seen through an IPv6 socket) → "10.0.0.1"
function plain(address) {
  const value = String(address || '').trim();
  return value.startsWith('::ffff:') && net.isIPv4(value.slice(7)) ? value.slice(7) : value;
}

// Adds "10.0.0.0/24", "10.0.0.7" or "fd00::/8" to a BlockList; false if invalid
function addEntry(list, entry) {
  const [address, bits, extra] = plain(entry).split('/');
  const family = net.isIPv4(address) ? 'ipv4' : net.isIPv6(address) ? 'ipv6' : null;
  if (!family || extra !== undefined) return false;
  if (bits === undefined) {
    list.addAddress(address, family);
    return true;
  }
  const prefix = Number(bits);
  if (!/^\d+$/.test(bits) || prefix > (family === 'ipv4' ? 32 : 128)) return false;
  list.addSubnet(address, prefix, family);
  return true;
}

function contains(list, address) {
  const value = plain(address);
  const family = net.isIPv4(value) ? 'ipv4' : net.isIPv6(value) ? 'ipv6' : null;
  return family !== null && list.check(value, family);
}

// Docker networks of this container. Their first address is the gateway: a
// connection from the host to the published port can come from it, so it is
// not an HAProxy.
function dockerNetworks(interfaces) {
  const networks = [];
  for (const addresses of Object.values(interfaces)) {
    for (const a of addresses || []) {
      if (a.internal || a.family !== 'IPv4' || !a.cidr) continue;
      const bits = Number(a.cidr.split('/')[1]);
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      const base = (toNumber(a.address) & mask) >>> 0;
      networks.push({ base: toText(base), bits, gateway: toText(base + 1) });
    }
  }
  return networks;
}

const toNumber = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const toText = (n) => [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join('.');

// Builds the two checks from the environment (parameters for the tests)
function createClientAddress({ env = process.env, interfaces = os.networkInterfaces() } = {}) {
  const haproxies = new net.BlockList();
  const gateways = new Set();
  for (const { base, bits, gateway } of dockerNetworks(interfaces)) {
    haproxies.addSubnet(base, bits, 'ipv4');
    gateways.add(gateway);
  }
  for (const name of ['NODE1_IP', 'NODE2_IP', 'NODE3_IP']) {
    if (env[name]) addEntry(haproxies, env[name]);
  }

  const external = new net.BlockList();
  const invalid = [];
  for (const entry of String(env.TRUSTED_PROXIES || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!addEntry(external, entry)) invalid.push(entry);
  }

  const isHaproxy = (address) => !gateways.has(plain(address)) && contains(haproxies, address);

  // Express calls it with the connection address (hop 0), then the entries of
  // X-Forwarded-For from the last one; true means "this one is a proxy, look
  // further back"
  function trust(address, hop) {
    if (hop === 0) return isHaproxy(address);
    if (hop === 1) return contains(external, address);
    return false;
  }

  function connectionAddress(req) {
    const socket = plain(req.socket?.remoteAddress);
    if (!isHaproxy(socket)) return socket;
    const entries = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return entries.length ? plain(entries[entries.length - 1]) : socket;
  }

  return { trust, connectionAddress, isHaproxy, invalid };
}

const shared = createClientAddress();

module.exports = {
  trust: shared.trust,
  connectionAddress: shared.connectionAddress,
  invalidTrustedProxies: shared.invalid,
  createClientAddress,
  addEntry,
  contains,
  plain,
};
