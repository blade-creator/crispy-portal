'use strict';

// Outbound connections chosen by an admin (OIDC discovery, syslog) must not
// reach the app container itself or cloud metadata services. Private LAN
// ranges stay allowed: identity providers and syslog servers usually live there.

const dns = require('node:dns').promises;
const net = require('node:net');

const blocked = new net.BlockList();
blocked.addSubnet('0.0.0.0', 8, 'ipv4');        // "this host"
blocked.addSubnet('127.0.0.0', 8, 'ipv4');      // loopback
blocked.addSubnet('169.254.0.0', 16, 'ipv4');   // link-local, cloud metadata (169.254.169.254)
blocked.addSubnet('224.0.0.0', 4, 'ipv4');      // multicast
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');
blocked.addSubnet('fe80::', 10, 'ipv6');        // link-local
blocked.addSubnet('ff00::', 8, 'ipv6');         // multicast
blocked.addSubnet('fd00:ec2::', 32, 'ipv6');    // AWS metadata over IPv6

function isBlocked(address) {
  const family = net.isIPv6(address) ? 'ipv6' : 'ipv4';
  // IPv4-mapped IPv6 (::ffff:127.0.0.1) is checked as IPv4
  const mapped = family === 'ipv6' && /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  return blocked.check(address, family);
}

// Resolves a host name and returns the first address, or throws if any
// address it resolves to is forbidden.
async function resolveAllowed(host) {
  const results = await dns.lookup(host, { all: true });
  if (!results.length) throw new Error(`Cannot resolve ${host}`);
  for (const { address } of results) {
    if (isBlocked(address)) throw new Error(`Destination not allowed: ${host}`);
  }
  return results[0].address;
}

module.exports = { resolveAllowed, isBlocked };
