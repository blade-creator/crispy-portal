'use strict';

/**
 * Common interface every auth provider must implement:
 *
 *   buildLoginRedirect(req)  → { url: string, sessionData?: object }
 *   handleCallback(req)      → Promise<{ sub, email, name, groups[] }>
 *   buildLogoutUrl(req)      → string | null
 */

class AuthProvider {
  async buildLoginRedirect(_req) { throw new Error('Not implemented'); }
  handleCallback(_req) { return Promise.reject(new Error('Not implemented')); }
  buildLogoutUrl(_req) { return null; }
}

module.exports = { AuthProvider };
