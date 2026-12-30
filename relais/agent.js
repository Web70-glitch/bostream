// Le relais : il convertit les vidéos (ffmpeg) et s'occupe des téléchargements. Le site lui parle avec un jeton.
// Les torrents sont confiés au moteur Bostream (ENGINE_URL, voir ../engine) ou, à défaut, à un qBittorrent.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const conv = require('./conv');

const { TOKEN, QBIT_URL, QBIT_USER, QBIT_PASS } = process.env;
const SAVE = process.env.SAVE_DIR || '/srv/media/bostream';
const DEST = process.env.DEST || '';          // destination rclone où recopier (qBittorrent seulement)
const ENGINE = (process.env.ENGINE_URL || '').replace(/\/+$/, '');
const KEEP_FREE = 30e9;                         // place toujours laissée libre sur le disque
const BWLIMIT = process.env.BWLIMIT || '40M';   // copie vers la seedbox, en octets par seconde
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
if (!TOKEN || TOKEN.length < 20) { console.log('TOKEN manquant'); process.exit(1); }

/* ---------- qBittorrent ---------- */

let cookie = '';
async function qbit(route, form, again) {
  const opt = { headers: { Cookie: cookie, Referer: QBIT_URL }, signal: AbortSignal.timeout(30000) };
  if (form) { opt.method = 'POST'; opt.body = form instanceof FormData ? form : new URLSearchParams(form); }
  const r = await fetch(QBIT_URL + '/api/v2/' + route, opt);
  if ((r.status === 403 || r.status === 401) && !again) {
    const login = await fetch(QBIT_URL + '/api/v2/auth/login', { method: 'POST', headers: { Referer: QBIT_URL }, body: new URLSearchParams({ username: QBIT_USER, password: QBIT_PASS }) });
    cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    return qbit(route, form, true);
  }
  if (!r.ok) throw new Error('qBittorrent a répondu ' + r.status + ' sur ' + route);
  return r;
}
const json = async (route) => (await qbit(route)).json();

const mine = () => json('torrents/info?category=bostream');
const metas = new Map();
async function meta(hash) {
  if (!metas.has(hash)) {
    const [files, props] = [await json('torrents/files?hash=' + hash), await json('torrents/properties?hash=' + hash)];
    if (!files.length || !(props.piece_size > 0)) throw new Error('Torrent pas encore prêt');
    let offset = 0;
    metas.set(hash, { piece: props.piece_size, files: files.map((f) => { const x = { name: f.name, size: f.size, offset }; offset += f.size; return x; }) });
  }
  return metas.get(hash);
}
const states = new Map();   // hash -> { at, value }
async function pieces(hash) {
  const hit = states.get(hash);
  if (hit && Date.now() - hit.at < 700) return hit.value;
  const value = await json('torrents/pieceStates?hash=' + hash);
  states.set(hash, { at: Date.now(), value });
  return value;
}

// qBittorrent prend un fichier en priorité « maximale » dans le désordre : impossible alors de le regarder en cours de route.
// Tout reste donc en priorité normale ; pour faire passer un épisode devant, les autres épisodes pas finis attendent.
const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov|iso)$/i;
const wanted = new Map();   // hash -> numéro du fichier demandé
const setPrio = (hash, ids, priority) => ids.length ? qbit('torrents/filePrio', { hash, id: ids.join('|'), priority }) : null;
async function prefer(hash, index) {
  const m = await meta(hash), now = await json('torrents/files?hash=' + hash);
  if (!now[index]) throw new Error('Fichier inconnu');
  const pending = (i) => i !== index && VIDEO.test(m.files[i].name) && now[i].progress < 1;
  const jump = now.some((f, i) => i < index && pending(i));
  const later = jump ? now.map((f, i) => i).filter(pending) : [];
  await setPrio(hash, now.map((f, i) => i).filter((i) => !later.includes(i)), 1);
  await setPrio(hash, later, 0);
  wanted.set(hash, index);
}
// L'épisode demandé est arrivé (ou le relais a redémarré) : le reste reprend.
async function restore() {
  for (const t of await mine()) {
    let now;
    try { now = await json('torrents/files?hash=' + t.hash); } catch (e) { continue; }
    const w = wanted.get(t.hash), over = w === undefined || !now[w] || now[w].progress === 1;
    await setPrio(t.hash, now.map((f, i) => i).filter((i) => now[i].priority > 1 || (now[i].priority === 0 && over)), 1);
  }
}

