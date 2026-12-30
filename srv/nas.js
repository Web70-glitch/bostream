// Téléchargements sur le relais : on lit pendant que ça arrive, puis tout part sur la seedbox
// (copie, reprise du partage par rTorrent, suppression de la copie locale). La lecture suit sans coupure.
'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const seedbox = require('./seedbox');
const { parse } = require('./release');

const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov)$/i;
const DIR = path.join(store.DIR, 'torrents');
fs.mkdirSync(DIR, { recursive: true });

// Le relais : réglé par l'administration, sinon par les variables d'environnement (docker compose).
const fromEnv = () => ({ url: process.env.BOSTREAM_RELAY_URL || '', token: process.env.BOSTREAM_RELAY_TOKEN || '' });
const cfg = () => Object.assign(fromEnv(), store.secrets().nas || {});
const enabled = () => !!(cfg().url && cfg().token);
const headers = (extra) => Object.assign({ Authorization: 'Bearer ' + cfg().token }, extra);
const remoteDir = () => seedbox.root() + '/downloads_rtorrent/bostream';

async function api(route, body) {
  const r = await fetch(cfg().url + route, {
    method: body ? 'POST' : 'GET', headers: headers(body && { 'Content-Type': 'application/json' }),
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(body ? 60000 : 8000)
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Le relais a répondu ' + r.status);
  return d;
}

let last = { at: 0, free: 0, torrents: [] };
async function snapshot(age = 3000) {
  if (!enabled()) return last;
  if (Date.now() - last.at > age) {
    try { const d = await api('/list'); last = { at: Date.now(), free: d.free, keep: d.keep, torrents: d.torrents }; }
    catch (e) { last = { at: Date.now(), free: 0, torrents: [], error: e.message }; }
  }
  return last;
}

async function fits(size) {
  const s = await snapshot(0);
  return enabled() && !s.error && s.free - (size || 0) > (s.keep || 30e9);
}

// Le .torrent est gardé : il servira à reprendre le partage depuis la seedbox.
async function add(hash, torrent, size, magnet) {
  if (torrent) fs.writeFileSync(path.join(DIR, hash + '.torrent'), torrent);
  await api('/add', torrent ? { torrent: torrent.toString('base64'), size } : { magnet, size });
  last.at = 0;
}

/* ---------- Lecture ---------- */

const split = (ref) => { const [hash, i] = ref.slice(4).split('/'); return { hash, index: +i }; };
function seedPath(ref) {
  const { hash, index } = split(ref);
  const info = store.db.downloads[hash];
  return info && info.paths && info.paths[index] ? remoteDir() + '/' + info.paths[index] : null;
}
const nameOf = (ref) => { const p = seedPath(ref); return p ? p.split('/').pop() : 'video'; };

// Tant que le fichier est sur le relais on le lit là ; ensuite la même référence pointe sur la seedbox.
function open(ref, opt = {}) {
  const { hash, index } = split(ref);
  const info = store.db.downloads[hash];
  if (info && info.moved) return seedbox.open(seedbox.fileUrl(seedPath(ref)), opt);
  return seedbox.open(cfg().url + '/file/' + hash + '/' + index, Object.assign({}, opt, { headers: headers(opt.headers), timeout: 3600000 }));
}

// Assez d'avance pour aller au bout sans s'arrêter : le reste arrivera plus vite qu'on ne le regarde.
const MIN = 80e6;
function seconds(info, f) {
  const minutes = info.runtime || (info.type === 'tv' ? 45 : 110);
  return minutes * 60;
}
function wait(info, t, f) {
  if (f.progress === 1) return 0;
  const left = f.size - f.have;
  const spare = t.down * seconds(info, f) * 0.85;
  const missing = Math.max(Math.min(MIN, f.size) - f.have, left - spare);
  return missing <= 0 ? 0 : t.down ? missing / t.down : Infinity;
}

const videos = (t) => t.files.filter((f) => VIDEO.test(f.path) && !/\bsample\b/i.test(f.path))
  .map((f) => { const p = parse(f.path.split('/').pop()); return Object.assign({}, f, { season: p.season, episode: p.episode }); })
  .sort((a, b) => (a.season ?? 99) - (b.season ?? 99) || (a.episode ?? 999) - (b.episode ?? 999) || a.path.localeCompare(b.path));

const refOf = (hash, f) => 'nas:' + hash + '/' + f.index;

// Les fichiers déjà regardables, à ranger dans la bibliothèque.
function entries() {
  const out = [];
  for (const t of last.torrents) {
    const info = store.db.downloads[t.hash];
    if (!info || info.moved) continue;
    for (const f of videos(t)) {
      if (wait(info, t, f) > 0) continue;
      const p = parse(f.path.split('/').pop()), q = parse(t.name);
      out.push({ type: info.type, id: info.id, ref: refOf(t.hash, f), name: f.path.split('/').pop(), size: f.size,
        res: p.res || q.res, codec: p.codec || q.codec, lang: p.lang.length ? p.lang : q.lang, hdr: p.hdr.length ? p.hdr : q.hdr, audio: p.audio.length ? p.audio : q.audio,
        season: p.season ?? info.season, episode: p.episode ?? info.episode });
    }
  }
  return out;
}

const findFile = (info, t, season, episode) => {
  const list = videos(t);
  if (info.type !== 'tv') return list.sort((a, b) => b.size - a.size)[0];
  return list.find((f) => f.season === season && f.episode === episode) || (list.length === 1 && info.scope === 'episode' && info.season === season && info.episode === episode ? list[0] : null);
};

// Où en est ce qu'on veut regarder ? null si le relais n'a rien pour ce titre.
async function waiting(type, id, season, episode) {
  const s = await snapshot();
  for (const t of s.torrents) {
    const info = store.db.downloads[t.hash];
    if (!info || info.moved || info.type !== type || info.id !== id) continue;
    const f = findFile(info, t, season, episode);
    if (!f) {
      if (!t.files.length) return { percent: 0, down: t.down, left: 0, paused: false };
      continue;
    }
    const w = wait(info, t, f);
    if (w === 0) return { ready: Buffer.from(refOf(t.hash, f)).toString('base64url') };
    if (type === 'tv') prefer(t.hash, f);
    return { percent: f.have / f.size * 100, down: t.down, left: Number.isFinite(w) ? w : 0, paused: /paused|stopped/i.test(t.state) };
  }
  return null;
}

const preferred = new Map();
function prefer(hash, f) {
  if (preferred.get(hash) === f.index) return;
  preferred.set(hash, f.index);
  api('/prefer', { hash, index: f.index }).catch(() => preferred.delete(hash));
}

async function remove(hash) {
  await api('/delete', { hash });
  last.at = 0;
}

/* ---------- Suivi : ce qui devient lisible, puis le déménagement vers la seedbox ---------- */

let changed = () => {};
const onChange = (fn) => { changed = fn; };
let known = '', busy = false;

async function tick() {
  if (busy || !enabled()) return;
  busy = true;
  try {
    const s = await snapshot(0);
    let seed = null;
    for (const t of s.torrents) {
      const info = store.db.downloads[t.hash];
      if (!info) continue;
      if (t.files.length && !info.paths) { info.paths = t.files.map((f) => f.path); store.save(); }
      // Dans un pack, le premier épisode qui manque passe devant.
      if (t.progress < 1 && t.files.length > 1 && !preferred.has(t.hash)) {
        const first = videos(t).find((f) => f.progress < 1);
        if (first) prefer(t.hash, first);
      }
      if (!t.copied || !info.paths) continue;
      seed = seed || await seedbox.torrents();
      const there = seed.find((x) => x.hash === t.hash);
      if (!there) {
        const file = fs.readFileSync(path.join(DIR, t.hash + '.torrent'));
        await seedbox.addTorrent({ file, dir: '/home/' + remoteDir() });
        store.log('seedbox', 'Copié, partage repris : ' + info.release);
      } else if (there.size && there.done >= there.size) {
        // La seedbox a revérifié les données : la copie du relais ne sert plus.
        info.moved = true;
        store.save();
        await remove(t.hash);
        store.log('relais', 'Copie locale supprimée : ' + info.release);
        changed();
      }
    }
    const now = entries().map((e) => e.ref).join();
    if (now !== known) { known = now; changed(); }
  } catch (e) { console.log('Relais :', e.message); }
  busy = false;
}
setInterval(tick, 10000).unref();
setTimeout(tick, 3000).unref();

// Le relais fait aussi la conversion vidéo : adresse et jeton pour lui parler.
const target = () => ({ url: cfg().url, token: cfg().token });
module.exports = { target, enabled, snapshot, fits, add, open, nameOf, entries, waiting, remove, onChange, tick };
