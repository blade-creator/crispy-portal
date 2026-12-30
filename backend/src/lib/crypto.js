'use strict';

const { createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require('node:crypto');

const ALGORITHM = 'aes-256-gcm';
const PREFIX = 'enc:';

function getKey() {
  const raw = process.env.APP_SECRET_KEY || '';
  if (raw.length < 32) throw new Error('APP_SECRET_KEY must be at least 32 characters');
  return Buffer.from(raw.slice(0, 32), 'utf8');
}

function encrypt(plaintext) {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decrypt(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  const key = getKey();
  const buf = Buffer.from(value.slice(PREFIX.length), 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const encrypted = buf.subarray(28);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(encrypted) + decipher.final('utf8');
}

// Pieces of a file (lib/files.js). Each file has its own key, derived from
// APP_SECRET_KEY and the file id; "context" (the position of the piece) is
// checked at decryption, so pieces cannot be swapped inside the database.
// Stored as: iv (12 bytes) | tag (16 bytes) | encrypted bytes
function fileKey(fileId) {
  return Buffer.from(hkdfSync('sha256', getKey(), fileId, 'crispy-portal file', 32));
}

function encryptBytes(key, bytes, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function decryptBytes(key, stored, context) {
  const decipher = createDecipheriv(ALGORITHM, key, stored.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(stored.subarray(12, 28));
  return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]);
}

module.exports = { encrypt, decrypt, fileKey, encryptBytes, decryptBytes };
