// Essais de bout en bout du moteur Bostream (contrat HTTP de l'ancien relais, copie, robustesse).
// Tout reste sur 127.0.0.1 : le moteur est lancé avec OFFLINE=1 (ni DHT, ni trackers) et les sources sont des
// semeurs locaux (engine/examples/seed.rs). Aucune fenêtre, aucune vidéo : les fichiers sont de l'aléatoire.
//
// Usage (depuis engine/) :
//   cargo build --release && cargo build --release --example seed
//   rustc -O tests/fake-rclone.rs -o <dossier>/rclone.exe            (seulement si rclone n'est pas installé)
//   node tests/engine-test.mjs <dossier de travail> [<dossier du faux rclone>] [scénarios, ex. 1,3,6]
// Sans faux rclone donné, le vrai `rclone` du PATH est utilisé (alors DEST local, voir scénario 3).
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, '../target/release/bostream-engine.exe');
const SEED = path.resolve(HERE, '../target/release/examples/seed.exe');
const WORK = path.resolve(process.argv[2] || './essais-moteur');
const FAKE = process.argv[3] ? path.resolve(process.argv[3]) : '';
const ONLY = (process.argv[4] || '').split(',').filter(Boolean);
const TOKEN = 'essai-jeton-0123456789abcdef';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => createHash('sha1').update(b).digest('hex');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok && !detail ? '' : ' -- ' + (detail ?? '')));
}
async function until(fn, ms = 60000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

/* ---------- Contenu et processus ---------- */

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
const CONTENT = path.join(WORK, 'content');
const PACK = { 'Serie.S01E01.mkv': randomBytes(3_000_000), 'Serie.S01E02.mkv': randomBytes(2_500_123), 'notes.txt': randomBytes(700_001) };
const FILM = randomBytes(1_200_007);
fs.mkdirSync(path.join(CONTENT, 'pack'), { recursive: true });
for (const [n, b] of Object.entries(PACK)) fs.writeFileSync(path.join(CONTENT, 'pack', n), b);
fs.writeFileSync(path.join(CONTENT, 'film.mkv'), FILM);
const PACK_NAMES = Object.keys(PACK);

const live = [];
const stopAll = () => live.forEach((p) => { try { p.kill(); } catch {} });
process.on('exit', stopAll);

function launch(exe, args, env, logName, readyText) {
  const log = fs.createWriteStream(path.join(WORK, logName), { flags: 'a' });
  const p = spawn(exe, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  live.push(p);
  let out = '';
  p.stdout.on('data', (d) => { out += d; log.write(d); });
  p.stderr.on('data', (d) => { out += d; log.write(d); });
  p.text = () => out;
  return until(() => out.includes(readyText) || p.exitCode !== null, 20000, 50).then(() => {
    if (!out.includes(readyText)) throw new Error(logName + ' n\'a pas démarré : ' + out.slice(-300));
    return p;
  });
}

// Mini tracker local : répond à tout /announce avec les semeurs lancés par ce script (utile pour la reprise après redémarrage :
// librqbit ne garde pas les adresses données à /add, un vrai moteur retrouve ses sources par tracker/DHT).
const seedPorts = new Set();
const TRACKER_PORT = 4390;
http.createServer((req, res) => {
  const peers = Buffer.concat([...seedPorts].map((p) => Buffer.from([127, 0, 0, 1, p >> 8, p & 255])));
  res.end(Buffer.concat([Buffer.from(`d8:completei1e10:incompletei0e8:intervali3e5:peers${peers.length}:`), peers, Buffer.from('e')]));
}).listen(TRACKER_PORT, '127.0.0.1');

let seedN = 0;
async function seeder(what, port, limit) {
  const out = path.join(WORK, 'seed' + ++seedN);
  fs.mkdirSync(out, { recursive: true });
  const p = await launch(SEED, [path.join(CONTENT, what), out, String(port)], { TRACKER: `http://127.0.0.1:${TRACKER_PORT}/announce`, ...(limit ? { LIMITE: String(limit) } : {}) }, `seed${seedN}.log`, 'Semeur prêt');
  seedPorts.add(port);
  return { proc: p, port, torrent: fs.readFileSync(path.join(out, 'essai.torrent')) };
}

let engN = 0;
function engineDirs(name) {
  const d = path.join(WORK, name);
  return { save: path.join(d, 'save'), state: path.join(d, 'state'), dir: d };
}
async function engine(name, extra = {}) {
  const { save, state } = engineDirs(name);
  const port = 4400 + ++engN;
  const PATHV = FAKE ? FAKE + path.delimiter + process.env.PATH : process.env.PATH;
  const env = { TOKEN, SAVE_DIR: save, STATE_DIR: state, PORT: String(port), HOST: '127.0.0.1', OFFLINE: '1', KEEP_FREE: '1000', PATH: PATHV, ...extra };
  const p = await launch(ENGINE, [], env, name + '.log', 'Moteur prêt');
  const e = { proc: p, pid: p.pid, port, name, extra, base: `http://127.0.0.1:${port}`, save, state };
  return e;
}
const restart = async (e) => Object.assign(e, await engine(e.name, e.extra)); // même dossiers, nouveau processus

async function call(e, route, { method, body, token = TOKEN, headers = {} } = {}) {
  const h = { ...headers };
  if (token !== null) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(e.base + route, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch {}
  return { status: r.status, headers: r.headers, buf, json };
}
const list = async (e) => (await call(e, '/list')).json;
const addTorrent = (e, s, extra = {}) => call(e, '/add', { body: { torrent: s.torrent.toString('base64'), peers: [`127.0.0.1:${s.port}`], size: 1, ...extra } });
const first = async (e, i = 0) => (await list(e)).torrents[i];

/* ---------- Scénarios ---------- */

const wants = (n) => !ONLY.length || ONLY.includes(String(n));
const HASH_NONE = 'A'.repeat(40);

// 1. Contrat : liste des fichiers, /prefer, lecture complète et plages, jeton, ajout en double, place disque.
if (wants(1)) {
  console.log('\n== 1. Torrent à 3 fichiers : contrat, /prefer, plages ==');
  const s = await seeder('pack', 7101, 1_000_000);
  const e = await engine('e1');
  let r = await addTorrent(e, s);
  check('add -> 200 {ok:true}', r.status === 200 && r.json?.ok === true, r.status + ' ' + r.buf);
  const t = await until(async () => { const x = await first(e); return x && x.files.length === 3 ? x : null; }, 15000);
  check('liste : un torrent à 3 fichiers', !!t);
  const hash = t.hash;
  check('hash en MAJUSCULES (40 car.)', /^[0-9A-F]{40}$/.test(hash), hash);
  check('name = "pack"', t.name === 'pack', t.name);
  const keys = Object.keys(t).sort().join();
  check('champs du torrent', keys === 'copied,copying,down,files,hash,name,progress,size,state,up', keys);
  check('copied=false, copying=null', t.copied === false && t.copying === null, `${t.copied} ${t.copying}`);
  const fk = Object.keys(t.files[0]).sort().join();
  check('champs des fichiers', fk === 'have,index,path,priority,progress,size', fk);
  check('index 0,1,2 et chemins avec dossier du torrent', t.files.map((f) => f.index).join() === '0,1,2' && t.files.every((f) => f.path.startsWith('pack/')), t.files.map((f) => f.path).join('|'));
  const byPath = Object.fromEntries(t.files.map((f) => [f.path.replace('pack/', ''), f]));
  check('tailles des fichiers', PACK_NAMES.every((n) => byPath[n]?.size === PACK[n].length), JSON.stringify(t.files.map((f) => f.size)));
  const top = await list(e);
  check('free/keep numériques', Number.isFinite(top.free) && top.free > 0 && top.keep === 1000, `${top.free} ${top.keep}`);
  check('size du torrent = somme des fichiers', t.size === 3_000_000 + 2_500_123 + 700_001, t.size);
  check('priority = nombre', typeof t.files[0].priority === 'number');
  const idxOf = (n) => t.files.find((f) => f.path.endsWith(n)).index;
  const i1 = idxOf('E01.mkv'), i2 = idxOf('E02.mkv');

  // /prefer : erreurs
  r = await call(e, '/prefer', { body: { hash, index: 99 } });
  check('prefer index inconnu -> 502 « Fichier inconnu »', r.status === 502 && r.json?.error === 'Fichier inconnu', r.status + ' ' + r.buf);
  r = await call(e, '/prefer', { body: { hash: HASH_NONE, index: 0 } });
  check('prefer hash inconnu -> 502 « Torrent inconnu »', r.status === 502 && r.json?.error === 'Torrent inconnu', r.status + ' ' + r.buf);
  r = await call(e, '/prefer', { body: { hash: '../../etc', index: 0 } });
  check('prefer hash dangereux -> 502', r.status === 502, r.status);

  // /prefer : l'épisode 2 passe devant l'épisode 1 (les vidéos d'avant attendent), puis tout reprend.
  const at = {};
  let e1AtE2 = null;
  const t0 = Date.now();
  r = await call(e, '/prefer', { body: { hash, index: i2 } });
  check('prefer ok', r.status === 200 && r.json?.ok === true, r.status + ' ' + r.buf);
  await until(async () => {
    const x = await first(e);
    if (process.env.TRACE) console.log('TRACE', Date.now() - t0, x.files.map((f) => f.progress.toFixed(2)).join(' '));
    for (const f of x.files) if (f.progress >= 1 && !(f.index in at)) { at[f.index] = Date.now() - t0; if (f.index === i2) e1AtE2 = x.files.find((g) => g.index === i1).progress; }
    return x.files.every((f) => f.progress >= 1) || null;
  }, 40000, 80);
  check('tout finit (les fichiers mis en attente sont rendus)', Object.keys(at).length === 3, JSON.stringify(at));
  check('épisode 2 fini avant épisode 1', at[i2] !== undefined && at[i1] !== undefined && at[i2] < at[i1], JSON.stringify(at));
  const done = await first(e);
  check('état « uploading » et progress 1 en fin de téléchargement', done.state === 'uploading' && done.progress === 1, `${done.state} ${done.progress}`);
  check('have = size quand fini', done.files.every((f) => f.have === f.size));

  // Lecture complète de chaque index
  for (const f of done.files) {
    const name = f.path.replace('pack/', '');
    r = await call(e, `/file/${hash}/${f.index}`);
    check(`GET /file/${f.index} (${name}) : 200 + octets identiques`, r.status === 200 && r.buf.equals(PACK[name]) && r.headers.get('accept-ranges') === 'bytes' && +r.headers.get('content-length') === PACK[name].length, `${r.status} len=${r.buf.length}`);
  }
  const E2 = PACK['Serie.S01E02.mkv'], N = PACK['notes.txt'];
  r = await call(e, `/file/${hash}/${i2}`, { headers: { Range: 'bytes=1000000-1099999' } });
  check('Range a-b : 206, Content-Range, octets', r.status === 206 && r.headers.get('content-range') === `bytes 1000000-1099999/${E2.length}` && r.buf.equals(E2.subarray(1000000, 1100000)), `${r.status} ${r.headers.get('content-range')}`);
  r = await call(e, `/file/${hash}/${i2}`, { headers: { Range: 'bytes=2400000-' } });
  check('Range a- : jusqu\'à la fin', r.status === 206 && r.buf.equals(E2.subarray(2400000)) && r.headers.get('content-range') === `bytes 2400000-${E2.length - 1}/${E2.length}`, `${r.status} ${r.headers.get('content-range')}`);
  r = await call(e, `/file/${hash}/2`, { headers: { Range: 'bytes=-100' } });
  const nIdx = done.files.find((f) => f.path.endsWith('notes.txt')).index;
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: 'bytes=-100' } });
  check('Range -n : les n derniers octets', r.status === 206 && r.buf.equals(N.subarray(N.length - 100)), `${r.status} ${r.buf.length}`);
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: 'bytes=0-0' } });
  check('Range 0-0 : 1 octet', r.status === 206 && r.buf.length === 1 && r.buf[0] === N[0]);
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: `bytes=0-${N.length * 10}` } });
  check('Range fin trop grande : tronquée', r.status === 206 && r.buf.equals(N), `${r.status} ${r.buf.length}`);
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: 'bytes=99999999-' } });
  check('Range hors fichier -> 416 + Content-Range', r.status === 416 && r.headers.get('content-range') === `bytes */${N.length}`, `${r.status} ${r.headers.get('content-range')}`);
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: 'bytes=5-1' } });
  check('Range inversée -> 416', r.status === 416, r.status);
  r = await call(e, `/file/${hash}/${nIdx}`, { headers: { Range: 'bytes=abc' } });
  check('Range illisible : ignorée, fichier entier (comme l\'ancien relais)', r.status === 200 && r.buf.equals(N), `${r.status} ${r.buf.length}`);
  r = await call(e, `/file/${hash}/3`);
  check('index inexistant -> 404', r.status === 404, r.status);
  r = await call(e, `/file/${HASH_NONE}/0`);
  check('hash inconnu -> 404', r.status === 404, r.status);
  r = await call(e, `/file/${hash.toLowerCase()}/0`);
  check('hash en minuscules accepté', r.status === 200, r.status);

  // Jeton
  for (const [label, tok] of [['sans jeton', null], ['faux jeton', 'faux-jeton-0123456789abcdef'], ['jeton tronqué', TOKEN.slice(0, -1)], ['jeton + 1 car.', TOKEN + 'x']]) {
    const a = await call(e, '/list', { token: tok });
    const b = await call(e, `/file/${hash}/0`, { token: tok });
    const c = await call(e, '/add', { token: tok, body: { magnet: 'magnet:?xt=urn:btih:' + HASH_NONE } });
    const d = await call(e, '/delete', { token: tok, body: { hash } });
    const g = await call(e, '/prefer', { token: tok, body: { hash, index: 0 } });
    check(`401 partout (${label})`, [a, b, c, d, g].every((x) => x.status === 401 && x.json?.error === 'Jeton refusé'), [a, b, c, d, g].map((x) => x.status).join());
  }
  check('torrent toujours là après les 401', (await list(e)).torrents.length === 1);

  // /add : doublon, place, mauvais corps
  r = await addTorrent(e, s);
  check('add en double -> 200, pas de doublon', r.status === 200 && (await list(e)).torrents.length === 1, r.status + ' ' + r.buf);
  const L = await list(e);
  r = await addTorrent(e, s, { size: 1e18 });
  check('add size > place libre -> 502 « Plus assez de place sur le disque »', r.status === 502 && r.json?.error === 'Plus assez de place sur le disque', r.status + ' ' + r.buf);
  r = await addTorrent(e, s, { size: L.free - 500e6 });
  check('add size < place libre - réserve -> accepté', r.status === 200, r.status + ' ' + r.buf);
  r = await addTorrent(e, s, { size: L.free - 1000 + 5e6 });
  check('add size = place libre - réserve + 5 Mo -> refusé', r.status === 502, r.status + ' ' + r.buf);
  r = await call(e, '/add', { body: { size: 1 } });
  check('add sans torrent ni magnet -> 502 « Rien à ajouter »', r.status === 502 && r.json?.error === 'Rien à ajouter', r.status + ' ' + r.buf);
  r = await call(e, '/add', { body: { torrent: '%%%pas-du-base64' } });
  check('add base64 invalide -> 502', r.status === 502, r.status + ' ' + r.buf);
  r = await call(e, '/add', { body: { torrent: Buffer.from('pas un torrent').toString('base64') } });
  check('add torrent illisible -> 502', r.status === 502, r.status + ' ' + r.buf);
  r = await call(e, '/add', { body: '{pas du json' });
  check('add JSON invalide -> 4xx', r.status >= 400 && r.status < 500, r.status);
  const big = Buffer.alloc(5_000_000, 1).toString('base64'); // > 2 Mo : l'ancien relais accepte jusqu'à 20 Mo
  r = await call(e, '/add', { body: { torrent: big } });
  check('add corps de 6,6 Mo : pas refusé pour sa taille (413)', r.status !== 413, r.status);
  check('torrents inchangés après les mauvais ajouts', (await list(e)).torrents.length === 1);

  // Chemins dangereux
  const sentinel = path.join(e.save, '..', 'sentinelle.txt');
  fs.writeFileSync(sentinel, 'ne pas toucher');
  const bad = [`/file/${hash}/..%2F..%2Fsentinelle.txt`, `/file/${hash}/../0`, `/file/..%2F/0`, `/file/%2e%2e/0`, `/file/${hash}/-1`, `/file/${hash}/0%2F..%2F1`, `/file/${hash}/1e3`, `/file/${hash}/%2e%2e`, `/file/..\\..\\x/0`, `/..%2F..%2Fstate/session`];
  for (const u of bad) {
    const x = await call(e, u);
    check(`chemin dangereux ${u} -> 4xx, rien de servi`, x.status >= 400 && x.status < 500 && !x.buf.includes('ne pas toucher'), `${x.status}`);
  }
  for (const route of ['/delete', '/prefer']) {
    for (const h of ['../../..', '..', '../sentinelle.txt', 'a'.repeat(39), 'g'.repeat(40), '']) {
      const x = await call(e, route, { body: { hash: h, index: 0 } });
      check(`${route} hash ${JSON.stringify(h).slice(0, 24)} -> erreur sans effet`, x.status >= 400 && fs.existsSync(sentinel) && (await list(e)).torrents.length === 1, `${x.status}`);
    }
  }
  r = await call(e, '/delete', { body: { hash: HASH_NONE } });
  check('delete hash inconnu -> 404 « Torrent inconnu »', r.status === 404 && r.json?.error === 'Torrent inconnu', r.status + ' ' + r.buf);
  r = await call(e, '/nimporte-quoi');
  check('route inconnue -> 401 sans jeton / 404 avec', r.status === 404, r.status);

  // Suppression finie : le dossier disparaît
  const packDir = path.join(e.save, 'pack');
  check('fichiers sur le disque dans save/pack/', PACK_NAMES.every((n) => fs.existsSync(path.join(packDir, n))));
  r = await call(e, '/delete', { body: { hash } });
  check('delete -> 200', r.status === 200 && r.json?.ok === true, r.status + ' ' + r.buf);
  check('liste vide et fichiers supprimés (dossier compris)', (await list(e)).torrents.length === 0 && !fs.existsSync(packDir), fs.existsSync(packDir) ? fs.readdirSync(packDir).join() : '');
  e.proc.kill(); s.proc.kill();
}

