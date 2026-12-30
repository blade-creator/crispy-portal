'use strict';

// Reading and generating certificates and certificate requests. Files in PEM
// format, or one PFX/P12 file (usual with a Windows certification authority);
// the answer to a request may also be DER or PKCS#7. openssl does what Node
// cannot: reading a PFX or a PKCS#7, creating a self-signed certificate or a
// request.

const { createPrivateKey, X509Certificate } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { UserError } = require('./errors');

const run = promisify(execFile);
// HAProxy receives the certificate and its key in one command (tune.bufsize)
const MAX_PEM = 30000;
const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+?-----END CERTIFICATE-----/g;
const KEY_BLOCK = /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/;

const invalid = (message) => new UserError(message, 400, 'tls_invalid_cert');

async function inTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crispy-tls-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// The server certificate, the authority that signed it, and so on: the order TLS
// asks for (a PKCS#7 file has none). What is not in the chain stays at the end.
function inOrder(leaf, certs) {
  const chain = [leaf];
  for (;;) {
    const last = chain.at(-1);
    const issuer = certs.find((c) => !chain.includes(c) && last.checkIssued(c));
    if (!issuer) return [...chain, ...certs];
    chain.push(issuer);
  }
}

// Returns { cert: chain with the server certificate first, key: unencrypted PKCS#8 }
function assemble(certText, keyText, passphrase) {
  const blocks = certText.match(CERT_BLOCK) || [];
  if (!blocks.length) throw invalid('No PEM certificate found in the certificate file');

  let key;
  try {
    key = createPrivateKey({ key: keyText, format: 'pem', passphrase: passphrase || '' });
  } catch (err) {
    if (/ENCRYPTED/.test(keyText)) throw new UserError('Wrong or missing password for the private key', 400, 'tls_passphrase');
    throw invalid('The private key cannot be read (PEM format expected)');
  }

  let certs;
  try {
    certs = blocks.map((pem) => new X509Certificate(pem));
  } catch {
    throw invalid('A certificate cannot be read');
  }
  const leaf = certs.find((c) => c.checkPrivateKey(key));
  if (!leaf) throw new UserError('The private key does not match the certificate', 400, 'tls_key_mismatch');
  const now = Date.now();
  if (Date.parse(leaf.validTo) < now || Date.parse(leaf.validFrom) > now) {
    throw new UserError('The certificate is expired or not yet valid', 400, 'tls_expired');
  }

  const chain = [...new Set(inOrder(leaf, certs).map((c) => c.toString().trim()))].join('\n');
  const result = { cert: `${chain}\n`, key: key.export({ type: 'pkcs8', format: 'pem' }) };
  if (result.cert.length + result.key.length > MAX_PEM) throw invalid('The certificate chain is too long');
  try {
    tls.createSecureContext(result);
  } catch (err) {
    throw invalid(`Certificate refused: ${err.message}`);
  }
  return result;
}

function fromPem(certText, keyText, passphrase) {
  const key = KEY_BLOCK.exec(keyText)?.[0];
  if (!key) throw invalid('No PEM private key found in the key file');
  return assemble(certText, key, passphrase);
}

async function fromPfx(buffer, passphrase = '') {
  const text = await inTempDir(async (dir) => {
    const file = path.join(dir, 'upload.pfx');
    await fs.writeFile(file, buffer, { mode: 0o600 });
    // The password goes through the environment: not visible in the process list
    const options = { env: { ...process.env, CRISPY_PFX_PASSWORD: passphrase }, timeout: 15000 };
    const args = ['pkcs12', '-in', file, '-nodes', '-passin', 'env:CRISPY_PFX_PASSWORD'];
    let failure;
    // -legacy: files protected with the old algorithms of earlier Windows versions
    for (const extra of [[], ['-legacy']]) {
      try {
        return (await run('openssl', [...args, ...extra], options)).stdout;
      } catch (err) {
        failure = failure || err;
      }
    }
    if (/mac verify|invalid password/i.test(failure.stderr || '')) {
      throw new UserError('Wrong password for the PFX file', 400, 'tls_passphrase');
    }
    throw invalid('The PFX file cannot be read');
  });
  const key = KEY_BLOCK.exec(text)?.[0];
  if (!key) throw invalid('The PFX file holds no private key');
  return assemble(text, key);
}

async function generateSelfSigned(names) {
  const alt = [...new Set(['localhost', ...names])]
    .filter((n) => /^[A-Za-z0-9.:-]+$/.test(n))
    .map((n) => `${net.isIP(n) ? 'IP' : 'DNS'}:${n}`);
  return inTempDir(async (dir) => {
    const certFile = path.join(dir, 'cert.pem');
    const keyFile = path.join(dir, 'key.pem');
    await run('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '3650',
      '-subj', '/CN=Crispy Portal', '-addext', `subjectAltName=${alt.join(',')}`,
      '-keyout', keyFile, '-out', certFile,
    ], { timeout: 60000 });
    return { cert: await fs.readFile(certFile, 'utf8'), key: await fs.readFile(keyFile, 'utf8') };
  });
}

