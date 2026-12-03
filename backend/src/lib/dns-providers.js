'use strict';

// TXT records of the ACME dns-01 challenge, created and removed through the API
// of the domain host (OVHcloud, Cloudflare, Gandi, IONOS). Optional: without it,
// the administrator creates the records by hand (see lib/acme.js).
//
// Used by lib/acme.js through three functions: add(), remove() and test(). They
// take the host name ('ovh'…), its credentials (decrypted, as typed by the
// administrator) and the records [{ record: '_acme-challenge.example.com',
// value: '…' }].
//
// Adding a domain host: write an object like those below and add it to
// PROVIDERS, then the same name in: a new migration that widens the CHECK of
// acme.dns_provider (never edit an applied migration), the route's enum
// (routes/tls.js), the PROVIDERS list of the interface (AcmeForm.jsx), its
// texts (dns_help_<name>, dns_field_<field>) and a test
// (backend/test/dns-providers.test.js). The object has:
//   label    shown in messages;
//   fields   names of the credentials, all required (checked in lib/acme.js);
//   client(credentials, http) → { add(records), remove(created) }:
//     add      creates the records and returns what remove() needs to delete
//              exactly those (identifiers, values): it is stored in the database
//              (acme.dns_created) and used later, possibly by another node;
//     remove   deletes them; a record already gone (404) is not an error.
//
// Every request goes through `http` (the guarded HTTPS client of
// acme-client.js: HTTPS only, no internal address, size and time limits). The
// tests replace it with an imitation of each API, so nothing here opens a
// connection by itself.

const crypto = require('node:crypto');
const { request: httpsRequest } = require('./acme-client');

class DnsApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'DnsApiError';
    this.status = status;
  }
}

const ok = (res) => res.status >= 200 && res.status < 300;

// The challenge name without its prefix: "_acme-challenge.portal.example.com"
// → "portal.example.com" (for messages)
const challenged = (record) => record.replace(/^_acme-challenge\./, '');

// The name the record belongs to, without the wildcard: "_acme-challenge.a.example.com"
// → candidates "a.example.com", "example.com" (a zone is never a single label)
function zoneCandidates(record) {
  const labels = record.replace(/^_acme-challenge\./, '').split('.');
  const list = [];
  for (let i = 0; i < labels.length - 1; i++) list.push(labels.slice(i).join('.'));
  return list;
}

// Longest zone of the list that contains the record
function zoneOf(record, zones) {
  const name = record.toLowerCase();
  const found = zones
    .map((z) => String(z).toLowerCase().replace(/\.$/, ''))
    .filter((z) => name.endsWith(`.${z}`))
    .sort((a, b) => b.length - a.length)[0];
  if (!found) throw new DnsApiError(`No DNS zone of this account contains ${challenged(record)}`);
  return found;
}

// Name inside the zone, for the APIs that want it: "_acme-challenge.portal"
// in the zone "example.com"
const relative = (record, zone) => record.slice(0, -(zone.length + 1));

// Some APIs return TXT values between double quotes (DNS zone file syntax)
const unquote = (value) => String(value).replace(/^"(.*)"$/, '$1');

// Error of an API, with its own reason when it gives one. Each host has its own
// shape: Cloudflare { errors: [{ message }] }, Gandi and OVHcloud { message },
// IONOS [{ message }]; otherwise the start of the raw answer.
function errorOf(res, fallback) {
  const d = res.data;
  const message = d?.errors?.[0]?.message || d?.message || d?.[0]?.message || d?.cause
    || (typeof d === 'object' && d?.errors?.[0]?.description) || res.text?.slice(0, 200) || fallback;
  return new DnsApiError(`${fallback}: ${message} (HTTP ${res.status})`, res.status);
}

