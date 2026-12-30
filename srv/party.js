// Regarder ensemble : un salon à code. Le serveur tient l'état (lecture, position, qui on attend) et le diffuse en direct (SSE).
// Un membre est un appareil (son « cid »), pas un profil : le même profil sur deux écrans fait deux membres.
// Position attendue : state.waiting.length || !state.playing ? state.t : state.t + max(0, maintenant - state.at) / 1000.
'use strict';

const crypto = require('crypto');

const ROOMS = new Map();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Durées en millisecondes.
const GRACE = 5000;        // une coupure plus courte passe inaperçue
const HOLD = 30000;        // on n'attend pas quelqu'un qui charge plus longtemps que ça
const SYNC = 10000;        // rappel de l'état, pour rattraper les dérives
const BEAT = 20000;
const LEAD = 4000;         // compte à rebours avant la séance
const IDLE = 6 * 36e5;
const MAX = 12;
const EMOJIS = ['❤️', '😂', '😮', '😢', '👏', '🔥'];

const code = () => Array.from(crypto.randomBytes(5), (b) => LETTERS[b % LETTERS.length]).join('');
const fail = (status, message) => Object.assign(new Error(message), { status });
// Un code fait 5 caractères : on coupe court à qui en essaie au hasard (8 erreurs en 10 minutes).
const misses = new Map();

function room(c, who) {
  const m = who && misses.get(who);
  if (m && m.n >= 8 && Date.now() - m.at < 600000) throw fail(429, 'Trop de codes essayés : réessaie dans quelques minutes');
  const r = ROOMS.get(String(c || '').toUpperCase());
  if (!r) {
    if (who) { const x = m && Date.now() - m.at < 600000 ? m : { n: 0, at: Date.now() }; x.n++; misses.set(who, x); if (misses.size > 2000) misses.delete(misses.keys().next().value); }
    throw fail(404, 'Ce salon n’existe pas ou a fermé');
  }
  return r;
}

