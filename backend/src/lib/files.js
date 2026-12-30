'use strict';

// Files offered to download on tiles (file tiles, from 1.16.0).
//
// Life of a file:
//   1. store() writes an uploaded file, not attached to any tile;
//   2. attach() gives it to a tile, when the administrator saves the form.
//      Nobody can download it before that;
//   3. it is deleted with its tile, or when another file replaces it. A file
//      that is not attached (form abandoned, upload interrupted) is deleted by
//      purge() after a day.
//
// The content is cut into pieces of CHUNK bytes, each one encrypted, in the
// database: it follows the replication and the backups, like the rest. A file
// is never whole in memory, so its size does not depend on the memory of the
// server. The rights are checked by the route (routes/files.js), not here.

const crypto = require('node:crypto');
const { once } = require('node:events');
const { pool, getSetting } = require('../db');
const { fileKey, encryptBytes, decryptBytes } = require('./crypto');
const { UserError } = require('./errors');
const { DEFAULT_EXTENSIONS, extensionOf, parseExtensions, cleanName, looksLikeProgram, hasSavedPassword } = require('./file-types');

const MB = 1024 * 1024;
const CHUNK = MB;
const MAX_SIZE = 100 * MB;
// Above this size the interface shows what the file adds to the backups
const LARGE_SIZE = 10 * MB;
const FIRST_PURGE_MS = 10 * 60_000;
const PURGE_EVERY_MS = 6 * 3600_000;

const tooLarge = () => new UserError('File too large (100 MB at most)', 413, 'file_too_large');

// The position, and whether it is the last piece: a truncated file is detected
const context = (seq, last) => `${seq}:${last ? 'last' : 'more'}`;

// The accepted extensions. Filtered again when read: a value written another
// way (configuration import) cannot allow a blocked type.
async function allowedExtensions() {
  const stored = await getSetting('file_extensions');
  return stored === null ? DEFAULT_EXTENSIONS : parseExtensions(stored).extensions;
}

// Cuts a stream into pieces of exactly CHUNK bytes (the last one may be smaller)
async function* pieces(stream) {
  let parts = [];
  let length = 0;
  for await (let data of stream) {
    while (length + data.length >= CHUNK) {
      const take = CHUNK - length;
      yield Buffer.concat([...parts, data.subarray(0, take)]);
      data = data.subarray(take);
      parts = [];
      length = 0;
    }
    if (data.length) { parts.push(data); length += data.length; }
  }
  if (length) yield Buffer.concat(parts);
}

// Writes an uploaded file. stream: its raw content; rawName: as sent by the
// browser. Returns { id, name, size, has_password }.
async function store(stream, rawName, createdBy, { maxSize = MAX_SIZE } = {}) {
  const name = cleanName(rawName);
  const ext = extensionOf(name);
  if (!ext) throw new UserError('The file name has no extension', 400, 'file_name');
  if (!(await allowedExtensions()).includes(ext)) {
    throw new UserError(`File type not allowed: .${ext}`, 400, 'file_type');
  }

  const id = crypto.randomBytes(16).toString('hex');
  const key = fileKey(id);
  const hash = crypto.createHash('sha256');
  let size = 0;
  let seq = 0;
  let hasPassword = false;

  // No transaction: it would hold one of the few database connections for as
  // long as the slowest upload. Without size and sha256 the file is unusable.
  await pool.query('INSERT INTO app_files (id, name, created_by) VALUES ($1, $2, $3)', [id, name, createdBy]);
  const write = async (bytes, last) => {
    await pool.query('INSERT INTO app_file_chunks (file_id, seq, bytes) VALUES ($1, $2, $3)',
      [id, seq, encryptBytes(key, bytes, context(seq, last))]);
    seq += 1;
  };
  try {
    let waiting = null;   // one piece late, to know which one is the last
    for await (const bytes of pieces(stream)) {
      size += bytes.length;
      if (size > maxSize) throw tooLarge();
      if (waiting) await write(waiting, false);
      else {
        if (looksLikeProgram(bytes)) throw new UserError('This file is a program', 400, 'file_program');
        hasPassword = hasSavedPassword(name, bytes);
      }
      hash.update(bytes);
      waiting = bytes;
    }
    if (!waiting) throw new UserError('The file is empty', 400, 'file_empty');
    await write(waiting, true);
    await pool.query('UPDATE app_files SET size = $2, sha256 = $3, has_password = $4 WHERE id = $1',
      [id, size, hash.digest('hex'), hasPassword]);
  } catch (err) {
    await pool.query('DELETE FROM app_files WHERE id = $1', [id]).catch(() => {});
    throw err;
  }
  return { id, name, size, has_password: hasPassword };
}

// Gives an uploaded file to a tile, in the transaction that saves the tile.
// The file it replaces is deleted. A file already on a tile is refused.
async function attach(db, fileId, appId) {
  await db.query('DELETE FROM app_files WHERE app_id = $1', [appId]);
  const { rowCount } = await db.query(
    'UPDATE app_files SET app_id = $2 WHERE id = $1 AND app_id IS NULL AND sha256 IS NOT NULL', [fileId, appId]);
  if (!rowCount) throw new UserError('Upload the file again', 400, 'file_missing');
}

// The file of a tile, without its content
async function ofTile(appId) {
  const { rows } = await pool.query('SELECT id, name, size::float8 AS size FROM app_files WHERE app_id = $1', [appId]);
  return rows[0] || null;
}

// Sends a file to a response. The first piece is read before anything is sent:
// a wrong APP_SECRET_KEY ends in an ordinary error, not in a broken file.
async function send(file, res, headers) {
  const key = fileKey(file.id);
  const count = Math.ceil(file.size / CHUNK);
  const read = async (seq) => {
    const { rows } = await pool.query('SELECT bytes FROM app_file_chunks WHERE file_id = $1 AND seq = $2', [file.id, seq]);
    if (!rows.length) throw new Error(`file ${file.id}: piece ${seq} is missing`);
    return decryptBytes(key, rows[0].bytes, context(seq, seq === count - 1));
  };
  let bytes = await read(0);
  res.set(headers);
  res.set('Content-Length', String(file.size));
  const closed = new AbortController();
  res.once('close', () => closed.abort());
  try {
    for (let seq = 0; seq < count; seq += 1) {
      if (seq > 0) bytes = await read(seq);
      if (closed.signal.aborted) return;                 // download cancelled
      if (!res.write(bytes)) await once(res, 'drain', { signal: closed.signal });
    }
    res.end();
  } catch (err) {
    if (closed.signal.aborted) return;
    // The size was announced: cutting the connection makes the browser report
    // a failed download instead of keeping a truncated file
    res.destroy();
    throw err;
  }
}

async function usage() {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS count, COALESCE(sum(size), 0)::float8 AS bytes FROM app_files WHERE app_id IS NOT NULL');
  return rows[0];
}

// Deletes the files that no tile has used for a day
async function purge() {
  const { rowCount } = await pool.query(
    "DELETE FROM app_files WHERE app_id IS NULL AND detached_at < now() - interval '1 day'");
  return rowCount;
}

function startPurge() {
  const run = () => purge().catch((err) =>
    console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'file_purge_failed', error: err.message })));
  setTimeout(() => { void run(); setInterval(run, PURGE_EVERY_MS).unref(); }, FIRST_PURGE_MS).unref();
}

module.exports = { MAX_SIZE, LARGE_SIZE, CHUNK, allowedExtensions, pieces, store, attach, ofTile, send, usage, purge, startPurge };
