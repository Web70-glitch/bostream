// Regarder sans attendre : dans un pack, l'épisode voulu passe devant, et chaque fichier fini est jouable aussitôt.
'use strict';

const store = require('./store');
const seedbox = require('./seedbox');
const { parse } = require('./release');

const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov)$/i;

const ready = new Set();     // « nom du torrent/chemin » des fichiers finis dans un torrent pas fini
const files = new Map();     // hash -> fichiers vidéo avec leur avancement
let changed = () => {};
const onChange = (fn) => { changed = fn; };

const keyOf = (torrent, file, count) => count > 1 || file.path.includes('/') ? torrent + '/' + file.path : file.path;

function videos(list) {
  return list.filter((f) => VIDEO.test(f.path) && !/\bsample\b/i.test(f.path))
    .map((f) => { const p = parse(f.path.split('/').pop()); return Object.assign(f, { season: p.season, episode: p.episode }); })
    .sort((a, b) => (a.season ?? 99) - (b.season ?? 99) || (a.episode ?? 999) - (b.episode ?? 999) || a.path.localeCompare(b.path));
}

const pending = () => Object.values(store.db.downloads).some((i) => i.mine && !i.complete);

let busy = false, again = false;
async function tick() {
  if (busy) { again = true; return; }
  if (!pending()) return;
  busy = true;
  try {
    const active = await seedbox.torrents();
    let fresh = false;
    // Retiré de rTorrent (ou resté sur le portable) : plus rien à suivre.
    const there = new Set(active.map((t) => t.hash.toUpperCase()));
    for (const [hash, info] of Object.entries(store.db.downloads)) {
      if (active.length && info.mine && !info.complete && !there.has(hash.toUpperCase()) && Date.now() - (info.at || 0) > 600000) {
        info.complete = true;
        store.save();
      }
    }
    for (const t of active) {
      const info = store.db.downloads[t.hash];
      if (!info || !info.mine) continue;
      if (t.size && t.done >= t.size) {
        files.delete(t.hash);
        if (!info.complete) { info.complete = true; store.save(); fresh = true; }
        continue;
      }
      const all = await seedbox.torrentFiles(t.hash);
      const list = videos(all);
      files.set(t.hash, list);
      for (const f of list) {
        if (f.chunks && f.done >= f.chunks) {
          const key = keyOf(t.name, f, all.length);
          if (!ready.has(key)) { ready.add(key); fresh = true; }
        }
      }
      if (list.length < 2) continue;
      // Un seul fichier prioritaire à la fois : celui demandé, sinon le premier qui manque.
      const want = info.want;
      const asked = want && list.find((f) => f.season === want.season && f.episode === want.episode && f.done < f.chunks);
      const first = asked || list.find((f) => f.done < f.chunks && f.priority > 0);
      if (!first) continue;
      const wanted = [];
      if (first.priority !== 2) wanted.push([first.index, 2]);
      list.forEach((f) => { if (f !== first && f.priority === 2) wanted.push([f.index, 1]); });
      await seedbox.setPriorities(t.hash, wanted);
    }
    if (fresh) changed();
  } catch (e) { console.log('Priorité des épisodes :', e.message); }
  busy = false;
  if (again) { again = false; setTimeout(tick, 1000); }
}

// Juste après un ajout, ruTorrent met quelques secondes à connaître le torrent.
const kick = () => [2000, 6000, 12000].forEach((ms) => setTimeout(tick, ms));

// Fait passer un épisode précis devant.
function prefer(type, id, season, episode) {
  let found = false;
  for (const [hash, info] of Object.entries(store.db.downloads)) {
    if (info.mine && info.type === type && info.id === id && files.has(hash) && files.get(hash).some((f) => f.season === season && f.episode === episode)) {
      info.want = { season, episode };
      found = true;
    }
  }
  if (found) { store.save(); tick(); }
}

// Où en est le fichier qu'on veut regarder ? null si rien n'arrive.
function progressOf(torrent, info, season, episode) {
  const list = files.get(torrent.hash) || [];
  let done = torrent.done, size = torrent.size;
  if (info.type === 'tv') {
    const f = list.find((x) => x.season === season && x.episode === episode);
    if (f) { done = f.size * (f.chunks ? f.done / f.chunks : 0); size = f.size; }
    else if (!((info.scope === 'full' || info.season === season) && (info.scope !== 'episode' || info.episode === episode))) return null;
  }
  return { percent: size ? Math.min(100, done / size * 100) : 0, down: torrent.down, left: torrent.down ? Math.max(0, size - done) / torrent.down : 0, paused: !torrent.open || !torrent.active };
}

setInterval(tick, 30000).unref();
setTimeout(tick, 4000).unref();

module.exports = { ready, onChange, kick, tick, prefer, progressOf };
