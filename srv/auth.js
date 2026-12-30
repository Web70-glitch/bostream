// Comptes (e-mail + mot de passe) et sessions.
'use strict';

const crypto = require('crypto');
const store = require('./store');
const mail = require('./mail');

const { db, save, log } = store;
const SITE = (process.env.BOSTREAM_SITE_HOST || '').toLowerCase();
const DAY = 864e5;
const fail = (status, message, field) => Object.assign(new Error(message), { status, field });
const accounts = () => db.accounts || (db.accounts = []);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c.length === 2));
const current = (req) => { const s = db.sessions[cookies(req).vs]; return s && s.until > Date.now() ? s : null; };
const accountOf = (s) => (s && s.account && accounts().find((a) => a.id === s.account)) || null;
const outside = (req) => !!SITE && String(req.headers.host || '').toLowerCase().startsWith(SITE);
// Seule l'adresse ajoutée par notre frontal est crue (la dernière de la liste).
const ip = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();

// Remplace la session en cours ; le compte connecté suit d'une session à l'autre.
function newSession(res, value, remember) {
  const old = cookies(res.req).vs, before = current(res.req);
  const sid = store.id(24);
  Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].until < Date.now() || k === old) delete db.sessions[k]; });
  const s = Object.assign({ until: Date.now() + 30 * DAY, account: before && before.account, keep: before ? before.keep : true }, value);
  if (remember !== undefined) s.keep = remember;
  db.sessions[sid] = s;
  // Vingt appareils connectés par compte : au-delà, les plus anciennes sessions tombent.
  if (s.account) {
    Object.keys(db.sessions).filter((k) => k !== sid && db.sessions[k].account === s.account)
      .sort((a, b) => db.sessions[b].until - db.sessions[a].until).slice(19).forEach((k) => { delete db.sessions[k]; });
  }
  res.setHeader('Set-Cookie', 'vs=' + sid + '; HttpOnly; SameSite=Lax; Path=/' + (s.keep === false ? '' : '; Max-Age=' + 30 * 86400) + (outside(res.req) ? '; Secure' : ''));
  save();
  return s;
}

/* ---------- Freins contre les essais répétés ---------- */

const counters = new Map();
// Quand c'est plein : les compteurs périmés partent, puis les moins récemment touchés. Jamais tout d'un coup.
function prune(now) {
  counters.forEach((c, k) => { if (c.until < now) counters.delete(k); });
  while (counters.size > 4500) counters.delete(counters.keys().next().value);
}
function count(key, max, ms) {
  const now = Date.now();
  let c = counters.get(key);
  if (!c || c.until < now) c = { n: 0, until: now + ms };
  counters.delete(key);
  if (counters.size >= 5000) prune(now);
  counters.set(key, c);
  return ++c.n <= max;
}
const slow = () => fail(429, 'Trop d’essais. Réessaie dans un quart d’heure.');

/* ---------- Actions ---------- */

const email = (v) => {
  const e = String(v || '').trim().toLowerCase();
  if (e.length > 120 || !/^[^\s@<>"',;:]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) throw fail(400, 'Adresse e-mail invalide', 'email');
  return e;
};
const password = (v) => {
  const p = String(v || '');
  if (p.length < 10 || p.length > 200) throw fail(400, 'Dix caractères au minimum', 'password');
  return p;
};
const dummy = store.hash(store.id(16));
const signupOpen = () => !accounts().length || !!db.settings.signup;

function login(req, res, body) {
  const e = email(body.email);
  if (!count('ip ' + ip(req), 12, 900000) || !count('mail ' + e, 60, 900000)) throw slow();
  const a = accounts().find((x) => x.email === e);
  // Même calcul que le compte existe ou non, pour ne rien révéler.
  const good = store.verify(String(body.password || '').slice(0, 200), a ? a.pass : dummy);
  if (!a || !good) throw fail(403, 'Adresse ou mot de passe incorrect');
  // L'adresse garde ses échecs : une réussite ne rend que son propre essai.
  const tried = counters.get('ip ' + ip(req));
  if (tried) tried.n--;
  counters.delete('mail ' + e);
  newSession(res, { account: a.id, profile: null, admin: false }, !!body.remember);
  return { ok: true };
}

function signup(req, res, body) {
  if (!signupOpen()) throw fail(403, 'Les inscriptions sont fermées');
  if (!count('new ' + ip(req), 5, 3600000)) throw slow();
  const e = email(body.email), p = password(body.password);
  if (accounts().some((x) => x.email === e)) throw fail(409, 'Un compte existe déjà avec cette adresse', 'email');
  if (accounts().length >= 20) throw fail(403, 'Le nombre maximal de comptes est atteint');
  const first = !accounts().length;
  const a = { id: store.id(6), email: e, pass: store.hash(p), role: first ? 'owner' : 'member', created: Date.now() };
  accounts().push(a);
  // Le premier compte récupère les profils déjà créés.
  if (first) db.profiles.forEach((x) => { x.account = a.id; });
  log(e, 'Compte créé');
  newSession(res, { account: a.id, profile: null, admin: false }, true);
  return { ok: true };
}

async function send(a, token) {
  const link = 'https://' + SITE + '/reinitialiser?t=' + token;
  const html = '<div style="background:#0d0e16;padding:32px;font-family:Arial,sans-serif;color:#f1f0f6"><h1 style="font-family:Georgia,serif;margin:0 0 16px">bostream.</h1>' +
    '<p>Tu as demandé un nouveau mot de passe.</p><p><a href="' + link + '" style="display:inline-block;background:#f5b942;color:#14100a;padding:14px 22px;border-radius:10px;font-weight:bold;text-decoration:none">Choisir un nouveau mot de passe</a></p>' +
    '<p style="color:#a9a8b8;font-size:13px">Ce lien marche une seule fois, pendant 30 minutes. Si tu n’as rien demandé, ignore ce message.</p></div>';
  await mail.send(a.email, 'Ton nouveau mot de passe Bostream', html, 'Choisis un nouveau mot de passe (lien valable 30 minutes) : ' + link);
}

function forgot(req, res, body) {
  const e = email(body.email);
  if (!mail.ready()) throw fail(503, 'L’envoi d’e-mails n’est pas encore réglé');
  if (!count('lost ' + ip(req), 5, 900000)) throw slow();
  const a = accounts().find((x) => x.email === e);
  if (a && count('lost ' + e, 3, 900000)) {
    const token = crypto.randomBytes(32).toString('base64url');
    a.reset = { hash: sha(token), until: Date.now() + 1800000 };
    save();
    // Envoi sans attendre : la réponse ne dit pas si le compte existe.
    send(a, token).catch((x) => log(e, 'E-mail non envoyé : ' + x.message));
  }
  return { ok: true };
}

function reset(req, res, body) {
  if (!count('reset ' + ip(req), 8, 900000)) throw slow();
  const h = sha(String(body.token || ''));
  const a = accounts().find((x) => x.reset && x.reset.hash === h && x.reset.until > Date.now());
  if (!a) throw fail(403, 'Ce lien n’est plus valable. Demandes-en un nouveau.');
  a.pass = store.hash(password(body.password));
  delete a.reset;
  // Un mot de passe changé déconnecte tous les appareils.
  Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].account === a.id) delete db.sessions[k]; });
  newSession(res, { account: a.id, profile: null, admin: false }, true);
  log(a.email, 'Mot de passe changé');
  return { ok: true };
}

