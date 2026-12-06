'use strict';

// The public address of the portal (APP_BASE_URL in .env), without trailing
// "/", or null when it is not set. Used where an address given to the identity
// provider is built (SAML callback and metadata, the Authentication screen).
// No regular expression: a loop is linear whatever the value.
function publicBaseUrl(env = process.env) {
  let url = (env.APP_BASE_URL || '').trim();
  while (url.endsWith('/')) url = url.slice(0, -1);
  return url || null;
}

module.exports = { publicBaseUrl };
