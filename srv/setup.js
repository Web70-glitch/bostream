// Première configuration : tant qu'elle n'est pas faite, tout renvoie vers /installation.
// Elle crée le compte propriétaire, un profil, le mot de passe d'administration et range les sources.
'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const auth = require('./auth');

const { db, save, log } = store;
const fail = (status, message, field) => Object.assign(new Error(message), { status, field });

// Une installation qui a déjà des profils ou des comptes (avant l'assistant) est considérée comme faite.
if (db.settings.setupDone === undefined) db.settings.setupDone = !!(db.profiles.length || db.accounts.length);
const needed = () => !db.settings.setupDone;

// Code d'installation : écrit dans data/code-installation.txt et dans le journal du serveur.
// Sans lui, le premier visiteur du réseau pourrait devenir propriétaire.
let CODE = '';
function installCode() {
  if (!needed()) return '';
  if (!CODE) {
    CODE = require('crypto').randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})(.{5})/, '$1-$2');
    try { fs.writeFileSync(path.join(store.DIR, 'code-installation.txt'), CODE + '\n'); } catch (e) { /* dossier en lecture seule : le journal suffit */ }
    console.log('\n  Code d\'installation de Bostream : ' + CODE + '\n  (aussi dans le fichier data/code-installation.txt)\n');
  }
  return CODE;
}
function checkCode(given) {
  const want = Buffer.from(installCode()), got = Buffer.from(String(given || '').trim().toUpperCase());
  if (!want.length || want.length !== got.length || !require('crypto').timingSafeEqual(want, got)) throw fail(403, 'Code d’installation incorrect. Il est dans le journal du serveur et dans le fichier data/code-installation.txt.', 'code');
}

const json = (res, code, x) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(x));

const clean = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max || 200);
const address = (v, what) => {
  const text = clean(v, 300).replace(/\/+$/, '');
  if (!text) return '';
  let u;
  try { u = new URL(text); } catch (e) { throw fail(400, what + ' : adresse illisible (exemple : http://192.168.1.10:9696)'); }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, what + ' : l’adresse doit commencer par http:// ou https://');
  return u.origin + (u.pathname === '/' ? '' : u.pathname);
};

/* ---------- Essai d'une source, avant de l'enregistrer ---------- */

async function probe(kind, b) {
  if (!needed()) throw fail(403, 'La première configuration est déjà faite');
  checkCode(b.code);
  const t0 = Date.now();
  const ask = async (url, init) => {
    const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(8000), redirect: 'manual' }, init));
    return r;
  };
  if (kind === 'prowlarr') {
    const url = address(b.url, 'Prowlarr'), key = clean(b.apiKey, 100);
    if (!url || !key) throw fail(400, 'Il faut l’adresse et la clé API');
    const r = await ask(url + '/api/v1/indexer', { headers: { 'X-Api-Key': key } });
    if (r.status === 401 || r.status === 403) throw fail(400, 'Prowlarr a refusé la clé API');
    if (!r.ok) throw fail(400, 'Prowlarr a répondu ' + r.status);
    const list = await r.json();
    return { ok: true, detail: (Array.isArray(list) ? list.length : 0) + ' tracker(s) trouvés', ms: Date.now() - t0 };
  }
  if (kind === 'tmdb') {
    const key = clean(b.apiKey, 100);
    if (!/^[a-f0-9]{32}$/i.test(key)) throw fail(400, 'Une clé TMDB v3 fait 32 caractères (chiffres et lettres a-f)');
    const r = await ask('https://api.themoviedb.org/3/configuration?api_key=' + encodeURIComponent(key));
    if (r.status === 401) throw fail(400, 'TMDB a refusé cette clé');
    if (!r.ok) throw fail(400, 'TMDB a répondu ' + r.status);
    return { ok: true, detail: 'clé acceptée', ms: Date.now() - t0 };
  }
  if (kind === 'engine') {
    const url = address(b.url, 'Moteur'), token = clean(b.token, 200);
    if (!url || !token) throw fail(400, 'Il faut l’adresse et le jeton');
    const r = await ask(url + '/list', { headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) throw fail(400, 'Le moteur a refusé le jeton');
    if (!r.ok) throw fail(400, 'Le moteur a répondu ' + r.status);
    const d = await r.json();
    return { ok: true, detail: (d.torrents || []).length + ' téléchargement(s), ' + Math.round((d.free || 0) / 1e9) + ' Go libres', ms: Date.now() - t0 };
  }
  throw fail(400, 'Source inconnue');
}

/* ---------- Fin de l'assistant ---------- */