// ── Cloudflare: API token limited to "Zone · DNS · Edit" ─────────────────────
// The zone is looked up by name, from the most precise to the parent domain.
// Cloudflare wants the TXT content between double quotes; 120 s is its minimum
// TTL.
const cloudflare = {
  label: 'Cloudflare',
  fields: ['token'],
  client(credentials, http) {
    const base = 'https://api.cloudflare.com/client/v4';
    const headers = { Authorization: `Bearer ${credentials.token}` };
    const call = (method, path, body) => http(method, `${base}${path}`, { body, headers, contentType: 'application/json' });
    return {
      async zone(record) {
        for (const name of zoneCandidates(record)) {
          const res = await call('GET', `/zones?name=${encodeURIComponent(name)}`);
          if (!ok(res)) throw errorOf(res, 'Cloudflare refused the zone lookup');
          if (res.data?.result?.length) return { id: res.data.result[0].id, name };
        }
        throw new DnsApiError(`No Cloudflare zone of this token contains ${challenged(record)}`);
      },
      async add(records) {
        const created = [];
        for (const { record, value } of records) {
          const zone = await this.zone(record);
          const res = await call('POST', `/zones/${zone.id}/dns_records`, { type: 'TXT', name: record, content: `"${value}"`, ttl: 120 });
          if (!ok(res) || !res.data?.result?.id) throw errorOf(res, 'Cloudflare refused the record');
          created.push({ zone: zone.id, id: res.data.result.id });
        }
        return created;
      },
      async remove(created) {
        for (const { zone, id } of created) {
          const res = await call('DELETE', `/zones/${zone}/dns_records/${id}`);
          if (!ok(res) && res.status !== 404) throw errorOf(res, 'Cloudflare refused to delete the record');
        }
      },
    };
  },
};

// ── Gandi LiveDNS: personal access token with "Manage domain technical
// configurations" ──────────────────────────────────────────────────────────────
// Gandi handles all the TXT values of one name together (an "rrset"): adding
// means reading the list, adding ours and writing it back. 300 s is its minimum
// TTL.
const gandi = {
  label: 'Gandi',
  fields: ['token'],
  client(credentials, http) {
    const base = 'https://api.gandi.net/v5/livedns';
    const headers = { Authorization: `Bearer ${credentials.token}` };
    const call = (method, path, body) => http(method, `${base}${path}`, { body, headers, contentType: 'application/json' });
    const rrset = (zone, name) => `/domains/${encodeURIComponent(zone)}/records/${encodeURIComponent(name)}/TXT`;
    async function values(zone, name) {
      const res = await call('GET', rrset(zone, name));
      if (res.status === 404) return [];
      if (!ok(res)) throw errorOf(res, 'Gandi refused to read the records');
      return (res.data?.rrset_values || []).map(unquote);
    }
    async function write(zone, name, list) {
      const res = list.length
        ? await call('PUT', rrset(zone, name), { rrset_values: list, rrset_ttl: 300 })
        : await call('DELETE', rrset(zone, name));
      if (!ok(res) && !(res.status === 404 && !list.length)) throw errorOf(res, 'Gandi refused the record');
    }
    return {
      async zone(record) {
        for (const name of zoneCandidates(record)) {
          const res = await call('GET', `/domains/${encodeURIComponent(name)}`);
          if (ok(res)) return name;
          if (res.status !== 404) throw errorOf(res, 'Gandi refused the domain lookup');
        }
        throw new DnsApiError(`No Gandi domain of this token contains ${challenged(record)}`);
      },
      // A name and its wildcard share the record: one list of values per name
      async add(records) {
        const groups = new Map();
        for (const { record, value } of records) {
          const zone = await this.zone(record);
          const key = `${zone} ${record}`;
          if (!groups.has(key)) groups.set(key, { zone, name: relative(record, zone), values: [] });
          groups.get(key).values.push(value);
        }
        const created = [];
        for (const group of groups.values()) {
          const current = await values(group.zone, group.name);
          await write(group.zone, group.name, [...new Set([...current, ...group.values])]);
          created.push(group);
        }
        return created;
      },
      // Only the values the portal added: other values of the name stay
      async remove(created) {
        for (const { zone, name, values: ours } of created) {
          const current = await values(zone, name);
          await write(zone, name, current.filter((v) => !ours.includes(v)));
        }
      },
    };
  },
};

