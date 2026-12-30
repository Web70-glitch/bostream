// Les routes de l'API : sessions, profils, recherche, lecture et administration.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const store = require('./store');
const squeeze = require('./squeeze');
const seedbox = require('./seedbox');
const media = require('./media');
const hls = require('./hls');
const play = require('./play');
const trailers = require('./trailers');
const catalog = require('./catalog');
const watch = require('./watch');
const wrapped = require('./wrapped');
const follow = require('./follow');
const requests = require('./requests');
const party = require('./party');
const subs = require('./subs');
const cast = require('./cast');
const nas = require('./nas');
const auth = require('./auth');
const reco = require('./reco');
const trickplay = require('./trickplay');
const tv = require('./tv');
const stats = require('./stats');
const apps = require('./apps');

const { db, save, log } = store;
const AVATARS = path.join(__dirname, '..', 'avatars');
const DAY = 864e5;
const fail = (status, message) => Object.assign(new Error(message), { status });

/* ---------- Sessions ---------- */

const { cookies, current: session, newSession, accountOf, accounts, outside } = auth;
// Les profils d'un compte. À la maison, sans connexion, on retrouve ceux du propriétaire.
const holder = (s) => accountOf(s) || accounts().find((a) => a.role === 'owner') || null;
const mine = (s, p) => { const a = holder(s); return !a || p.account === a.id; };

// Freine les essais de codes.
const tries = new Map();
function throttle(key) {
  const t = tries.get(key) || { n: 0, until: 0 };
  if (t.until > Date.now()) throw fail(429, 'Trop d’essais, attends un peu');
  t.n++;
  if (t.n >= 6) { t.until = Date.now() + Math.min(3600000, 60000 * 2 ** (t.rounds || 0)); t.rounds = (t.rounds || 0) + 1; t.n = 0; }
  tries.set(key, t);
}

/* ---------- Profils ---------- */

const publicProfile = (p) => ({ id: p.id, name: p.name, avatar: p.avatar, kid: p.kid, locked: !!p.pin, prefs: p.prefs });
const profileOf = (id) => db.profiles.find((p) => p.id === id);
const bucket = (id) => db.data[id] || (db.data[id] = { list: [], likes: {}, progress: {} });

let avatarCache = null;
function avatars() {
  if (avatarCache) return avatarCache;
  const out = [];
  (function walk(dir, rel) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    const files = entries.filter((e) => e.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(e.name)).map((e) => rel + e.name);
    if (files.length) out.push({ group: rel.replace(/\/$/, '') || 'divers', files: files.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })) });
    entries.filter((e) => e.isDirectory()).forEach((e) => walk(path.join(dir, e.name), rel + e.name + '/'));
  })(AVATARS, '');
  return (avatarCache = out);
}

const PREFS = { audio: 'fre', sub: '', quality: 'auto', subSize: 100, accent: 'ambre', subColor: 'blanc', subBack: false, autoNext: true, autoTrailer: true, calm: false, badges: true,
  cardSize: 'm', hero: true, hover: true, hidden: '', love: [], never: [] };

function cleanProfile(body, current) {
  const p = current || { id: store.id(6), prefs: Object.assign({}, PREFS) };
  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 18);
    if (!name) throw fail(400, 'Il faut un nom');
    p.name = name;
  }
  if (body.avatar !== undefined) {
    const a = String(body.avatar);
    if (a && !avatars().some((g) => g.files.includes(a))) throw fail(400, 'Avatar inconnu');
    p.avatar = a;
  }
  if (body.kid !== undefined) p.kid = !!body.kid;
  if (body.pin !== undefined) {
    if (body.pin && !/^\d{4}$/.test(body.pin)) throw fail(400, 'Le code fait 4 chiffres');
    p.pin = body.pin ? store.hash(body.pin) : null;
  }
  if (body.prefs) {
    const x = body.prefs;
    const now = Object.assign({}, PREFS, p.prefs);
    const word = (v, max) => String(v).replace(/[^\w-]/g, '').slice(0, max);
    const flag = (k) => x[k] === undefined ? now[k] : !!x[k];
    p.prefs = {
      audio: word(x.audio ?? now.audio, 3), sub: word(x.sub ?? now.sub, 3), quality: word(x.quality ?? now.quality, 6),
      subSize: Math.min(200, Math.max(60, +(x.subSize ?? now.subSize) || 100)),
      accent: word(x.accent ?? now.accent, 10), subColor: word(x.subColor ?? now.subColor, 10),
      subBack: flag('subBack'), autoNext: flag('autoNext'), autoTrailer: flag('autoTrailer'), calm: flag('calm'), badges: flag('badges'),
      cardSize: word(x.cardSize ?? now.cardSize, 1) || 'm', hero: flag('hero'), hover: flag('hover'), hidden: word(x.hidden ?? now.hidden, 120),
      love: genres(x.love ?? now.love), never: genres(x.never ?? now.never)
    };
  }
  return p;
}

const genres = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 30);
const image = (v) => /^\/[\w.-]+$/.test(v) ? v : null;
const num = (v) => Number.isInteger(+v) && +v > 0 ? +v : null;
// Clé d'un titre, telle que le site et l'application l'envoient.
const KEY = /^(movie|tv)-\d{1,9}$/;
const item = (x) => x && /^(movie|tv)$/.test(x.type) && Number.isInteger(+x.id) && +x.id > 0 && +x.id < 1e9 ? {
  id: +x.id, type: x.type, title: String(x.title || '').slice(0, 200), overview: String(x.overview || '').slice(0, 800),
  poster: image(x.poster), backdrop: image(x.backdrop), year: String(x.year || '').replace(/\D/g, '').slice(0, 4), date: /^\d{4}-\d\d-\d\d$/.test(x.date) ? x.date : '',
  vote: +x.vote || 0, votes: +x.votes || 0, genres: genres(x.genres).filter((g) => g < 1e5).slice(0, 6)
} : null;

