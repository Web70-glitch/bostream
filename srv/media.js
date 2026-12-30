// Fiches TMDB, recherche des versions dans Prowlarr, bibliothèque et envoi vers rTorrent.
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const store = require('./store');
const seedbox = require('./seedbox');
const catalog = require('./catalog');
const watch = require('./watch');
const nas = require('./nas');
const { parse, norm, titlePart } = require('./release');

const tmdbKey = () => process.env.TMDB_KEY || (store.secrets().tmdb || {}).key || '';
const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov)$/i;
const cache = new Map();

function memo(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = fn();
  cache.set(key, { value, until: Date.now() + ms });
  value.catch(() => cache.delete(key));
  if (cache.size > 600) cache.delete(cache.keys().next().value);
  return value;
}

function tmdb(p, params) {
  const u = new URL('https://api.themoviedb.org/3' + p);
  Object.entries(Object.assign({ api_key: tmdbKey(), language: 'fr-FR' }, params)).forEach(([k, v]) => u.searchParams.set(k, v));
  return memo('tmdb ' + u, 3600000, () => new Promise((ok, ko) => {
    const req = https.get(u, { timeout: 15000 }, (res) => {
      const c = [];
      res.on('data', (d) => c.push(d));
      res.on('end', () => {
        if (res.statusCode !== 200) return ko(new Error('TMDB ' + res.statusCode));
        try { ok(JSON.parse(Buffer.concat(c))); } catch (e) { ko(new Error('Réponse de TMDB illisible')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('TMDB ne répond pas')));
    req.on('error', ko);
  }));
}

const details = (type, id) => tmdb('/' + type + '/' + id, { append_to_response: 'external_ids,alternative_titles' });

/* ---------- Recherche des versions ---------- */

const found = new Map();   // jeton -> résultat complet (les adresses ne sortent jamais du serveur)

async function indexers() {
  const list = await memo('indexers', 120000, () => seedbox.prowlarr('/api/v1/indexer', 20000));
  return list.filter((i) => i.protocol === 'torrent').map((i) => ({
    id: i.id, name: i.name, privacy: i.privacy,
    enabled: i.enable && !store.db.settings.disabledIndexers.includes(i.id)
  }));
}

// q : { type, id, season, episode, scope: 'movie'|'episode'|'season'|'full', indexer }
async function sources(q) {
  const d = await details(q.type, q.id);
  const fr = d.title || d.name, original = d.original_title || d.original_name;
  const year = +String(d.release_date || d.first_air_date || '').slice(0, 4);
  const alt = ((d.alternative_titles && (d.alternative_titles.titles || d.alternative_titles.results)) || [])
    .filter((t) => ['FR', 'US', 'GB', 'JP'].includes(t.iso_3166_1)).map((t) => t.title);
  const titles = new Set([fr, original].concat(alt).map(norm).filter(Boolean));
  const ext = d.external_ids || {};
  const imdb = +String(d.imdb_id || ext.imdb_id || '').replace('tt', '') || null;

  const season = +q.season || 1, episode = +q.episode || 1;
  const tag = 'S' + String(season).padStart(2, '0');
  const suffix = q.scope === 'movie' ? String(year || '') : q.scope === 'episode' ? tag + 'E' + String(episode).padStart(2, '0')
    : q.scope === 'season' ? tag : '';
  // Le titre original et le titre français : les trackers utilisent l'un ou l'autre.
  const names = [...new Set([original, fr].filter((t) => t && /[a-z]/i.test(t)).map((t) => norm(t)))];
  const queries = names.map((n) => (n + ' ' + suffix).trim());

  const category = q.type === 'movie' ? '2000' : '5000';
  const batches = await Promise.all(queries.map((query) => seedbox.prowlarr('/api/v1/search?type=search&limit=100&indexerIds=' + (+q.indexer) +
    '&categories=' + category + '&query=' + encodeURIComponent(query), 45000))).catch((e) => {
    // Après un échec, Prowlarr met le tracker de côté quelques minutes et répond 400.
    if (/répondu 400/.test(e.message)) throw new Error('Tracker en pause dans Prowlarr, réessaie dans quelques minutes');
    throw e;
  });

  const settings = store.db.settings;
  const banned = settings.bannedWords.toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
  const seasons = (d.seasons || []).filter((s) => s.season_number > 0);
  const runtime = d.runtime || (d.episode_run_time && d.episode_run_time[0]) ||
    (d.last_episode_to_air && d.last_episode_to_air.runtime) || (q.type === 'tv' ? 45 : 110);
  const countOf = (from, to) => seasons.filter((s) => s.season_number >= from && s.season_number <= to).reduce((a, s) => a + s.episode_count, 0);

  const seen = new Set();
  const out = [];
  for (const r of batches.flat()) {
    const key = r.infoHash || r.guid;
    if (seen.has(key)) continue;
    seen.add(key);
    const p = parse(r.title);
    const sameId = (r.tmdbId && q.type === 'movie' && r.tmdbId === +q.id) || (imdb && r.imdbId === imdb);
    const otherId = imdb && r.imdbId && r.imdbId !== imdb;
    const name = titlePart(r.title);
    const sameTitle = titles.has(name) || [...titles].some((t) => name === t + ' ' + year);
    if (otherId || !(sameId || sameTitle)) continue;
    if (q.scope === 'movie') {
      if (p.season !== null || /\b(collection|trilogie|trilogy|saga|integrale|pack)\b/i.test(r.title)) continue;
      if (!sameId && year && p.year && Math.abs(p.year - year) > 1) continue;
    } else if (q.scope === 'episode') {
      if (p.season !== season || p.episode !== episode) continue;
    } else if (q.scope === 'season') {
      if (p.season !== season || p.episode !== null || p.seasonEnd !== null) continue;
    } else if (!p.full) continue;
    if (settings.hideCam && p.source === 'CAM') continue;
    if (settings.maxSizeGb && r.size > settings.maxSizeGb * 1e9 * (q.scope === 'full' ? 8 : 1)) continue;
    if (banned.some((w) => r.title.toLowerCase().includes(w))) continue;

    let episodes = 1;
    if (q.scope === 'season') episodes = countOf(season, season) || 10;
    if (q.scope === 'full') episodes = countOf(p.season || 1, p.seasonEnd || 99) || 20;
    const token = crypto.createHash('sha1').update(r.indexerId + key).digest('hex').slice(0, 24);
    found.set(token, { r, q: Object.assign({}, q, { title: fr }) });
    out.push({
      token, title: r.title, indexer: r.indexer, indexerId: r.indexerId, size: r.size,
      seeders: r.seeders || 0, leechers: r.leechers || 0, age: r.age, freeleech: (r.indexerFlags || []).some((f) => /free/i.test(f)),
      res: p.res, source: p.source, codec: p.codec, hdr: p.hdr, lang: p.lang, audio: p.audio,
      // Débit estimé : taille répartie sur la durée de tout ce que contient le torrent.
      bitrate: r.size && runtime ? Math.round(r.size * 8 / (runtime * 60 * episodes) / 1e5) / 10 : 0,
      episodes
    });
  }
  while (found.size > 3000) found.delete(found.keys().next().value);
  return out;
}

/* ---------- Téléchargement sur la seedbox ---------- */

// Empreinte d'un fichier .torrent : SHA-1 du dictionnaire « info ».
function infoHash(buf) {
  let i = 0;
  let range = null;
  function skip(depth) {
    const c = buf[i];
    if (c === 0x69) { i = buf.indexOf(0x65, i) + 1; return; }
    if (c === 0x6c || c === 0x64) {
      const dict = c === 0x64;
      i++;
      while (buf[i] !== 0x65) {
        if (i >= buf.length) throw new Error('Torrent illisible');
        let key = null;
        if (dict) key = str();
        const start = i;
        skip(depth + 1);
        if (depth === 0 && key === 'info') range = [start, i];
      }
      i++;
      return;
    }
    str();
  }
  function str() {
    const colon = buf.indexOf(0x3a, i);
    const n = Number(buf.toString('latin1', i, colon));
    if (colon < 0 || !Number.isInteger(n) || n < 0) throw new Error('Torrent illisible');
    const v = buf.toString('latin1', colon + 1, colon + 1 + n);
    i = colon + 1 + n;
    return v;
  }
  skip(0);
  if (!range) throw new Error('Torrent sans contenu');
  return crypto.createHash('sha1').update(buf.subarray(range[0], range[1])).digest('hex').toUpperCase();
}

async function download(token, who) {
  const hit = found.get(token);
  if (!hit) throw new Error('Cette recherche a expiré, relance-la');
  const { r, q } = hit;
  let payload, hash;
  if (r.magnetUrl && !r.downloadUrl) payload = { magnet: r.magnetUrl };
  else payload = await seedbox.torrentFile(r.downloadUrl || r.magnetUrl);
  if (payload.file) hash = infoHash(payload.file);
  else hash = ((payload.magnet.match(/btih:([a-f0-9]{40})/i) || [])[1] || r.infoHash || '').toUpperCase();

  const already = (await seedbox.torrents()).find((t) => t.hash === hash);
  // Le relais d'abord (lisible pendant le téléchargement) ; la seedbox s'il est éteint ou plein.
  let via = (store.db.downloads[hash] || {}).via || 'seedbox', runtime = 0;
  if (!already && (payload.file || !seedbox.configured()) && await nas.fits(r.size)) {
    try {
      await nas.add(hash, payload.file, r.size, payload.magnet);
      via = 'nas';
      const d = await details(q.type, +q.id).catch(() => ({}));
      runtime = d.runtime || (d.episode_run_time || [])[0] || 0;
    } catch (e) { console.log('Relais :', e.message); }
  }
  if (!already && via !== 'nas') await seedbox.addTorrent(payload);
  store.db.downloads[hash] = {
    via, runtime,
    type: q.type, id: +q.id, scope: q.scope, season: +q.season || null, episode: +q.episode || null,
    title: q.title, release: r.title, indexer: r.indexer, by: who, at: Date.now(), mine: !already || !!(store.db.downloads[hash] && store.db.downloads[hash].mine)
  };
  store.log(who, (already ? 'Déjà présent : ' : 'Téléchargement lancé : ') + r.title);
  cache.delete('library');
  watch.kick();
  return { hash, already: !!already, type: q.type, id: +q.id, scope: q.scope, season: +q.season || null, episode: +q.episode || null, title: q.title };
}

async function downloads() {
  const home = (await nas.snapshot()).torrents.filter((t) => { const i = store.db.downloads[t.hash]; return i && !i.moved; });
  const list = (await seedbox.torrents()).filter((t) => !home.some((h) => h.hash === t.hash));
  const away = home.map((t) => ({
    hash: t.hash, name: t.name, size: t.size, done: Math.round(t.size * t.progress), down: t.down, up: t.up, uploaded: 0,
    state: t.copying !== null ? 'copie vers la seedbox ' + t.copying + ' %' : t.progress < 1 ? 'en cours' : 'attend la copie',
    bostream: true, info: store.db.downloads[t.hash]
  }));
  return away.concat(list.map((t) => {
    const info = store.db.downloads[t.hash] || null;
    return {
      hash: t.hash, name: t.name, size: t.size, done: t.done, down: t.down, up: t.up, uploaded: t.uploaded,
      state: !t.open ? 'arrêté' : !t.active ? 'en pause' : t.done >= t.size && t.size ? 'en partage' : 'en cours',
      bostream: !!(info && info.mine), info
    };
  })).sort((a, b) => ((b.info && b.info.at) || 0) - ((a.info && a.info.at) || 0));
}

/* ---------- Bibliothèque : ce qui est déjà sur la seedbox ---------- */

// Taille réelle d'un fichier, 0 s'il est illisible (un rangement automatique garde des raccourcis vers des fichiers supprimés).
// La taille d'un fichier ne change pas : retenue quelques jours (échéances étalées), même après un redémarrage, pour ne pas la redemander.
const SIZES = path.join(store.DIR, 'sizes.json');
let known = {};
try { known = JSON.parse(fs.readFileSync(SIZES, 'utf8')); } catch (e) { /* premier démarrage */ }
let saving = null;
function remember(p, n) {
  if (p.includes('/downloads_rtorrent/bostream/')) return;   // copie venant du relais : peut-être pas finie
  known[p] = [n, Date.now() + (3 + Math.random() * 4) * 86400000];
  if (!saving) saving = setTimeout(() => { saving = null; fs.writeFile(SIZES, JSON.stringify(known), () => {}); }, 5000).unref();
}
const sizes = new Map();
function sizeOf(p) {
  if (known[p] && known[p][1] > Date.now()) return Promise.resolve(known[p][0]);
  const hit = sizes.get(p);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = seedbox.pace().then(() => seedbox.openFile(p, { headers: { Range: 'bytes=0-0' } })).then(({ res, req }) => {
    const total = +String(res.headers['content-range'] || '').split('/')[1] || 0;
    req.destroy();
    // 403 ou 404 : raccourci cassé. On ne le redemande pas avant plusieurs jours.
    if (res.statusCode === 403 || res.statusCode === 404) remember(p, 0);
    return total;
  });
  const entry = { value, until: Date.now() + 600000 };
  sizes.set(p, entry);
  value.then((n) => { if (n) remember(p, n); else entry.until = Date.now() + 3600000; }, () => sizes.delete(p));
  return value;
}

const fileId = (p) => Buffer.from(p).toString('base64url');
function filePath(id) {
  const p = Buffer.from(String(id), 'base64url').toString();
  const root = seedbox.root();
  // « api: » : un fichier d'un autre compte, lu avec la clé de l'API.
  if (/^nas:[A-F0-9]{40}\/\d+$/.test(p) && nas.enabled()) return p;
  const own = root && p.startsWith(root + '/');
  const shared = p.startsWith('api:') && seedbox.apiKey() && p.length > 4;
  if (!(own || shared) || p.split('/').some((x) => x === '..' || x === '.' || x === 'api:..') || !VIDEO.test(p) && !/\.(srt|vtt|ass)$/i.test(p)) {
    throw new Error('Fichier refusé');
  }
  return p;
}

// Les dossiers du compte sont relus au plus toutes les dix minutes, ou dès qu'un téléchargement change.
const listings = new Map();
function ls(dir) {
  const hit = listings.get(dir);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = seedbox.list(dir);
  listings.set(dir, { value, until: Date.now() + 600000 });
  value.catch(() => listings.delete(dir));
  return value;
}
const forget = () => { listings.clear(); sizes.clear(); };

async function walk(dir, depth) {
  const entries = await ls(dir);
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (e.dir) { if (depth > 0) out.push(...await walk(e.path, depth - 1)); } else if (VIDEO.test(e.name) && !/\bsample\b/i.test(e.name)) out.push(e);
  }
  return out;
}

// Retrouve sur TMDB un fichier posé sur la seedbox sans étiquette.
async function identify(name) {
  const p = parse(name), title = titlePart(name);
  if (!title) return null;
  const type = p.season !== null ? 'tv' : 'movie';
  const params = { query: title };
  if (p.year && type === 'movie') params.year = p.year;
  const r = await tmdb('/search/' + type, params);
  const hit = (r.results || []).find((x) => [x.title, x.name, x.original_title, x.original_name].some((t) => norm(t) === title)) || (r.results || [])[0];
  return hit ? { type, id: hit.id } : null;
}

// Titres et affiches, gardés en mémoire : le catalogue en compte des centaines.
const meta = new Map();
async function describe(it) {
  let m = meta.get(it.key);
  if (!m) {
    const d = await details(it.type, it.id);
    m = {
      title: d.title || d.name, poster: d.poster_path, backdrop: d.backdrop_path, overview: (d.overview || '').slice(0, 600),
      date: d.release_date || d.first_air_date || '', year: String(d.release_date || d.first_air_date || '').slice(0, 4),
      vote: d.vote_average, votes: d.vote_count, genres: (d.genres || []).map((g) => g.id), lang: d.original_language || ''
    };
    meta.set(it.key, m);
  }
  Object.assign(it, m);
}

// Tout ce que la bibliothèque a proposé depuis le démarrage, doublons écartés compris (le même fichier peut changer
// d'identifiant d'une construction à l'autre) : un membre ne lit que ceux-là. identifiant -> vu la dernière fois.
const offered = new Map();
const offer = (ref) => offered.set(fileId(ref), Date.now());

async function playable(id) {
  // Un téléchargement de Bostream passé par le relais reste lisible avant d'être listé, et après son déménagement.
  const home = /^nas:([A-F0-9]{40})\/\d+$/.exec(Buffer.from(String(id), 'base64url').toString());
  if (home && Object.hasOwn(store.db.downloads, home[1])) return true;
  const key = String(id);
  if (offered.has(key)) return true;
  // Inconnu : on suit la construction en cours (au démarrage, ou après un nouveau fichier), sans rien forcer, et on
  // répond dès que l’identifiant paraît : les fiches TMDB, plus longues, viennent ensuite.
  let over = false;
  memo('library', 120000, build).catch(() => {}).then(() => { over = true; });
  while (!over && !offered.has(key)) await new Promise((ok) => setTimeout(ok, 200));
  return offered.has(key);
}

// La dernière bibliothèque connue sert pendant que la suivante se construit.
let latest = null, building = null;
function library(force) {
  if (force) { forget(); cache.delete('library'); }
  const next = memo('library', 120000, build);
  next.then((v) => { latest = v; }, () => {});
  return latest && !force ? Promise.resolve(latest) : next;
}
const invalidate = () => { cache.delete('library'); library().catch(() => {}); };
watch.onChange(() => { forget(); cache.delete('library'); latest = null; });
nas.onChange(() => { forget(); cache.delete('library'); latest = null; });

function build() {
  return (async () => {
    const root = seedbox.root();
    const items = new Map();
    const files = new Map();
    const add = (type, id, file, origin, size) => {
      if (!size) return;
      offer(file.path);
      const s = parse(file.name);
      const key = type + '-' + id;
      if (!items.has(key)) items.set(key, { key, type, id, files: [] });
      const entry = items.get(key);
      // Le même fichier existe souvent deux fois : dans les téléchargements et rangé par un rangement automatique.
      if (entry.files.some((f) => size && f.size === size)) return;
      const rec = {
        file: fileId(file.path), name: file.name, origin, size,
        res: s.res, codec: s.codec, lang: s.lang, hdr: s.hdr, audio: s.audio,
        season: type === 'tv' ? s.season : null, episode: type === 'tv' ? s.episode : null
      };
      entry.files.push(rec);
      files.set(rec.file, { key, rec });
    };

    // Ce qui est encore en train de se télécharger ne doit pas apparaître comme prêt,
    // ni directement ni par le raccourci qu’un rangement automatique en fait.
    // Seedbox muette (panne, maintenance) : on garde l'ancienne liste si on en a une ; sinon on montre quand même
    // le reste, dont ce qui est sur le relais.
    let down = false;
    const loose = await walk(root + '/downloads_rtorrent', 3).catch((e) => {
      if (latest) throw e;
      down = true;
      return [];
    });
    const active = await seedbox.torrents().catch(() => []);
    const unfinished = active.filter((t) => t.done < t.size).map((t) => t.name);
    // Sauf les épisodes déjà entiers dans un pack encore en route : ceux-là se regardent tout de suite.
    const whole = [...watch.ready];
    const partial = loose.filter((f) => unfinished.some((n) => f.path.includes('/' + n)) && !whole.some((k) => f.path.endsWith('/' + k)));
    const partialNames = new Set(partial.map((f) => f.name));
    const partialSizes = new Set(await Promise.all(partial.map((f) => sizeOf(f.path).catch(() => 0))));
    // La taille d'un fichier pas fini ne doit pas rester en mémoire : elle serait fausse une fois terminé.
    partial.forEach((f) => { sizes.delete(f.path); delete known[f.path]; });

    for (const [folder, type] of down ? [] : [['Films', 'movie'], ['Series', 'tv']]) {
      let dirs = [];
      try { dirs = await ls(root + '/jellyfin-auto/' + folder); } catch (e) { continue; }
      for (const d of dirs) {
        const m = d.name.match(/\[tmdbid-(\d+)\]/);
        if (!m || !d.dir) continue;
        const inside = await walk(d.path, 2);
        // par paquets de huit : une saison entière se vérifie vite sans noyer le serveur
        for (let i = 0; i < inside.length; i += 8) {
          const part = inside.slice(i, i + 8);
          const found = await Promise.all(part.map((f) => sizeOf(f.path).catch(() => 0)));
          part.forEach((f, k) => { if (!partialNames.has(f.name) && !partialSizes.has(found[k])) add(type, +m[1], f, 'classé', found[k]); });
        }
      }
    }

    for (const f of loose) {
      if (partial.includes(f)) continue;
      const rec = active.find((t) => t.path && f.path.includes('/' + t.path.split('/').pop()));
      const info = rec && store.db.downloads[rec.hash];
      const who = info ? { type: info.type, id: info.id } : await identify(f.name).catch(() => null);
      if (who) add(who.type, who.id, f, 'téléchargements', await sizeOf(f.path).catch(() => 0));
    }

    // Ce que le relais rend déjà regardable.
    for (const e of nas.entries()) {
      offer(e.ref);
      const key = e.type + '-' + e.id;
      if (!items.has(key)) items.set(key, { key, type: e.type, id: e.id, files: [] });
      const rec = {
        file: fileId(e.ref), name: e.name, origin: 'téléchargements', size: e.size,
        res: e.res, codec: e.codec, lang: e.lang, hdr: e.hdr, audio: e.audio, season: e.season, episode: e.episode
      };
      if (items.get(key).files.some((f) => f.size === e.size)) continue;
      items.get(key).files.push(rec);
      files.set(rec.file, { key, rec });
    }

    // Puis tout ce que les autres comptes du serveur ont déjà.
    for (const e of catalog.entries()) {
      offer(e.ref);
      const key = e.type + '-' + e.id;
      if (!items.has(key)) items.set(key, { key, type: e.type, id: e.id, files: [] });
      const entry = items.get(key);
      if (entry.files.some((f) => f.size === e.size)) continue;
      const rec = {
        file: fileId(e.ref), name: e.name, origin: e.account, size: e.size,
        res: e.res, codec: e.codec, lang: e.lang, hdr: e.hdr, audio: e.audio, season: e.season, episode: e.episode
      };
      entry.files.push(rec);
      files.set(rec.file, { key, rec });
    }

    // Titres et affiches, pour l'accueil et l'administration.
    const all = [...items.values()];
    for (let i = 0; i < all.length; i += 10) {
      await Promise.all(all.slice(i, i + 10).map((it) => describe(it).catch(() => { it.title = it.files[0].name; })));
    }
    offered.forEach((at, k) => { if (Date.now() - at > 7 * 86400000) offered.delete(k); });
    return { items: all, files };
  })();
}

// Les autres comptes : un passage au démarrage, puis toutes les trois heures.
setTimeout(() => { if (Date.now() - (catalog.state().scannedAt || 0) > 3 * 3600000) catalog.scan(invalidate); }, 8000).unref();
setInterval(() => catalog.scan(invalidate), 3 * 3600000).unref();

module.exports = { invalidate, tmdb, details, indexers, sources, download, downloads, library, playable, filePath, fileId, infoHash };
