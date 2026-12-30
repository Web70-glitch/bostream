// Lecture : ffprobe décrit le fichier ; ffmpeg, sur le relais, le ré-emballe ou le convertit pour le navigateur.
'use strict';

const crypto = require('crypto');
const dns = require('dns').promises;
const { EventEmitter } = require('events');
const { execFile } = require('child_process');
const store = require('./store');
const seedbox = require('./seedbox');
const media = require('./media');
const nas = require('./nas');
const remote = require('./remote');

const FFPROBE = process.env.FFPROBE || 'ffprobe';
const TEXT_SUBS = ['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'];

const relays = new Map();  // jeton -> chemin : adresse locale que ffmpeg sait lire
let port = 0;
const setPort = (p) => { port = p; };

function relayUrl(p) {
  let token = [...relays].find((x) => x[1] === p);
  token = token ? token[0] : crypto.randomBytes(16).toString('hex');
  relays.set(token, p);
  if (relays.size > 200) relays.delete(relays.keys().next().value);
  return 'http://127.0.0.1:' + port + '/relay/' + token;
}

// Adresse que le relais (qui fait la conversion) sait appeler pour lire un fichier de la seedbox.
const LAN = (process.env.BOSTREAM_LAN_URL || '').replace(/\/+$/, '');
function lanUrl(p) {
  if (!LAN) throw new Error('BOSTREAM_LAN_URL manque : le serveur ne sait pas se donner au relais');
  return LAN + relayUrl(p).replace('http://127.0.0.1:' + port, '');
}

// Transmet le fichier distant (avec les plages d'octets) en y ajoutant l'authentification.
async function proxy(req, res, p) {
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  const r = await seedbox.openFile(p, { headers, timeout: 60000 });
  // Une vidéo en pause ne doit pas faire couper la connexion au bout d'une minute.
  // Le navigateur a pu partir pendant l'attente : on ne garde pas la connexion ouverte.
  if (res.destroyed) { r.req.destroy(); return; }
  r.req.setTimeout(0);
  if (r.req.socket) r.req.socket.setTimeout(0);
  const h = {};
  ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach((k) => { if (r.res.headers[k]) h[k] = r.res.headers[k]; });
  res.writeHead(r.res.statusCode, h);
  r.res.on('error', () => res.destroy());
  res.on('close', () => r.req.destroy());
  r.res.pipe(res);
}

function relay(req, res, token) {
  const from = String(req.socket.remoteAddress).replace(/^::ffff:/, '');
  const serve = (ok) => {
    if (!ok || !relays.has(token)) { res.writeHead(403).end(); return Promise.resolve(); }
    return proxy(req, res, relays.get(token));
  };
  if (/^(::1|127\.0\.0\.1)$/.test(from)) return serve(true);
  // Le relais (qui convertit les vidéos) lit lui aussi les fichiers de la seedbox par ici.
  let name = '';
  try { name = new URL(nas.target().url).hostname; } catch (e) { return serve(false); }
  return dns.lookup(name, { all: true }).then((list) => list.some((x) => x.address === from), () => false).then(serve);
}

// Si la liaison avec la seedbox tombe, ffmpeg la reprend au lieu de s'arrêter.
const RETRY = ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '8'];
// Un fichier de la seedbox peut mentir sur sa nature (une liste DASH nommée .mkv ferait appeler des adresses
// du réseau de la maison) : ffmpeg n'ouvre que de vrais conteneurs vidéo.
const SAFE = ['-format_whitelist', 'matroska,webm,mov,mp4,avi,mpegts'];

// Quatre analyses à la fois au plus ; les suivantes attendent leur tour, quarante au plus.
let busy = 0;
const queue = [];
const run = (bin, args, timeout) => new Promise((ok, ko) => {
  const go = () => {
    busy++;
    execFile(bin, args, { timeout: timeout || 90000, maxBuffer: 20e6, windowsHide: true }, (err, out) => {
      busy--;
      if (queue.length) queue.shift()();
      if (err) ko(err); else ok(out);
    });
  };
  if (busy < 4) go();
  else if (queue.length < 40) queue.push(go);
  else ko(Object.assign(new Error('Trop d’analyses en attente, réessaie dans un instant'), { status: 503 }));
});
// Lectures ouvertes : au-delà de dix, la plus ancienne s'arrête (un écran en prend deux, image et sous-titres).
const open = new Set();
function keep(child) {
  open.add(child);
  child.on('close', () => open.delete(child));
  child.on('error', () => open.delete(child));
  if (open.size > 10) { const oldest = open.values().next().value; open.delete(oldest); oldest.kill('SIGKILL'); }
  return child;
}

