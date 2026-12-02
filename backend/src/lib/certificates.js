'use strict';

// Reading and generating certificates. Files in PEM format, or one PFX/P12
// file (usual with a Windows certification authority). openssl does what Node
// cannot: reading a PFX and creating a self-signed certificate.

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

  const chain = [...new Set([leaf, ...certs].map((c) => c.toString().trim()))].join('\n');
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

// New key and certificate request for a certification authority (ACME). The
// names were checked by the caller; no subject: the names are in the extension.
async function generateKeyAndCsr(names) {
  return inTempDir(async (dir) => {
    const keyFile = path.join(dir, 'key.pem');
    const csrFile = path.join(dir, 'request.der');
    await run('openssl', [
      'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/',
      '-addext', `subjectAltName=${names.map((n) => `DNS:${n}`).join(',')}`,
      '-keyout', keyFile, '-outform', 'DER', '-out', csrFile,
    ], { timeout: 60000 });
    return { key: await fs.readFile(keyFile, 'utf8'), csr: await fs.readFile(csrFile) };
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

module.exports = { fromPem, fromPfx, generateSelfSigned, generateKeyAndCsr, describe };