/* ---------- Administration ---------- */

const version = (bin) => new Promise((ok) => execFile(bin, ['-version'], { windowsHide: true }, (e, out) => ok(e ? null : String(out).split('\n')[0].split(' ')[2])));

async function status() {
  const check = async (name, fn) => {
    const t = Date.now();
    try { return { name, ok: true, detail: await fn(), ms: Date.now() - t }; } catch (e) { return { name, ok: false, detail: e.message, ms: Date.now() - t }; }
  };
  let disk = null, torrents = [];
  const fix = (tab, r) => r.then((x) => Object.assign(x, { fix: tab }));
  const services = await Promise.all([
    fix('connection', check('Prowlarr', async () => (await seedbox.prowlarr('/api/v1/indexer', 15000)).length + ' indexeurs')),
    ...(seedbox.configured() ? [fix('connection', check('rTorrent', async () => (torrents = await seedbox.torrents()).length + ' torrents'))] : []),
    ...(seedbox.configured() ? [fix('connection', check('Espace disque', async () => { disk = await seedbox.diskSpace(); return 'lu'; }))] : []),
    ...(seedbox.configured() ? [fix('connection', check('Fichiers', async () => (await seedbox.list(seedbox.root())).length + ' éléments à la racine'))] : []),
    fix('status', check('TMDB', async () => { await media.tmdb('/configuration'); return 'joignable'; })),
    fix('status', check('Relais', async () => { const d = await nas.snapshot(0); if (d.error) throw new Error(d.error); return d.torrents.length + ' en cours, ' + Math.round(d.free / 1e9) + ' Go libres'; })),
    fix('status', check('ffprobe', async () => { const v = await version(process.env.FFPROBE || 'ffprobe'); if (!v) throw new Error('introuvable : l’analyse des vidéos est impossible'); return v; }))
  ]);
  return {
    services, disk,
    torrents: { total: torrents.length, down: torrents.reduce((a, t) => a + t.down, 0), up: torrents.reduce((a, t) => a + t.up, 0), size: torrents.reduce((a, t) => a + t.done, 0) },
    server: { host: os.hostname(), node: process.version, uptime: process.uptime(), memory: process.memoryUsage().rss, cpus: os.cpus().length, load: os.loadavg()[0] }
  };
}

/* ---------- Routes ---------- */

const routes = [];
const on = (method, re, level, fn) => routes.push({ method, re, level, fn });

on('GET', /^me$/, 'open', ({ s }) => ({ account: accountOf(s) ? accountOf(s).email : null, profile: s && s.profile && profileOf(s.profile) ? publicProfile(profileOf(s.profile)) : null, admin: !!(s && s.admin) }));
on('GET', /^profiles$/, 'open', ({ s }) => db.profiles.filter((p) => mine(s, p)).map(publicProfile));
on('GET', /^avatars$/, 'open', () => avatars());

on('POST', /^session$/, 'open', ({ body, res, s }) => {
  const p = profileOf(body.profile);
  if (!p || !mine(s, p)) throw fail(404, 'Profil introuvable');
  if (p.pin) {
    throttle('pin ' + p.id);
    if (!store.verify(body.pin, p.pin)) throw fail(403, 'Code incorrect');
    tries.delete('pin ' + p.id);
  }
  newSession(res, { profile: p.id, admin: !!(s && s.admin && s.profile === p.id) });
  return publicProfile(p);
});

on('POST', /^session\/close$/, 'open', ({ s }) => { if (s) { s.profile = null; save(); } return { ok: true }; });

// Le tout premier profil se crée librement ; ensuite il faut être connecté.
on('POST', /^profiles$/, 'open', ({ body, s }) => {
  const own = db.profiles.filter((x) => mine(s, x));
  if (own.length && !(s && (s.admin || (s.profile && !profileOf(s.profile)?.kid)))) throw fail(403, 'Connecte-toi à un profil adulte');
  if (own.length >= 8) throw fail(400, 'Huit profils au maximum');
  const p = cleanProfile(body);
  if (!p.name) throw fail(400, 'Il faut un nom');
  if (holder(s)) p.account = holder(s).id;
  db.profiles.push(p);
  log(p.name, 'Profil créé');
  return publicProfile(p);
});

on('PUT', /^profiles\/(\w+)$/, 'member', ({ body, s, m }) => {
  const p = profileOf(m[1]);
  if (!p) throw fail(404, 'Profil introuvable');
  const me = profileOf(s.profile);
  if (!s.admin && !mine(s, p)) throw fail(404, 'Profil introuvable');
  if (!s.admin && (p.id !== s.profile || (me.kid && ((body.kid !== undefined && !body.kid) || body.pin !== undefined)))) throw fail(403, 'Seul l’administrateur peut faire ça');
  cleanProfile(body, p);
  save();
  return publicProfile(p);
});

on('DELETE', /^profiles\/(\w+)$/, 'admin', ({ m }) => {
  const p = profileOf(m[1]);
  if (!p) throw fail(404, 'Profil introuvable');
  db.profiles = db.profiles.filter((x) => x !== p);
  delete db.data[p.id];
  log('admin', 'Profil supprimé : ' + p.name);
  return { ok: true };
});

