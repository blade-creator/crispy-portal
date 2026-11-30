'use strict';

const multer = require('multer');
const path = require('node:path');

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

module.exports = { logoUpload, bgUpload, certUpload };