// Dans l'ordre, une source lente peut garder les premiers morceaux pendant une minute et bloquer la lecture.
// Dès que le début n'avance plus, on coupe les sources qui traînent : leurs morceaux sont redemandés à d'autres.
const front = new Map();   // hash -> { at, file, piece }
let banned = true;           // au démarrage aussi on repart sans personne d’écarté
const bans = new Map();     // hash -> { n: sources écartées, seen: sources vues }
async function nudge() {
  try {
    await restore();
    const active = await json('torrents/info?category=bostream&filter=downloading');
    for (const t of active) {
      if (!t.seq_dl || !t.size) continue;
      const m = await meta(t.hash), now = await json('torrents/files?hash=' + t.hash), st = await pieces(t.hash);
      // Le fichier demandé, sinon la première vidéo pas finie : c'est son début qui doit avancer.
      let i = wanted.has(t.hash) && now[wanted.get(t.hash)] && now[wanted.get(t.hash)].progress < 1 ? wanted.get(t.hash) : -1;
      if (i < 0) i = m.files.findIndex((f, k) => now[k].progress < 1 && VIDEO.test(f.name));
      if (i < 0) continue;
      const f = m.files[i], end = Math.floor((f.offset + f.size - 1) / m.piece);
      let p = Math.floor(f.offset / m.piece);
      while (p <= end && st[p] === 2) p++;
      const was = front.get(t.hash);
      if (!was || was.file !== i || p > was.piece) { front.set(t.hash, { at: Date.now(), file: i, piece: p }); continue; }
      if (Date.now() - was.at < 8000) continue;
      front.set(t.hash, { at: Date.now(), file: i, piece: p });
      const peers = Object.entries((await json('sync/torrentPeers?hash=' + t.hash + '&rid=0')).peers || {})
        .filter(([, x]) => String(x.flags).split(' ').includes('D'));
      // Avec très peu de sources, chacune compte. Et jamais plus de la moitié de celles qu'on a vues.
      if (peers.length < 4 || t.dlspeed < 1e5) continue;
      const speeds = peers.map(([, x]) => x.dl_speed).sort((x, y) => x - y);
      const limit = Math.max(8000, speeds[Math.floor(speeds.length / 2)] * 0.3);
      const tally = bans.get(t.hash) || { n: 0, seen: 0 };
      tally.seen = Math.max(tally.seen, peers.length + tally.n);
      const room = Math.floor(tally.seen / 2) - tally.n;
      const slow = peers.filter(([, x]) => x.dl_speed < limit).sort((x, y) => x[1].dl_speed - y[1].dl_speed)
        .map(([k]) => k).slice(0, Math.max(0, Math.min(4, Math.floor(peers.length / 3), room)));
      if (slow.length) {
        await qbit('transfer/banPeers', { peers: slow.join('|') });
        bans.set(t.hash, { n: tally.n + slow.length, seen: tally.seen });
        banned = true;
      }
    }
    // La mise à l'écart ne vaut que le temps du téléchargement.
    if (banned && !active.length) { banned = false; bans.clear(); await qbit('app/setPreferences', { json: JSON.stringify({ banned_IPs: '' }) }); }
  } catch (e) { console.log('Ordre :', e.message); }
  setTimeout(nudge, 2000);
}

/* ---------- Copie vers la seedbox ---------- */

const COPIED = path.join(__dirname, 'state', 'copied.json');
let copied = {};
try { copied = JSON.parse(fs.readFileSync(COPIED, 'utf8')); } catch (e) { /* rien encore */ }
const saveCopied = () => fs.writeFileSync(COPIED, JSON.stringify(copied));
let copying = null;   // { hash, percent }