// 2. Lecture PENDANT le téléchargement (la lecture attend les morceaux manquants, jamais de zéros).
if (wants(2)) {
  console.log('\n== 2. Lecture pendant le téléchargement ==');
  const s = await seeder('pack', 7102, 700_000);
  const e = await engine('e2');
  await addTorrent(e, s);
  const t = await until(async () => { const x = await first(e); return x && x.files.length === 3 ? x : null; }, 15000);
  const hash = t.hash;
  const i2 = t.files.find((f) => f.path.endsWith('E02.mkv')).index;
  const E2 = PACK['Serie.S01E02.mkv'];
  const before = (await first(e)).files.find((f) => f.index === i2);
  check('le fichier n\'est pas fini au début de l\'essai', before.progress < 1, before.progress);
  const t0 = Date.now();
  let r = await call(e, `/file/${hash}/${i2}`, { headers: { Range: 'bytes=1500000-1599999' } });
  const mid = (await first(e)).files.find((f) => f.index === i2);
  check('Range au milieu pendant le téléchargement : octets exacts', r.status === 206 && r.buf.equals(E2.subarray(1500000, 1600000)), `${r.status} len=${r.buf.length} en ${Date.now() - t0} ms`);
  check('… et le fichier n\'était pas encore complet (lecture attendue)', mid.progress < 1, 'progress=' + mid.progress);
  const hv = (await first(e)).files.find((f) => f.index === i2);
  check('have <= size, progress dans [0,1]', hv.have <= hv.size && hv.progress >= 0 && hv.progress <= 1, JSON.stringify(hv));
  // Lecture complète pendant l'arrivée
  r = await call(e, `/file/${hash}/${i2}`);
  check('lecture complète en cours de téléchargement : octets identiques', r.status === 200 && r.buf.equals(E2), `${r.status} len=${r.buf.length}`);
  // Fin du fichier lue en premier (suffixe)
  r = await call(e, `/file/${hash}/${i2}`, { headers: { Range: 'bytes=-4096' } });
  check('Range suffixe : 4096 derniers octets', r.status === 206 && r.buf.equals(E2.subarray(E2.length - 4096)));
  const all = await until(async () => { const x = await first(e); return x.files.every((f) => f.progress >= 1) ? x : null; }, 40000);
  check('le reste finit', !!all);
  e.proc.kill(); s.proc.kill();
}

