'use strict';

// Tile addresses: any scheme an intranet may use (https, rdp, ssh, mailto…)
// except those that run code in the portal's page
const FORBIDDEN = new Set(['javascript:', 'data:', 'vbscript:']);

function safeLink(value) {
  try {
    return !FORBIDDEN.has(new URL(String(value).trim()).protocol);
  } catch {
    return false;
  }
}

module.exports = { safeLink };
