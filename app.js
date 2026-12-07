'use strict';

const express = require('express');
const passport = require('passport');
const flash = require('express-flash');
const session = require('express-session');
const winston = require('winston');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const https = require('https');
const http = require('http');
const nlbr = require('nl2br');

const initializePassport = require('./passport-config');

/* ---------------------------------------------------------------------------
 * Configuration (environment variables with sensible defaults)
 * ------------------------------------------------------------------------- */
const config = {
  port: parseInt(process.env.PORT, 10) || 443,
  tlsEnabled: process.env.TLS_ENABLED !== 'false',
  certPath: process.env.TLS_CERT_PATH || '/etc/pki/tls/private/cptvirt-linux50.psi.ch.crt.pem',
  keyPath: process.env.TLS_KEY_PATH || '/etc/pki/tls/private/smartproxy01.key',
  localCertPath: path.join(__dirname, 'cert.pem'),
  localKeyPath: path.join(__dirname, 'key.pem'),
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  usersFile: process.env.USERS_FILE || path.join(__dirname, 'users.conf'),
  logDir: process.env.LOG_DIR || __dirname,
  squidAccessLog: process.env.SQUID_ACCESS_LOG || '/var/log/squid/access.log',
  squidService: process.env.SQUID_SERVICE || 'squid',
  systemctlCommand: process.env.SYSTEMCTL_COMMAND || 'sudo systemctl',
  logLevel: process.env.LOG_LEVEL || 'info'
};

/* ---------------------------------------------------------------------------
 * Logging
 * ------------------------------------------------------------------------- */
const logger = winston.createLogger({
  level: config.logLevel,
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ssZZ' }),
    winston.format.printf(info => `${info.timestamp} ${info.level}: ${info.message}`)
  ),
  transports: [
    new winston.transports.File({ filename: path.join(config.logDir, 'app.log'), level: 'info' }),
    new winston.transports.File({ filename: path.join(config.logDir, 'error.log'), level: 'error' }),
    new winston.transports.Console()
  ]
});

/* ---------------------------------------------------------------------------
 * Authorized users
 * ------------------------------------------------------------------------- */
function readAuthorizedUsers() {
  try {
    return fs
      .readFileSync(config.usersFile, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0 && !line.startsWith('#'));
  } catch (err) {
    logger.error(`Unable to read users file "${config.usersFile}": ${err.message}`);
    return [];
  }
}

/* ---------------------------------------------------------------------------
 * Squid control helpers
 * ------------------------------------------------------------------------- */
const state = {
  squidStartTime: 0,
  squidEndTime: 0,
  squidEndTimeText: null,
  timeoutHandle: null,
  serverState: 'inactive',
  appLogText: '',
  squidLogText: ''
};

function runCommand(command) {
  return new Promise(resolve => {
    exec(command, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: (stdout || '').toString(), message: err ? err.message : (stderr || '').toString().trim() });
    });
  });
}

async function runSystemctl(action, quiet = false) {
  const command = `${config.systemctlCommand} ${action} ${config.squidService}`;
  const result = await runCommand(command);
  if (!result.ok && !quiet) {
    logger.error(`systemctl ${action} failed: ${result.message}`);
  }
  return result;
}

async function startSquid(user) {
  const result = await runSystemctl('start');
  if (result.ok) {
    logger.info(`${user} started Squid`);
  }
  return result;
}

async function stopSquid(user) {
  const result = await runSystemctl('stop');
  if (result.ok) {
    logger.info(`${user} stopped Squid`);
    state.squidStartTime = 0;
    state.squidEndTime = 0;
    state.squidEndTimeText = null;
    if (state.timeoutHandle) {
      clearTimeout(state.timeoutHandle);
      state.timeoutHandle = null;
    }
  }
  return result;
}

async function getSquidState() {
  const result = await runSystemctl('is-active', true);
  state.serverState = result.stdout.trim() === 'active' ? 'active' : 'inactive';
  return state.serverState;
}

function scheduleSquidStop(user, runningTimeMs) {
  if (state.timeoutHandle) clearTimeout(state.timeoutHandle);
  state.timeoutHandle = setTimeout(async () => {
    await stopSquid(user);
    state.timeoutHandle = null;
  }, runningTimeMs);
}

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} on the ${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/* ---------------------------------------------------------------------------
 * Middleware helpers
 * ------------------------------------------------------------------------- */
function checkAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return next();
  res.redirect('/login');
}

function checkNotAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return res.redirect('/');
  next();
}

