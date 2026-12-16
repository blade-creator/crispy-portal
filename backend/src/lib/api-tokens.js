'use strict';

// Tokens of the public API (/api/v1).
//
// A token is "cpt_" followed by 43 characters (32 random bytes, base64url).
// It is shown once, at creation; the database keeps its SHA-256 only, so a
// copy of the database (or of a backup) gives no usable token. A plain hash
// is enough: 256 random bits cannot be guessed, unlike a password.
//
// Each token has:
// - a scope: "read" (GET only) or "write" (all methods);
// - an expiry date, at most one year away (EXPIRY_DAYS);
// - optionally, the addresses or networks it is accepted from, compared with
//   the address HAProxy saw (lib/client-address.js: cannot be forged).
//
// authenticate() is used by routes/api-v1.js; create/list/remove by the
// administration (routes/api-tokens.js).

const crypto = require('node:crypto');
const net = require('node:net');
const { pool, getSetting, setSetting } = require('../db');
const { UserError } = require('./errors');
const { addEntry, contains } = require('./client-address');

const PREFIX = 'cpt_';
const TOKEN_PATTERN = /^cpt_[A-Za-z0-9_-]{43}$/;
const EXPIRY_DAYS = [30, 90, 365];
const MAX_TOKENS = 50;
const MAX_ADDRESSES = 20;
// last_used_at is written at most once a minute per token (one write per request otherwise)
const TOUCH_EVERY_MS = 60_000;

const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');

function newToken() {
  return PREFIX + crypto.randomBytes(32).toString('base64url');
}

// "10.0.0.0/24, 192.0.2.7" or one per line → normalised list; UserError if invalid
function parseAddresses(text) {
  const entries = String(text || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  if (entries.length > MAX_ADDRESSES) {
    throw new UserError(`At most ${MAX_ADDRESSES} addresses or networks`, 400, 'api_too_many_addresses');
  }
  for (const entry of entries) {
    if (!addEntry(new net.BlockList(), entry)) {
      throw new UserError(`"${entry}" is not an address or a network (e.g. 192.0.2.7 or 192.0.2.0/24)`, 400, 'api_bad_address');
    }
  }
  return [...new Set(entries)];
}

function allows(allowedIps, address) {
  const entries = String(allowedIps || '').split('\n').filter(Boolean);
  if (!entries.length) return true;
  const list = new net.BlockList();
  for (const entry of entries) addEntry(list, entry);
  return contains(list, address);
}

// The fields the administration shows (never the hash)
const PUBLIC_FIELDS = `id, name, prefix, scope, allowed_ips, created_by, created_at,
  expires_at, last_used_at, last_used_ip`;

const shape = (row) => ({ ...row, allowed_ips: row.allowed_ips ? row.allowed_ips.split('\n') : [] });

async function list() {
  const { rows } = await pool.query(`SELECT ${PUBLIC_FIELDS} FROM api_tokens ORDER BY created_at DESC, id DESC`);
  return rows.map(shape);
}

// Returns the row and, this once, the token itself
async function create({ name, scope, days, allowedIps }, createdBy) {
  if (!EXPIRY_DAYS.includes(days)) throw new UserError('Invalid lifetime', 400, 'api_bad_lifetime');
  const addresses = parseAddresses(allowedIps);
  const { rows: count } = await pool.query('SELECT COUNT(*)::int AS n FROM api_tokens');
  if (count[0].n >= MAX_TOKENS) {
    throw new UserError(`At most ${MAX_TOKENS} tokens: delete the ones no longer used`, 400, 'api_too_many_tokens');
  }
  const token = newToken();
  const { rows } = await pool.query(
    `INSERT INTO api_tokens (name, prefix, hash, scope, allowed_ips, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7::int))
     RETURNING ${PUBLIC_FIELDS}`,
    [name, token.slice(0, PREFIX.length + 4), hashOf(token), scope, addresses.join('\n'), createdBy, days]
  );
  return { ...shape(rows[0]), token };
}

async function remove(id) {
  const { rows } = await pool.query('DELETE FROM api_tokens WHERE id = $1 RETURNING name, prefix', [id]);
  if (!rows.length) throw new UserError('Not found', 404);
  return rows[0];
}

const isEnabled = async () => (await getSetting('api_enabled')) === '1';
const setEnabled = (on) => setSetting('api_enabled', on ? '1' : '0');

// Checks the Authorization header of a request.
// Returns { token } or { status, code, error } (nothing about the token leaks:
// an unknown and a malformed token get the same answer).
async function authenticate(header, address) {
  const match = /^Bearer\s+(\S+)$/i.exec(String(header || ''));
  if (!match) {
    return { status: 401, code: 'token_missing', error: 'Missing token: send "Authorization: Bearer <token>"' };
  }
  const invalid = { status: 401, code: 'token_invalid', error: 'Invalid token' };
  if (!TOKEN_PATTERN.test(match[1])) return invalid;

  const { rows } = await pool.query(
    'SELECT id, name, prefix, scope, allowed_ips, expires_at, last_used_at FROM api_tokens WHERE hash = $1',
    [hashOf(match[1])]
  );
  const token = rows[0];
  if (!token) return invalid;
  if (token.expires_at <= new Date()) {
    return { status: 401, code: 'token_expired', error: 'This token has expired: create a new one in the administration' };
  }
  if (!allows(token.allowed_ips, address)) {
    return { status: 403, code: 'address_not_allowed', error: `This token is not accepted from ${address}` };
  }
  if (!token.last_used_at || Date.now() - token.last_used_at.getTime() > TOUCH_EVERY_MS) {
    pool.query('UPDATE api_tokens SET last_used_at = now(), last_used_ip = $2 WHERE id = $1', [token.id, address])
      .catch(() => {});
  }
  return { token };
}

module.exports = {
  EXPIRY_DAYS, MAX_TOKENS, MAX_ADDRESSES, TOKEN_PATTERN,
  newToken, hashOf, parseAddresses, allows,
  list, create, remove, isEnabled, setEnabled, authenticate,
};
