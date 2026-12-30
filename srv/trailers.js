// Bandes-annonces jouées en fond : yt-dlp les télécharge une fois, puis le serveur les sert lui-même.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const store = require('./store');
const media = require('./media');

const DIR = path.join(store.DIR, 'trailers');
fs.mkdirSync(DIR, { recursive: true });
const local = path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const YTDLP = process.env.YTDLP || (fs.existsSync(local) ? local : 'yt-dlp');
const KEEP = 60;            // nombre de bandes-annonces gardées

const fileOf = (key) => path.join(DIR, key + '.mp4');
const failed = new Map();   // clé -> quand réessayer
let running = null;         // un seul téléchargement à la fois
let queue = [];

// Toutes les vidéos possibles d'un titre : la VF d'abord, les bandes-annonces officielles d'abord.
async function candidates(type, id) {
  const d = await media.tmdb('/' + type + '/' + id + '/videos', { include_video_language: 'fr,en' });
  const score = (v) => (v.iso_639_1 === 'fr' ? 20 : 0) + (v.type === 'Trailer' ? 8 : v.type === 'Teaser' ? 4 : 0) + (v.official ? 2 : 0);
  return (d.results || []).filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key) && /Trailer|Teaser/.test(v.type))
    .sort((a, b) => score(b) - score(a));
}

function trim() {
  const files = fs.readdirSync(DIR).filter((f) => /^[\w-]+\.mp4$/.test(f))
    .map((f) => ({ f: path.join(DIR, f), t: fs.statSync(path.join(DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  files.slice(KEEP).forEach((x) => fs.rmSync(x.f, { force: true }));
}

function next() {
  if (running || !queue.length) return;
  const key = running = queue.shift();
  execFile(YTDLP, ['--no-playlist', '--no-warnings', '--no-progress', '--no-part', '--js-runtimes', 'node',
    '-f', 'bv*[height<=720][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][ext=mp4]', '--merge-output-format', 'mp4',
    '--max-filesize', '90M', '-o', path.join(DIR, key + '.tmp.mp4'), '--', 'https://www.youtube.com/watch?v=' + key],
  { timeout: 120000, maxBuffer: 5e6, windowsHide: true }, (err, out, errOut) => {
    const tmp = path.join(DIR, key + '.tmp.mp4');
    if (!err && fs.existsSync(tmp)) { fs.renameSync(tmp, fileOf(key)); trim(); }
    else {
      fs.rmSync(tmp, { force: true });
      failed.set(key, Date.now() + 3600000);
      console.log('yt-dlp ' + key + ' :', String(errOut || (err && err.message) || 'échec').trim().split('\n').pop().slice(0, 160));
    }
    running = null;
    next();
  });
}

// Renvoie { key, lang } quand une vidéo est prête, { wait: true } pendant le téléchargement, {} s'il n'y en a pas.
async function get(type, id) {
  if (!store.db.settings.trailers) return {};
  const list = await candidates(type, id);
  for (const v of list.slice(0, 3)) {
    if (fs.existsSync(fileOf(v.key))) {
      const now = new Date();
      fs.utimesSync(fileOf(v.key), now, now);
      return { key: v.key, lang: v.iso_639_1 };
    }
    if ((failed.get(v.key) || 0) > Date.now()) continue;
    if (running !== v.key && !queue.includes(v.key)) {
      queue.unshift(v.key);
      queue = queue.slice(0, 3);      // seules les dernières demandes comptent
      next();
    }
    return { wait: true };
  }
  return {};
}

function serve(req, res, key) {
  if (!/^[\w-]{6,20}$/.test(key || '')) return res.writeHead(400).end();
  return send(req, res, fileOf(key));
}

function send(req, res, file) {
  fs.stat(file, (err, stat) => {
    if (err) return res.writeHead(404).end();
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let from = 0, to = stat.size - 1;
    if (m && (m[1] || m[2])) {
      from = m[1] ? +m[1] : Math.max(0, stat.size - +m[2]);
      to = m[1] && m[2] ? Math.min(+m[2], to) : to;
      if (from > to) return res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size }).end();
    }
    const headers = { 'Content-Type': 'video/mp4', 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' };
    if (m) headers['Content-Range'] = 'bytes ' + from + '-' + to + '/' + stat.size;
    res.writeHead(m ? 206 : 200, headers);
    const stream = fs.createReadStream(file, { start: from, end: to });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
}

/* ---------- Vidéos de lancement des plateformes ---------- */

module.exports = { get, serve };
