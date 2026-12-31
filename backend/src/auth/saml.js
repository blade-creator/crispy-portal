'use strict';

const { SAML } = require('@node-saml/node-saml');
const { AuthProvider } = require('./provider');
const { pool, getSettings } = require('../db');
const { PgSamlCache } = require('../lib/saml-cache');
const { UserError } = require('../lib/errors');
const { publicBaseUrl } = require('../lib/base-url');

const cacheProvider = new PgSamlCache(pool);

const SAML_CERT_PLACEHOLDER = '-----BEGIN CERTIFICATE-----\nMA==\n-----END CERTIFICATE-----';

// The field may hold several certificates (the IdP publishes two during a key rollover)
function idpCertificates(value) {
  const pems = (value || '').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (pems?.length > 1) return pems;
  return value || SAML_CERT_PLACEHOLDER;
}

async function buildSamlInstance(callbackUrl, { metadataOnly = false } = {}) {
  const s = await getSettings(['saml_entrypoint', 'saml_issuer', 'saml_cert', 'saml_want_assertions_signed']);
  // The metadata describes this portal (the SP): it must be available before the IdP is configured
  if (!s.saml_entrypoint && !metadataOnly) throw new Error('SAML not configured');

  const wantSigned = s.saml_want_assertions_signed !== '0';
  if (wantSigned && !s.saml_cert && !metadataOnly) {
    throw new Error('IdP certificate (saml_cert) is required when assertion signing is enforced');
  }

  const issuer = s.saml_issuer || 'crispy-portal';
  return new SAML({
    callbackUrl,
    entryPoint: s.saml_entrypoint || 'https://idp.invalid/',
    issuer,
    idpCert: idpCertificates(s.saml_cert),
    // No imposed Name ID format: the IdP answers with the one configured on its client
    // (an imposed format makes Keycloak answer InvalidNameIDPolicy when it differs)
    identifierFormat: null,
    // The assertion must be addressed to this service (its entity ID)
    audience: issuer,
    // A signed assertion is required; a signature on the whole response is
    // checked when present (many IdPs, Entra ID among them, sign only the assertion)
    // Option turned off: a signed response is accepted instead. The library never
    // accepts a response with no signature at all.
    wantAssertionsSigned: wantSigned,
    wantAuthnResponseSigned: false,
    // Each response must answer a request sent by this portal, and only once
    validateInResponseTo: 'always',
    rejectReplayedAssertions: true,
    cacheProvider,
    disableRequestedAuthnContext: true,
  });
}

class SamlProvider extends AuthProvider {
  // relayState: the page to open after sign-in. The identity provider sends it
  // back untouched with the response (the session cookie is not sent with that
  // cross-site POST, so it cannot be kept in the session).
  async buildLoginRedirect(req, { relayState = '' } = {}) {
    const saml = await buildSamlInstance(this._callbackUrl(req));
    const url = await saml.getAuthorizeUrlAsync(relayState, {});
    return { url };
  }

  async handleCallback(req) {
    const saml = await buildSamlInstance(this._callbackUrl(req));
    const result = await saml.validatePostResponseAsync(req.body);
    const profile = result.profile;
    if (!profile) throw new Error('Empty SAML profile');

    const { saml_groups_attr } = await getSettings(['saml_groups_attr']);
    const groupsAttr = saml_groups_attr || 'groups';
    const rawGroups = profile[groupsAttr] || profile.attributes?.[groupsAttr];
    const groups = Array.isArray(rawGroups) ? rawGroups : rawGroups ? [rawGroups] : [];

    return {
      sub: profile.nameID || profile.uid || profile.email,
      email: profile.email || profile.nameID,
      name: profile.displayName || profile.cn || profile.email || profile.nameID,
      groups,
    };
  }

  // This portal's own metadata (SP), for identity providers that import it
  async buildMetadata(req) {
    const saml = await buildSamlInstance(this._callbackUrl(req), { metadataOnly: true });
    return saml.generateServiceProviderMetadata(null, null);
  }

  buildLogoutUrl(_req) { return null; }

  // The address the identity provider posts its response to. It comes only from
  // APP_BASE_URL: the Host header is chosen by the client, and an address built
  // from it would end up in the request and in the metadata sent to the IdP.
  _callbackUrl(_req) {
    const base = publicBaseUrl();
    if (!base) throw new UserError('SAML needs APP_BASE_URL in .env (the public address of the portal)', 503, 'saml_base_url');
    return `${base}/auth/saml/callback`;
  }
}

module.exports = { SamlProvider };
