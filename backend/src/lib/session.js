'use strict';

// A new session ID at login: an ID planted before authentication becomes useless
function renewSession(req, content) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, content);
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

module.exports = { renewSession };
