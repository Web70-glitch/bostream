// Suivre une série : quand un nouvel épisode sort, on cherche la meilleure source et on le télécharge.
'use strict';

const store = require('./store');
const media = require('./media');

const { db, save, log } = store;
const HOUR = 36e5, EVERY = 6 * HOUR, GIVE_UP = 4 * 864e5, MAX_PER_RUN = 4;
const book = () => db.follows || (db.follows = { shows: {}, got: {} });
const code = (s, e) => 'S' + String(s).padStart(2, '0') + 'E' + String(e).padStart(2, '0');

function list(profile) {
  const b = book();
  return Object.values(b.shows).filter((x) => x.by.includes(profile)).map((x) => ({
    id: x.id, title: x.title, poster: x.poster, since: x.since, last: x.last || null, waiting: Object.keys(x.waiting || {})
  }));
}

function add(profile, item) {
  const b = book();
  if (Object.values(b.shows).filter((s) => s.by.includes(profile)).length >= 40 && !(b.shows[item.id] || { by: [] }).by.includes(profile)) { const e = new Error('Tu suis déjà 40 séries'); e.status = 400; throw e; }
  const x = b.shows[item.id] || (b.shows[item.id] = { id: item.id, title: item.title, poster: item.poster, since: Date.now(), by: [], waiting: {} });
  if (!x.by.includes(profile)) x.by.push(profile);
  save();
  setTimeout(() => run().catch(() => {}), 1500).unref();
  return { ok: true };
}

function remove(profile, id) {
  const b = book(), x = b.shows[id];
  if (!x) return { ok: true };
  x.by = x.by.filter((p) => p !== profile);
  if (!x.by.length) delete b.shows[id];
  save();
  return { ok: true };
}

// Les épisodes déjà sortis depuis le début du suivi, que l'on n'a pas encore.
async function aired(x) {
  const d = await media.tmdb('/tv/' + x.id);
  const today = new Date().toISOString().slice(0, 10), since = new Date(x.since - 864e5).toISOString().slice(0, 10);
  const last = d.last_episode_to_air && d.last_episode_to_air.season_number;
  if (!last) return [];
  const out = [];
  for (const n of [last, last - 1].filter((v) => v > 0)) {
    const s = await media.tmdb('/tv/' + x.id + '/season/' + n).catch(() => null);
    ((s && s.episodes) || []).forEach((e) => { if (e.air_date && e.air_date <= today && e.air_date >= since) out.push({ season: n, episode: e.episode_number }); });
  }
  return out;
}

const score = (r, want) => (r.res === want ? 1e6 : 0) + (/FRENCH|MULTI|VF/i.test(String(r.lang || '')) ? 2e5 : 0) + Math.min(r.seeders || 0, 5000);

async function fetchEpisode(x, ep, indexers) {
  const all = [];
  for (const i of indexers) {
    const r = await media.sources({ type: 'tv', id: x.id, season: ep.season, episode: ep.episode, scope: 'episode', indexer: i.id }).catch(() => []);
    all.push(...r.filter((y) => y.seeders > 0 || y.freeleech));
  }
  if (!all.length) return false;
  const want = db.settings.preferredRes || '1080p';
  all.sort((a, b) => score(b, want) - score(a, want));
  await media.download(all[0].token, 'Suivi');
  return true;
}

let running = false;
async function run() {
  if (running) return;
  running = true;
  try {
    if (db.settings.downloadsAllowed === false) return;
    const b = book();
    const shows = Object.values(b.shows);
    if (!shows.length) return;
    const indexers = (await media.indexers().catch(() => [])).filter((i) => i.enabled);
    if (!indexers.length) return;
    let done = 0;
    for (const x of shows) {
      let eps = [];
      try { eps = await aired(x); } catch (e) { continue; }
      for (const ep of eps) {
        const k = x.id + ':' + code(ep.season, ep.episode);
        if (b.got[k]) continue;
        const w = (x.waiting = x.waiting || {});
        const first = w[code(ep.season, ep.episode)] || (w[code(ep.season, ep.episode)] = Date.now());
        if (Date.now() - first > GIVE_UP) { b.got[k] = 0; delete w[code(ep.season, ep.episode)]; log('suivi', x.title + ' ' + code(ep.season, ep.episode) + ' : aucune source trouvée, abandon'); continue; }
        if (done >= MAX_PER_RUN) continue;
        try {
          if (await fetchEpisode(x, ep, indexers)) {
            b.got[k] = Date.now(); delete w[code(ep.season, ep.episode)];
            x.last = { code: code(ep.season, ep.episode), at: Date.now() };
            log('suivi', x.title + ' ' + code(ep.season, ep.episode) + ' : téléchargement lancé');
            done++;
          }
        } catch (e) { log('suivi', x.title + ' ' + code(ep.season, ep.episode) + ' : ' + e.message); }
      }
    }
    save();
  } finally { running = false; }
}

function start() {
  setTimeout(() => run().catch(() => {}), 60000).unref();
  setInterval(() => run().catch(() => {}), EVERY).unref();
}

module.exports = { list, add, remove, run, start };