async function readLogFiles(req, res, next) {
  try {
    state.appLogText = nlbr(fs.readFileSync(path.join(config.logDir, 'app.log'), 'utf8'));
  } catch (err) {
    state.appLogText = 'Logfile could not be found';
    logger.error(err.message);
  }
  try {
    state.squidLogText = nlbr(fs.readFileSync(config.squidAccessLog, 'utf8'));
  } catch (err) {
    state.squidLogText = 'Logfile could not be found';
    logger.error(err.message);
  }
  next();
}

/* ---------------------------------------------------------------------------
 * Express setup
 * ------------------------------------------------------------------------- */
const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));
app.use(flash());
app.use(
  session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 600000, httpOnly: true, sameSite: 'lax', secure: config.tlsEnabled }
  })
);
app.use(passport.initialize());
app.use(passport.session());

initializePassport(passport, readAuthorizedUsers());

/* ---------------------------------------------------------------------------
 * Routes
 * ------------------------------------------------------------------------- */
app.get('/', checkAuthenticated, readLogFiles, async (req, res) => {
  await getSquidState();
  if (state.squidEndTime < Date.now()) state.squidEndTimeText = null;

  res.render('index', {
    serverState: state.serverState,
    squidEndTimeText: state.squidEndTimeText,
    appLog: state.appLogText,
    squidLog: state.squidLogText,
    squidStartTime: state.squidStartTime,
    squidEndTime: state.squidEndTime,
    user: req.user
  });
});

app.get('/login', checkNotAuthenticated, (req, res) => {
  res.render('login');
});

app.post(
  '/login',
  checkNotAuthenticated,
  passport.authenticate('local', {
    failureRedirect: '/login',
    failureFlash: true
  }),
  (req, res) => {
    logger.info(`${req.user} has logged in`);
    res.redirect('/');
  }
);

app.post('/logout', checkAuthenticated, (req, res, next) => {
  logger.info(`${req.user} has logged out`);
  req.logout(err => {
    if (err) return next(err);
    res.redirect('/login');
  });
});

app.post('/startProxy', checkAuthenticated, async (req, res) => {
  await startSquid(req.user);
  res.redirect('/');
});

app.post('/stopProxy', checkAuthenticated, async (req, res) => {
  await stopSquid(req.user);
  res.redirect('/');
});

app.post('/timeProxy', checkAuthenticated, async (req, res) => {
  const minutes = parseInt(req.body.proxyTime, 10);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    req.flash('error', 'Please provide a valid duration in minutes.');
    return res.redirect('/');
  }

  const runningTimeMs = minutes * 60000;
  state.squidStartTime = Date.now();
  state.squidEndTime = state.squidStartTime + runningTimeMs;
  state.squidEndTimeText = `The Proxy is enabled until ${formatTimestamp(state.squidEndTime)}`;

  if (!state.timeoutHandle) {
    const result = await startSquid(req.user);
    if (!result.ok) {
      state.squidEndTimeText = null;
      state.squidEndTime = 0;
      req.flash('error', `Squid could not be started: ${result.message}`);
      return res.redirect('/');
    }
    logger.info(`${req.user} started the proxy for ${minutes} minutes until ${formatTimestamp(state.squidEndTime)}`);
  } else {
    logger.info(`${req.user} reset the proxy timer to ${minutes} minutes until ${formatTimestamp(state.squidEndTime)}`);
  }

  scheduleSquidStop(req.user, runningTimeMs);
  res.redirect('/');
});

/* ---------------------------------------------------------------------------
 * Server startup
 * ------------------------------------------------------------------------- */
function startServer() {
  if (!config.tlsEnabled) {
    http.createServer(app).listen(config.port, () => {
      logger.info(`Interface listening on http://localhost:${config.port} (TLS disabled)`);
    });
    return;
  }

  const candidates = [
    { cert: config.certPath, key: config.keyPath },
    { cert: config.localCertPath, key: config.localKeyPath }
  ];
  const tlsOptions = candidates.find(entry => {
    try {
      fs.accessSync(entry.cert, fs.constants.R_OK);
      fs.accessSync(entry.key, fs.constants.R_OK);
      return true;
    } catch (err) {
      return false;
    }
  });

  if (!tlsOptions) {
    logger.error('No TLS certificate found. Set TLS_CERT_PATH/TLS_KEY_PATH or TLS_ENABLED=false.');
    process.exit(1);
  }

  https
    .createServer({ cert: fs.readFileSync(tlsOptions.cert), key: fs.readFileSync(tlsOptions.key) }, app)
    .listen(config.port, () => {
      logger.info(`Interface listening on https://localhost:${config.port}`);
    });
}

startServer();
