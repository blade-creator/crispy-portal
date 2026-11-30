'use strict';

const { SAML } = require('@node-saml/node-saml');
const { AuthProvider } = require('./provider');
const { getSettings } = require('../db');

const SAML_CERT_PLACEHOLDER = '-----BEGIN CERTIFICATE-----\nMA==\n-----END CERTIFICATE-----';

async function buildSamlInstance(callbackUrl) {
  const s = await getSettings(['saml_entrypoint', 'saml_issuer', 'saml_cert', 'saml_want_assertions_signed']);
  if (!s.saml_entrypoint) throw new Error('SAML not configured');

  const wantSigned = s.saml_want_assertions_signed !== '0';
  if (wantSigned && !s.saml_cert) {
    throw new Error('IdP certificate (saml_cert) is required when assertion signing is enforced');
  }

  return new SAML({
    callbackUrl,
    entryPoint: s.saml_entrypoint,
    issuer: s.saml_issuer || 'crispy-portal',
    idpCert: s.saml_cert || SAML_CERT_PLACEHOLDER,
    audience: false,
    wantAssertionsSigned: wantSigned,
    wantAuthnResponseSigned: wantSigned,
    validateInResponseTo: 'always',
    disableRequestedAuthnContext: true,
  });
}

class SamlProvider extends AuthProvider {
  async buildLoginRedirect(req) {
    const saml = await buildSamlInstance(this._callbackUrl(req));
    const url = await saml.getAuthorizeUrlAsync('', {});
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

  buildLogoutUrl(_req) { return null; }

  _callbackUrl(req) {
    const base = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
    return `${base}/auth/saml/callback`;
  }
}

module.exports = { SamlProvider };
