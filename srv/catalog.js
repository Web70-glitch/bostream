// Tout ce que l'API de fichiers de la seedbox montre des autres comptes : parcouru doucement, gardé sur disque.
'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const seedbox = require('./seedbox');
const { parse } = require('./release');
const { describe, keyOf, siblings, match, seasonsOf, place } = require('./identify');

const FILE = path.join(store.DIR, 'catalog.json');
const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov)$/i;
// On ouvre tous les dossiers, sauf ceux qui sont clairement autre chose que de la vidéo.
const DEPTH = 5;      // dossiers imbriqués suivis dans chaque envoi
const PASS = 2;       // à augmenter quand la façon de parcourir change : tout est relu une fois
const NOT = /\b(cbz|cbr|pdf|epub|flac|mp3|macos|win ?x?64|préactivé|preactivated|tome|presse|fitgirl|gog|portable|apk|keygen|xxx)\b/i;

let data = { dirs: {}, ids: {}, scannedAt: 0 };
try { data = Object.assign(data, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* premier passage */ }

let dirty = false, scanning = false, progress = { done: 0, total: 0, error: '' };
function persist() {
  if (!dirty) return;
  dirty = false;
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data));
  fs.renameSync(FILE + '.tmp', FILE);
}

// Indexation au calme : une requête à la fois, une toutes les 3 s (l'API en accepte 120 par minute),
// et rien du tout pendant qu'un film est converti.
const PAUSE = 3000;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let last = 0;
async function ls(p) {
  while (require('./play').converting()) await sleep(5000);
  const wait = last + PAUSE - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  try {
    return await seedbox.apiList(p);
  } catch (e) {
    if (e.status !== 429) throw e;
    await new Promise((ok) => setTimeout(ok, 65000));
    return seedbox.apiList(p);
  }
}

// Dossier interdit ou disparu : inutile d'insister, on le considère vide.
const closed = (e) => { if (e.status === 403 || e.status === 404) return []; throw e; };

const readable = (name) => !NOT.test(name.replace(/[._]+/g, ' '));
const isVideo = (e) => e.type === 'file' && VIDEO.test(e.name) && e.size > 4e7 && !/\bsample\b/i.test(e.name);

async function walk(dir, depth) {
  const out = [];
  for (const e of await ls(dir)) {
    if (e.name.startsWith('.')) continue;
    if (e.type === 'dir') { if (depth > 0) out.push(...await walk(e.path, depth - 1).catch(closed)); } else if (isVideo(e)) out.push({ path: e.path, name: e.name, size: e.size, mtime: e.mtime });
  }
  return out;
}

async function scan(onChange) {
  if (scanning || !seedbox.apiKey()) return;
  scanning = true;
  progress = { done: 0, total: 0, error: '' };
  try {
    await identifyAll();
    persist();
    onChange();
    const accounts = (await ls('')).filter((e) => e.type === 'dir' && e.name !== seedbox.root());
    progress.total = accounts.length;
    const seen = new Set();
    for (const account of accounts) {
      const entries = await ls(account.path).catch(() => null);
      progress.done++;
      if (!entries) { Object.keys(data.dirs).forEach((k) => { if (k === account.path || k.startsWith(account.path + '/')) seen.add(k); }); continue; }
      seen.add(account.path);
      data.dirs[account.path] = { files: entries.filter(isVideo).map((e) => ({ path: e.path, name: e.name, size: e.size, mtime: e.mtime })) };
      dirty = true;
      let since = 0;
      for (const d of entries) {
        if (d.type !== 'dir' || d.name === 'watch' || !readable(d.name)) continue;
        seen.add(d.path);
        const had = data.dirs[d.path];
        // Un dossier récent peut encore se remplir : on le relit, les autres seulement s'ils ont changé.
        if (had && had.pass === PASS && had.mtime === d.mtime && !(Date.now() / 1000 - d.mtime < 172800)) continue;
        try {
          data.dirs[d.path] = { mtime: d.mtime, pass: PASS, files: await walk(d.path, DEPTH).catch(closed) };
          dirty = true;
        } catch (e) { progress.error = e.message; }
        if (++since % 15 === 0) { persist(); await identifyAll(); onChange(); }
      }
      await identifyAll();
      persist();
      onChange();
    }
    Object.keys(data.dirs).forEach((k) => { if (!seen.has(k)) { delete data.dirs[k]; dirty = true; } });
    data.scannedAt = Date.now();
    dirty = true;
  } catch (e) {
    progress.error = e.message;
    console.log('Catalogue :', e.message);
  }
  persist();
  onChange();
  scanning = false;
}