const noKid = (s) => { const p = profileOf(s.profile); if (p.kid || (!db.settings.downloadsAllowed && !s.admin)) throw fail(403, 'Ce profil ne peut pas suivre de série'); return p; };
// Regarder ensemble (srv/party.js). Le titre annoncé est vérifié comme partout ailleurs.
const partyItem = (x) => { const it = item(x); return it && { type: it.type, id: it.id, title: it.title, poster: it.poster, backdrop: it.backdrop, season: num(x.season), episode: num(x.episode) }; };
const partyBody = (body) => Object.assign({}, body, { item: partyItem(body.item) });
on('POST', /^party$/, 'user', ({ s, body }) => party.create(profileOf(s.profile), partyBody(body)));
// Un profil enfant n’entre pas dans le salon d’un titre qui ne lui est pas proposé.
const partyDoor = async (code, user) => {
  const r = user.kid && party.roomShows(code);
  if (r && (r.file || r.item) && !(await kidRoom(r.file, r.item))) throw fail(403, 'Ce titre n’est pas disponible sur un profil enfant');
};
on('GET', /^party\/([A-Za-z0-9]{5})$/, 'user', async ({ s, m }) => { await partyDoor(m[1], profileOf(s.profile)); return party.info(m[1], s.profile, profileOf(s.profile).kid); });
on('POST', /^party\/([A-Za-z0-9]{5})\/(state|buffer|ready|start|say|react|path|settings|leave)$/, 'user', ({ s, m, body }) =>
  m[2] === 'path' ? kidRoom(body.file, item(body.item)).then((kidOk) => party.action(m[1], m[2], profileOf(s.profile), Object.assign(partyBody(body), { kidOk })))
    : party.action(m[1], m[2], profileOf(s.profile), body));
const castOk = (s) => { if (profileOf(s.profile).kid) throw fail(403, 'Indisponible sur un profil enfant'); };
on('GET', /^cast\/devices$/, 'user', ({ s, q }) => { castOk(s); return cast.devices(q.refresh === '1'); });
on('POST', /^cast\/play$/, 'user', async ({ s, req, body }) => {
  castOk(s);
  const user = profileOf(s.profile);
  await allowed(user, String(body.f), s.admin);
  const host = String(req.headers.host || '');
  if (/^[^:]*[a-z]{2,}\.[a-z]{2,}/i.test(host.split(':')[0]) && !/^localhost/.test(host)) throw fail(400, 'La diffusion marche depuis le réseau de la maison (adresse du serveur en 192.168…)');
  const ref = media.filePath(String(body.f));
  const name = ref.startsWith('nas:') ? require('./nas').nameOf(ref) : ref.split('/').pop();
  const ext = (name.match(/\.(\w+)$/) || [])[1] || 'mp4';
  const url = 'http://' + host + '/cast/' + cast.sign(String(body.f), 12 * 36e5) + '/video.' + ext.toLowerCase();
  return cast.play(String(body.device), url, String(body.title || name).slice(0, 120), ext.toLowerCase(), +body.t || 0);
});
on('POST', /^cast\/control$/, 'user', ({ s, body }) => { castOk(s); return cast.control(String(body.device), String(body.action), body.t); });
on('GET', /^cast\/status$/, 'user', ({ s, q }) => { castOk(s); return cast.status(String(q.device)); });
// La diffusion sur une télé est découverte sur le réseau local, qu'un conteneur isolé ne voit pas : à activer exprès.
on('GET', /^subs\/state$/, 'user', () => ({ ready: subs.ready(), cast: process.env.BOSTREAM_CAST === '1' }));
on('GET', /^subs\/search$/, 'user', async ({ q }) => subs.search(q));
on('GET', /^requests$/, 'user', ({ s }) => requests.list(s.profile, s.admin));
on('POST', /^requests$/, 'user', ({ s, body }) => {
  const p = profileOf(s.profile);
  if (p.kid) throw fail(403, 'Ce profil ne peut pas faire de demande');
  const it = item(body.item);
  if (!it) throw fail(400, 'Titre invalide');
  return requests.create(p.id, p.name, it);
});
on('DELETE', /^requests\/(\w+)$/, 'user', ({ s, m }) => requests.withdraw(s.profile, m[1]));
on('PUT', /^admin\/requests\/(\w+)$/, 'admin', ({ body, m }) => requests.answer(m[1], String(body.status), body.note) || (() => { throw fail(404, 'Demande introuvable'); })());
on('GET', /^follows$/, 'user', ({ s }) => follow.list(s.profile));
on('POST', /^follows$/, 'user', ({ s, body }) => { noKid(s); const it = item(body.item); if (!it || it.type !== 'tv') throw fail(400, 'Seules les séries se suivent'); return follow.add(s.profile, it); });
on('DELETE', /^follows\/(\d+)$/, 'user', ({ s, m }) => follow.remove(s.profile, m[1]));
on('GET', /^wrapped$/, 'user', ({ s, q }) => wrapped.report(bucket(s.profile), q.year));
on('GET', /^data$/, 'user', ({ s }) => bucket(s.profile));
on('POST', /^data\/list$/, 'user', ({ s, body }) => {
  const b = bucket(s.profile), it = item(body.item);
  if (!it) throw fail(400, 'Titre invalide');
  const same = (x) => x.type === it.type && x.id === it.id;
  b.list = b.list.filter((x) => !same(x));
  if (body.on) b.list.unshift(it);
  b.list.length = Math.min(b.list.length, 500);
  save();
  return { ok: true };
});
on('POST', /^data\/like$/, 'user', ({ s, body }) => {
  const b = bucket(s.profile), k = String(body.key).slice(0, 30);
  if (body.on && !KEY.test(k)) throw fail(400, 'Titre invalide');
  if (body.on) b.likes[k] = body.down ? -1 : 1; else delete b.likes[k];
  Object.keys(b.likes).slice(0, -1000).forEach((x) => delete b.likes[x]);
  save();
  return { ok: true };
});
on('POST', /^data\/progress$/, 'user', ({ s, body }) => {
  const b = bucket(s.profile), it = item(body.item);
  if (!it) throw fail(400, 'Titre invalide');
  const k = it.type + '-' + it.id;
  // Temps réellement regardé (pour le Wrapped) : l'avance de la lecture entre deux relevés rapprochés.
  const before = b.progress[k];
  if (!body.remove && before && String(body.file || '').slice(0, 600) === before.file && +body.t > before.t && +body.t - before.t <= 120 && Date.now() - before.at <= 180000) wrapped.add(b, it, +body.t - before.t);
  // Ce qui a été regardé reste en mémoire pour les recommandations, même retiré de « Continuer à regarder ».
  if (!body.remove && +body.d > 0) {
    const seen = b.seen || (b.seen = {});
    const t = +body.t || 0, before = seen[k];
    // Pour une série on garde le meilleur épisode : en commencer un nouveau n'est pas abandonner.
    seen[k] = { r: Math.max(before ? before.r : 0, Math.min(1, t / +body.d)), t: Math.max(before ? before.t : 0, t), at: Date.now() };
    const old = Object.keys(seen).sort((x, y) => seen[y].at - seen[x].at);
    old.slice(600).forEach((x) => delete seen[x]);
  }
  if (body.remove) delete b.progress[k];
  else {
    b.progress[k] = {
      item: it, t: +body.t || 0, d: +body.d || 0, file: String(body.file || '').slice(0, 600),
      season: num(body.season), episode: num(body.episode), at: Date.now()
    };
    const keys = Object.keys(b.progress).sort((x, y) => b.progress[y].at - b.progress[x].at);
    keys.slice(40).forEach((x) => delete b.progress[x]);
  }
  save();
  return { ok: true };
});