const cidOf = (v) => {
  const c = String(v || '');
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(c)) throw fail(400, 'Identifiant d’appareil invalide');
  return c;
};
const pathOf = (v) => {
  const p = String(v || '');
  if (p.length > 300 || !/^\/lecture\/[^?#\s]+$/.test(p)) throw fail(400, 'Adresse de lecture invalide');
  return p;
};
const fileOf = (v) => (typeof v === 'string' && /^[\w-]{1,600}$/.test(v) ? v : '');

const members = (r) => Array.from(r.members.values(), (m) => ({
  cid: m.cid, id: m.id, name: m.name, avatar: m.avatar, host: m.cid === r.host, ready: m.ready, buffering: m.buffering
}));
// Un profil enfant ne reçoit pas le chat, pas seulement « ne l'affiche pas ».
const snapshot = (r, kid) => ({
  code: r.code, path: r.path, file: r.file, item: r.item, phase: r.phase, state: r.state,
  members: members(r), chat: kid ? [] : r.chat, hostOnly: r.hostOnly, startAt: r.startAt, now: Date.now()
});

function push(r, type, data, except) {
  const line = 'event: ' + type + '\ndata: ' + JSON.stringify(Object.assign({ now: Date.now() }, data)) + '\n\n';
  r.members.forEach((m) => {
    if (m === except || !m.res || (m.kid && (type === 'chat' || type === 'reaction'))) return;
    // Un écran qui ne lit plus rien ne doit pas faire gonfler la mémoire : on coupe, « close » fait le ménage.
    if (m.res.writableLength > 1e6) return m.res.destroy();
    try { m.res.write(line); } catch (e) { /* connexion fermée : le nettoyage la retire */ }
  });
}

const position = (r, now) => (r.state.waiting.length || !r.state.playing ? r.state.t : r.state.t + Math.max(0, now - r.state.at) / 1000);
function change(r, patch) {
  Object.assign(r.state, patch);
  r.state.seq++;
  r.touched = Date.now();
}

// Après tout changement de « qui retient la séance » : on fige ou on repart, et on le dit.
// Le cid est laissé vide : cet état vient du serveur, personne ne doit l'ignorer comme son propre écho.
function settle(r, who) {
  const waiting = [...new Set(Array.from(r.members.values()).filter((m) => m.hold).map((m) => m.name))];
  const before = r.state.waiting;
  if (waiting.join('\n') === before.join('\n')) return;
  const now = Date.now();
  const patch = { waiting, by: who.name, cid: '' };
  if (!before.length) Object.assign(patch, { t: position(r, now), at: now });
  // Repartir ne doit pas raccourcir un compte à rebours encore en cours.
  else if (!waiting.length) patch.at = Math.max(now, r.startAt);
  change(r, patch);
  push(r, 'state', { state: r.state });
}

const release = (r) => r.members.forEach((m) => { m.hold = false; m.skipped = false; });

function drop(r, m) {
  if (r.members.get(m.cid) !== m) return;
  clearTimeout(m.leaveTimer);
  clearTimeout(m.holdTimer);
  r.members.delete(m.cid);
  const res = m.res;
  m.res = null;
  if (res) res.end();
  // L'hôte s'en va : le plus ancien prend la suite.
  if (r.host === m.cid) r.host = r.members.keys().next().value || '';
  r.touched = Date.now();
  push(r, 'members', { members: members(r), left: m.name });
  settle(r, m);
}

function close(r) {
  push(r, 'closed', {});
  r.members.forEach((m) => { clearTimeout(m.leaveTimer); clearTimeout(m.holdTimer); const res = m.res; m.res = null; if (res) res.end(); });
  r.members.clear();
  ROOMS.delete(r.code);
}

// body : { path, file?, item? (déjà vérifié par api.js), lobby? }
function create(profile, body) {
  const path = pathOf(body.path);
  // Quelques salons par profil au plus : on ferme les anciens du même créateur.
  ROOMS.forEach((r) => { if (r.owner === profile.id) close(r); });
  if (ROOMS.size >= 500) throw fail(503, 'Trop de salons ouverts pour le moment');
  let c = code();
  while (ROOMS.has(c)) c = code();
  const r = {
    code: c, owner: profile.id, host: '', hosted: false, path, pathAt: 0, file: fileOf(body.file), item: body.item || null,
    phase: body.lobby ? 'lobby' : 'live', startAt: 0, hostOnly: false, chat: [], members: new Map(), touched: Date.now(),
    state: { playing: false, t: 0, at: Date.now(), by: profile.name, cid: '', seq: 0, waiting: [] }
  };
  ROOMS.set(c, r);
  return { code: c, path };
}

const info = (c, who, kid) => snapshot(room(c, who), kid);
// Ce qui joue dans un salon (rien s’il n’existe pas) : sert à fermer la porte aux profils qui n’y ont pas droit.
const roomShows = (c) => ROOMS.get(String(c || '').toUpperCase());

function events(req, res, c, user, cid) {
  const r = room(c, user.id);
  const id = cidOf(cid);
  let m = r.members.get(id);
  if (m && m.id !== user.id) throw fail(403, 'Cet appareil est déjà utilisé par un autre profil');
  if (!m && r.members.size >= MAX) throw fail(400, 'Le salon est plein');
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const fresh = !m;
  if (fresh) {
    m = { cid: id, id: user.id, name: user.name, avatar: user.avatar || '', ready: false, buffering: false, hold: false, skipped: false, res: null, said: [], reacted: [], acted: [] };
    r.members.set(id, m);
  } else {
    // Le même appareil revient : il reprend sa place, sans « est parti » ni « a rejoint ».
    clearTimeout(m.leaveTimer);
    const old = m.res;
    m.res = null;
    if (old) old.end();
    m.name = user.name;
    m.avatar = user.avatar || '';
  }
  m.res = res;
  m.kid = !!user.kid;
  // L'hôte est la première connexion du créateur ; en son absence, le plus ancien tient la place.
  if (!r.hosted && m.id === r.owner) { r.host = m.cid; r.hosted = true; }
  if (!r.members.has(r.host)) r.host = r.members.keys().next().value;
  r.touched = Date.now();
  res.write('retry: 2000\n\n');
  res.write('event: hello\ndata: ' + JSON.stringify(Object.assign(snapshot(r, m.kid), { cid: id })) + '\n\n');
  // Le nouveau venu a déjà tout dans « hello » : l'annonce ne part qu'aux autres.
  push(r, 'members', fresh ? { members: members(r), joined: m.name } : { members: members(r) }, m);
  const beat = setInterval(() => { try { res.write(': battement\n\n'); } catch (e) { /* fermée */ } }, BEAT);
  res.on('close', () => {
    clearInterval(beat);
    if (m.res !== res) return;       // remplacée entre-temps
    m.res = null;
    clearTimeout(m.holdTimer);
    if (m.buffering) { m.buffering = false; m.hold = false; push(r, 'members', { members: members(r) }); settle(r, m); }
    m.leaveTimer = setTimeout(() => drop(r, m), GRACE);
  });
}

const kidsOut = (r, by) => Array.from(r.members.values()).filter((x) => x.kid && x !== by).forEach((x) => drop(r, x));

/* ---------- Actions d'un membre ---------- */

const hostOnly = (r, m, what) => { if (m.cid !== r.host) throw fail(403, what); };
function rate(list, max, ms) {
  const now = Date.now();
  while (list.length && now - list[0] > ms) list.shift();
  if (list.length >= max) throw fail(429, 'Doucement : attends quelques secondes');
  list.push(now);
}

const actions = {
  state(r, m, body) {
    if (r.hostOnly) hostOnly(r, m, 'Seul l’hôte contrôle la lecture');
    if (r.phase === 'lobby') return { ignored: true };
    const t = Number(body.t);
    if (!Number.isFinite(t) || t < 0 || t > 86400) throw fail(400, 'Position invalide');
    rate(m.acted, 30, 10000);
    const playing = !!body.playing;
    // Relancer pendant qu'on attend quelqu'un : on repart sans lui, il ne bloquera plus tant qu'il n'a pas rattrapé.
    // Un saut, lui, ne fait pas oublier qui charge encore : on l'attend au nouvel endroit.
    const without = playing && r.state.waiting.length > 0 && Math.abs(t - r.state.t) < 1.5;
    r.members.forEach((x) => {
      if (without && x.hold) x.skipped = true;
      x.hold = playing && x.buffering && !x.skipped;
    });
    r.startAt = 0;                   // quelqu'un prend la main : le compte à rebours ne tient plus
    const waiting = [...new Set(Array.from(r.members.values()).filter((x) => x.hold).map((x) => x.name))];
    change(r, { playing, t, at: Date.now(), by: m.name, cid: m.cid, waiting });
    push(r, 'state', { state: r.state });
    return { seq: r.state.seq };
  },

  buffer(r, m, body) {
    const on = !!body.buffering;
    clearTimeout(m.holdTimer);
    if (on) {
      m.holdTimer = setTimeout(() => {
        m.buffering = false; m.hold = false; m.skipped = true;
        push(r, 'members', { members: members(r) });
        settle(r, m);
      }, HOLD);
    } else m.skipped = false;
    const was = m.buffering;
    m.buffering = on;
    m.hold = on && !m.skipped && r.phase === 'live' && r.state.playing;
    if (was !== on) push(r, 'members', { members: members(r) });
    settle(r, m);
  },

  ready(r, m, body) {
    m.ready = !!body.ready;
    push(r, 'members', { members: members(r) });
  },

  start(r, m) {
    hostOnly(r, m, 'Seul l’hôte lance la séance');
    if (r.phase === 'live') return { startAt: r.startAt };
    r.phase = 'live';
    r.startAt = Date.now() + LEAD;
    release(r);
    change(r, { playing: true, at: r.startAt, by: m.name, cid: '', waiting: [] });
    push(r, 'phase', { phase: r.phase, startAt: r.startAt, state: r.state });
    return { startAt: r.startAt };
  },

  say(r, m, body, user) {
    if (user.kid) throw fail(403, 'Le chat n’est pas disponible sur un profil enfant');
    const text = String(body.text || '').trim().slice(0, 200);
    if (!text) return;
    rate(m.said, 6, 8000);
    const msg = { from: m.name, cid: m.cid, avatar: m.avatar, text, at: Date.now() };
    r.chat.push(msg);
    if (r.chat.length > 50) r.chat.shift();
    push(r, 'chat', { msg });
  },

  react(r, m, body, user) {
    if (user.kid) throw fail(403, 'Les réactions ne sont pas disponibles sur un profil enfant');
    const emoji = String(body.emoji || '');
    if (!EMOJIS.includes(emoji)) throw fail(400, 'Réaction inconnue');
    rate(m.reacted, 10, 5000);
    push(r, 'reaction', { from: m.name, cid: m.cid, emoji });
  },

  // Épisode suivant (ou autre version) : tout le monde suit.
  path(r, m, body) {
    if (r.hostOnly) hostOnly(r, m, 'Seul l’hôte change d’épisode');
    const path = pathOf(body.path), file = fileOf(body.file), now = Date.now();
    if (path === r.path) {
      // Deux appareils qui passent ensemble à la suite envoient la même chose : la seconde demande ne fait rien.
      if (!file || file === r.file || now - r.pathAt < 15000) return { same: true };
      r.file = file;
      r.pathAt = now;
      if (!body.kidOk) kidsOut(r, m);
      release(r);
      change(r, { t: position(r, now), at: Math.max(now, r.startAt), by: m.name, cid: m.cid, waiting: [] });
    } else {
      r.path = path;
      r.file = file;
      // Un titre qui n'est pas pour les enfants : ils sortent avant d'en recevoir l'annonce (le serveur les refusera au retour).
      if (!body.kidOk) kidsOut(r, m);
      r.item = body.item || null;
      r.pathAt = now;
      r.startAt = 0;
      release(r);
      change(r, { playing: r.phase === 'live', t: 0, at: now, by: m.name, cid: m.cid, waiting: [] });
    }
    push(r, 'path', { path: r.path, file: r.file, item: r.item, state: r.state });
  },

  settings(r, m, body) {
    hostOnly(r, m, 'Seul l’hôte change les réglages du salon');
    r.hostOnly = !!body.hostOnly;
    push(r, 'settings', { hostOnly: r.hostOnly });
  },

  leave(r, m) { drop(r, m); }
};

function action(c, name, user, body) {
  const r = room(c, user.id);
  const m = r.members.get(cidOf(body.cid));
  // Les cid circulent dans la liste des membres : on n'agit que pour le sien.
  if (!m || m.id !== user.id) throw fail(403, 'Rejoins d’abord le salon');
  r.touched = Date.now();
  return Object.assign({ ok: true }, actions[name](r, m, body, user));
}

setInterval(() => ROOMS.forEach((r) => { if (r.members.size) push(r, 'sync', { state: r.state }); }), SYNC).unref();
setInterval(() => ROOMS.forEach((r) => { if (!r.members.size && Date.now() - r.touched > IDLE) ROOMS.delete(r.code); }), 600000).unref();

module.exports = { create, info, events, action, roomShows };
