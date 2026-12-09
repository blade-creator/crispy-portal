'use strict';

// Reads an identity provider's SAML metadata (the "descriptor" published by
// Keycloak, Entra ID, ADFS, Okta…) and returns what the portal needs.

const { DOMParser } = require('@xmldom/xmldom');
const { X509Certificate } = require('node:crypto');

const MAX_BYTES = 1024 * 1024;
const REDIRECT = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';
const POST = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST';

class MetadataError extends Error {}

// Elements by local name, whatever the namespace prefix
const children = (node, name) =>
  Array.from(node.childNodes || []).filter((n) => n.nodeType === 1 && n.localName === name);
const descendants = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

function pem(base64) {
  const body = base64.replace(/\s+/g, '');
  return `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;
}

function parseIdpMetadata(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new MetadataError('The metadata is empty');
  if (Buffer.byteLength(xml) > MAX_BYTES) throw new MetadataError('The metadata is too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new MetadataError('The metadata must not contain a DOCTYPE');

  // xmldom 0.9: onError(level, message) is called for each problem; a fatal
  // one also throws a ParseError, so both paths end in the same refusal.
  // Warnings are ignored, errors and fatal errors refuse the document.
  const problems = [];
  let doc;
  try {
    doc = new DOMParser({ onError: (level, message) => { if (level !== 'warning') problems.push(message); } })
      .parseFromString(xml, 'text/xml');
  } catch {
    throw new MetadataError('This is not a valid XML document');
  }
  if (problems.length || !doc?.documentElement) throw new MetadataError('This is not a valid XML document');

  const idp = descendants(doc, 'IDPSSODescriptor')[0];
  if (!idp) throw new MetadataError('No identity provider (IDPSSODescriptor) in this metadata');
  const descriptor = idp.parentNode;
  const entityId = descriptor.getAttribute?.('entityID') || '';

  const services = children(idp, 'SingleSignOnService')
    .map((n) => ({ binding: n.getAttribute('Binding'), location: n.getAttribute('Location') }))
    .filter((s) => s.location);
  const service = services.find((s) => s.binding === REDIRECT);
  if (!service) {
    const found = services.some((s) => s.binding === POST);
    throw new MetadataError(found
      ? 'This identity provider only offers the HTTP-POST binding; the portal needs HTTP-Redirect'
      : 'No sign-in address (SingleSignOnService) in this metadata');
  }

  // Signing keys (no "use" means signing and encryption); several during a rollover
  const certs = [];
  for (const key of children(idp, 'KeyDescriptor')) {
    const use = key.getAttribute('use');
    if (use && use !== 'signing') continue;
    for (const node of descendants(key, 'X509Certificate')) {
      const text = (node.textContent || '').replace(/\s+/g, '');
      if (!text) continue;
      const certificate = pem(text);
      try { new X509Certificate(certificate); } catch { throw new MetadataError('A certificate of the metadata is not valid'); }
      if (!certs.includes(certificate)) certs.push(certificate);
    }
  }
  if (!certs.length) throw new MetadataError('No signing certificate in this metadata');

  return { entityId, entryPoint: service.location, certificate: certs.join('\n'), certificateCount: certs.length };
}

module.exports = { parseIdpMetadata, MetadataError, MAX_BYTES };
