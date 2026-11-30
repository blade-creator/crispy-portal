'use strict';

const { Issuer, generators } = require('openid-client');
const { resolveAllowed } = require('../lib/net-guard');
const { AuthProvider } = require('./provider');
const { getSettings } = require('../db');
const { decrypt } = require('../lib/crypto');
const { createHash } = require('node:crypto');

class OidcProvider extends AuthProvider {
  constructor() {
    super();
    this._client = null;
    this._configSig = null;
  }

  async _getClient() {
    const s = await getSettings(['oidc_issuer', 'oidc_client_id', 'oidc_client_secret']);
    if (!s.oidc_issuer || !s.oidc_client_id) throw new Error('OIDC not configured');

    const sig = createHash('sha256')
      .update(`${s.oidc_issuer}|${s.oidc_client_id}|${s.oidc_client_secret}`)
      .digest('hex');

    if (this._client && this._configSig === sig) return this._client;

    const clientSecret = decrypt(s.oidc_client_secret);
    await resolveAllowed(new URL(s.oidc_issuer).hostname.replace(/^\[|\]$/g, ''));
    const discovered = await Issuer.discover(s.oidc_issuer);
    this._client = new discovered.Client({
      client_id: s.oidc_client_id,
      client_secret: clientSecret,
      response_types: ['code'],
    });
    this._configSig = sig;
    return this._client;
  }

  async buildLoginRedirect(req) {
    const client = await this._getClient();
    const state = generators.state();
    const nonce = generators.nonce();
    const redirectUri = this._redirectUri(req);
    const extraScope = (await getSettings(['oidc_scope'])).oidc_scope || '';
    const scope = ['openid', 'email', 'profile', ...extraScope.split(/[\s,]+/).filter(Boolean)].join(' ');
    const url = client.authorizationUrl({ scope, redirect_uri: redirectUri, state, nonce });
    return { url, sessionData: { oidcState: state, oidcNonce: nonce, oidcRedirectUri: redirectUri } };
  }

  async handleCallback(req) {
    const client = await this._getClient();
    const { oidcState, oidcNonce, oidcRedirectUri } = req.session;
    const params = client.callbackParams(req);
    const tokenSet = await client.callback(oidcRedirectUri, params, { state: oidcState, nonce: oidcNonce });
    const claims = tokenSet.claims();
    const groupsClaim = (await getSettings(['oidc_groups_claim'])).oidc_groups_claim || 'groups';
    const groups = Array.isArray(claims[groupsClaim]) ? claims[groupsClaim] : [];

    if (process.env.OIDC_DEBUG_CLAIMS === '1') {
      console.log(JSON.stringify({
        ts: new Date().toISOString(), event: 'oidc.claims_debug',
        claim_keys: Object.keys(claims), groups_claim_key: groupsClaim,
        groups_value: claims[groupsClaim] ?? null, groups_resolved: groups,
      }));
    }

    return {
      sub: claims.sub,
      email: claims.email || claims.sub,
      name: claims.name || claims.preferred_username || claims.email || claims.sub,
      groups,
      _rawClaims: claims,
      _idToken: tokenSet.id_token,
    };
  }

  buildLogoutUrl(req) {
    if (!this._client) return null;
    try {
      return this._client.endSessionUrl({
        post_logout_redirect_uri: `${req.protocol}://${req.get('host')}/`,
        id_token_hint: req.session.idToken,
      });
    } catch {
      return null;
    }
  }

  _redirectUri(req) {
    const base = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
    return `${base}/auth/oidc/callback`;
  }
}

module.exports = { OidcProvider };