// ── IONOS: API key from developer.hosting.ionos.com, shown as a public prefix
// and a secret; the API wants them joined: "prefix.secret" ─────────────────────
const ionosKey = ({ prefix, secret }) => {
  const p = String(prefix).trim();
  const s = String(secret).trim();
  // The whole key pasted in one of the fields: keep it as it is
  if (s.startsWith(`${p}.`)) return s;
  if (p.endsWith(`.${s}`)) return p;
  return `${p}.${s}`;
};

// The zone list is read once per client. 300 s is the minimum TTL. Records are
// deleted by identifier, given in the answer to their creation.
const ionos = {
  label: 'IONOS',
  fields: ['prefix', 'secret'],
  client(credentials, http) {
    const base = 'https://api.hosting.ionos.com/dns/v1';
    const headers = { 'X-API-Key': ionosKey(credentials) };
    const call = (method, path, body) => http(method, `${base}${path}`, { body, headers, contentType: 'application/json' });
    let zones = null;
    return {
      async zone(record) {
        if (!zones) {
          const res = await call('GET', '/zones');
          if (!ok(res) || !Array.isArray(res.data)) throw errorOf(res, 'IONOS refused the zone list');
          zones = res.data;
        }
        const name = zoneOf(record, zones.map((z) => z.name));
        return zones.find((z) => z.name.toLowerCase().replace(/\.$/, '') === name);
      },
      async add(records) {
        const created = [];
        for (const { record, value } of records) {
          const zone = await this.zone(record);
          const res = await call('POST', `/zones/${zone.id}/records`, [{ name: record, type: 'TXT', content: value, ttl: 300, disabled: false }]);
          if (!ok(res)) throw errorOf(res, 'IONOS refused the record');
          let id = Array.isArray(res.data) ? res.data[0]?.id : null;
          if (!id) {
            // The answer did not give the identifier: look the record up
            const found = await call('GET', `/zones/${zone.id}?suffix=${encodeURIComponent(record)}&recordType=TXT`);
            id = (found.data?.records || []).find((r) => r.name === record && unquote(r.content) === value)?.id;
          }
          if (!id) throw new DnsApiError(`IONOS created no record ${record}`);
          created.push({ zone: zone.id, id });
        }
        return created;
      },
      async remove(created) {
        for (const { zone, id } of created) {
          const res = await call('DELETE', `/zones/${zone}/records/${id}`);
          if (!ok(res) && res.status !== 404) throw errorOf(res, 'IONOS refused to delete the record');
        }
      },
    };
  },
};

// ── OVHcloud: application key, secret and consumer key limited to the zone ──
// Every request is signed with the secrets and the time of the OVHcloud server
// (a request more than a few seconds off is refused, hence the clock offset
// read once from /auth/time). Changes are only published after a "refresh" of
// the zone.
const OVH_ENDPOINTS = {
  'ovh-eu': 'https://eu.api.ovh.com/1.0',
  'ovh-ca': 'https://ca.api.ovh.com/1.0',
  'ovh-us': 'https://api.us.ovhcloud.com/1.0',
};