// 3. Copie vers DEST (rclone) : pourcentages, copied, arborescence, octets, lecture ensuite. Deux torrents (dossier + fichier seul).
if (wants(3)) {
  console.log('\n== 3. Copie vers DEST ==');
  const dest = path.join(WORK, 'dest3');
  const log = path.join(WORK, 'rclone3.log');
  const s = await seeder('pack', 7103), s2 = await seeder('film.mkv', 7104);
  const e = await engine('e3', { DEST: dest, BWLIMIT: '7M', FAKE_RCLONE_LOG: log, FAKE_RCLONE_MS: '350' });
  await addTorrent(e, s); await addTorrent(e, s2);
  const seen = { pack: [], film: [] };
  let copiedAt = {};
  const ok = await until(async () => {
    const L = await list(e);
    for (const t of L.torrents) {
      const k = t.name === 'pack' ? 'pack' : 'film';
      if (t.copying !== null && seen[k].at(-1) !== t.copying) seen[k].push(t.copying);
      if (t.copied && !(k in copiedAt)) copiedAt[k] = t.copying;
      if (t.copied && t.copying !== null) check('copied=true => copying=null', false, `${t.copying}`);
    }
    return L.torrents.length === 2 && L.torrents.every((t) => t.copied) ? L : null;
  }, 90000, 100);
  check('les deux torrents sont copiés', !!ok, JSON.stringify(seen));
  for (const k of ['pack', 'film']) {
    const v = seen[k];
    check(`copying (${k}) a passé par des pourcentages croissants entre 0 et 100`, v.length >= 3 && v.every((x, i) => Number.isInteger(x) && x >= 0 && x <= 100 && (i === 0 || x >= v[i - 1])), JSON.stringify(v));
  }
  check('copying passe à null une fois copié', ok && ok.torrents.every((t) => t.copying === null && t.copied === true));
  for (const n of PACK_NAMES) {
    const f = path.join(dest, 'pack', n);
    check(`dest/pack/${n} : présent, octets identiques`, fs.existsSync(f) && fs.readFileSync(f).equals(PACK[n]));
  }
  check('dest/film.mkv : octets identiques (fichier seul à la racine)', fs.existsSync(path.join(dest, 'film.mkv')) && fs.readFileSync(path.join(dest, 'film.mkv')).equals(FILM));
  check('pas de fichier provisoire oublié', !fs.readdirSync(path.join(dest, 'pack')).some((n) => n.endsWith('.partial')));
  const rlog = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  check('rclone appelé avec copyto, --bwlimit 7M, --stats-one-line -v', /^copyto .*--bwlimit 7M --stats 5s --stats-one-line -v/m.test(rclog(rlog)), rlog.split('\n')[0]);
  check('4 appels rclone (3 + 1 fichiers)', rlog.trim().split('\n').length === 4, String(rlog.trim().split('\n').length));
  // Après la copie, le torrent reste lisible
  const t = ok.torrents.find((x) => x.name === 'pack');
  const r = await call(e, `/file/${t.hash}/${t.files.find((f) => f.path.endsWith('E01.mkv')).index}`);
  check('après la copie, /file lit toujours les bons octets', r.status === 200 && r.buf.equals(PACK['Serie.S01E01.mkv']));
  check('le torrent reste en partage (uploading)', t.state === 'uploading', t.state);
  const copiedJson = JSON.parse(fs.readFileSync(path.join(e.state, 'copied.json'), 'utf8'));
  check('copied.json écrit (clés en minuscules)', Object.keys(copiedJson).length === 2 && Object.keys(copiedJson).every((k) => /^[0-9a-f]{40}$/.test(k)));
  // Redémarrage : la mémoire de la copie survit, rien n'est recopié
  e.proc.kill(); await sleep(500);
  const nb = rlog.trim().split('\n').length;
  await restart(e);
  await sleep(14000);
  const after = await list(e);
  check('après redémarrage : toujours copied=true, pas de recopie', after.torrents.length === 2 && after.torrents.every((x) => x.copied) && fs.readFileSync(log, 'utf8').trim().split('\n').length === nb);
  e.proc.kill(); s.proc.kill(); s2.proc.kill();
}
function rclog(s) { return s; }

