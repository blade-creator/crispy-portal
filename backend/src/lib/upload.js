'use strict';

const multer = require('multer');
const path = require('node:path');
const crypto = require('node:crypto');
const { pool } = require('../db');

const LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif']);
const CERT_MIMES = new Set([
  'application/x-pem-file',
  'application/x-x509-ca-cert',
  'text/plain',
  'application/octet-stream',
]);

function makeUpload(allowedMimes, maxSize, isCert = false) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxSize },
    fileFilter: (req, file, cb) => {
      if (allowedMimes.has(file.mimetype)) return cb(null, true);
      const ext = path.extname(file.originalname).toLowerCase();
      if (isCert && ['.pem', '.crt', '.key'].includes(ext)) return cb(null, true);
      cb(new Error(`File type not allowed: ${file.mimetype}`));
    },
  });
}

const logoUpload = makeUpload(LOGO_MIMES, 5 * 1024 * 1024);
const bgUpload   = makeUpload(LOGO_MIMES, 25 * 1024 * 1024);
const certUpload = makeUpload(CERT_MIMES, 64 * 1024, true);

// Stores a file in the database; it is then served at the returned path
async function saveUpload(buffer, mime) {
  const id = crypto.randomBytes(16).toString('hex');
  await pool.query('INSERT INTO uploads (id, mime, bytes) VALUES ($1, $2, $3)', [id, mime, buffer]);
  return `/uploads/${id}`;
}

module.exports = { logoUpload, bgUpload, certUpload, saveUpload };