// New key and request. args: what differs between the two uses below. The names
// were checked by the caller. Returns the request as openssl wrote it (Buffer).
async function request(names, args) {
  return inTempDir(async (dir) => {
    const keyFile = path.join(dir, 'key.pem');
    const csrFile = path.join(dir, 'request');
    await run('openssl', [
      'req', '-new', '-nodes', '-sha256', ...args,
      '-addext', `subjectAltName=${names.map((n) => `${net.isIP(n) ? 'IP' : 'DNS'}:${n}`).join(',')}`,
      '-keyout', keyFile, '-out', csrFile,
    ], { timeout: 60000 });
    return { key: await fs.readFile(keyFile, 'utf8'), csr: await fs.readFile(csrFile) };
  });
}

// For an ACME authority: no subject, the names are in the extension
const generateKeyAndCsr = (names) =>
  request(names, ['-newkey', 'rsa:2048', '-subj', '/', '-outform', 'DER']);

// Keys offered for a request made by hand (lib/csr.js)
const KEY_TYPES = {
  rsa2048: { args: ['-newkey', 'rsa:2048'], usage: 'digitalSignature,keyEncipherment' },
  rsa4096: { args: ['-newkey', 'rsa:4096'], usage: 'digitalSignature,keyEncipherment' },
  ec256: { args: ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'], usage: 'digitalSignature' },
};
const SUBJECT_FIELDS = { country: 'C', state: 'ST', city: 'L', organization: 'O', unit: 'OU' };

// For an authority the administrator writes to: a complete subject, in PEM.
// The first name is also the common name, unless it is too long for it (64).
async function generateRequest({ names, subject, keyType }) {
  // In "-subj", these characters separate the fields
  const part = (field, value) => `/${field}=${value.replace(/[\\/+=]/g, '\\$&')}`;
  const parts = Object.entries(SUBJECT_FIELDS).filter(([k]) => subject[k]).map(([k, field]) => part(field, subject[k]));
  const common = names.find((n) => n.length <= 64);
  if (common) parts.push(part('CN', common));
  const { args, usage } = KEY_TYPES[keyType];
  const { key, csr } = await request(names, [
    ...args, '-utf8', '-subj', parts.join('') || '/',
    '-addext', `keyUsage=critical,${usage}`, '-addext', 'extendedKeyUsage=serverAuth',
  ]);
  return { key, csr: csr.toString('utf8') };
}

// What to ask for to renew a certificate: the arguments of generateRequest()
function requestFrom(certText) {
  const leaf = new X509Certificate(certText);
  // Node writes a backslash before some characters ("Smith\, Jones")
  const field = (name) => new RegExp(`^${name}=(.+)$`, 'm').exec(leaf.subject || '')?.[1].replace(/\\(.)/g, '$1');
  const subject = Object.fromEntries(Object.entries(SUBJECT_FIELDS).map(([k, name]) => [k, field(name)]).filter(([, v]) => v));
  const { asymmetricKeyType: type, asymmetricKeyDetails: details } = leaf.publicKey;
  const keyType = type === 'ec' ? 'ec256' : details?.modulusLength > 2048 ? 'rsa4096' : 'rsa2048';
  const { names, subject: common } = describe(certText);
  return { names: names.length ? names : [common], subject, keyType };
}

// The answer of an authority, in PEM: already PEM, DER (the .cer of Windows), or
// PKCS#7 in either form (.p7b, with the certificates of the authority)
async function readCertificates(buffer) {
  const text = buffer.toString('utf8');
  if (text.match(CERT_BLOCK)) return text;
  try { return new X509Certificate(buffer).toString(); } catch { /* not a single certificate */ }
  return inTempDir(async (dir) => {
    const file = path.join(dir, 'answer.p7b');
    await fs.writeFile(file, buffer, { mode: 0o600 });
    const form = text.includes('-----BEGIN PKCS7-----') ? 'PEM' : 'DER';
    try {
      return (await run('openssl', ['pkcs7', '-inform', form, '-in', file, '-print_certs'], { timeout: 15000 })).stdout;
    } catch {
      throw invalid('No certificate found in this file');
    }
  });
}

// What the interface shows about a certificate chain
function describe(certText) {
  const leaf = new X509Certificate(certText);
  const field = (dn) => /^CN=(.*)$/m.exec(dn || '')?.[1] || (dn || '').replace(/\n/g, ', ');
  return {
    subject: field(leaf.subject),
    issuer: field(leaf.issuer),
    names: (leaf.subjectAltName || '').split(', ').map((n) => n.replace(/^(DNS|IP Address):/, '')).filter(Boolean),
    validFrom: new Date(leaf.validFrom).toISOString(),
    validTo: new Date(leaf.validTo).toISOString(),
    selfSigned: leaf.verify(leaf.publicKey),
  };
}

module.exports = {
  KEY_TYPES, fromPem, fromPfx, readCertificates, generateSelfSigned, generateKeyAndCsr, generateRequest, requestFrom, describe,
};
