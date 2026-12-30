// Conversions par la puce vidéo du relais :
//  - HLS : des morceaux de 4 s, fabriqués seulement un peu en avance sur la lecture ;
//  - téléchargements « hors ligne » : un MP4 complet, prêt à être gardé dans le navigateur.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const DIR = process.env.HLS_DIR || '/hls';
const DEVICE = '/dev/dri/renderD128';
const SEG = 4;                        // secondes par morceau
const AHEAD = 20, RESUME = 12;        // morceaux d'avance : on suspend au-delà, on reprend en dessous
const IDLE = 10 * 60000;
const MAX = 4;                        // lectures converties en même temps
const MAX_DL = 2;                     // téléchargements préparés en même temps
const LIMIT = 10e9;                   // place prise au plus par les morceaux
const DL_LIMIT = +process.env.DL_LIMIT || 30e9;   // place prise au plus par les fichiers hors ligne
const MAX_DONE = 3;                   // préparations finies gardées par profil
// Un fichier de la seedbox peut mentir sur sa nature : mêmes conteneurs permis que play.SAFE sur le site.
const FORMATS = 'matroska,webm,mov,mp4,avi,mpegts';
const gpu = fs.existsSync(DEVICE);
const sessions = new Map(), jobs = new Map();
const fail = (code, message) => Object.assign(new Error(message), { code });

['s', 'd'].forEach((d) => {
  try { fs.rmSync(path.join(DIR, d), { recursive: true, force: true }); fs.mkdirSync(path.join(DIR, d), { recursive: true }); } catch (e) { console.log('dossier de conversion :', e.message); }
});

// Les options communes : source (avec reprise si la ligne coupe), image, son. hw = par la puce vidéo.
function head(job, input, hw) {
  const a = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (hw && job.height) a.push('-hwaccel', 'vaapi', '-hwaccel_device', DEVICE, '-hwaccel_output_format', 'vaapi');
  const start = Math.max(0, +job.start || 0);
  if (start) a.push('-ss', String(start));
  const i = input.indexOf('-i');
  a.push(...input.slice(0, i), '-format_whitelist', FORMATS, '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10', ...input.slice(i));
  a.push('-map', '0:v:0');
  if (job.hasAudio) a.push('-map', '0:a:' + Math.max(0, job.audio | 0));
  if (job.height) {
    const h = Math.min(1080, Math.max(144, job.height | 0));
    const rate = Math.min(12, Math.max(0.5, +job.rate || 4));
    if (hw) a.push('-vf', (job.hdr ? 'tonemap_vaapi=format=nv12:t=bt709:p=bt709:m=bt709,scale_vaapi=w=-2:h=' + h : 'scale_vaapi=w=-2:h=' + h + ':format=nv12'), '-c:v', 'h264_vaapi', '-profile:v', 'high');
    else {
      const tone = job.hdr ? ',zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv' : '';
      a.push('-vf', 'scale=-2:' + h + ':flags=fast_bilinear' + tone + ',format=yuv420p', '-c:v', 'libx264', '-preset', job.width > 2000 ? 'ultrafast' : 'veryfast');
    }
    a.push('-b:v', rate + 'M', '-maxrate', rate * 1.5 + 'M', '-bufsize', rate * 3 + 'M', '-force_key_frames', 'expr:gte(t,n_forced*' + SEG + ')');
  } else {
    a.push('-c:v', 'copy');
    if (job.hevc) a.push('-tag:v', 'hvc1');
  }
  if (job.hasAudio) a.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-af', 'aresample=async=1');
  a.push('-sn', '-dn');
  return a;
}

/* ---------- HLS ---------- */