const allFiles = () => Object.values(data.dirs).flatMap((d) => d.files);
const search = (p, params) => require('./media').tmdb(p, params);
// Changer ce numéro fait réessayer tout ce qui n'avait pas été reconnu.
const MATCH = 3;
if (data.match !== MATCH) {
  Object.keys(data.ids).forEach((k) => { if (!data.ids[k]) delete data.ids[k]; });
  data.match = MATCH;
  data.seasons = {};
  dirty = true;
}
data.seasons = data.seasons || {};

let identifying = null;
function identifyAll() {
  if (identifying) return identifying;
  identifying = (async () => {
    const files = allFiles(), group = siblings(files);
    const todo = new Map();
    for (const f of files) {
      const d = describe(f, group);
      for (const x of d ? [d, d.fallback] : []) if (x && !(keyOf(x) in data.ids)) todo.set(keyOf(x), x);
    }
    const list = [...todo];
    for (let i = 0; i < list.length; i += 6) {
      await Promise.all(list.slice(i, i + 6).map(async ([key, d]) => {
        try { data.ids[key] = await match(d, search); dirty = true; } catch (e) { /* on réessaiera */ }
      }));
      if (i % 120 === 0) persist();
    }
    // La découpe en saisons de chaque série, pour les épisodes numérotés en continu.
    const shows = new Set();
    for (const f of files) {
      const d = describe(f, group);
      const id = d && d.type === 'tv' && data.ids[keyOf(d)];
      if (id && !data.seasons[id]) shows.add(id);
    }
    for (const id of shows) {
      try { data.seasons[id] = await seasonsOf(id, search); dirty = true; } catch (e) { /* on réessaiera */ }
    }
  })().catch((e) => console.log('Reconnaissance :', e.message)).then(() => { identifying = null; });
  return identifying;
}

// Les fichiers reconnus : [{ type, id, rec }] prêts à ranger dans la bibliothèque.
function entries() {
  const out = [];
  const old = Date.now() / 1000 - 1800;
  const files = allFiles(), group = siblings(files);
  for (const f of files) {
    if (f.mtime > old) continue;                       // peut-être encore en cours d'écriture
    let d = describe(f, group);
    if (!d) continue;
    let id = data.ids[keyOf(d)];
    if (!id && d.fallback) { d = d.fallback; id = data.ids[keyOf(d)]; }
    if (!id) continue;
    let at = { season: null, episode: null };
    if (d.type === 'tv') {
      at = place(d, data.seasons[id]);
      if (!at) continue;
    }
    const own = parse(f.name), parts = f.path.split('/'), dir = parse(parts.length > 2 ? parts[parts.length - 2] : '');
    const or = (k) => own[k] && own[k].length ? own[k] : dir[k];
    out.push({ type: d.type, id, ref: 'api:' + f.path, name: f.name, size: f.size, account: parts[0],
      res: or('res'), codec: or('codec'), lang: or('lang'), hdr: or('hdr'), audio: or('audio'), season: at.season, episode: at.episode });
  }
  return out;
}

const state = () => ({ enabled: !!seedbox.apiKey(), scanning, accounts: progress.done, total: progress.total, error: progress.error, scannedAt: data.scannedAt, files: entries().length });

module.exports = { scan, entries, state };