on('POST', /^data\/clear$/, 'user', ({ s }) => {
  const b = bucket(s.profile);
  b.progress = {};
  b.seen = {};
  save();
  return { ok: true };
});

on('GET', /^reco$/, 'user', async ({ s }) => {
  const p = profileOf(s.profile);
  const keys = (await media.library()).items.map((x) => x.key);
  return reco.rows(p, bucket(p.id), keys);
});

on('GET', /^trailer$/, 'user', ({ q }) => {
  if (!/^(movie|tv)$/.test(q.type) || !/^\d+$/.test(q.id)) throw fail(400, 'Titre invalide');
  return trailers.get(q.type, q.id);
});
// Les trackers et les téléchargements ne regardent pas un profil enfant : leurs noms peuvent être pour adultes.
const childOnly = (s) => { const p = profileOf(s && s.profile); return !!(p && p.kid && !s.admin); };
on('GET', /^indexers$/, 'member', ({ s }) => (childOnly(s) ? [] : media.indexers()));
on('GET', /^sources$/, 'user', ({ q, s }) => {
  if (profileOf(s.profile).kid) throw fail(403, 'Indisponible sur un profil enfant');
  if (!/^(movie|tv)$/.test(q.type) || !/^\d+$/.test(q.id) || !/^(movie|episode|season|full)$/.test(q.scope) || !/^\d+$/.test(q.indexer)) throw fail(400, 'Recherche invalide');
  return media.sources(q);
});
on('POST', /^download$/, 'user', ({ body, s }) => {
  const p = profileOf(s.profile);
  if (p.kid || (!db.settings.downloadsAllowed && !s.admin)) throw fail(403, 'Ce profil ne peut pas lancer de téléchargement');
  return media.download(String(body.token), p.name);
});
on('GET', /^downloads$/, 'member', async ({ s }) => {
  if (childOnly(s)) return [];
  const all = await media.downloads();
  return s.admin ? all : all.filter((t) => t.bostream);
});
// Même règle que dans la page : animation, familial ou jeunesse, sans horreur ni crime.
// Une série animée sans « Famille » ni « Jeunesse » vise en général les adultes (hors anime).
const forKids = (it) => {
  const g = it.genres || [];
  const adultCartoon = it.type === 'tv' && g.includes(16) && !g.includes(10751) && !g.includes(10762) && !!it.lang && it.lang !== 'ja';
  return g.some((x) => x === 16 || x === 10751 || x === 10762) && !g.some((x) => [27, 53, 80, 10752, 10749].includes(x)) && !adultCartoon;
};
// Vingt lignes par heure au plus : sinon des demandes inventées chasseraient du journal ce qui compte.
let noted = 0;
setInterval(() => { noted = 0; }, 3600000).unref();
// L'identifiant d'un aperçu vient du chemin du fichier, pas de son identifiant public : la table se refait avec la bibliothèque.
const previews = new WeakMap();
function previewFile(lib, id) {
  let map = previews.get(lib);
  if (!map) {
    map = new Map();
    for (const f of lib.files.keys()) { try { map.set(trickplay.idOf(media.filePath(f)), f); } catch (e) { /* fichier sans aperçu possible */ } }
    previews.set(lib, map);
  }
  return map.get(id);
}
// Salon : sans fichier annoncé (épisode suivant pas encore choisi), c'est le titre qui compte.
async function kidRoom(file, it) {
  if (file) return kidFile(file);
  if (!it) return false;
  const found = (await media.library()).items.find((x) => x.key === it.type + '-' + it.id);
  return !!found && forKids(found);
}
async function kidFile(file) {
  const lib = await media.library();
  const hit = lib.files.get(String(file));
  const it = hit && lib.items.find((x) => x.key === hit.key);
  return !!it && forKids(it);
}
async function allowed(profile, file, admin) {
  // Un membre ne lit que ce que la bibliothèque propose (voir srv/media.js) : connaître un chemin ne suffit pas.
  if (!admin && !(await media.playable(file))) {
    if (noted++ < 20) log(profile.name, 'Lecture refusée, hors bibliothèque : ' + Buffer.from(String(file), 'base64url').toString().slice(0, 120));
    throw fail(403, 'Ce fichier ne fait pas partie de la bibliothèque');
  }
  if (profile.kid && !(await kidFile(file))) throw fail(403, 'Ce titre n’est pas disponible sur un profil enfant');
}
on('GET', /^waiting$/, 'user', async ({ q, s }) => {
  if (!/^(movie|tv)$/.test(q.type) || !/^\d+$/.test(q.id)) throw fail(400, 'Titre invalide');
  const type = q.type, id = +q.id, season = num(q.season), episode = num(q.episode);
  const lib = await media.library();
  const entry = lib.items.find((x) => x.key === type + '-' + id);
  const file = entry && entry.files.find((f) => type === 'movie' || (f.season === season && f.episode === episode));
  if (file) {
    await allowed(profileOf(s.profile), file.file, s.admin);
    return { ready: file.file };
  }
  const home = await nas.waiting(type, id, season, episode);
  if (home) return home;
  if (type === 'tv' && season && episode) watch.prefer(type, id, season, episode);
  for (const t of await seedbox.torrents()) {
    const info = db.downloads[t.hash];
    if (!info || info.type !== type || info.id !== id) continue;
    const p = watch.progressOf(t, info, season, episode);
    if (!p) continue;
    if (p.percent >= 100) { media.invalidate(); return { percent: 100, finishing: true }; }
    return p;
  }
  return { none: true };
});
on('GET', /^trickplay$/, 'user', async ({ q, s }) => { await allowed(profileOf(s.profile), q.f, s.admin); const ref = media.filePath(q.f);
  // Pas d'aperçus tant que le fichier arrive : ils attendraient des morceaux absents.
  return ref.startsWith('nas:') ? { id: '', interval: 0, count: 0, ready: 0 } : trickplay.ask(ref); });