const probes = new Map();
function probe(p) {
  if (!probes.has(p)) {
    probes.set(p, run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-show_chapters', ...SAFE, relayUrl(p)])
      .then((out) => JSON.parse(out)));
    probes.get(p).catch(() => probes.delete(p));
  }
  return probes.get(p);
}

// Sans la puce vidéo (lecteur de l'appli), une source 4K coûte trop cher à convertir au-delà de 720p.
const ceiling = (v) => Math.min(store.db.settings.transcodeMax, v && v.width > 2000 ? 720 : 1080);
const maxHeight = () => store.db.settings.transcodeMax;

// Les chapitres du fichier disent où sont l'intro, le récap et le générique de fin, quand le fichier en a.
const KINDS = [
  ['recap', /(recap|récap|previously|précédemment|resume of|summary|résumé)/i],
  ['intro', /^(op|opening|intro|introduction|title.?sequence|générique( de début)?|opening credits|theme)\b/i],
  ['credits', /^(ed|ending|outro|end credits|credits?|générique( de fin)?|closing)\b/i]
];
function skips(d) {
  const total = +d.format.duration || 0;
  return (d.chapters || []).map((c) => {
    const title = String((c.tags && (c.tags.title || c.tags.TITLE)) || '').trim();
    const hit = KINDS.find((k) => k[1].test(title));
    return hit ? { kind: hit[0], start: +c.start_time || 0, end: Math.min(total || Infinity, +c.end_time || 0) } : null;
  }).filter((x) => x && x.end - x.start >= 15 && x.end - x.start <= 600);
}

async function info(id) {
  const p = media.filePath(id);
  const d = await probe(p);
  const v = d.streams.find((s) => s.codec_type === 'video' && !s.disposition.attached_pic);
  const tag = (s, k) => (s.tags && (s.tags[k] || s.tags[k.toUpperCase()])) || '';
  const audio = d.streams.filter((s) => s.codec_type === 'audio').map((s, i) => ({
    i, lang: tag(s, 'language') || 'und', title: tag(s, 'title'), codec: s.codec_name, channels: s.channels, default: !!s.disposition.default
  }));
  const subs = d.streams.filter((s) => s.codec_type === 'subtitle').map((s, i) => ({
    i, lang: tag(s, 'language') || 'und', title: tag(s, 'title'), codec: s.codec_name,
    text: TEXT_SUBS.includes(s.codec_name), forced: !!s.disposition.forced
  }));
  const hdr = !!v && /smpte2084|arib-std-b67/.test(v.color_transfer || '');
  return {
    name: (p.startsWith('nas:') ? nas.nameOf(p) : p.split('/').pop()), duration: +d.format.duration || 0, size: +d.format.size || 0,
    bitrate: Math.round((+d.format.bit_rate || 0) / 1e5) / 10,
    atmos: d.streams.some((s) => s.codec_type === 'audio' && /atmos/i.test((s.profile || '') + ' ' + tag(s, 'title'))),
    dv: !!v && (/dvhe|dvh1/.test(v.codec_tag_string || '') || (v.side_data_list || []).some((x) => /DOVI/i.test(x.side_data_type || ''))),
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, profile: v.profile, hdr } : null,
    skips: skips(d),
    mp4: /\.(mp4|m4v)$/i.test(p.startsWith('nas:') ? nas.nameOf(p) : p), audio, subs, transcodeMax: Math.min(1080, maxHeight())
  };
}

// Image clé où commencera réellement la copie quand on saute à l'instant t.
async function keyframe(id, t) {
  if (!(t > 0)) return { t: 0 };
  const p = media.filePath(id);
  const out = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', t + '%+#1',
    '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', ...SAFE, relayUrl(p)], 30000);
  const k = parseFloat(out);
  return { t: Number.isFinite(k) ? Math.max(0, k) : t };
}

const converting = new Map();   // conversions « à l'ancienne » (appli) : écran -> arrêt ; trois au plus

const copies = new Map();   // recopies sans conversion : écran -> arrêts ; quatre au plus par session

