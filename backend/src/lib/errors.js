'use strict';

// Unexpected errors: the detail goes to the logs, never to the client
function serverError(res, err, status = 500) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'request_error', error: err.message }));
  res.status(status).json({ error: 'Internal error' });
}

// An error to show to the user; "code" lets the interface translate it
class UserError extends Error {
  constructor(message, status = 400, code = undefined) { super(message); this.status = status; this.code = code; }
}

module.exports = { serverError, UserError };