on('GET', /^tv$/, 'user', ({ s }) => {
  if (profileOf(s.profile).kid) throw fail(403, 'La télé n’est pas disponible sur un profil enfant');
  return tv.publicList();
});
on('GET', /^library$/, 'member', async ({ s }) => {
  const p = profileOf(s.profile);
  const items = (await media.library()).items;
  return p && p.kid && !s.admin ? items.filter(forKids) : items;
});

on('GET', /^play\/info$/, 'user', async ({ q, s }) => { await allowed(profileOf(s.profile), q.f, s.admin); return play.info(q.f); });
on('GET', /^play\/keyframe$/, 'user', async ({ q, s }) => { await allowed(profileOf(s.profile), q.f, s.admin); return play.keyframe(q.f, +q.t); });

on('POST', /^admin\/login$/, 'open', ({ body, res, s, req }) => {
  // Depuis l'extérieur, tout le monde arrive par le même frontal : on compte par visiteur (dernière adresse ajoutée par lui).
  const who = 'admin ' + (auth.outside(req) ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : req.socket.remoteAddress);
  throttle(who);
  if (!store.verify(body.password, db.admin)) { log('?', 'Mot de passe administrateur refusé'); throw fail(403, 'Mot de passe incorrect'); }
  tries.delete(who);
  newSession(res, { profile: s ? s.profile : null, admin: true });
  log('admin', 'Connexion administrateur');
  return { ok: true };
});
on('POST', /^admin\/logout$/, 'open', ({ s }) => { if (s) { s.admin = false; save(); } return { ok: true }; });
on('GET', /^admin\/status$/, 'admin', status);
on('GET', /^admin\/board$/, 'admin', async () => {
  const lib = await media.library();
  const list = await seedbox.torrents().catch(() => []);
  const films = lib.items.filter((x) => x.type === 'movie');
  const series = lib.items.filter((x) => x.type === 'tv');
  const res = {};
  lib.items.forEach((x) => x.files.forEach((f) => { const k = f.res || 'Autre'; res[k] = (res[k] || 0) + 1; }));
  const days = Array.from({ length: 14 }, (v, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 13 + i);
    const end = new Date(d); end.setDate(end.getDate() + 1);
    return { at: +d, n: Object.values(db.downloads).filter((x) => x.at >= +d && x.at < +end).length };
  });
  return {
    films: films.length, series: series.length,
    episodes: series.reduce((a, x) => a + new Set(x.files.map((f) => f.season + '.' + f.episode)).size, 0),
    files: lib.items.reduce((a, x) => a + x.files.length, 0),
    downloading: list.filter((t) => t.done < t.size && t.open && t.active).length,
    seeding: list.filter((t) => t.size && t.done >= t.size && t.open && t.active).length,
    uploading: list.filter((t) => t.up > 0).length,
    down: list.reduce((a, t) => a + t.down, 0), up: list.reduce((a, t) => a + t.up, 0),
    res, days, rates: stats.points(), catalog: catalog.state()
  };
});
on('PUT', /^admin\/tv$/, 'admin', ({ body }) => {
  if (body.playlist !== undefined) db.settings.tvPlaylist = String(body.playlist).slice(0, 500);
  if (body.text !== undefined) tv.setPlaylist(String(body.text));
  save();
  log('admin', 'Liste de la télé modifiée');
  return { ok: true };
});
on('GET', /^admin\/tv$/, 'admin', () => ({ playlist: db.settings.tvPlaylist, fallback: tv.DEFAULT, hasFile: tv.hasFile() }));
on('GET', /^admin\/settings$/, 'admin', () => db.settings);
on('PUT', /^admin\/settings$/, 'admin', ({ body }) => {
  const x = db.settings;
  if (body.downloadsAllowed !== undefined) x.downloadsAllowed = !!body.downloadsAllowed;
  if (body.hideCam !== undefined) x.hideCam = !!body.hideCam;
  if (body.trailers !== undefined) x.trailers = !!body.trailers;
  if (body.signup !== undefined) x.signup = !!body.signup;
  if (body.maxSizeGb !== undefined) x.maxSizeGb = Math.max(0, Math.min(500, +body.maxSizeGb || 0));
  if (body.preferredRes !== undefined) x.preferredRes = String(body.preferredRes).slice(0, 6);
  if (body.preferredLang !== undefined) x.preferredLang = String(body.preferredLang).slice(0, 6);
  if (body.bannedWords !== undefined) x.bannedWords = String(body.bannedWords).slice(0, 500);
  if (body.transcodeMax !== undefined) x.transcodeMax = [480, 720, 1080].includes(+body.transcodeMax) ? +body.transcodeMax : 1080;
  if (Array.isArray(body.disabledIndexers)) x.disabledIndexers = body.disabledIndexers.map(Number).filter(Number.isInteger);
  log('admin', 'Réglages modifiés');
  return x;
});
on('POST', /^admin\/indexers\/(\d+)\/test$/, 'admin', async ({ m }) => {
  const t = Date.now();
  try {
    const r = await seedbox.prowlarr('/api/v1/search?type=search&limit=20&indexerIds=' + m[1] + '&query=2025', 45000);
    return { ok: true, results: r.length, ms: Date.now() - t };
  } catch (e) { return { ok: false, error: e.message, ms: Date.now() - t }; }
});
on('POST', /^admin\/torrents\/([A-F0-9]{40})\/(pause|start|remove)$/, 'admin', async ({ m }) => {
  const [, hash, action] = m;
  // On ne retire que ce que Bostream a ajouté : le reste du compte n'est pas touché.
  if (!(db.downloads[hash] && db.downloads[hash].mine)) throw fail(403, 'Bostream n’a pas ajouté ce torrent');
  if (db.downloads[hash].via === 'nas' && !db.downloads[hash].moved) {
    if (action !== 'remove') throw fail(400, 'Ce torrent est sur le relais : il ne peut qu’être retiré');
    await nas.remove(hash);
    delete db.downloads[hash];
    store.save();
    media.invalidate();
    log('admin', 'Torrent retiré du relais : ' + hash.slice(0, 8));
    return { ok: true };
  }
  await seedbox.rpc({ mode: action === 'start' ? 'start' : action, hash });
  log('admin', 'Torrent ' + ({ pause: 'mis en pause', start: 'relancé', remove: 'retiré (fichiers conservés)' }[action]) + ' : ' + hash.slice(0, 8));
  return { ok: true };
});
on('POST', /^admin\/library\/scan$/, 'admin', async () => { catalog.scan(media.invalidate); return { items: (await media.library(true)).items.length }; });
on('GET', /^admin\/journal$/, 'admin', () => db.journal);
on('GET', /^admin\/accounts$/, 'admin', () => db.accounts.map((a) => ({ id: a.id, email: a.email, role: a.role || 'membre', created: a.created || 0, profiles: db.profiles.filter((p) => p.account === a.id).map((p) => p.name) })));
on('DELETE', /^admin\/accounts\/(\w+)$/, 'admin', ({ m }) => {
  const a = db.accounts.find((x) => x.id === m[1]);
  if (!a) throw fail(404, 'Compte introuvable');
  if (a.role === 'owner' && db.accounts.filter((x) => x.role === 'owner').length < 2) throw fail(400, 'Le compte propriétaire ne peut pas être supprimé');
  db.profiles.filter((p) => p.account === a.id).forEach((p) => { delete db.data[p.id]; });
  db.profiles = db.profiles.filter((p) => p.account !== a.id);
  db.accounts = db.accounts.filter((x) => x.id !== a.id);
  Object.keys(db.sessions).forEach((k) => { if (db.sessions[k].account === a.id) delete db.sessions[k]; });
  log('admin', 'Compte supprimé : ' + a.email);
  return { ok: true };
});
on('GET', /^admin\/sources$/, 'admin', () => {
  const s = store.secrets();
  return {
    tmdb: { set: !!(s.tmdb || {}).key },
    prowlarr: { url: (s.prowlarr || {}).url || '', set: !!(s.prowlarr || {}).apiKey },
    engine: { url: (s.nas || {}).url || '', set: !!(s.nas || {}).token },
    seedbox: { user: (s.site || {}).user || '', passwordSet: !!(s.site || {}).password, apiSet: !!(s.api || {}).key },
    subs: { set: !!(s.subs || {}).key, user: (s.subs || {}).user || '', passwordSet: !!(s.subs || {}).password },
  };
});
// Les clés ne sont jamais renvoyées ; un champ vide laisse la valeur en place, « - » l'efface.
on('PUT', /^admin\/sources$/, 'admin', async ({ body }) => {
  const s = store.secrets();
  const text = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n || 300);
  const url = (v, what) => { const t = text(v).replace(/\/+$/, ''); if (!t || t === '-') return t; let u; try { u = new URL(t); } catch (e) { throw fail(400, what + ' : adresse illisible'); } if (!/^https?:$/.test(u.protocol)) throw fail(400, what + ' : il faut http:// ou https://'); return t; };
  const put = (obj, key, v) => { if (v === '-') delete obj[key]; else if (v) obj[key] = v; };
  if (body.tmdb !== undefined) { s.tmdb = s.tmdb || {}; const k = text(body.tmdb, 100); if (k && k !== '-' && !/^[a-f0-9]{32}$/i.test(k)) throw fail(400, 'Une clé TMDB v3 fait 32 caractères'); put(s.tmdb, 'key', k); }
  if (body.prowlarrUrl !== undefined || body.prowlarrKey !== undefined) { s.prowlarr = s.prowlarr || {}; put(s.prowlarr, 'url', url(body.prowlarrUrl, 'Prowlarr')); put(s.prowlarr, 'apiKey', text(body.prowlarrKey, 100)); }
  if (body.engineUrl !== undefined || body.engineToken !== undefined) { s.nas = s.nas || {}; put(s.nas, 'url', url(body.engineUrl, 'Moteur')); put(s.nas, 'token', text(body.engineToken, 200)); }
  if (body.seedUser !== undefined || body.seedPassword !== undefined || body.seedApi !== undefined) {
    s.site = s.site || {}; put(s.site, 'user', text(body.seedUser, 80)); put(s.site, 'password', String(body.seedPassword || '').slice(0, 200));
    if (body.seedApi) { s.api = s.api || {}; put(s.api, 'key', text(body.seedApi, 200)); }
  }
  if (body.subsKey !== undefined || body.subsUser !== undefined || body.subsPassword !== undefined) {
    s.subs = s.subs || {}; put(s.subs, 'key', text(body.subsKey, 100)); put(s.subs, 'user', text(body.subsUser, 80)); put(s.subs, 'password', String(body.subsPassword || '').slice(0, 200));
  }
  store.setSecrets(s);
  try { await seedbox.refreshKey(); } catch (e) { /* source non joignable : le tableau de bord le dira */ }
  media.invalidate();
  log('admin', 'Sources modifiées');
  return { ok: true };
});
on('GET', /^admin\/connection$/, 'admin', () => {
  const s = store.secrets();
  return { hasApi: !!seedbox.apiKey(), catalog: catalog.state(), host: seedbox.HOST, user: (s.site || {}).user || '', hasPassword: !!(s.site || {}).password, prowlarr: (s.prowlarr || {}).url || '', hasKey: !!(s.prowlarr || {}).apiKey };
});
on('PUT', /^admin\/connection$/, 'admin', async ({ body }) => {
  const s = store.secrets();
  s.site = s.site || {};
  if (body.user) s.site.user = String(body.user);
  if (body.password) s.site.password = String(body.password);
  if (body.apiKey) s.api = { key: String(body.apiKey).trim() };
  store.setSecrets(s);
  await seedbox.refreshKey().catch(() => {});
  catalog.scan(media.invalidate);
  log('admin', 'Identifiants de la seedbox modifiés');
  return { ok: true };
});
on('PUT', /^admin\/password$/, 'admin', ({ body, s }) => {
  if (!store.verify(body.old, db.admin)) throw fail(403, 'Ancien mot de passe incorrect');
  if (String(body.password || '').length < 6) throw fail(400, '6 caractères au minimum');
  db.admin = store.hash(body.password);
  // Les autres appareils restés connectés en administrateur doivent redonner le mot de passe.
  Object.values(db.sessions).forEach((x) => { if (x !== s) x.admin = false; });
  fs.rmSync(path.join(store.DIR, 'mot-de-passe-admin.txt'), { force: true });
  log('admin', 'Mot de passe administrateur changé');
  return { ok: true };
});
on('GET', /^admin\/apps$/, 'admin', () => apps.overview());
on('POST', /^admin\/apps\/rollback$/, 'admin', async () => {
  const done = await apps.rollback();
  log('admin', 'Application : retour à la version ' + done.rust.name + ' (' + done.rust.code + ')');
  return done;
});
on('GET', /^admin\/backup$/, 'admin',() => ({ profiles: db.profiles, data: db.data, settings: db.settings, downloads: db.downloads }));
on('POST', /^admin\/restore$/, 'admin', ({ body }) => {
  if (!Array.isArray(body.profiles) || typeof body.data !== 'object') throw fail(400, 'Sauvegarde illisible');
  db.profiles = body.profiles;
  db.data = body.data;
  Object.assign(db.settings, body.settings);
  Object.assign(db.downloads, body.downloads);
  log('admin', 'Sauvegarde restaurée');
  return { ok: true };
});