// 4. Suppression d'un torrent en cours de copie.
if (wants(4)) {
  console.log('\n== 4. /delete pendant une copie ==');
  const dest = path.join(WORK, 'dest4');
  const log = path.join(WORK, 'rclone4.log');
  const s = await seeder('pack', 7105);
  const e = await engine('e4', { DEST: dest, FAKE_RCLONE_LOG: log, FAKE_RCLONE_MS: '1500' });
  await addTorrent(e, s);
  const busy = await until(async () => { const x = await first(e); return x && x.copying !== null ? x : null; }, 60000, 100);
  check('la copie a démarré', !!busy, busy && String(busy.copying));
  await until(() => fs.existsSync(log), 10000, 50);
  const pids = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => +/pid=(\d+)/.exec(l)[1]);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  check('rclone tourne', alive(pids.at(-1)));
  const r = await call(e, '/delete', { body: { hash: busy.hash } });
  check('delete pendant la copie -> 200', r.status === 200 && r.json?.ok === true, r.status + ' ' + r.buf);
  check('liste vide', (await list(e)).torrents.length === 0);
  const dead = await until(() => !alive(pids.at(-1)), 8000, 200);
  check('rclone arrêté après la suppression', !!dead);
  check('fichiers supprimés du disque', !fs.existsSync(path.join(e.save, 'pack')));
  await sleep(14000); // la boucle de copie ne doit rien refaire
  const cj = fs.existsSync(path.join(e.state, 'copied.json')) ? JSON.parse(fs.readFileSync(path.join(e.state, 'copied.json'), 'utf8')) : {};
  check('rien marqué copié, pas de nouveau rclone', Object.keys(cj).length === 0 && fs.readFileSync(log, 'utf8').trim().split('\n').length === pids.length, JSON.stringify(cj));
  check('le moteur répond toujours', (await call(e, '/list')).status === 200);
  e.proc.kill(); s.proc.kill();
}

