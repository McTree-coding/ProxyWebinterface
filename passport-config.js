'use strict';

const LocalStrategy = require('passport-local').Strategy;
const pam = require('authenticate-pam');

function initialize(passport, authorizedUsers) {
  const authenticateUser = (username, password, done) => {
    if (!authorizedUsers.includes(username)) {
      return done(null, false, { message: 'User not authorized' });
    }

    pam.authenticate(username, password, err => {
      if (err) {
        return done(null, false, { message: 'The Username or Password is wrong, please try again' });
      }
      return done(null, username);
    });
  };

  passport.use(
    new LocalStrategy(
      {
        usernameField: 'name',
        passwordField: 'password'
      },
      authenticateUser
    )
  );

  passport.serializeUser((username, done) => done(null, username));
  passport.deserializeUser((username, done) => done(null, username));
}

module.exports = initialize;