const rclone = (args, onLine) => new Promise((ok, ko) => {
  const child = spawn('rclone', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  const read = (d) => { tail = (tail + d).slice(-1500); if (onLine) onLine(String(d)); };
  child.stdout.on('data', read);
  child.stderr.on('data', read);
  child.on('error', ko);
  child.on('close', (code) => code ? ko(new Error(tail.trim().split('\n').pop())) : ok());
});

async function copy(t) {
  if (!DEST) return;
  const m = await meta(t.hash);
  copying = { hash: t.hash, percent: 0 };
  let done = 0;
  const total = m.files.reduce((a, f) => a + f.size, 0) || 1;
  for (const f of m.files) {
    // rclone écrit sous un nom provisoire, vérifie la taille, puis renomme.
    await rclone(['copyto', path.join(SAVE, f.name), DEST + '/' + f.name, '--bwlimit', BWLIMIT, '--stats', '5s', '--stats-one-line', '-v'], (line) => {
      const p = line.match(/(\d+)%/);
      if (p) copying.percent = Math.floor((done + f.size * p[1] / 100) / total * 100);
    });
    done += f.size;
  }
  copied[t.hash] = Date.now();
  saveCopied();
}

async function loop() {
  try {
    let t = null;
    for (const x of await mine()) {
      if (x.progress !== 1 || copied[x.hash]) continue;
      if ((await json('torrents/files?hash=' + x.hash)).every((f) => f.progress === 1)) { t = x; break; }
    }
    if (t) { console.log('Copie :', t.name); await copy(t); console.log('Copié :', t.name); }
  } catch (e) { console.log('Copie :', e.message); await sleep(60000); }
  copying = null;
  setTimeout(loop, 10000);
}

/* ---------- Service ---------- */

async function free() {
  const s = await fs.promises.statfs(path.dirname(SAVE));
  return s.bavail * s.bsize;
}

async function list() {
  const out = [];
  for (const t of await mine()) {
    let files = [];
    try {
      const m = await meta(t.hash);
      const now = await json('torrents/files?hash=' + t.hash);
      const st = now.every((x) => x.progress === 1) ? null : await pieces(t.hash);
      files = m.files.map((f, i) => {
        // Octets lisibles d'une traite depuis le début du fichier.
        let have = f.size;
        if (st) {
          let p = Math.floor(f.offset / m.piece);
          while (p < st.length && st[p] === 2 && p * m.piece < f.offset + f.size) p++;
          have = Math.max(0, Math.min(f.size, p * m.piece - f.offset));
        }
        return { index: i, path: f.name, size: f.size, progress: now[i].progress, have, priority: now[i].priority };
      });
    } catch (e) { /* métadonnées pas encore là */ }
    out.push({ hash: t.hash.toUpperCase(), name: t.name, size: t.size, progress: t.progress, down: t.dlspeed, up: t.upspeed, state: t.state,
      copied: !!copied[t.hash], copying: copying && copying.hash === t.hash ? copying.percent : null, files });
  }
  return out;
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 20e6) throw new Error('Trop gros'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
}

async function add({ torrent, magnet, size }) {
  if (await free() - (size || 0) < KEEP_FREE) throw new Error('Plus assez de place sur le disque');
  const form = new FormData();
  if (torrent) form.append('torrents', new Blob([Buffer.from(torrent, 'base64')]), 'bostream.torrent');
  else form.append('urls', magnet);
  Object.entries({ savepath: SAVE, category: 'bostream', sequentialDownload: 'true', firstLastPiecePrio: 'true', autoTMM: 'false', contentLayout: 'Original' })
    .forEach(([k, v]) => form.append(k, v));
  const answer = await (await qbit('torrents/add', form)).text();
  if (/^Fails|"failure_count":\s*[1-9]/.test(answer)) throw new Error('qBittorrent a refusé le torrent');
}

// Sert un fichier avec les plages d'octets, en attendant les morceaux qui manquent : jamais de zéros ni de fin anticipée.
async function serve(req, res, hash, index) {
  const m = await meta(hash);
  const f = m.files[index];
  if (!f) return res.writeHead(404).end();
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = f.size - 1;
  if (range && range[1]) { start = +range[1]; if (range[2]) end = Math.min(end, +range[2]); } else if (range && range[2]) start = Math.max(0, f.size - +range[2]);
  if (start > end) return res.writeHead(416, { 'Content-Range': 'bytes */' + f.size }).end();
  const head = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 };
  if (range) head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + f.size;
  res.writeHead(range ? 206 : 200, head);
  let gone = false, fd = null;
  res.on('close', () => { gone = true; });
  const buf = Buffer.alloc(1 << 20);
  let whole = false, checked = 0;
  try {
    for (let pos = start; pos <= end && !gone;) {
      const want = Math.min(buf.length, end - pos + 1);
      if (!whole && Date.now() - checked > 15000) { checked = Date.now(); whole = (await json('torrents/files?hash=' + hash))[index].progress === 1; }
      if (!whole) {
        const st = await pieces(hash);
        let ready = true;
        for (let p = Math.floor((f.offset + pos) / m.piece); p <= Math.floor((f.offset + pos + want - 1) / m.piece); p++) if (st[p] !== 2) { ready = false; break; }
        if (!ready) { await sleep(800); continue; }
      }
      // Le descripteur reste ouvert : la lecture continue même si la copie locale est supprimée entre-temps.
      if (!fd) fd = await fs.promises.open(path.join(SAVE, f.name), 'r');
      const { bytesRead } = await fd.read(buf, 0, want, pos);
      if (!bytesRead) { await sleep(800); continue; }
      pos += bytesRead;
      if (!res.write(Buffer.from(buf.subarray(0, bytesRead)))) await new Promise((ok) => { const go = () => { res.off('drain', go); res.off('close', go); ok(); }; res.on('drain', go); res.on('close', go); });
    }
    res.end();
  } catch (e) { res.destroy(); }
  if (fd) await fd.close().catch(() => {});
}


