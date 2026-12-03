'use strict';

// Minimal ACME client (RFC 8555): account, order, dns-01 challenge, certificate.
// Only what Crispy Portal uses, with what Node already provides: requests are
// signed with the account key (ES256), the server is reached over HTTPS only,
// at an address checked by the network guard.

const crypto = require('node:crypto');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const { resolveAllowed } = require('./net-guard');

const TIMEOUT_MS = 15000;
const MAX_BODY = 1024 * 1024;
const NONCE_RETRIES = 5;

class AcmeError extends Error {
  constructor(problem, status) {
    const detail = problem?.detail || `ACME server answered ${status}`;
    const sub = (problem?.subproblems || []).map((p) => `${p.identifier?.value || ''}: ${p.detail}`).join('; ');
    super(sub ? `${detail} (${sub})` : detail);
    this.type = problem?.type || null;
    this.status = status;
  }
}

const b64u = (data) => Buffer.from(data).toString('base64url');

function generateAccountKey() {
  return crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' });
}

function publicJwk(privatePem) {
  const { crv, kty, x, y } = crypto.createPublicKey(privatePem).export({ format: 'jwk' });
  return { crv, kty, x, y };
}

// RFC 7638: members in lexicographic order, no spaces
function thumbprint(jwk) {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return b64u(crypto.createHash('sha256').update(canonical).digest());
}

// Value of the TXT record for a dns-01 challenge (RFC 8555 §8.4)
function dnsValue(token, jwk) {
  return b64u(crypto.createHash('sha256').update(`${token}.${thumbprint(jwk)}`).digest());
}

// "*.example.com" and "example.com" are both proven at _acme-challenge.example.com
const recordName = (identifier) => `_acme-challenge.${identifier.replace(/^\*\./, '')}`;

function sign(protectedHeader, payload, privatePem) {
  const encodedProtected = b64u(JSON.stringify(protectedHeader));
  const encodedPayload = payload === null ? '' : b64u(JSON.stringify(payload));
  const signature = crypto.sign('sha256', Buffer.from(`${encodedProtected}.${encodedPayload}`),
    { key: privatePem, dsaEncoding: 'ieee-p1363' });
  return { protected: encodedProtected, payload: encodedPayload, signature: b64u(signature) };
}

// External account binding (RFC 8555 §7.3.4): the account key, signed with the
// MAC key the certification authority gave
function externalBinding({ kid, hmacKey }, jwk, url) {
  const encodedProtected = b64u(JSON.stringify({ alg: 'HS256', kid, url }));
  const encodedPayload = b64u(JSON.stringify(jwk));
  const signature = crypto.createHmac('sha256', Buffer.from(hmacKey, 'base64url'))
    .update(`${encodedProtected}.${encodedPayload}`).digest();
  return { protected: encodedProtected, payload: encodedPayload, signature: b64u(signature) };
}

// One HTTPS request. ca: extra trusted certificates (PEM), for an internal authority
// body: an object sent as JSON, or a string sent as is (it may be signed)
async function request(method, url, { body, accept, ca, headers: extra = {}, contentType = 'application/jose+json' } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:') throw new AcmeError({ detail: `Not an HTTPS address: ${url}` }, 0);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const address = await resolveAllowed(host);
  let payload = null;
  if (body !== undefined) payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const headers = { 'User-Agent': 'crispy-portal', Accept: accept || 'application/json', ...extra };
  if (payload) Object.assign(headers, { 'Content-Type': contentType, 'Content-Length': payload.length });

  return new Promise((resolve, reject) => {
    const req = https.request({
      method, host: address, servername: net.isIP(host) ? undefined : host, port: target.port || 443,
      path: `${target.pathname}${target.search}`, headers: { ...headers, Host: target.host },
      ca: ca ? [...tls.rootCertificates, ca] : undefined, timeout: TIMEOUT_MS, agent: false,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) req.destroy(new Error(`Answer too large from ${target.host}`));
        else chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        if (/json/.test(res.headers['content-type'] || '')) {
          try { data = JSON.parse(text); } catch { data = null; }
        }
        resolve({ status: res.statusCode, headers: res.headers, data, text });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`No answer from ${target.host}`)));
    req.on('error', reject);
    req.end(payload);
  });
}

class AcmeClient {
  // accountKey: PEM (PKCS#8, P-256); accountUrl: known after the first registration
  constructor({ directoryUrl, accountKey, accountUrl = null, ca = null }) {
    this.directoryUrl = directoryUrl;
    this.accountKey = accountKey;
    this.accountUrl = accountUrl;
    this.ca = ca;
    this.jwk = publicJwk(accountKey);
    this.directory = null;
    this.nonce = null;
  }