// 5. Arrêt brutal pendant un téléchargement, puis reprise (fichier de 48 Mo : librqbit n'écrit sa progression qu'tous les 16 Mo).
if (wants(5)) {
  console.log('\n== 5. Arrêt brutal pendant le téléchargement, reprise ==');
  const BIG = randomBytes(48_000_000);
  fs.writeFileSync(path.join(CONTENT, 'gros.mkv'), BIG);
  const s = await seeder('gros.mkv', 7106, 4_000_000);
  const e = await engine('e5');
  await addTorrent(e, s);
  const mid = await until(async () => { const x = await first(e); return x && x.progress > 0.55 && x.progress < 0.9 ? x : null; }, 40000, 100);
  check('téléchargement en cours (55-90 %)', !!mid, mid && String(mid.progress));
  await sleep(1000);
  const before = (await first(e)).progress;
  e.proc.kill(); // TerminateProcess : arrêt brutal
  await until(() => e.proc.exitCode !== null || e.proc.signalCode, 5000, 50);
  await sleep(300);
  check('moteur bien arrêté', await fetch(e.base + '/list').then(() => false, () => true));
  await restart(e);
  const t = await until(async () => { const x = await first(e); return x && x.files.length === 1 ? x : null; }, 20000, 100);
  check('après redémarrage : le torrent est toujours là', !!t);
  const back = await until(async () => { const x = await first(e); return x && x.progress >= 0.3 ? x : null; }, 20000, 100);
  check('… avec une progression conservée (>= 30 %, pas reparti de zéro)', !!back, `avant=${before.toFixed(3)}`);
  console.log(`INFO progression avant arrêt ${before.toFixed(3)}, juste après redémarrage ${back && back.progress.toFixed(3)}`);
  const fin = await until(async () => { const x = await first(e); return x.files.every((f) => f.progress >= 1) ? x : null; }, 60000, 200);
  check('le téléchargement se termine', !!fin);
  let good = false;
  if (fin) { const r = await call(e, `/file/${fin.hash}/0`); good = r.status === 200 && r.buf.equals(BIG); }
  check('octets identiques après reprise', good);
  e.proc.kill(); s.proc.kill();
}