function logout(req, res) {
  delete db.sessions[cookies(req).vs];
  save();
  res.setHeader('Set-Cookie', 'vs=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return { ok: true };
}

function change(req, res, body) {
  const s = current(req), a = accountOf(s);
  if (!a) throw fail(401, 'Connecte-toi d’abord');
  if (!count('change ' + a.id, 8, 900000)) throw slow();
  if (!store.verify(String(body.current || '').slice(0, 200), a.pass)) throw fail(403, 'Mot de passe actuel incorrect');
  a.pass = store.hash(password(body.password));
  const mine = cookies(req).vs;
  Object.keys(db.sessions).forEach((k) => { if (k !== mine && db.sessions[k].account === a.id) delete db.sessions[k]; });
  log(a.email, 'Mot de passe changé');
  return { ok: true };
}

const actions = { login, signup, forgot, reset, logout, password: change };

/* ---------- Pages et adresses /auth ---------- */

const PAGES = { '/connexion': 'login', '/inscription': 'signup', '/mot-de-passe-oublie': 'forgot', '/reinitialiser': 'reset' };
const PUBLIC = (p) => !!PAGES[p] || (p.startsWith('/auth/') && p !== '/auth/password') || p === '/css/auth.css' || p === '/js/auth.js';

let posters = { at: 0, list: [] };
const json = (res, code, x) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(x));

function handle(req, res, url) {
  const p = url.pathname;
  if (PAGES[p]) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }).end(require('./authpage')(PAGES[p]));
    return true;
  }
  if (!p.startsWith('/auth/')) return false;
  const name = p.slice(6);
  if (req.method === 'GET' && name === 'state') { json(res, 200, { signup: signupOpen(), first: !accounts().length, mail: mail.ready() }); return true; }
  if (req.method === 'GET' && name === 'posters') {
    (async () => {
      if (Date.now() - posters.at > DAY / 2) {
        const media = require('./media');
        const pages = await Promise.all([1, 2].map((n) => media.tmdb('/trending/all/week?page=' + n)));
        posters = { at: Date.now(), list: pages.flatMap((x) => x.results || []).map((x) => x.poster_path).filter(Boolean) };
      }
      json(res, 200, posters.list);
    })().catch(() => json(res, 200, []));
    return true;
  }
  const site = req.headers['sec-fetch-site'];
  if (req.method !== 'POST' || !actions.hasOwnProperty(name) || (site && site !== 'same-origin') || !/^application\/json/.test(req.headers['content-type'] || '')) {
    json(res, 403, { error: 'Demande refusée' });
    return true;
  }
  let raw = '';
  req.on('data', (d) => { raw += d; if (raw.length > 4000) req.destroy(); });
  req.on('end', () => {
    try { json(res, 200, actions[name](req, res, JSON.parse(raw || '{}'))); }
    catch (e) { if (!e.status) console.log('Compte :', e.message); json(res, e.status || 500, { error: e.status ? e.message : 'Erreur du serveur', field: e.field }); }
  });
  return true;
}

module.exports = { handle, newSession, current, accountOf, accounts, cookies, outside, PUBLIC };
