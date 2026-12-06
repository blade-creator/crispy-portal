'use strict';

// Where the browser goes after an SSO sign-in.
//
// The sign-in link may carry "next" (for example /admin?tab=system, when an
// administrator signs in again to confirm their rights). The value comes from
// the browser, so it is checked before use: only a path of this portal is
// accepted, never another site. "//evil.example" and "/\evil.example" are
// read by browsers as other sites, so they are refused too.
const MAX_LENGTH = 200;

function safeReturnPath(value) {
  if (typeof value !== 'string' || value.length > MAX_LENGTH) return '/';
  if (!/^\/[A-Za-z0-9\-._~/?=&%]*$/.test(value)) return '/';
  if (value.startsWith('//')) return '/';
  return value;
}

module.exports = { safeReturnPath };