// 6. Arrêt brutal pendant une copie : la copie recommence et finit.
if (wants(6)) {
  console.log('\n== 6. Arrêt brutal pendant la copie ==');
  const dest = path.join(WORK, 'dest6');
  const log = path.join(WORK, 'rclone6.log');
  const s = await seeder('film.mkv', 7107);
  const e = await engine('e6', { DEST: dest, FAKE_RCLONE_LOG: log, FAKE_RCLONE_MS: '700' });
  await addTorrent(e, s);
  const busy = await until(async () => { const x = await first(e); return x && x.copying !== null ? x : null; }, 60000, 100);
  check('la copie a démarré', !!busy);
  await until(() => fs.existsSync(log), 10000, 50);
  e.proc.kill();
  await sleep(500);
  const pid = +/pid=(\d+)/.exec(fs.readFileSync(log, 'utf8'))[1];
  // Le faux rclone peut survivre à son parent : on l'arrête par son PID (processus lancé par ce test).
  try { process.kill(pid); } catch {}
  await sleep(500);
  await restart(e);
  const t = await until(async () => { const x = await first(e); return x && x.copied ? x : null; }, 60000, 200);
  check('après redémarrage la copie recommence et finit (copied=true)', !!t);
  check('fichier à destination complet et identique', fs.existsSync(path.join(dest, 'film.mkv')) && fs.readFileSync(path.join(dest, 'film.mkv')).equals(FILM));
  e.proc.kill(); s.proc.kill();
}

