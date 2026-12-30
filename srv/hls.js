// Lecture convertie en morceaux (HLS) et fichiers « hors ligne » :
// le portable calcule avec sa puce vidéo, ce serveur vérifie qui a droit à quoi et fait passer.
'use strict';

const crypto = require('crypto');
const media = require('./media');
const nas = require('./nas');
const play = require('./play');
const remote = require('./remote');
const auth = require('./auth');
const gate = require('./gate');

const fail = (status, message) => Object.assign(new Error(message), { status });
const streams = new Map();     // identifiant du relais -> { f, profile, hit }
const downloads = new Map();   // préparation -> { f, profile, hit }
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
const top = () => Math.min(1080, play.maxHeight());

async function describe(f) {
  if (!nas.enabled()) throw fail(503, 'Le relais n’est pas configuré');
  const p = media.filePath(f);
  const d = await play.probe(p);
  const v = d.streams.find((s) => s.codec_type === 'video');
  if (!v) throw fail(400, 'Ce fichier n’a pas d’image');
  return { p, d, v, audios: d.streams.filter((s) => s.codec_type === 'audio').length, duration: +d.format.duration || 0 };
}

const job = (x, audio, owner, height, rate) => ({
  owner: hash(owner), input: play.inputOf(x.p), height, rate, width: x.v.width || 0,
  hdr: /smpte2084|arib-std-b67/.test(x.v.color_transfer || ''), hevc: x.v.codec_name === 'hevc',
  hasAudio: x.audios > 0, audio: Math.min(Math.max(0, +audio || 0), Math.max(0, x.audios - 1)), duration: x.duration
});

/* ---------- Lecture ---------- */

async function start(req, q, profile, owner) {
  const x = await describe(q.f);
  const h = Math.min(Math.max(144, +q.h || 720), top(), x.v.height || 1080);
  const b = job(x, q.a, owner, h, h > 800 ? 8 : h > 600 ? 4 : 2);
  b.start = Math.max(0, +q.t || 0);
  const out = await remote.json('POST', '/hls/start', b);
  streams.set(out.id, { f: String(q.f), profile, hit: Date.now() });
  // De dehors, la vidéo part par le nom « CDN », avec un ticket qui désigne la session de celui qui l'a demandée.
  const outside = !!gate.MEDIA && auth.outside(req);
  const url = (outside ? 'https://' + gate.MEDIA : '') + '/api/hls/index?f=' + encodeURIComponent(q.f) + '&s=' + out.id +
    (outside ? '&k=' + gate.ticket(owner, q.f) : '');
  return { id: out.id, url, gpu: out.gpu };
}

function mine(map, id, profile, f) {
  const s = map.get(String(id));
  if (!s || s.profile !== profile || (f !== undefined && s.f !== String(f))) throw fail(404, 'Cette lecture est terminée');
  s.hit = Date.now();
  return s;
}

async function index(res, q, profile) {
  mine(streams, q.s, profile, q.f);
  const list = await remote.text('/hls/' + q.s + '/index.m3u8');
  const tail = 'seg?f=' + encodeURIComponent(q.f) + '&s=' + q.s + (q.k ? '&k=' + encodeURIComponent(q.k) : '') + '&n=';
  res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
  res.end(list.replace(/^s(\d{5})\.ts\r?$/gm, (m, n) => tail + n));
}

async function segment(res, q, profile) {
  mine(streams, q.s, profile, q.f);
  if (!/^\d{5}$/.test(q.n)) throw fail(400, 'Morceau inconnu');
  const up = await remote.open('GET', '/hls/' + q.s + '/s' + q.n + '.ts');
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': up.headers['content-length'], 'Cache-Control': 'private, max-age=600' });
  res.on('close', () => up.destroy());
  up.on('error', () => res.destroy());
  up.pipe(res);
}

async function stop(body, profile) {
  mine(streams, body.s, profile);
  streams.delete(String(body.s));
  await remote.json('POST', '/hls/stop', { id: body.s }).catch(() => {});
  return { ok: true };
}

/* ---------- Téléchargements hors ligne ---------- */

const QUALITIES = [['1080', 5, 'Très bonne'], ['720', 2.8, 'Bonne, presque deux fois plus légère'], ['480', 1.3, 'Légère, pour petit écran']];

async function options(f) {
  const x = await describe(f);
  const size = +x.d.format.size || 0;
  const height = x.v.height || 0;
  const list = [{ q: 'orig', label: 'Originale', detail: 'L’image du fichier, sans conversion', size }];
  QUALITIES.forEach(([q, rate, detail]) => {
    if (q !== '480' && (+q > top() || height < +q * 0.66)) return;
    list.push({ q, label: q + 'p', detail, size: Math.round((rate + 0.17) * 1e6 / 8 * x.duration) });
  });
  return { duration: x.duration, source: { width: x.v.width || 0, height, codec: x.v.codec_name, size }, options: list };
}

async function prepare(body, profile, owner) {
  const x = await describe(body.f);
  const q = String(body.q);
  const found = QUALITIES.find((y) => y[0] === q);
  if (q !== 'orig' && !found) throw fail(400, 'Qualité inconnue');
  const h = q === 'orig' ? 0 : Math.min(+q, top(), x.v.height || +q);
  const b = job(x, body.a, profile, h, found ? found[1] : 0);
  b.key = body.f + '|' + q;
  const out = await remote.json('POST', '/dl/prepare', b);
  downloads.set(out.job, { f: String(body.f), profile, hit: Date.now() });
  return out;
}

async function status(q, profile) {
  mine(downloads, q.job, profile);
  return remote.json('GET', '/dl/status/' + q.job);
}

async function file(req, res, q, profile) {
  mine(downloads, q.job, profile);
  const up = await remote.open('GET', '/dl/file/' + q.job, req.headers.range ? { Range: req.headers.range } : {});
  const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (up.headers['content-length']) head['Content-Length'] = up.headers['content-length'];
  if (up.headers['content-range']) head['Content-Range'] = up.headers['content-range'];
  res.writeHead(up.statusCode, head);
  res.on('close', () => up.destroy());
  up.on('error', () => res.destroy());
  up.pipe(res);
}

async function done(body, profile) {
  mine(downloads, body.job, profile);
  downloads.delete(String(body.job));
  await remote.json('POST', '/dl/done', { job: body.job }).catch(() => {});
  return { ok: true };
}

setInterval(() => [streams, downloads].forEach((m) => m.forEach((s, id) => { if (Date.now() - s.hit > 24 * 36e5) m.delete(id); })), 36e5).unref();

module.exports = { start, index, segment, stop, options, prepare, status, file, done };