/* ---------- ffmpeg : c'est ce serveur qui calcule (vidéo, télé, sous-titres, vignettes), pas celui du site ---------- */

const ORIGIN = process.env.BOSTREAM_ORIGIN || '';   // adresse du site, ex. http://bostream:4173 (fichiers hors du relais)
const MAX_HEAVY = 3;                               // vraies conversions d'image à la fois
const MAX_ALL = 14;                                // tout compris (recopie, sous-titres, vignettes)
let heavy = 0, total = 0;
const BAD = new Set(['-i', '-headers', '-protocol_whitelist', '-y', '-n', '-report', '-vstats_file', '-passlogfile', '-filter_complex_script', '-dump_attachment', '-user_agent', '-referer']);

// Une chaîne de télé vient d'Internet : jamais une adresse de la maison.
function isPrivate(h) {
  if (/^(localhost|.*\.(local|lan|internal))$/i.test(h) || h.startsWith('[')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return !h.includes('.');
  const x = +m[1], y = +m[2];
  return x === 0 || x === 10 || x === 127 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y < 32) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y < 128);
}
const webUrl = (u) => {
  let x;
  try { x = new URL(String(u)); } catch (e) { throw new Error('Source refusée'); }
  if (!/^https?:$/.test(x.protocol) || isPrivate(x.hostname)) throw new Error('Source refusée');
  return x.href;
};
const line = (v) => String(v).replace(/[\r\n]/g, '').slice(0, 300);

function inputArgs(i) {
  if (i.kind === 'tv') {
    const urls = Array.isArray(i.urls) ? i.urls.slice(0, 2) : [];
    if (!urls.length) throw new Error('Source refusée');
    return urls.flatMap((u) => ['-protocol_whitelist', 'http,https,tcp,tls,crypto', '-rw_timeout', '25000000']
      .concat(i.agent ? ['-user_agent', line(i.agent)] : [], i.referer ? ['-referer', line(i.referer)] : [], ['-i', webUrl(u)]));
  }
  const plain = ['-protocol_whitelist', 'http,tcp'];
  if (i.kind === 'nas') {
    return plain.concat(['-headers', 'Authorization: Bearer ' + TOKEN + '\r\n', '-i', 'http://127.0.0.1:4300/file/' + hashOf(i.hash) + '/' + (parseInt(i.index, 10) || 0)]);
  }
  if (i.kind === 'url' && ORIGIN && new RegExp('^' + ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/relay/[a-f0-9]{32}$').test(String(i.url))) return plain.concat(['-i', i.url]);
  throw new Error('Source refusée');
}

function ffmpegArgs(b) {
  const pre = Array.isArray(b.pre) ? b.pre : [], post = Array.isArray(b.post) ? b.post : [];
  const all = pre.concat(post);
  if (all.length > 120 || !all.every((a) => typeof a === 'string' && a.length < 600)) throw new Error('Arguments refusés');
  // Ni chemin, ni fichier, ni filtre qui lirait autre chose que la source demandée.
  if (all.some((a) => BAD.has(a) || /[\/\\]/.test(a) || /(movie|amovie|subtitles|sendcmd|drawtext|lavfi)\b/i.test(a))) throw new Error('Arguments refusés');
  if (post[post.length - 1] !== 'pipe:1') throw new Error('Arguments refusés');
  return ['-hide_banner', '-loglevel', 'error', '-nostdin'].concat(pre, inputArgs(b.input || {}), post);
}

async function transcode(req, res, b) {
  const args = ffmpegArgs(b);
  const big = args.includes('libx264');
  const refuse = (code, error) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }));
  if (total >= MAX_ALL || (big && heavy >= MAX_HEAVY)) return refuse(503, 'Trop de conversions en même temps : réessaie dans un instant');
  total++; if (big) heavy++;
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '', done = false, started = false;
  const end = () => { if (!done) { done = true; total--; if (big) heavy--; } };
  // Une chaîne muette est abandonnée pour essayer la suivante.
  const patience = b.patience ? setTimeout(() => { if (!started) child.kill('SIGKILL'); }, Math.min(60000, +b.patience || 30000)) : null;
  child.stderr.on('data', (x) => { err = (err + x).slice(-800); });
  // On ne répond « oui » qu'au premier octet : le site sait alors que la source marche.
  child.stdout.once('data', (d) => {
    started = true;
    clearTimeout(patience);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.write(d);
    child.stdout.pipe(res);
  });
  res.on('close', () => child.kill('SIGKILL'));
  child.on('error', (e) => { clearTimeout(patience); end(); console.log('ffmpeg :', e.message); res.destroy(); });
  child.on('close', (code) => {
    clearTimeout(patience);
    end();
    const last = err.trim().split('\n').pop() || '';
    if (code && last) console.log('ffmpeg :', last.slice(0, 200));
    if (!started && !res.destroyed) refuse(502, 'La source n’a rien donné');
  });
}

