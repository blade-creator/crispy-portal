'use strict';

const session = require('express-session');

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

// Over HTTPS the cookie is marked secure. It then needs its own name: a browser
// refuses that a plain HTTP page replaces a secure cookie (sign-in loop).
// forceSecure (SECURE_COOKIES=true): secure cookies for every request.
// createStore must return a new store at each call: express-session attaches its
// cookie settings to the store, so a shared one gives every renewed session the
// settings of the last middleware.
function sessionByProtocol({ createStore, secret, maxAge, forceSecure }) {
  function sessions(name, secure) {
    const handler = session({
      store: createStore(secure),
      secret,
      name,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: { httpOnly: true, secure, sameSite: 'lax', maxAge },
    });
    return (req, res, next) => { req.sessionCookieName = name; handler(req, res, next); };
  }
  const plain = forceSecure ? null : sessions('sso.sid', false);
  const secured = sessions(plain ? 'sso.sids' : 'sso.sid', true);
  return (req, res, next) => (plain && !req.secure ? plain : secured)(req, res, next);
}

module.exports = { renewSession, sessionByProtocol };