function finish(req, res, b) {
  // Revérifié ici : le corps peut arriver bien après l'ouverture de la requête.
  if (!needed()) throw fail(403, 'La première configuration est déjà faite');
  checkCode(b.code);
  const email = clean(b.email, 120).toLowerCase();
  if (!/^[^\s@<>"',;:]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) throw fail(400, 'Adresse e-mail invalide', 'email');
  const password = String(b.password || '');
  if (password.length < 10 || password.length > 200) throw fail(400, 'Dix caractères au minimum', 'password');
  const adminPassword = String(b.adminPassword || '');
  if (adminPassword.length < 8 || adminPassword.length > 200) throw fail(400, 'Huit caractères au minimum pour l’administration', 'adminPassword');
  const name = clean(b.name, 18);
  if (!name) throw fail(400, 'Il faut un nom de profil', 'name');
  const avatar = clean(b.avatar, 200);
  const api = require('./api');
  if (avatar && !api.avatars().some((g) => g.files.includes(avatar))) throw fail(400, 'Avatar inconnu', 'avatar');

  // Les sources : tout est facultatif, rien n'est recommandé.
  const src = b.sources || {};
  const secrets = store.secrets();
  if (src.prowlarr && (src.prowlarr.url || src.prowlarr.apiKey)) {
    secrets.prowlarr = { url: address(src.prowlarr.url, 'Prowlarr'), apiKey: clean(src.prowlarr.apiKey, 100) };
  }
  if (src.tmdb && src.tmdb.apiKey) {
    if (!/^[a-f0-9]{32}$/i.test(clean(src.tmdb.apiKey, 100))) throw fail(400, 'La clé TMDB n’a pas le bon format (32 caractères)', 'tmdb-key');
    secrets.tmdb = { key: clean(src.tmdb.apiKey, 100) };
  }
  if (src.engine && (src.engine.url || src.engine.token)) {
    secrets.nas = { url: address(src.engine.url, 'Moteur'), token: clean(src.engine.token, 200) };
  }
  if (src.seedbox && (src.seedbox.user || src.seedbox.apiKey)) {
    secrets.site = { user: clean(src.seedbox.user, 80), password: String(src.seedbox.password || '').slice(0, 200) };
    if (src.seedbox.apiKey) secrets.api = { key: clean(src.seedbox.apiKey, 200) };
  }

  const account = { id: store.id(6), email, pass: store.hash(password), role: 'owner', created: Date.now() };
  const profile = { id: store.id(6), name, avatar, kid: false, prefs: api.defaultPrefs(), account: account.id };

  store.setSecrets(secrets);
  db.accounts.push(account);
  db.profiles.push(profile);
  db.admin = store.hash(adminPassword);
  db.settings.signup = false;
  db.settings.setupDone = true;
  fs.rmSync(path.join(store.DIR, 'mot-de-passe-admin.txt'), { force: true });
  fs.rmSync(path.join(store.DIR, 'code-installation.txt'), { force: true });
  log(email, 'Première configuration terminée');
  auth.newSession(res, { account: account.id, profile: profile.id, admin: true }, true);
  save();
  return { ok: true };
}

/* ---------- Routage ---------- */

function handle(req, res, url, page) {
  const p = url.pathname;
  const open = needed();
  if (p === '/installation') {
    if (!open) { res.writeHead(302, { Location: '/accueil' }).end(); return true; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }).end(page());
    return true;
  }
  if (p === '/api/setup/state') { json(res, 200, { needed: open }); return true; }
  if (p.startsWith('/api/setup/')) {
    if (!open) { json(res, 403, { error: 'La première configuration est déjà faite' }); return true; }
    const name = p.slice(11);
    const site = req.headers['sec-fetch-site'];
    if (req.method !== 'POST' || (site && site !== 'same-origin') || !/^application\/json/.test(req.headers['content-type'] || '')) {
      json(res, 403, { error: 'Demande refusée' });
      return true;
    }
    let raw = '';
    req.on('data', (d) => { raw += d; if (raw.length > 20000) req.destroy(); });
    req.on('end', async () => {
      try {
        const body = JSON.parse(raw || '{}');
        if (name === 'finish') json(res, 200, finish(req, res, body));
        else if (name === 'test') json(res, 200, await probe(String(body.kind), body));
        else json(res, 404, { error: 'Inconnu' });
      } catch (e) {
        if (!e.status) console.log('Installation :', e.message);
        const message = e.name === 'TimeoutError' ? 'Pas de réponse au bout de 8 secondes' : e.status ? e.message : 'Impossible de joindre cette adresse';
        json(res, e.status || 400, { error: message, field: e.field });
      }
    });
    return true;
  }
  if (!open) return false;
  // Pendant l'installation : les fichiers du site et la liste d'avatars passent, le reste renvoie vers l'assistant.
  if (/^\/(css|js|img|avatars)\//.test(p) || p === '/api/avatars' || p === '/favicon.ico') return false;
  if (p.startsWith('/api/')) { json(res, 503, { error: 'Première configuration à faire', setup: true }); return true; }
  res.writeHead(302, { Location: '/installation', 'Cache-Control': 'no-store' }).end();
  return true;
}

module.exports = { handle, needed, installCode };
