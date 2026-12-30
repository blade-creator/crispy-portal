'use strict';

// Files of the tiles: upload and accepted types (administrators), download
// (whoever may see the tile). Storage and life of a file: lib/files.js.
//
// The download checks the rights at every request, with the same rule as the
// list of tiles (lib/visibility.js): an address passed on to someone else is
// useless. A forbidden, expired or missing file all give the same answer.

const express = require('express');
const { setSetting } = require('../db');
const { requireAdmin } = require('../auth/middleware');
const { log } = require('../lib/audit');
const { serverError, UserError } = require('../lib/errors');
const files = require('../lib/files');
const { MAX_EXTENSIONS, parseExtensions } = require('../lib/file-types');
const { visibleApp } = require('../lib/visibility');
const { limit } = require('../lib/rate-limit-pg-store');

const router = express.Router();
const byUser = { keyGenerator: (req) => `user:${req.session.user.email || req.session.user.sub}` };
const TOO_MANY = 'Too many requests, please wait before retrying.';

const fail = (res, err) => {
  if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
  serverError(res, err);
};

// GET /api/files — what the upload form needs
router.get('/', requireAdmin, async (req, res) => {
  try {
    res.json({
      extensions: await files.allowedExtensions(),
      maxSize: files.MAX_SIZE,
      largeSize: files.LARGE_SIZE,
      stored: await files.usage(),
    });
  } catch (err) {
    serverError(res, err);
  }
});

// PUT /api/files/extensions — { extensions: "rdp pdf …" }
router.put('/extensions', requireAdmin, async (req, res) => {
  const { extensions, blocked, invalid } = parseExtensions(req.body?.extensions);
  if (blocked.length) {
    return res.status(400).json({ error: `Always refused: ${blocked.join(', ')}`, code: 'file_ext_blocked', values: blocked.join(', ') });
  }
  if (invalid.length) {
    return res.status(400).json({ error: `Not an extension: ${invalid.join(', ')}`, code: 'file_ext_invalid', values: invalid.join(', ') });
  }
  if (!extensions.length || extensions.length > MAX_EXTENSIONS) {
    return res.status(400).json({ error: `Between 1 and ${MAX_EXTENSIONS} extensions`, code: 'file_ext_count' });
  }
  try {
    await setSetting('file_extensions', extensions.join(' '));
    void log(req.session.user, 'file.extensions', { extensions });
    res.json({ extensions });
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/files — the raw content as body (application/octet-stream), the
// name in X-File-Name (encodeURIComponent). Not multipart: the content goes
// straight to the database, never whole in memory nor in a temporary file.
router.post('/', requireAdmin, limit('file-upload:', 10 * 60_000, 60, TOO_MANY, byUser), async (req, res) => {
  // The announced size is required: Node reads no more than it, whatever is sent
  const announced = Number(req.get('content-length'));
  if (!(announced <= files.MAX_SIZE)) {
    res.set('Connection', 'close');   // do not receive the rest
    return res.status(413).json({ error: 'File too large (100 MB at most)', code: 'file_too_large' });
  }
  try {
    if (!req.is('application/octet-stream')) throw new UserError('Send the file as application/octet-stream', 415, 'file_body');
    let name;
    try { name = decodeURIComponent(req.get('x-file-name') || ''); } catch { name = ''; }
    // destroyOnReturn: a refused file must not close the connection before the answer
    const file = await files.store(req.iterator({ destroyOnReturn: false }), name, req.session.user.email || null);
    void log(req.session.user, 'file.upload', { file: file.name, size: file.size, ...(file.has_password ? { savedPassword: true } : {}) });
    res.status(201).json(file);
  } catch (err) {
    if (req.destroyed && !req.complete) return;   // cancelled by the browser
    // A browser shows the answer only once it has sent everything
    req.resume();
    if (!req.complete) await new Promise((done) => { req.once('end', done); req.once('close', done); });
    fail(res, err);
  }
});

// Opened by a click: a failure must lead back to the portal, not to raw JSON
const wantsPage = (req) => req.accepts(['json', 'html']) === 'html';

// GET /api/files/tile/:id — the file of a tile (id of the tile, not of the file)
const signedIn = (req, res, next) => {
  if (req.session?.user) return next();
  if (wantsPage(req)) return res.redirect('/login');
  res.status(401).json({ error: 'Not authenticated' });
};
router.get('/tile/:id', signedIn, limit('file-download:', 10 * 60_000, 120, TOO_MANY, byUser), async (req, res) => {
  try {
    const tile = await visibleApp(req.session.user, Number(req.params.id));
    const file = tile?.kind === 'file' ? await files.ofTile(tile.id) : null;
    if (!file) {
      return wantsPage(req) ? res.redirect('/?file=unavailable') : res.status(404).json({ error: 'Not found' });
    }
    if (req.method === 'HEAD') return res.set('Content-Length', String(file.size)).end();
    // Recorded as soon as it is allowed: a cancelled download has given a part
    void log(req.session.user, 'file.download', { appId: Number(tile.id), name: tile.name, file: file.name });
    res.attachment(file.name);
    await files.send(file, res, {
      // Always saved, never opened in the portal's own pages
      'Content-Type': 'application/octet-stream',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      // Personal: neither a proxy nor the browser may keep a copy
      'Cache-Control': 'private, no-store',
    });
  } catch (err) {
    if (!res.headersSent) { res.removeHeader('Content-Disposition'); return serverError(res, err); }
    console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'file_download_failed', error: err.message }));
  }
});

module.exports = router;
