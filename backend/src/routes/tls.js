'use strict';

// Certificate and HTTPS options (see lib/https.js)

const express = require('express');
const { z } = require('zod');
const https = require('../lib/https');
const acme = require('../lib/acme');
const csr = require('../lib/csr');
const expiry = require('../lib/certificate-expiry');
const { KEY_TYPES, fromPem, fromPfx, describe } = require('../lib/certificates');
const { requireAdmin } = require('../auth/middleware');
const { certUpload } = require('../lib/upload');
const { log } = require('../lib/audit');
const { serverError, UserError } = require('../lib/errors');

const router = express.Router();
router.use(requireAdmin);

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message, code: err.code });
    serverError(res, err);
  }
};

// The name of APP_BASE_URL, proposed for a new ACME certificate
function defaultNames() {
  try {
    const host = new URL(process.env.APP_BASE_URL).hostname;
    return /^[0-9.]+$|:/.test(host) || !host.includes('.') ? [] : [host];
  } catch {
    return [];
  }
}

// Proposed for a request to an internal authority: also a short name or an address
function requestNames() {
  try {
    return [new URL(process.env.APP_BASE_URL).hostname.replace(/^\[|\]$/g, '')];
  } catch {
    return [];
  }
}

router.get('/', handle(async (req, res) => {
  let row = await https.storedCertificate();
  if (!row) { await https.sync(); row = await https.storedCertificate(); }
  const { redirect, hsts, port } = await https.getOptions({ fresh: true });
  res.json({
    certificate: row && {
      ...describe(row.cert), source: row.source, updatedAt: row.updated_at, updatedBy: row.updated_by,
    },
    redirect, hsts, port,
    secureConnection: req.secure,
    acme: await acme.state(),
    defaultNames: defaultNames(),
    request: await csr.state(),
    requestNames: requestNames(),
    expiry: await expiry.notice(),
  });
}));

// For the banner of the administration screens: null, or { daysLeft, validTo }
router.get('/expiry', handle(async (req, res) => {
  res.json(await expiry.notice());
}));

// Either "pfx", or "cert" and "key"; "passphrase" if the PFX or the key has one
router.post('/cert', certUpload, handle(async (req, res) => {
  const file = (name) => req.files?.[name]?.[0]?.buffer;
  const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
  let certificate;
  if (file('pfx')) {
    certificate = await fromPfx(file('pfx'), passphrase);
  } else if (file('cert') && file('key')) {
    certificate = fromPem(file('cert').toString('utf8'), file('key').toString('utf8'), passphrase);
  } else {
    throw new UserError('Provide a PFX file, or a certificate file and a key file', 400, 'tls_files');
  }
  await https.install(certificate, req.session.user.email);
  await acme.disable(req.session.user.email);
  const { subject, validTo } = describe(certificate.cert);
  void log(req.session.user, 'tls.cert_upload', { subject, validTo });
  res.status(204).end();
}));

// ── Certificate request (CSR) for an internal authority (lib/csr.js) ────────
const CertificateRequest = z.object({
  names: z.array(z.string().max(253)).min(1).max(50),
  subject: z.object({
    organization: z.string(), unit: z.string(), city: z.string(), state: z.string(), country: z.string(),
  }).partial().strict().optional(),
  keyType: z.enum(Object.keys(KEY_TYPES)).default('rsa2048'),
}).strict();

router.post('/csr', handle(async (req, res) => {
  const parsed = CertificateRequest.safeParse(req.body);
  if (!parsed.success) throw new UserError('Invalid request', 400, 'csr_names');
  const { names, keyType } = await csr.create(parsed.data, req.session.user.email);
  void log(req.session.user, 'tls.csr_create', { names, keyType });
  res.status(201).json(await csr.state());
}));

router.post('/csr/renew', handle(async (req, res) => {
  const { names, keyType } = await csr.renew(req.session.user.email);
  void log(req.session.user, 'tls.csr_create', { names, keyType, renewal: true });
  res.status(201).json(await csr.state());
}));

router.delete('/csr', handle(async (req, res) => {
  if (await csr.cancel()) void log(req.session.user, 'tls.csr_cancel');
  res.status(204).end();
}));

