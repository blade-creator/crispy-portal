'use strict';

// Certificate from a certification authority over ACME, proven by DNS records
// that the administrator creates (dns-01). The settings, the account and the
// order in progress are in the database: any node can continue the work. One
// node at a time acts (advisory lock); the certificate reaches the other nodes
// through the usual synchronisation (lib/https.js).

const dns = require('node:dns');
const { X509Certificate } = require('node:crypto');
const { pool } = require('../db');
const { encrypt, decrypt } = require('./crypto');
const { AcmeClient, AcmeError, generateAccountKey } = require('./acme-client');
const { fromPem, generateKeyAndCsr, describe } = require('./certificates');
const https = require('./https');
const { log } = require('./audit');
const { UserError } = require('./errors');

const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory';
const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory';

const LOCK = 4820116;                    // see MIGRATION_LOCK in db/index.js
const CHECK_INTERVAL_MS = 60 * 60_000;   // renewal check, every hour
const FIRST_CHECK_MS = 60_000;
const RETRY_AFTER_ERROR_MS = 6 * 3600_000;
// Validation, then issuance: both waits stay below the HAProxy server timeout (60 s)
const VALIDATION_WAIT_MS = 25_000;
const REMIND_DAYS = [14, 7, 3, 1, 0];
const DAY = 86400_000;

const logEvent = (event, detail) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...detail }));

const DNS_NAME = /^(\*\.)?(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

function normaliseNames(names) {
  const list = [...new Set(names.map((n) => String(n).trim().toLowerCase().replace(/\.$/, '')).filter(Boolean))];
  if (!list.length) throw new UserError('Give at least one name', 400, 'acme_names');
  if (list.length > 20) throw new UserError('At most 20 names', 400, 'acme_names');
  // An IP address is not a domain name (its last label is a number)
  const wrong = list.find((n) => n.length > 253 || !DNS_NAME.test(n) || /\.\d+$/.test(n));
  if (wrong) throw new UserError(`Not a valid domain name: ${wrong}`, 400, 'acme_names');
  return list;
}

function checkCaCert(pem) {
  if (!pem) return null;
  try {
    new X509Certificate(pem);
  } catch {
    throw new UserError('The authority certificate cannot be read (PEM format expected)', 400, 'acme_ca_cert');
  }
  return pem.trim() + '\n';
}

async function load() {
  const { rows } = await pool.query('SELECT * FROM acme');
  return rows[0] || null;
}

async function update(fields) {
  const keys = Object.keys(fields);
  const set = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  await pool.query(`UPDATE acme SET ${set}, updated_at = now()`, keys.map((k) => fields[k]));
}

const NO_ORDER = { order_url: null, order_expires: null, challenges: null };

// When the certificate should be renewed: a third of its lifetime before the end
function renewalDate(certPem) {
  const { validFrom, validTo } = describe(certPem);
  const from = Date.parse(validFrom);
  const to = Date.parse(validTo);
  return new Date(to - (to - from) / 3);
}

// What the interface shows (no secret)
async function state() {
  const row = await load();
  if (!row) return null;
  const stored = await https.storedCertificate();
  const ours = stored?.source === 'acme';
  return {
    enabled: row.enabled,
    directoryUrl: row.directory_url,
    caCert: Boolean(row.ca_cert),
    email: row.email,
    eabKid: row.eab_kid,
    names: row.names,
    status: row.status,
    records: (row.challenges || []).map(({ name, record, value }) => ({ name, record, value })),
    orderExpires: row.order_expires,
    lastError: row.last_error,
    lastAttempt: row.last_attempt,
    renewAt: ours ? renewalDate(stored.cert).toISOString() : null,
    validTo: ours ? describe(stored.cert).validTo : null,
    actionRequired: row.enabled && row.status !== 'idle',
  };
}

// ── One node at a time ───────────────────────────────────────────────────────
async function exclusive(fn) {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK])).rows[0].ok;
    if (!locked) throw new UserError('Another certificate operation is in progress, try again in a moment', 409, 'acme_busy');
    return await fn();
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
    client.release();
  }
}

// ── Account ──────────────────────────────────────────────────────────────────
async function clientFor(row) {
  const ca = row.ca_cert || null;
  if (row.account_key && row.account_url && row.account_of === row.directory_url) {
    return new AcmeClient({ directoryUrl: row.directory_url, accountKey: decrypt(row.account_key), accountUrl: row.account_url, ca });
  }
  const accountKey = row.account_key && row.account_of === row.directory_url ? decrypt(row.account_key) : generateAccountKey();
  const client = new AcmeClient({ directoryUrl: row.directory_url, accountKey, ca });
  const eab = row.eab_kid ? { kid: row.eab_kid, hmacKey: decrypt(row.eab_hmac) } : null;
  await client.register({ email: row.email, eab });
  await update({ account_key: encrypt(accountKey), account_url: client.accountUrl, account_of: row.directory_url });
  logEvent('acme_account', { directory: row.directory_url });
  return client;
}