const ovh = {
  label: 'OVHcloud',
  fields: ['endpoint', 'applicationKey', 'applicationSecret', 'consumerKey'],
  client(credentials, http) {
    const base = OVH_ENDPOINTS[credentials.endpoint];
    if (!base) throw new DnsApiError('Unknown OVHcloud region');
    let delta = null;   // OVH time - local time, in seconds
    async function call(method, path, body) {
      const url = `${base}${path}`;
      if (delta === null) {
        const time = await http('GET', `${base}/auth/time`, {});
        if (!ok(time)) throw errorOf(time, 'OVHcloud does not answer');
        delta = Number(time.text) - Math.floor(Date.now() / 1000);
      }
      const timestamp = String(Math.floor(Date.now() / 1000) + delta);
      const payload = body === undefined ? '' : JSON.stringify(body);
      // The OVHcloud API defines this signature ("$1$" + SHA-1 of the application
      // secret, consumer key, request and time): another algorithm is refused.
      // Its strength rests on the secret, not on SHA-1 collisions.
      const signature = '$1$' + crypto.createHash('sha1') // NOSONAR: algorithm imposed by the OVHcloud API
        .update([credentials.applicationSecret, credentials.consumerKey, method, url, payload, timestamp].join('+'))
        .digest('hex');
      return http(method, url, {
        body: body === undefined ? undefined : payload, contentType: 'application/json',
        headers: {
          'X-Ovh-Application': credentials.applicationKey, 'X-Ovh-Consumer': credentials.consumerKey,
          'X-Ovh-Timestamp': timestamp, 'X-Ovh-Signature': signature,
        },
      });
    }
    let zones = null;
    const refresh = async (zone) => {
      const res = await call('POST', `/domain/zone/${encodeURIComponent(zone)}/refresh`);
      if (!ok(res)) throw errorOf(res, 'OVHcloud refused to apply the zone');
    };
    return {
      async zone(record) {
        if (!zones) {
          const res = await call('GET', '/domain/zone');
          if (!ok(res) || !Array.isArray(res.data)) throw errorOf(res, 'OVHcloud refused the zone list');
          zones = res.data;
        }
        return zoneOf(record, zones);
      },
      async add(records) {
        const created = [];
        for (const { record, value } of records) {
          const zone = await this.zone(record);
          const res = await call('POST', `/domain/zone/${encodeURIComponent(zone)}/record`,
            { fieldType: 'TXT', subDomain: relative(record, zone), target: value, ttl: 60 });
          if (!ok(res) || !res.data?.id) throw errorOf(res, 'OVHcloud refused the record');
          created.push({ zone, id: res.data.id });
        }
        for (const zone of new Set(created.map((c) => c.zone))) await refresh(zone);
        return created;
      },
      async remove(created) {
        for (const { zone, id } of created) {
          const res = await call('DELETE', `/domain/zone/${encodeURIComponent(zone)}/record/${id}`);
          if (!ok(res) && res.status !== 404) throw errorOf(res, 'OVHcloud refused to delete the record');
        }
        for (const zone of new Set(created.map((c) => c.zone))) await refresh(zone);
      },
    };
  },
};

const PROVIDERS = { ovh, cloudflare, gandi, ionos };

function providerOf(name) {
  const provider = PROVIDERS[name];
  if (!provider) throw new DnsApiError(`Unknown domain host: ${name}`);
  return provider;
}

const defaultHttp = (method, url, options) => httpsRequest(method, url, options);

// Network errors (DNS, timeout, refused address) become DnsApiError too, so that
// lib/acme.js handles one kind of failure: "the domain host did not do it"
async function guarded(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof DnsApiError) throw err;
    throw new DnsApiError(err.message);
  }
}

// records: [{ record, value }] → what remove() needs
const add = (name, credentials, records, http = defaultHttp) =>
  guarded(() => providerOf(name).client(credentials, http).add(records));

const remove = (name, credentials, created, http = defaultHttp) =>
  guarded(() => providerOf(name).client(credentials, http).remove(created));

// Connection test: a TXT record created then deleted for each name, which proves
// both the access and the right to write
async function test(name, credentials, records, http = defaultHttp) {
  return guarded(async () => {
    const client = providerOf(name).client(credentials, http);
    const created = await client.add(records);
    await client.remove(created);
  });
}

module.exports = { PROVIDERS, OVH_ENDPOINTS, DnsApiError, add, remove, test, zoneCandidates, zoneOf };