// q : { a: piste audio, t: départ en secondes, h: hauteur voulue ou 'copy' }
async function stream(req, res, id, q, owner) {
  const p = media.filePath(id);
  const d = await probe(p);
  if (res.destroyed) return;
  const v = d.streams.find((s) => s.codec_type === 'video');
  const audios = d.streams.filter((s) => s.codec_type === 'audio').length;
  const a = Math.min(Math.max(0, +q.a || 0), Math.max(0, audios - 1));
  const t = Math.max(0, +q.t || 0);
  const height = +q.h || 0;

  // La conversion se fait sur le relais, jamais sur ce serveur.
  if (!nas.enabled()) { res.writeHead(503).end('Le relais n’est pas configuré'); return; }
  const pre = [];
  if (t) pre.push('-ss', String(t));
  pre.push(...RETRY, ...SAFE);
  const post = ['-map', '0:v:0'];
  if (audios) post.push('-map', '0:a:' + a);
  if (height) {
    const h = Math.min(height, ceiling(v), v.height || height);
    const rate = h > 800 ? 8 : h > 600 ? 4 : 2;
    const heavy = v.width > 2000;
    // Le HDR doit être ramené en couleurs normales, sinon l'image sort délavée.
    const tone = /smpte2084|arib-std-b67/.test(v.color_transfer || '')
      ? ',zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv' : '';
    post.push('-c:v', 'libx264', '-preset', heavy ? 'ultrafast' : 'veryfast', '-vf', 'scale=-2:' + h + ':flags=fast_bilinear' + tone + ',format=yuv420p',
      '-b:v', rate + 'M', '-maxrate', rate * 1.5 + 'M', '-bufsize', rate * 3 + 'M', '-force_key_frames', 'expr:gte(t,n_forced*2)');
  } else {
    post.push('-c:v', 'copy');
    if (v.codec_name === 'hevc') post.push('-tag:v', 'hvc1');
  }
  // Un appareil qui sait lire le Dolby (et l'Atmos avec) reçoit la piste telle quelle.
  const track = d.streams.filter((s) => s.codec_type === 'audio')[a];
  if (q.pass === '1' && track && /^(eac3|ac3)$/.test(track.codec_name)) post.push('-c:a', 'copy');
  else if (audios) post.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-af', 'aresample=async=1');
  post.push('-sn', '-avoid_negative_ts', 'make_zero', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

  if (height && !converting.has(owner) && converting.size >= 3) {
    res.writeHead(503).end('Trois conversions sont déjà en cours sur d’autres écrans');
    return;
  }
  if (height && converting.has(owner)) converting.get(owner).abort();
  const ac = new AbortController();
  if (height) converting.set(owner, ac);
  // La plus ancienne recopie s'arrête : un saut dans la vidéo en ouvre une nouvelle avant que l'autre soit fermée.
  if (!height) {
    const mine = copies.get(owner) || [];
    while (mine.length >= 4) mine.shift().abort();
    mine.push(ac);
    copies.set(owner, mine);
  }
  const release = () => {
    if (converting.get(owner) === ac) converting.delete(owner);
    const mine = copies.get(owner);
    if (!mine || !mine.includes(ac)) return;
    mine.splice(mine.indexOf(ac), 1);
    if (!mine.length) copies.delete(owner);
  };
  res.on('close', () => { ac.abort(); release(); });
  await pipeRemote(res, { pre, input: inputOf(p), post }, 'video/mp4', ac, release);
}

// La source telle que le relais sait la lire : son propre disque, ou la seedbox à travers ce serveur.
function inputOf(p) {
  const n = /^nas:([A-Fa-f0-9]{40})\/(\d+)$/.exec(p);
  return n ? { kind: 'nas', hash: n[1], index: +n[2] } : { kind: 'url', url: lanUrl(p) };
}

async function pipeRemote(res, job, type, ac, release) {
  let out;
  try { out = await remote.ffmpeg(job, ac.signal); } catch (e) {
    release();
    if (res.destroyed) return;
    if (!res.headersSent) res.writeHead(e.status || 502).end(e.message); else res.destroy();
    return;
  }
  if (res.destroyed) { ac.abort(); release(); return; }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  out.on('error', () => res.destroy());
  out.on('end', release);
  out.pipe(res);
}

// Sous-titres texte en WebVTT, envoyés au fil de la lecture du fichier : les premiers arrivent tout de suite.
async function subtitle(req, res, id, i, t) {
  const p = media.filePath(id);
  const from = Math.max(0, (+t || 0) - 15);
  // Au-delà de dix extractions ouvertes, la plus ancienne s'arrête.
  const ac = new AbortController();
  const slot = new EventEmitter();
  slot.kill = () => { ac.abort(); res.destroy(); };
  keep(slot);
  res.on('close', () => { ac.abort(); slot.emit('close'); });
  // -readrate : assez d'avance sans voler le débit de la vidéo.
  await pipeRemote(res, {
    pre: ['-readrate', '12', '-ss', String(from), '-copyts', ...RETRY, ...SAFE], input: inputOf(p),
    post: ['-map', '0:s:' + (Math.max(0, parseInt(i, 10)) || 0), '-f', 'webvtt', '-flush_packets', '1', 'pipe:1']
  }, 'text/vtt; charset=utf-8', ac, () => {});
}

module.exports = { skips, SAFE, probe, relayUrl, inputOf, converting: () => converting.size > 0, maxHeight, ceiling, setPort, relay, proxy, info, keyframe, stream, subtitle };