  async getDirectory() {
    if (!this.directory) {
      const res = await request('GET', this.directoryUrl, { ca: this.ca });
      if (res.status !== 200 || !res.data?.newNonce || !res.data?.newOrder) {
        throw new AcmeError({ detail: `No ACME directory at ${this.directoryUrl}` }, res.status);
      }
      this.directory = res.data;
    }
    return this.directory;
  }

  async newNonce() {
    const { newNonce } = await this.getDirectory();
    const res = await request('HEAD', newNonce, { ca: this.ca });
    const nonce = res.headers['replay-nonce'];
    if (!nonce) throw new AcmeError({ detail: 'The ACME server gave no nonce' }, res.status);
    return nonce;
  }

  // Signed POST; payload null = POST-as-GET. Retries a refused nonce.
  async post(url, payload, { accept, useJwk = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const nonce = this.nonce || await this.newNonce();
      this.nonce = null;
      const header = { alg: 'ES256', nonce, url, ...(useJwk ? { jwk: this.jwk } : { kid: this.accountUrl }) };
      const res = await request('POST', url, { body: sign(header, payload, this.accountKey), accept, ca: this.ca });
      if (res.headers['replay-nonce']) this.nonce = res.headers['replay-nonce'];
      if (res.status < 400) return res;
      if (res.data?.type === 'urn:ietf:params:acme:error:badNonce' && attempt < NONCE_RETRIES) continue;
      throw new AcmeError(res.data, res.status);
    }
  }

  // Creates the account, or finds the one of this key. Returns its URL.
  async register({ email = null, eab = null } = {}) {
    const { newAccount, meta } = await this.getDirectory();
    if (meta?.externalAccountRequired && !eab) {
      throw new AcmeError({ detail: 'This certification authority requires external account binding (EAB) credentials' }, 400);
    }
    const payload = { termsOfServiceAgreed: true };
    if (email) payload.contact = [`mailto:${email}`];
    if (eab) payload.externalAccountBinding = externalBinding(eab, this.jwk, newAccount);
    const res = await this.post(newAccount, payload, { useJwk: true });
    this.accountUrl = res.headers.location;
    if (!this.accountUrl) throw new AcmeError({ detail: 'The ACME server gave no account address' }, res.status);
    return this.accountUrl;
  }

  async newOrder(names) {
    const { newOrder } = await this.getDirectory();
    const res = await this.post(newOrder, { identifiers: names.map((value) => ({ type: 'dns', value })) });
    return { url: res.headers.location, ...res.data };
  }

  async get(url) {
    return (await this.post(url, null)).data;
  }

  // The dns-01 challenge of an authorization, with the record to create
  challengeOf(authorization) {
    const challenge = (authorization.challenges || []).find((c) => c.type === 'dns-01');
    if (!challenge) throw new AcmeError({ detail: `No DNS challenge offered for ${authorization.identifier?.value}` }, 400);
    const name = (authorization.wildcard ? '*.' : '') + authorization.identifier.value;
    return {
      name, record: recordName(name), value: dnsValue(challenge.token, this.jwk),
      url: challenge.url, status: challenge.status,
    };
  }

  // Tells the server the record is in place
  async respond(challengeUrl) {
    return (await this.post(challengeUrl, {})).data;
  }

  // Waits for a status other than the transitional ones; returns the object
  async waitFor(url, { transitional = ['pending', 'processing'], timeoutMs = 90000, sleep = defaultSleep } = {}) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const res = await this.post(url, null);
      if (!transitional.includes(res.data?.status)) return res.data;
      if (Date.now() > end) return res.data;
      const retry = Number.parseInt(res.headers['retry-after'] || '', 10);
      await sleep(Math.min(Number.isFinite(retry) && retry > 0 ? retry * 1000 : 2000, 10000));
    }
  }

  // csrDer: Buffer. Returns the PEM chain once the order is valid.
  async finalize(order, csrDer, options = {}) {
    await this.post(order.finalize, { csr: b64u(csrDer) });
    const done = await this.waitFor(order.url, options);
    if (done.status !== 'valid' || !done.certificate) {
      throw new AcmeError(done.error || { detail: `The order ended as "${done.status}"` }, 400);
    }
    const res = await this.post(done.certificate, null, { accept: 'application/pem-certificate-chain' });
    return res.text;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = {
  AcmeClient, AcmeError, generateAccountKey, publicJwk, thumbprint, dnsValue, recordName, sign, externalBinding, request,
};
