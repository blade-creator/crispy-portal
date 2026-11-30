'use strict';

// Unexpected errors: the detail goes to the logs, never to the client
function serverError(res, err, status = 500) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), event: 'request_error', error: err.message }));
  res.status(status).json({ error: 'Internal error' });
}

module.exports = { serverError };