const playlist = (s) => { try { return fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8'); } catch (e) { return ''; } };
const count = (s) => (playlist(s).match(/#EXTINF/g) || []).length;

function destroy(s) {
  sessions.delete(s.id);
  if (s.child) s.child.kill('SIGKILL');
  fs.rm(s.dir, { recursive: true, force: true }, () => {});
}

// La machine ne prend pas d'avance inutile : ffmpeg est gelé, puis réveillé quand la lecture approche.
function throttle(s) {
  if (s.ended || !s.child) return;
  const ahead = count(s) - 1 - s.asked;
  if (!s.stopped && ahead > AHEAD) { s.child.kill('SIGSTOP'); s.stopped = true; }
  else if (s.stopped && ahead < RESUME) { s.child.kill('SIGCONT'); s.stopped = false; }
}

function run(s, job, input, hw) {
  return new Promise((ok) => {
    const args = head(job, input, hw).concat('-f', 'hls', '-hls_time', String(SEG), '-hls_playlist_type', 'event',
      '-hls_flags', 'independent_segments+temp_file', '-hls_segment_filename', path.join(s.dir, 's%05d.ts'), path.join(s.dir, 'index.m3u8'));
    const child = s.child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    s.ended = false; s.stopped = false;
    let err = '';
    const t0 = Date.now();
    child.stderr.on('data', (x) => { err = (err + x).slice(-800); });
    const wait = setInterval(() => {
      if (count(s)) { clearInterval(wait); ok(true); } else if (Date.now() - t0 > 60000) child.kill('SIGKILL');
    }, 200);
    child.on('error', () => { clearInterval(wait); ok(false); });
    child.on('close', (code) => {
      clearInterval(wait);
      s.ended = true;
      if (code && err) console.log('ffmpeg hls :', err.trim().split('\n').pop().slice(0, 200));
      // Arrêt en route : on ferme la liste, le lecteur redemandera la suite.
      const list = playlist(s);
      if (list && !list.includes('#EXT-X-ENDLIST') && sessions.has(s.id)) { try { fs.appendFileSync(path.join(s.dir, 'index.m3u8'), '#EXT-X-ENDLIST\n'); } catch (e) { /* dossier retiré */ } }
      ok(count(s) > 0);
    });
  });
}

async function start(job, input) {
  const owner = String(job.owner || '');
  sessions.forEach((s) => { if (s.owner === owner) destroy(s); });
  if (sessions.size >= MAX) {
    const old = Array.from(sessions.values()).sort((a, b) => a.hit - b.hit)[0];
    if (Date.now() - old.hit < 30000) throw fail(503, 'Trop de conversions en même temps : réessaie dans un instant');
    destroy(old);
  }
  const id = crypto.randomBytes(12).toString('hex');
  const s = { id, dir: path.join(DIR, 's', id), owner, hit: Date.now(), asked: -1, child: null, stopped: false, ended: false };
  fs.mkdirSync(s.dir, { recursive: true });
  sessions.set(id, s);
  let good = await run(s, job, input, gpu);
  if (!good && gpu && sessions.has(id)) good = await run(s, job, input, false);
  if (!good || !sessions.has(id)) { destroy(s); throw fail(502, 'La source n’a rien donné'); }
  return { id, gpu };
}

function serve(res, id, name) {
  const s = sessions.get(id);
  if (!s) return false;
  s.hit = Date.now();
  if (name === 'index.m3u8') {
    const list = playlist(s);
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }).end(list);
    return true;
  }
  const m = /^s(\d{5})\.ts$/.exec(name);
  if (!m) return false;
  const file = path.join(s.dir, name);
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  s.asked = +m[1];
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  throttle(s);
  return true;
}

function stop(id) { const s = sessions.get(String(id)); if (s) destroy(s); }

/* ---------- Téléchargements hors ligne ---------- */

function drop(j) {
  jobs.delete(j.id);
  if (j.child) j.child.kill('SIGKILL');
  fs.rm(j.file, { force: true }, () => {});
}

function encode(j, job, input, hw) {
  const args = head(job, input, hw).concat('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mp4', '-y', j.file);
  const child = j.child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (x) => { err = (err + x).slice(-800); });
  child.stdout.on('data', (x) => {
    const m = /out_time_us=(\d+)/g;
    let found, last = 0;
    while ((found = m.exec(x))) last = +found[1];
    if (last && job.duration > 0) j.percent = Math.max(j.percent, Math.min(99, Math.floor(last / 1e4 / job.duration)));
  });
  child.on('error', (e) => { j.state = 'error'; j.error = e.message; });
  child.on('close', (code) => {
    if (!jobs.has(j.id)) return;
    if (!code) {
      try { j.size = fs.statSync(j.file).size; j.state = 'ready'; j.percent = 100; j.hit = Date.now(); tidy(); return; } catch (e) { /* rien d'écrit */ }
    }
    if (err) console.log('ffmpeg téléchargement :', err.trim().split('\n').pop().slice(0, 200));
    if (hw && job.height) return encode(j, job, input, false);
    j.state = 'error';
    j.error = 'La préparation a échoué';
    fs.rm(j.file, { force: true }, () => {});
    tidy();
  });
}

// Au plus trois préparations finies par profil, et une place totale bornée : les moins récemment lues partent d'abord.
// La plus récente reste (même énorme : le fichier « original » est entier), sauf oubliée depuis une demi-heure.
function tidy() {
  const seen = new Map();
  let total = 0, kept = 0;
  Array.from(jobs.values()).filter((j) => j.state !== 'preparing').sort((a, b) => b.hit - a.hit).forEach((j) => {
    const key = j.state + ' ' + j.owner, n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    if (n > MAX_DONE) return drop(j);
    if (j.state !== 'ready') return;
    const idle = Date.now() - j.hit;
    if (total + j.size > DL_LIMIT && idle > (kept ? 2 : 30) * 60000) return drop(j);
    total += j.size;
    kept++;
  });
}

function prepare(job, input) {
  const owner = String(job.owner || '');
  const same = Array.from(jobs.values()).find((j) => j.owner === owner && j.key === job.key && j.state !== 'error');
  if (same) { same.hit = Date.now(); return { job: same.id }; }
  if (Array.from(jobs.values()).filter((j) => j.state === 'preparing').length >= MAX_DL) throw fail(503, 'Deux préparations sont déjà en cours : réessaie dans quelques minutes');
  tidy();
  // Compté sur les préparations connues : les fichiers qu’on vient d’écarter s’effacent encore.
  if (Array.from(jobs.values()).reduce((n, j) => n + (j.size || sizeOf(j.file)), 0) > DL_LIMIT) throw fail(503, 'Plus de place pour préparer un fichier : réessaie un peu plus tard');
  const id = crypto.randomBytes(12).toString('hex');
  const j = { id, owner, key: String(job.key || ''), file: path.join(DIR, 'd', id + '.mp4'), state: 'preparing', percent: 0, size: 0, error: '', hit: Date.now(), child: null };
  jobs.set(id, j);
  encode(j, job, input, gpu);
  return { job: id };
}

function status(id) {
  const j = jobs.get(String(id));
  if (!j) return null;
  j.hit = Date.now();
  return { state: j.state, percent: j.percent, size: j.size, error: j.error };
}

function file(req, res, id) {
  const j = jobs.get(String(id));
  if (!j || j.state !== 'ready') return false;
  j.hit = Date.now();
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let a = 0, b = j.size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, j.size - +m[2]);
    if (a > b) { res.writeHead(416, { 'Content-Range': 'bytes */' + j.size }).end(); return true; }
  }
  res.writeHead(m ? 206 : 200, Object.assign({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1 }, m ? { 'Content-Range': 'bytes ' + a + '-' + b + '/' + j.size } : {}));
  fs.createReadStream(j.file, { start: a, end: b }).on('error', () => res.destroy()).on('data', () => { j.hit = Date.now(); }).pipe(res);
  return true;
}

function done(id) { const j = jobs.get(String(id)); if (j) drop(j); }

/* ---------- Ménage ---------- */

const sizeOf = (f) => { try { return fs.statSync(f).size; } catch (e) { return 0; } };
const weight = (dir) => { try { return fs.readdirSync(dir).reduce((n, f) => { try { return n + fs.statSync(path.join(dir, f)).size; } catch (e) { return n; } }, 0); } catch (e) { return 0; } };

setInterval(() => sessions.forEach((s) => { if (Date.now() - s.hit > IDLE) destroy(s); else throttle(s); }), 2000).unref();
setInterval(() => {
  // Un fichier préparé que personne ne vient chercher est effacé au bout de six heures.
  jobs.forEach((j) => { if (j.state !== 'preparing' && Date.now() - j.hit > 6 * 36e5) drop(j); });
  tidy();
  let total = 0;
  const list = Array.from(sessions.values()).map((s) => { const n = weight(s.dir); total += n; return { s, n }; }).sort((a, b) => a.s.hit - b.s.hit);
  while (total > LIMIT && list.length > 1) { const x = list.shift(); total -= x.n; destroy(x.s); }
}, 30000).unref();

module.exports = { start, serve, stop, prepare, status, file, done };