// 7. rclone absent : le moteur ne plante pas, il le dit et réessaie.
if (wants(7)) {
  console.log('\n== 7. DEST défini mais rclone introuvable ==');
  const s = await seeder('film.mkv', 7108);
  const e = await engine('e7', { DEST: path.join(WORK, 'dest7'), PATH: path.dirname(process.execPath) });
  await addTorrent(e, s);
  await until(async () => (e.proc.text().includes('rclone introuvable') ? 1 : 0), 40000, 200);
  check('message « rclone introuvable » et moteur vivant', e.proc.text().includes('rclone introuvable') && (await call(e, '/list')).status === 200, e.proc.text().split('\n').filter((l) => l.includes('Copie')).join('|'));
  const t = await first(e);
  check('copied=false, copying=null', t.copied === false && t.copying === null);
  e.proc.kill(); s.proc.kill();
}

// 8. Effet réel de /prefer : pack2 = A.mkv (8 Mo) puis B.mkv (1 Mo), source bridée à 1 Mo/s. Avec et sans /prefer sur B.
if (wants(8)) {
  console.log('\n== 8. Effet de /prefer (avec / sans), pack2 : A 8 Mo puis B 1 Mo ==');
  fs.mkdirSync(path.join(CONTENT, 'pack2'), { recursive: true });
  fs.writeFileSync(path.join(CONTENT, 'pack2', 'A.mkv'), randomBytes(8_000_000));
  fs.writeFileSync(path.join(CONTENT, 'pack2', 'B.mkv'), randomBytes(1_000_000));
  const res = {};
  for (const mode of ['sans', 'avec']) {
    const s = await seeder('pack2', mode === 'sans' ? 7109 : 7110, 1_000_000);
    const e = await engine('e8' + mode);
    await addTorrent(e, s);
    const t = await until(async () => { const x = await first(e); return x && x.files.length === 2 ? x : null; }, 15000);
    const iB = t.files.find((f) => f.path.endsWith('B.mkv')).index, iA = t.files.find((f) => f.path.endsWith('A.mkv')).index;
    const t0 = Date.now();
    if (mode === 'avec') { const pr = await call(e, '/prefer', { body: { hash: t.hash, index: iB } }); console.log('INFO prefer ->', pr.status, pr.buf.toString()); }
    const out = await until(async () => {
      const x = await first(e);
      const b = x.files.find((f) => f.index === iB);
      if (process.env.TRACE) console.log('TRACE', mode, Date.now() - t0, x.files.map((f) => f.progress.toFixed(2)).join(' '));
      return b.progress >= 1 ? { ms: Date.now() - t0, a: x.files.find((f) => f.index === iA).progress } : null;
    }, 40000, 80);
    res[mode] = out;
    console.log(`INFO ${mode} /prefer : B fini après ${out && out.ms} ms, A à ${out && out.a.toFixed(2)}`);
    if (mode === 'avec') {
      const all = await until(async () => { const x = await first(e); return x.files.every((f) => f.progress >= 1) ? x : null; }, 40000, 200);
      check('/prefer B : A reprend ensuite et tout finit', !!all);
    }
    e.proc.kill(); s.proc.kill();
  }
  check('/prefer B : B arrive nettement plus vite qu\'sans /prefer (< 60 %)', res.avec && res.sans && res.avec.ms < res.sans.ms * 0.6, JSON.stringify(res));
}

console.log(`\nRésultat : ${pass} réussis, ${fail} échoués`);
stopAll();
process.exit(fail ? 1 : 0);
