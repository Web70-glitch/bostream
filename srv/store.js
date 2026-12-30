// Données de Bostream : un fichier JSON écrit de façon atomique.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = process.env.BOSTREAM_DATA || path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');
const SECRETS = path.join(DIR, 'secrets.json');
fs.mkdirSync(DIR, { recursive: true });

const DEFAULTS = {
  admin: null,
  accounts: [],
  profiles: [],
  data: {},
  sessions: {},
  downloads: {},
  journal: [],
  settings: {
    downloadsAllowed: true,
    maxSizeGb: 80,
    preferredRes: '1080p',
    preferredLang: 'MULTI',
    hideCam: true,
    bannedWords: '',
    disabledIndexers: [],
    transcodeMax: 1080,
    trailers: true,
    signup: false,
    tvPlaylist: ''
  }
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const db = Object.assign(structuredClone(DEFAULTS), readJson(FILE, {}));
db.settings = Object.assign(structuredClone(DEFAULTS.settings), db.settings);

let timer = null;
function save() {
  if (timer) return;
  timer = setTimeout(flush, 250);
}
function flush() {
  clearTimeout(timer);
  timer = null;
  writeJson(FILE, db);
}
process.on('exit', () => { if (timer) flush(); });

const id = (n) => crypto.randomBytes(n || 8).toString('hex');

function hash(password) {
  const salt = id(16);
  return salt + ':' + crypto.scryptSync(String(password), salt, 32).toString('hex');
}
function verify(password, stored) {
  if (!stored) return false;
  const [salt, key] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), crypto.scryptSync(String(password), salt, 32));
}

function log(who, what) {
  db.journal.unshift({ at: Date.now(), who: who || 'système', what: what });
  db.journal.length = Math.min(db.journal.length, 500);
  save();
}

// Premier démarrage : un mot de passe administrateur est tiré au hasard.
if (!db.admin) {
  const password = crypto.randomBytes(6).toString('base64url');
  db.admin = hash(password);
  fs.writeFileSync(path.join(DIR, 'mot-de-passe-admin.txt'), password + '\n', { mode: 0o600 });
  flush();
}

module.exports = {
  DIR, db, save, flush, id, hash, verify, log,
  secrets: () => readJson(SECRETS, {}),
  setSecrets: (s) => writeJson(SECRETS, s)
};
