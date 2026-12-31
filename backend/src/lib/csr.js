'use strict';

// Certificate request (CSR) for a certification authority that does not speak
// ACME: the internal authority of a company (Windows AD CS, EJBCA, openssl…).
//
//   create() / renew() ──► the administrator sends the .csr to the authority
//                          ──► install() with the certificate it returns
//
// The private key is made here, stored encrypted, and never leaves the portal:
// that is the point of a CSR compared with uploading a certificate and its key.
// The certificate in use keeps serving until install(). One request at a time,
// in the table tls_request: any node can continue it.
//
// To accept another kind of key: KEY_TYPES in lib/certificates.js, then the
// list and the texts of the interface (components/CsrForm.jsx, tls.csr.key_*).

const { X509Certificate } = require('node:crypto');
const net = require('node:net');
const { pool } = require('../db');
const { encrypt, decrypt } = require('./crypto');
const certificates = require('./certificates');
const https = require('./https');
const { UserError } = require('./errors');

const MAX_NAMES = 20;
const LABEL = '(?!-)[a-z0-9-]{1,63}(?<!-)';
const NAME = new RegExp(`^(\\*\\.${LABEL}|${LABEL})(\\.${LABEL})*$`);

// Unlike a public authority (lib/acme.js), an internal one can sign short names
// ("portal"), internal domains (.local, .lan) and IP addresses
function normaliseNames(names) {
  const list = [...new Set(names.map((n) => String(n).trim().toLowerCase().replace(/\.$/, '')).filter(Boolean))];
  const wrong = list.find((n) => !net.isIP(n) && (n.length > 253 || !NAME.test(n) || /(^|\.)\d+$/.test(n)));
  if (!list.length || list.length > MAX_NAMES || wrong) {
    throw new UserError(wrong ? `Not a valid name: ${wrong}` : `Give 1 to ${MAX_NAMES} names`, 400, 'csr_names');
  }
  return list;
}

// Optional parts of the subject, with the longest value X.509 allows
const SUBJECT = { organization: 64, unit: 64, city: 128, state: 128, country: 2 };

function normaliseSubject(subject = {}) {
  const result = {};
  for (const [field, max] of Object.entries(SUBJECT)) {
    const value = String(subject[field] ?? '').normalize('NFC').trim();
    if (!value) continue;
    if (value.length > max || /\p{C}/u.test(value)) throw new UserError(`Invalid value: ${field}`, 400, 'csr_subject');
    result[field] = value;
  }
  if (result.country) {
    result.country = result.country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(result.country)) throw new UserError('The country is a two-letter code', 400, 'csr_country');
  }
  return result;
}

const load = async () => (await pool.query('SELECT * FROM tls_request')).rows[0] || null;

// What the interface shows: never the key
async function state() {
  const row = await load();
  return row && {
    csr: row.csr, names: row.names, subject: row.subject, keyType: row.key_type,
    createdAt: row.created_at, createdBy: row.created_by,
  };
}

// A new request replaces the one that was waiting: its answer is then useless
async function create({ names, subject, keyType }, user) {
  const request = { names: normaliseNames(names), subject: normaliseSubject(subject), keyType };
  const { key, csr } = await certificates.generateRequest(request);
  await pool.query(
    `INSERT INTO tls_request (csr, key, names, subject, key_type, created_by) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET csr = EXCLUDED.csr, key = EXCLUDED.key, names = EXCLUDED.names,
       subject = EXCLUDED.subject, key_type = EXCLUDED.key_type, created_by = EXCLUDED.created_by, created_at = now()`,
    [csr, encrypt(key), request.names, request.subject, keyType, user]);
  return request;
}

// Same names, organisation and kind of key as the certificate in use, however
// it was obtained. The key itself is new.
async function renew(user) {
  const stored = await https.storedCertificate();
  if (!stored || stored.source === 'self-signed') throw new UserError('No certificate to renew', 409, 'csr_none');
  return create(certificates.requestFrom(stored.cert), user);
}

const cancel = async () => (await pool.query('DELETE FROM tls_request')).rowCount > 0;

// Names asked for that the certificate does not cover: some authorities ignore
// the names of the request, and browsers then refuse the page
function missingNames(names, certPem) {
  const leaf = new X509Certificate(certPem);
  const covered = certificates.describe(certPem).names.map((n) => n.toLowerCase());
  return names.filter((n) => (net.isIP(n) ? !leaf.checkIP(n)
    : !covered.includes(n) && (n.startsWith('*') || !leaf.checkHost(n, { subject: 'never' }))));
}

// files: the answer of the authority, then its intermediate certificates if
// they came separately. PEM, DER (.cer of Windows) or PKCS#7 (.p7b).
async function install(files, user) {
  const row = await load();
  if (!row) throw new UserError('No request is waiting for a certificate', 409, 'csr_none');
  const texts = [];
  for (const file of files) texts.push(await certificates.readCertificates(file));
  let certificate;
  try {
    certificate = certificates.fromPem(texts.join('\n'), decrypt(row.key));
  } catch (err) {
    if (err.code !== 'tls_key_mismatch') throw err;
    throw new UserError('This certificate does not answer the request shown here', 400, 'csr_mismatch');
  }
  await https.install(certificate, user);
  // Only this request: another administrator may just have made a new one
  await pool.query('DELETE FROM tls_request WHERE csr = $1', [row.csr]);
  return { certificate, missing: missingNames(row.names, certificate.cert) };
}

module.exports = { state, create, renew, cancel, install, normaliseNames, normaliseSubject, missingNames };
