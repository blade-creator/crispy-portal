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

// GET over HTTP(S) to the address that was checked, not to the name: a second
// DNS answer (DNS rebinding) cannot send the request elsewhere. The name stays
// in the Host header and the TLS server name, so the certificate is checked
// against it. No redirect is followed; the answer is cut at maxBytes.
// Returns { status, text }.
function fetchPinned(url, { maxBytes = 1024 * 1024, timeoutMs = 10000 } = {}) {
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol)) {
    return Promise.reject(new Error('The address must start with http:// or https://'));
  }
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const client = target.protocol === 'https:' ? require('node:https') : require('node:http');
  return resolveAllowed(host).then((address) => new Promise((resolve, reject) => {
    const req = client.request({
      method: 'GET', host: address, port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`, headers: { Host: target.host, 'User-Agent': 'crispy-portal' },
      servername: net.isIP(host) ? undefined : host, timeout: timeoutMs, agent: false,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size <= maxBytes) { chunks.push(chunk); return; }
        // The end event may already be queued: refuse here, then stop reading
        reject(new Error('The answer is too large'));
        res.destroy();
      });
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`No answer from ${target.host}`)));
    req.on('error', reject);
    req.end();
  }));
}

module.exports = { resolveAllowed, isBlocked, fetchPinned };