/* ---------- Entrée ---------- */

function send(res, status, value) {
  if (res.headersSent) return res.destroy();
  squeeze.json(res, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(value));
}

function readBody(req) {
  return new Promise((ok, ko) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 2e6) req.destroy(); });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ko(fail(400, 'Demande illisible')); } });
    req.on('error', ko);
  });
}

async function handle(req, res, url) {
  const name = url.pathname.slice(5);
  const s = session(req);
  const q = Object.fromEntries(url.searchParams);
  try {
    // L'envoi d'une application est un fichier entier, pas du JSON : réservé à l'administrateur, depuis cette page seulement.
    // En réseau local sans HTTPS le navigateur ne dit pas d'où vient la demande (Sec-Fetch-Site) : on compare aussi Origin.
    if (req.method === 'POST' && name === 'admin/apps/upload') {
      if (!(s && s.admin)) throw fail(401, 'Réservé à l’administrateur');
      const site = req.headers['sec-fetch-site'], origin = req.headers.origin;
      let from = '';
      try { from = origin ? new URL(origin).host : ''; } catch (e) { from = '?'; }
      if ((site && site !== 'same-origin') || (origin && from !== req.headers.host) || req.headers['content-type'] !== 'application/vnd.android.package-archive') throw fail(403, 'Demande refusée');
      const done = await apps.upload(req, q.notes);
      log('admin', 'Nouvelle application publiée : version ' + done.rust.name + ' (' + done.rust.code + ')');
      return send(res, 200, done);
    }
    // Les écritures n'acceptent que du JSON venant de la page elle-même.
    if (req.method !== 'GET') {
      const site = req.headers['sec-fetch-site'];
      if ((site && site !== 'same-origin') || !/^application\/json/.test(req.headers['content-type'] || '')) throw fail(403, 'Demande refusée');
    }
    const user = s && s.profile && profileOf(s.profile);
    if (req.method === 'GET' && name === 'trailer/file') {
      if (!user) throw fail(401, 'Choisis un profil');
      return trailers.serve(req, res, q.k);
    }
    if (req.method === 'GET' && (name === 'trickplay/img' || name === 'tv/stream')) {
      if (!user) throw fail(401, 'Choisis un profil');
      if (name === 'trickplay/img') {
        // L'identifiant d'un aperçu se déduit du fichier : un profil enfant n'a que ceux de ses titres.
        if (user.kid) {
          const file = previewFile(await media.library(), String(q.id));
          if (!file || !(await kidFile(file))) throw fail(403, 'Ce titre n’est pas disponible sur un profil enfant');
        }
        return trickplay.serve(res, String(q.id), String(q.n));
      }
      if (user.kid) throw fail(403, 'La télé n’est pas disponible sur un profil enfant');
      return await tv.stream(req, res, String(q.c), cookies(req).vs);
    }
    const room = req.method === 'GET' && /^party\/([A-Za-z0-9]{5})\/events$/.exec(name);
    if (room) {
      if (!user) throw fail(401, 'Choisis un profil');
      await partyDoor(room[1], user);
      return party.events(req, res, room[1], user, q.cid);
    }
    if (req.method === 'GET' && name === 'subs/get') {
      if (!user) throw fail(401, 'Choisis un profil');
      const vtt = await subs.get(String(q.id));
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
      return res.end(vtt);
    }
    // Lecture convertie en morceaux, et fichiers à garder dans le navigateur.
    if (name.startsWith('hls/') || name.startsWith('dl/')) {
      if (!user) throw fail(401, 'Choisis un profil');
      const owner = cookies(req).vs;
      if (req.method === 'GET') {
        if (name === 'hls/start') { await allowed(user, q.f, s.admin); return send(res, 200, await hls.start(req, q, user.id, owner)); }
        if (name === 'hls/index') return await hls.index(res, q, user.id);
        if (name === 'hls/seg') return await hls.segment(res, q, user.id);
        if (name === 'dl/options') { await allowed(user, q.f, s.admin); return send(res, 200, await hls.options(q.f)); }
        if (name === 'dl/status') return send(res, 200, await hls.status(q, user.id));
        if (name === 'dl/file') return await hls.file(req, res, q, user.id);
      } else if (req.method === 'POST') {
        const body = await readBody(req);
        if (name === 'hls/stop') return send(res, 200, await hls.stop(body, user.id));
        if (name === 'dl/prepare') { await allowed(user, body.f, s.admin); return send(res, 200, await hls.prepare(body, user.id, owner)); }
        if (name === 'dl/done') return send(res, 200, await hls.done(body, user.id));
      }
      throw fail(404, 'Adresse inconnue');
    }
    if (req.method === 'GET' && (name === 'play/stream' || name === 'play/direct' || name === 'play/sub')) {
      if (!user) throw fail(401, 'Choisis un profil');
      await allowed(user, q.f, s.admin);
      if (name === 'play/stream') return await play.stream(req, res, q.f, q, cookies(req).vs);
      if (name === 'play/direct') return await play.proxy(req, res, media.filePath(q.f));
      return await play.subtitle(req, res, q.f, q.i, q.t);
    }
    for (const r of routes) {
      const m = r.method === req.method && name.match(r.re);
      if (!m) continue;
      if (r.level === 'user' && !user) throw fail(401, 'Choisis un profil');
      if (r.level === 'member' && !user && !(s && s.admin)) throw fail(401, 'Choisis un profil');
      if (r.level === 'admin' && !(s && s.admin)) throw fail(401, 'Réservé à l’administrateur');
      const body = req.method === 'GET' ? {} : await readBody(req);
      return send(res, 200, await r.fn({ req, res, s, m, q, body }));
    }
    throw fail(404, 'Adresse inconnue');
  } catch (e) {
    // Un envoi refusé avant d'avoir été lu : on avale la suite, sans couper, pour que le navigateur reçoive la raison.
    if (name === 'admin/apps/upload' && !req.complete) req.resume();
    if (!e.status || e.status >= 500) console.log(new Date().toISOString(), 'API', req.method, name, e.status || 502, e.message);
    // Une panne de la seedbox se dit en français, sans adresse ni code réseau.
    const mute = e.code === 'SEEDBOX_PAUSE' || !e.status && /ECONNREFUSED|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENOTFOUND|Délai dépassé|socket hang up/.test(e.message);
    send(res, e.status || 502, { error: mute ? 'La seedbox ne répond pas pour le moment. Réessaie un peu plus tard.'
      // L'erreur d'un outil recopie sa commande, adresses internes comprises.
      : e.cmd ? 'Ce fichier n’a pas pu être analysé.' : e.message });
  }
}

// Les fiches des titres se préparent en avance, pour que les recommandations soient prêtes.
const warm = () => media.library().then((l) => reco.fill(l.items.map((x) => x.key))).catch(() => {});
setTimeout(warm, 60000).unref();
setInterval(warm, 3600000).unref();

module.exports = { handle, avatars, defaultPrefs: () => Object.assign({}, PREFS) };