// ── Settings ─────────────────────────────────────────────────────────────────
// eab ({ kid, hmacKey }) and caCert (PEM): a value to set, null to remove,
// undefined to keep
async function configure({ directoryUrl, caCert, email, eab, names }, user) {
  const url = new URL(directoryUrl);
  if (url.protocol !== 'https:') throw new UserError('The ACME address must start with https://', 400, 'acme_url');
  const list = normaliseNames(names);
  const newCa = caCert === undefined ? undefined : checkCaCert(caCert);
  return exclusive(async () => {
    const row = await load();
    const ca = newCa === undefined ? row?.ca_cert ?? null : newCa;
    const sameAuthority = row && row.directory_url === url.href;
    const eabKid = eab === undefined ? row?.eab_kid ?? null : eab?.kid || null;
    const eabHmac = eab === undefined ? row?.eab_hmac ?? null : eab?.hmacKey ? encrypt(eab.hmacKey) : null;
    const fields = {
      directory_url: url.href, ca_cert: ca, email: email || null, names: list,
      eab_kid: eabKid, eab_hmac: eabHmac, updated_by: user,
    };
    // Another authority, contact or binding: a new account. Other names: a new order.
    const keepAccount = sameAuthority && row.email === fields.email && row.eab_kid === eabKid;
    const keepOrder = keepAccount && row.names.join(',') === list.join(',');
    if (!row) {
      await pool.query(
        `INSERT INTO acme (directory_url, ca_cert, email, names, eab_kid, eab_hmac, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [fields.directory_url, ca, fields.email, list, eabKid, eabHmac, user]);
    } else {
      await update({
        ...fields,
        ...(keepAccount ? {} : { account_key: null, account_url: null, account_of: null }),
        ...(keepOrder ? {} : { ...NO_ORDER, status: 'idle', last_error: null }),
      });
    }
  });
}

// ── Order ────────────────────────────────────────────────────────────────────
// New order. Authorizations still valid at the authority need no record: when
// all are, the certificate is issued at once. Returns true when issued.
async function startOrder(row, user) {
  await update({ last_attempt: new Date(), enabled: true });
  const client = await clientFor(row);
  const order = await client.newOrder(row.names);
  const challenges = [];
  for (const url of order.authorizations) {
    const authorization = await client.get(url);
    if (authorization.status === 'valid') continue;
    if (authorization.status !== 'pending') {
      throw new AcmeError({ detail: `Authorization ${authorization.status} for ${authorization.identifier?.value}` }, 400);
    }
    const { name, record, value, url: challengeUrl } = client.challengeOf(authorization);
    challenges.push({ name, record, value, url: challengeUrl, authorization: url });
  }
  if (!challenges.length) {
    await issue(row, client, order, user);
    return true;
  }
  await update({
    order_url: order.url, order_expires: order.expires ? new Date(order.expires) : null,
    challenges: JSON.stringify(challenges), status: 'pending', last_error: null,
  });
  void log(user, 'tls.acme_action_required', { records: challenges.map(({ record, value }) => ({ record, value })) });
  return false;
}

async function issue(row, client, order, user) {
  const { key, csr } = await generateKeyAndCsr(row.names);
  const chain = await client.finalize(order, csr, { timeoutMs: VALIDATION_WAIT_MS });
  const certificate = fromPem(chain, key);
  await https.install(certificate, user, 'acme');
  await update({ ...NO_ORDER, status: 'idle', last_error: null, reminded: '[]', enabled: true });
  const { validTo, issuer } = describe(certificate.cert);
  void log(user, 'tls.acme_issued', { names: row.names, issuer, validTo });
}

const expired = (row) => row.order_expires && Date.parse(row.order_expires) < Date.now() + 60_000;

// A refusal ends the order (the authority will want new records); an outage
// (network, authority unreachable) keeps the records already created
async function failed(err, user) {
  const refusal = err instanceof UserError || err instanceof AcmeError;
  const message = refusal ? err.message : `Error: ${err.message}`;
  const row = await load();
  if (!refusal && row?.status === 'pending' && !expired(row)) await update({ last_error: message });
  else await update({ ...NO_ORDER, status: 'error', last_error: message });
  void log(user, 'tls.acme_failed', { error: message });
}

// Records visible from the portal (its own DNS may not see the public one)
async function missingRecords(challenges) {
  const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
  const missing = [];
  for (const { record, value } of challenges) {
    const found = await resolver.resolveTxt(record).catch(() => []);
    if (!found.some((parts) => parts.join('') === value)) missing.push(record);
  }
  return [...new Set(missing)];
}

// Error of an operation: recorded, then shown to the administrator
async function fail(err, user) {
  await failed(err, user);
  if (err instanceof UserError) throw err;
  throw new UserError(err.message, 502, 'acme_failed');
}

// Administrator: "Request the certificate"
async function request(user) {
  return exclusive(async () => {
    const row = await load();
    if (!row) throw new UserError('Save the settings first', 400, 'acme_not_configured');
    try {
      return { issued: await startOrder(row, user) };
    } catch (err) {
      return fail(err, user);
    }
  });
}

// The records are in place. force: ask the authority even when the portal does
// not see them. Called with the lock held.
async function verifyHeld(row, { force = false }, user) {
  if (!row || row.status !== 'pending') throw new UserError('No request is waiting for DNS records', 409, 'acme_no_order');
  try {
    if (expired(row)) {
      // The authority dropped the order: new values to create
      return { issued: await startOrder(row, user), renewed: true };
    }
    if (!force) {
      const missing = await missingRecords(row.challenges);
      if (missing.length) return { missing };
    }
    const client = await clientFor(row);
    for (const challenge of row.challenges) {
      const authorization = await client.get(challenge.authorization);
      const offered = authorization.challenges?.find((c) => c.url === challenge.url);
      if (authorization.status === 'pending' && offered?.status === 'pending') await client.respond(challenge.url);
    }
    const authorizations = [...new Set(row.challenges.map((c) => c.authorization))];
    const results = await Promise.all(authorizations.map((url) => client.waitFor(url, { timeoutMs: VALIDATION_WAIT_MS })));
    const refused = results.find((a) => a.status !== 'valid' && a.status !== 'pending');
    if (refused) {
      const reason = refused.challenges?.find((c) => c.error)?.error;
      throw new AcmeError(reason || { detail: `Authorization ${refused.status} for ${refused.identifier?.value}` }, 400);
    }
    if (results.some((a) => a.status === 'pending')) return { waiting: true };
    const order = { url: row.order_url, ...(await client.get(row.order_url)) };
    await issue(row, client, order, user);
    return { issued: true };
  } catch (err) {
    return fail(err, user);
  }
}

// Administrator: "Check"
async function verify(options, user) {
  return exclusive(async () => verifyHeld(await load(), options || {}, user));
}

// Back to a certificate managed by hand (upload, self-signed)
async function disable(user) {
  await pool.query(
    `UPDATE acme SET enabled = false, status = 'idle', order_url = NULL, order_expires = NULL,
       challenges = NULL, last_error = NULL, updated_at = now(), updated_by = $1`, [user]);
}

// ── Periodic check ───────────────────────────────────────────────────────────
async function remind(row, stored) {
  const daysLeft = Math.floor((Date.parse(describe(stored.cert).validTo) - Date.now()) / DAY);
  const due = REMIND_DAYS.filter((d) => daysLeft <= d && !row.reminded.includes(d));
  if (!due.length) return;
  await update({ reminded: JSON.stringify([...row.reminded, ...due]) });
  void log('system', daysLeft < 0 ? 'tls.acme_expired' : 'tls.acme_reminder', {
    daysLeft, records: (row.challenges || []).map(({ record, value }) => ({ record, value })),
    error: row.last_error || undefined,
  });
}

async function check() {
  const row = await load();
  if (!row?.enabled) return;
  const stored = await https.storedCertificate();
  const ours = stored?.source === 'acme';

  if (row.status === 'pending') {
    if (expired(row)) {
      await startOrder(row, 'system').catch((err) => failed(err, 'system'));
    } else if (!(await missingRecords(row.challenges)).length) {
      // The records appeared: no need to wait for a click
      await verifyHeld(row, {}, 'system').catch(() => {});
    }
  } else if (ours && Date.now() >= renewalDate(stored.cert).getTime()) {
    const retry = row.status === 'idle' || !row.last_attempt
      || Date.now() - Date.parse(row.last_attempt) > RETRY_AFTER_ERROR_MS;
    if (retry) await startOrder(row, 'system').catch((err) => failed(err, 'system'));
  }
  if (ours) {
    const latest = await load();
    if (latest.status !== 'idle') await remind(latest, stored);
  }
}

function startRenewal() {
  const tick = () => exclusive(check).catch((err) => {
    if (err.code !== 'acme_busy') logEvent('acme_check_failed', { error: err.message });
  });
  setTimeout(() => { void tick(); setInterval(tick, CHECK_INTERVAL_MS).unref(); }, FIRST_CHECK_MS).unref();
}

module.exports = {
  LETS_ENCRYPT, LETS_ENCRYPT_STAGING, state, configure, request, verify, disable, check, startRenewal,
  normaliseNames, renewalDate, missingRecords,
};