const hashOf = (h) => { if (!/^[a-f0-9]{40}$/i.test(h || '')) throw new Error('Torrent inconnu'); return h.toLowerCase(); };
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Les torrents vivent dans le moteur : la demande lui est passée telle quelle, avec le même jeton.
async function forward(req, res, route) {
  const headers = { Authorization: 'Bearer ' + TOKEN };
  if (req.headers.range) headers.Range = req.headers.range;
  let data;
  if (req.method === 'POST') { data = JSON.stringify(await body(req)); headers['Content-Type'] = 'application/json'; }
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  const r = await fetch(ENGINE + route, { method: req.method, headers, body: data, signal: stop.signal });
  const out = {};
  ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach((k) => { if (r.headers.get(k)) out[k] = r.headers.get(k); });
  res.writeHead(r.status, out);
  if (!r.body) return res.end();
  require('stream').pipeline(require('stream').Readable.fromWeb(r.body), res, () => {});
}

http.createServer(async (req, res) => {
  const send = (code, data) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  try {
    if (!same(String(req.headers.authorization || ''), 'Bearer ' + TOKEN)) return send(401, { error: 'Jeton refusé' });
    const u = new URL(req.url, 'http://x');
    const file = /^\/file\/(\w{40})\/(\d+)$/.exec(u.pathname);
    if (ENGINE && (file || ['/list', '/add', '/prefer', '/delete'].includes(u.pathname))) return await forward(req, res, u.pathname);
    if (file) return await serve(req, res, hashOf(file[1]), +file[2]);
    if (u.pathname === '/list') return send(200, { free: await free(), keep: KEEP_FREE, torrents: await list() });
    // Morceaux HLS et fichiers préparés pour le hors ligne.
    const seg = /^\/hls\/([a-f0-9]{24})\/(index\.m3u8|s\d{5}\.ts)$/.exec(u.pathname);
    if (seg) return conv.serve(res, seg[1], seg[2]) || send(404, { error: 'Morceau inconnu' });
    const dl = /^\/dl\/(status|file)\/([a-f0-9]{24})$/.exec(u.pathname);
    if (dl && dl[1] === 'file') return conv.file(req, res, dl[2]) || send(404, { error: 'Fichier inconnu' });
    if (dl) { const s = conv.status(dl[2]); return s ? send(200, s) : send(404, { error: 'Préparation inconnue' }); }
    if (req.method !== 'POST') return send(404, { error: 'Inconnu' });
    const b = await body(req);
    if (u.pathname === '/ffmpeg') return await transcode(req, res, b);
    if (u.pathname === '/hls/start') return send(200, await conv.start(b, inputArgs(b.input || {})));
    if (u.pathname === '/hls/stop') { conv.stop(b.id); return send(200, { ok: true }); }
    if (u.pathname === '/dl/prepare') return send(200, conv.prepare(b, inputArgs(b.input || {})));
    if (u.pathname === '/dl/done') { conv.done(b.job); return send(200, { ok: true }); }
    if (u.pathname === '/add') await add(b);
    else if (u.pathname === '/prefer') await prefer(hashOf(b.hash), +b.index);
    else if (u.pathname === '/delete') {
      const h = hashOf(b.hash);
      if (!(await mine()).some((t) => t.hash === h)) return send(404, { error: 'Torrent inconnu' });
      await qbit('torrents/delete', { hashes: h, deleteFiles: 'true' });
      delete copied[h]; metas.delete(h); states.delete(h); saveCopied();
    } else return send(404, { error: 'Inconnu' });
    send(200, { ok: true });
  } catch (e) {
    console.log(req.method, req.url.split('?')[0], e.message);
    if (!res.headersSent) send(e.code === 503 ? 503 : 502, { error: e.message }); else res.destroy();
  }
}).listen(4300, () => { console.log('Relais prêt' + (ENGINE ? ' (torrents : moteur Bostream)' : ' (torrents : qBittorrent)')); if (!ENGINE) { loop(); nudge(); } });
