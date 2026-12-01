'use strict';

const multer = require('multer');
const crypto = require('node:crypto');
const { pool } = require('../db');

const LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif']);
function makeUpload(allowedMimes, maxSize) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxSize },
    fileFilter: (req, file, cb) => {
      if (allowedMimes.has(file.mimetype)) return cb(null, true);
      cb(new Error(`File type not allowed: ${file.mimetype}`));
    },
  });
}

const logoUpload = makeUpload(LOGO_MIMES, 5 * 1024 * 1024);
const bgUpload   = makeUpload(LOGO_MIMES, 25 * 1024 * 1024);
// Certificate files have no reliable type: their content is checked
// (lib/certificates.js)
const certUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 64 * 1024, files: 3, fields: 1 },
}).fields([{ name: 'cert', maxCount: 1 }, { name: 'key', maxCount: 1 }, { name: 'pfx', maxCount: 1 }]);

// Stores a file in the database; it is then served at the returned path
async function saveUpload(buffer, mime) {
  const id = crypto.randomBytes(16).toString('hex');
  await pool.query('INSERT INTO uploads (id, mime, bytes) VALUES ($1, $2, $3)', [id, mime, buffer]);
  return `/uploads/${id}`;
}

module.exports = { logoUpload, bgUpload, certUpload, saveUpload };
