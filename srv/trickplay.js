// Aperçus sur la barre de lecture : une petite image tous les quelques instants, faite en fond et gardée.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const remote = require('./remote');

const DIR = path.join(store.DIR, 'trickplay');
fs.mkdirSync(DIR, { recursive: true });
const LIMIT = 1.5e9;       // place maximum sur le disque

const idOf = (ref) => crypto.createHash('sha1').update(ref).digest('hex').slice(0, 24);
const dirOf = (id) => path.join(DIR, id);
const metaOf = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dirOf(id), 'meta.json'), 'utf8')); } catch (e) { return null; } };
const frame = (id, n) => path.join(dirOf(id), n + '.jpg');

const queue = [];          // { id, ref }
let working = false;

function trim() {
  const all = fs.readdirSync(DIR).map((d) => {
    let size = 0, t = 0;
    try { for (const f of fs.readdirSync(dirOf(d))) { const s = fs.statSync(path.join(dirOf(d), f)); size += s.size; t = Math.max(t, s.mtimeMs); } } catch (e) { /* dossier en cours */ }
    return { d, size, t };
  }).sort((a, b) => b.t - a.t);
  let total = 0;
  all.forEach((x) => { total += x.size; if (total > LIMIT) fs.rmSync(dirOf(x.d), { recursive: true, force: true }); });
}

// L'image est faite sur le relais, puis rangée ici.
async function grab(ref, t, out, filter) {
  const play = require('./play');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 40000);
  try {
    const r = await remote.ffmpeg({
      pre: ['-threads', '1', '-skip_frame', 'nokey', '-ss', String(t), ...play.SAFE], input: play.inputOf(ref),
      post: ['-frames:v', '1', '-an', '-sn', '-vf', filter, '-q:v', '6', '-strict', 'unofficial', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1']
    }, ac.signal);
    const chunks = [];
    for await (const c of r) chunks.push(c);
    const image = Buffer.concat(chunks);
    if (image.length < 200) return false;
    fs.writeFileSync(out, image);
    return true;
  } catch (e) { return false; } finally { clearTimeout(timer); }
}

async function make(job) {
  const play = require('./play');
  const d = await play.probe(job.ref);
  const v = d.streams.find((s) => s.codec_type === 'video' && !s.disposition.attached_pic);
  const duration = +d.format.duration || 0;
  if (!v || duration < 60) return;
  const interval = Math.max(10, Math.round(duration / 180));
  const count = Math.floor(duration / interval);
  fs.mkdirSync(dirOf(job.id), { recursive: true });
  fs.writeFileSync(path.join(dirOf(job.id), 'meta.json'), JSON.stringify({ interval, count }));
  const hdr = /smpte2084|arib-std-b67/.test(v.color_transfer || '');
  const filter = 'scale=240:-2' + (hdr ? ',zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p' : '');
  let misses = 0;
  for (let n = 0; n < count && misses < 8; n++) {
    if (fs.existsSync(frame(job.id, n))) continue;
    // La conversion d'un film passe avant les aperçus.
    while (play.converting()) await new Promise((ok) => setTimeout(ok, 5000));
    if (await grab(job.ref, n * interval + 1, frame(job.id, n), filter)) misses = 0; else misses++;
    await new Promise((ok) => setTimeout(ok, 2000));   // la seedbox souffle entre deux images
  }
}

async function next() {
  if (working || !queue.length) return;
  working = true;
  const job = queue.shift();
  try { await make(job); trim(); } catch (e) { console.log('Aperçus :', e.message); }
  working = false;
  next();
}

// Demande (ou reprend) les aperçus d'un fichier et dit où on en est.
function ask(ref) {
  const id = idOf(ref);
  const meta = metaOf(id);
  const have = meta ? fs.readdirSync(dirOf(id)).filter((f) => f.endsWith('.jpg')).length : 0;
  if ((!meta || have < meta.count - 2) && !queue.some((q) => q.id === id)) {
    queue.unshift({ id, ref });
    queue.length = Math.min(queue.length, 4);
    next();
  }
  return meta ? { id, interval: meta.interval, count: meta.count, ready: have } : { id, interval: 0, count: 0, ready: 0 };
}

function serve(res, id, n) {
  if (!/^[a-f0-9]{24}$/.test(id) || !/^\d{1,4}$/.test(n)) return res.writeHead(400).end();
  fs.readFile(frame(id, +n), (err, buf) => {
    if (err) return res.writeHead(404, { 'Cache-Control': 'no-store' }).end();
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400' });
    res.end(buf);
  });
}

module.exports = { ask, serve, idOf };
