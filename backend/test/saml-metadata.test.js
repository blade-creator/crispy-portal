'use strict';

// SAML metadata import (1.14.3), the parser alone. Covers: a valid descriptor
// is read, and every kind of bad input ends in a MetadataError (shown to the
// admin as a message), never in another exception (an "Internal error").
// Written when @xmldom/xmldom 0.9 dropped the errorHandler option and broke
// every import while the CI stayed green. Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIdpMetadata, MetadataError } = require('../src/lib/saml-metadata');

// Self-signed test certificate (CN=test-idp, public key only, no secret)
const CERT = 'MIIDCTCCAfGgAwIBAgIUbR25wSKbWnPCSMZRibvNser3msswDQYJKoZIhvcNAQELBQAwEzERMA8GA1UEAwwIdGVzdC1pZHAwIBcNMjYxMjA5MTQ0MDA0WhgPMjEyNjExMTUxNDQwMDRaMBMxETAPBgNVBAMMCHRlc3QtaWRwMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzI/1HD/7QBkF517Yj9P3iTU3CRFuGNtdyNaNxx2Cm3uUAE+ePz6/3F8pFrDYvj6aiQ+qtsiQ1LdiInVT4zNjvsNgqTkxOuXTOZiizrbHVJX/b/6XK0uQPXJKNdzG0jrfmPBi/3zLST5D749fktwqu+80TPfajjQAasVtrb53WIchVsxImMAPBFnIGU1BHvM1Wxqs9yIkEzJTXbf3BFOoep47s0djp35m7O5uVV7vrdkwlr1eRo53XVmsgcpZcL5LldSJZ7b3jaOAuMWe70rn+aILhhkmyhKBWjgOrCu/KbKBVMKBY6BzWviXqeTOuGbRfZ4uDiduIUVeoERD6m7JZQIDAQABo1MwUTAdBgNVHQ4EFgQU5xVo+jwCp9TbjAJX0ZbaufiIr6swHwYDVR0jBBgwFoAU5xVo+jwCp9TbjAJX0ZbaufiIr6swDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAnEMwOT3dMSIkuKEEUPXg6A061YHlVsE2M8NPMPJhvoNKsO4H/YIzEkTBkvTYbfECKRuirVUgqs2UW/EkRCcgz1/ST1FBm4LMe2OA7dKMF8S+RiqDpz/DmZPcuizflYKjnWBQHXdnw8oyhFS1x5I1RC5BPCiL8F9Ct2ZOPj/6XrBvnXnu2DE7gd6Fsl0mbI8Tu0KQuDFHKJZHB+31smBS1cOO4+tTdI6GZj7P6wcbrcnqXmpfeMaqz3FYD1zEKnXziH+84T9mwvoEpg963XCuUogUcUSsUMpe6bAjOm4KhcZ0XDPSLtL0OFzj9KC6uuW7u7nYJ8hiEbFY155z9j55KQ==';
const MD = 'urn:oasis:names:tc:SAML:2.0:metadata';
const REDIRECT = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';
const POST = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST';

const descriptor = ({ binding = REDIRECT, cert = CERT } = {}) =>
  `<md:EntityDescriptor xmlns:md="${MD}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://idp.example/realm">` +
  '<md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">' +
  `<md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${cert}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>` +
  `<md:SingleSignOnService Binding="${binding}" Location="https://idp.example/sso"/>` +
  '</md:IDPSSODescriptor></md:EntityDescriptor>';

test('a valid descriptor is read', () => {
  const r = parseIdpMetadata(descriptor());
  assert.equal(r.entityId, 'https://idp.example/realm');
  assert.equal(r.entryPoint, 'https://idp.example/sso');
  assert.equal(r.certificateCount, 1);
  assert.match(r.certificate, /^-----BEGIN CERTIFICATE-----\n/);
});

const refused = {
  'empty': ['', /empty/],
  'not XML': ['hello world', /not a valid XML/],
  'unclosed tag': ['<a><b></a>', /not a valid XML|No identity provider/],
  'text after the root': ['<a/>junk<b/>', /not a valid XML/],
  'DOCTYPE': ['<!DOCTYPE a><a/>', /DOCTYPE/],
  'no identity provider': [`<EntityDescriptor xmlns="${MD}" entityID="x"/>`, /No identity provider/],
  'HTTP-POST only': [descriptor({ binding: POST }), /HTTP-POST/],
  'bad certificate': [descriptor({ cert: 'AAAA' }), /certificate/],
};
for (const [name, [xml, message]] of Object.entries(refused)) {
  test(`refused with a message: ${name}`, () => {
    assert.throws(() => parseIdpMetadata(xml), (e) => e instanceof MetadataError && message.test(e.message));
  });
}