// "cert": the answer of the authority; "chain": its intermediate certificates,
// when they are in another file. missing: names it left out (a warning)
router.post('/csr/cert', certUpload, handle(async (req, res) => {
  const files = ['cert', 'chain'].map((name) => req.files?.[name]?.[0]?.buffer).filter(Boolean);
  if (!req.files?.cert) throw new UserError('Choose the certificate you received', 400, 'csr_file');
  const { certificate, missing } = await csr.install(files, req.session.user.email);
  await acme.disable(req.session.user.email);
  const { subject, validTo } = describe(certificate.cert);
  void log(req.session.user, 'tls.cert_upload', { subject, validTo, request: true });
  res.json({ missing });
}));

// Back to the self-signed certificate
router.delete('/cert', handle(async (req, res) => {
  await https.reset();
  await acme.disable(req.session.user.email);
  void log(req.session.user, 'tls.cert_reset');
  res.status(204).end();
}));

const Options = z.object({
  redirect: z.boolean(), hsts: z.boolean(), port: z.number().int().min(1).max(65535).optional(),
});

// Port in the browser's address bar: absent from the Host header when it is 443
const pagePort = (req) => Number(/:(\d+)$/.exec(req.get('host') || '')?.[1] ?? 443);

router.put('/options', handle(async (req, res) => {
  const parsed = Options.safeParse(req.body);
  if (!parsed.success) throw new UserError('Invalid options');
  await https.setOptions(parsed.data, { secure: req.secure, pagePort: pagePort(req) });
  void log(req.session.user, 'tls.options', parsed.data);
  res.status(204).end();
}));

// ── Certificate from a certification authority (ACME, DNS records) ──────────
router.get('/acme', handle(async (req, res) => {
  res.json(await acme.state());
}));

const DnsProvider = z.enum(['ovh', 'cloudflare', 'gandi', 'ionos']);
const DnsCredentials = z.record(z.string().max(40), z.string().trim().max(500));

const AcmeSettings = z.object({
  directoryUrl: z.url({ protocol: /^https$/ }).max(500),
  caCert: z.string().max(20000).optional().nullable(),
  email: z.union([z.literal(''), z.email().max(254)]).optional().nullable(),
  // Absent: unchanged; null: removed
  eab: z.object({
    kid: z.string().trim().min(1).max(500),
    hmacKey: z.string().trim().regex(/^[A-Za-z0-9_-]+={0,2}$/).max(500),
  }).nullable().optional(),
  names: z.array(z.string().max(253)).min(1).max(20),
  // Absent: unchanged; provider null: records created by hand
  dns: z.object({
    provider: DnsProvider.nullable(),
    credentials: DnsCredentials.optional(),
  }).optional(),
});

router.put('/acme', handle(async (req, res) => {
  const parsed = AcmeSettings.safeParse(req.body);
  if (!parsed.success) throw new UserError('Invalid settings', 400, 'acme_invalid');
  // The key is read as base64url, which ignores a trailing "=" padding
  const settings = parsed.data;
  await acme.configure(settings, req.session.user.email);
  void log(req.session.user, 'tls.acme_settings', {
    directoryUrl: settings.directoryUrl, names: settings.names, eab: Boolean(settings.eab), caCert: Boolean(settings.caCert),
    ...(settings.dns ? { dnsProvider: settings.dns.provider } : {}),
  });
  res.status(204).end();
}));

router.post('/acme/request', handle(async (req, res) => {
  res.json(await acme.request(req.session.user.email));
}));

// Credentials typed but not saved yet, or absent to test those saved
const DnsTest = z.object({
  provider: DnsProvider,
  credentials: DnsCredentials.optional(),
  names: z.array(z.string().max(253)).max(20).optional(),
});

router.post('/acme/dns-test', handle(async (req, res) => {
  const parsed = DnsTest.safeParse(req.body);
  if (!parsed.success) throw new UserError('Invalid request', 400, 'acme_invalid');
  res.json(await acme.testDns(parsed.data, req.session.user.email));
}));

router.post('/acme/verify', handle(async (req, res) => {
  res.json(await acme.verify({ force: req.body?.force === true }, req.session.user.email));
}));

// Stops the automatic renewal; the current certificate stays
router.delete('/acme', handle(async (req, res) => {
  await acme.disable(req.session.user.email);
  void log(req.session.user, 'tls.acme_disabled');
  res.status(204).end();
}));

module.exports = router;
