'use strict';

// Password hashing with scrypt (built into Node.js).
// Stored format: scrypt$N$r$p$salt$hash

const { scrypt, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);
const N = 32768, R = 8, P = 1, KEY_LENGTH = 32;
const MIN_LENGTH = 12;
const MAX_LENGTH = 200;

const derive = (password, salt, n, r, p) =>
  scryptAsync(password, salt, KEY_LENGTH, { N: n, r, p, maxmem: 128 * n * r * 2 });

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, N, R, P);
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const [scheme, n, r, p, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !hash || typeof password !== 'string' || password.length > MAX_LENGTH) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), Number(n), Number(r), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword, MIN_LENGTH, MAX_LENGTH };
