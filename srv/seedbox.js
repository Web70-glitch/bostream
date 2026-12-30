// Seedbox ruTorrent facultative : authentification Digest, ruTorrent et fichiers ; et Prowlarr.
// L'adresse vient de BOSTREAM_SEEDBOX_URL. Sans elle, tout ce qui concerne la seedbox reste muet.
'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const store = require('./store');

const HOST = (process.env.BOSTREAM_SEEDBOX_URL || 'https://seedbox.invalid').replace(/\/+$/, '');
const configured = () => !!process.env.BOSTREAM_SEEDBOX_URL && !!creds().user;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const agent = new https.Agent({ keepAlive: true, maxSockets: 24 });
let challenge = null, nc = 0;

const creds = () => store.secrets().site || {};
const root = () => creds().user || 'local';

function authorization(method, uri) {
  if (!challenge) return null;
  const { user, password } = creds();
  if (challenge.basic) return 'Basic ' + Buffer.from(user + ':' + password).toString('base64');
  const cnonce = crypto.randomBytes(8).toString('hex');
  const count = (++nc).toString(16).padStart(8, '0');
  const response = md5([md5(user + ':' + challenge.realm + ':' + password), challenge.nonce, count, cnonce, 'auth',
    md5(method + ':' + uri)].join(':'));
  return 'Digest username="' + user + '", realm="' + challenge.realm + '", nonce="' + challenge.nonce + '", uri="' + uri +
    '", qop=auth, nc=' + count + ', cnonce="' + cnonce + '", response="' + response + '"' +
    (challenge.opaque ? ', opaque="' + challenge.opaque + '"' : '');
}

// Les identifiants de la seedbox ne partent qu'à la seedbox elle-même (même protocole, même nom, même port).
function ours(url) {
  try { return new URL(url).origin === new URL(HOST).origin; } catch (e) { return false; }
}

function raw(url, opt) {
  const u = new URL(url);
  const uri = u.pathname + u.search;
  const headers = Object.assign({}, opt.headers);
  const auth = ours(u) ? authorization(opt.method || 'GET', uri) : null;
  // La clé de l'API de fichiers remplace l'authentification du site : on ne l'écrase pas.
  if (auth && !headers.Authorization) headers.Authorization = auth;
  if (opt.body) headers['Content-Length'] = Buffer.byteLength(opt.body);
  return new Promise((ok, ko) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: opt.method || 'GET', headers, agent: lib === https ? agent : undefined }, (res) => ok({ res, req }));
    req.setTimeout(opt.timeout || 40000, () => {
      req.destroy(Object.assign(new Error('Délai dépassé'), { slow: !!(req.socket && !req.socket.connecting) }));
    });
    req.on('error', ko);
    req.end(opt.body);
  });
}

/* ---------- Politesse envers la seedbox ----------
   Une seedbox bannit vite une adresse trop insistante : jamais de connexion sans identifiants, plus rien après un
   mot de passe refusé, des essais de plus en plus rares quand elle ne répond pas, et pas de rafales pour les listes. */
const DOWN = /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND|Délai dépassé/;
const guard = { proven: '', refused: new Map(), fails: 0, wait: 0, apiWait: 0, trial: null };
const halt = (message) => Object.assign(new Error(message), { code: 'SEEDBOX_PAUSE' });

function check(sig, bearer) {
  if ((guard.refused.get(sig) || 0) > Date.now()) throw halt('La seedbox a refusé l’identification, nouvel essai dans une heure');
  if (guard.wait > Date.now() || (bearer && guard.apiWait > Date.now())) throw halt('La seedbox ne répond pas, nouvel essai plus tard');
}

// Deux échecs de suite : on se tait une minute, puis deux, quatre… jusqu'à une demi-heure.
function unreachable(e) {
  if (e.slow || !DOWN.test((e.code || '') + ' ' + e.message) || guard.wait > Date.now()) return;
  if (++guard.fails >= 2) guard.wait = Date.now() + Math.min(1800000, 60000 * 2 ** (guard.fails - 2));
}

function judge({ res }, sig, bearer) {
  guard.fails = 0;
  guard.wait = 0;
  if (res.statusCode === 429) {
    if (bearer) guard.apiWait = Date.now() + 60000; else guard.wait = Date.now() + 60000;
    return;
  }
  const no = res.statusCode === 401 && (bearer || /^(basic|digest)/i.test(res.headers['www-authenticate'] || ''));
  if (!no) { if (!bearer) guard.proven = sig; return; }
  // Le serveur bannit au cinquième refus : le premier (après le défi) arrête tout.
  guard.refused.set(sig, Date.now() + 3600000);
  guard.proven = '';
}

// La requête, avec la réponse au défi du serveur.
async function send(url, opt) {
  let r = await raw(url, opt);
  const www = r.res.headers['www-authenticate'] || '';
  if (r.res.statusCode === 401 && /^(basic|digest)/i.test(www)) {
    r.res.resume();
    if (/^Basic/i.test(www)) challenge = { basic: true };
    else {
      challenge = {};
      www.replace(/(\w+)=("([^"]*)"|[^,\s]+)/g, (m, k, v, q) => { challenge[k] = q !== undefined ? q : v; });
      nc = 0;
    }
    r = await raw(url, opt);
  }
  return r;
}

// Réponse en flux. Seuls les appels à la seedbox sont surveillés (pas ceux au portable de la maison).
async function open(url, opt = {}) {
  if (!ours(url)) return raw(url, opt);
  const bearer = (opt.headers || {}).Authorization;
  const { user, password } = creds();
  if (!bearer && !(user && password)) throw halt('Seedbox pas configurée');
  const sig = bearer || md5(user + ':' + password);
  // Tant qu'on ne sait pas que ça passe (démarrage, panne), une seule tentative à la fois.
  const unsure = () => guard.fails > 0 || (!bearer && guard.proven !== sig);
  while (guard.trial && unsure()) await guard.trial;
  check(sig, bearer);
  const attempt = (bearer ? raw(url, opt) : send(url, opt)).then((r) => { judge(r, sig, bearer); return r; }, (e) => { unreachable(e); throw e; });
  if (unsure()) {
    guard.trial = attempt;
    const done = () => { if (guard.trial === attempt) guard.trial = null; };
    attempt.then(done, done);
  }
  return attempt;
}

// Les listes et appels partent au compte-gouttes, cinq par seconde au plus. La lecture des vidéos n'attend pas.
let slot = 0;
function pace() {
  const at = Math.max(Date.now(), slot);
  slot = at + 200;
  return new Promise((ok) => setTimeout(ok, Math.max(0, at - Date.now())));
}

async function fetchAll(url, opt = {}) {
  if (ours(url)) await pace();
  const { res } = await open(url, opt);
  const chunks = [];
  let size = 0;
  for await (const c of res) {
    size += c.length;
    if (size > 30e6) throw new Error('Réponse trop grosse');
    chunks.push(c);
  }
  return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) };
}

/* ---------- Prowlarr ---------- */

const prowlarrBase = () => (store.secrets().prowlarr || {}).url || HOST + '/prowlarr';

async function refreshKey() {
  const r = await fetchAll(prowlarrBase() + '/initialize.json');
  const key = JSON.parse(r.body).apiKey;
  const s = store.secrets();
  s.prowlarr = { url: prowlarrBase(), apiKey: key };
  store.setSecrets(s);
  return key;
}

async function prowlarr(path, timeout) {
  let key = (store.secrets().prowlarr || {}).apiKey || await refreshKey();
  const go = () => fetchAll(prowlarrBase() + path, { headers: { 'X-Api-Key': key }, timeout });
  let r = await go();
  if (r.status === 401) { key = await refreshKey(); r = await go(); }
  if (r.status !== 200) throw new Error('Prowlarr a répondu ' + r.status);
  return JSON.parse(r.body);
}

// Les adresses données par Prowlarr peuvent désigner son adresse interne : on les ramène sur le site.
function prowlarrUrl(u) {
  const x = new URL(u), base = new URL(prowlarrBase());
  const path = x.pathname.startsWith(base.pathname) ? x.pathname : base.pathname.replace(/\/$/, '') + x.pathname;
  return base.origin + path + x.search;
}

async function torrentFile(url) {
  let r = await fetchAll(prowlarrUrl(url), { timeout: 60000 });
  if (r.status >= 300 && r.status < 400 && r.headers.location) {
    if (r.headers.location.startsWith('magnet:')) return { magnet: r.headers.location };
    r = await fetchAll(prowlarrUrl(r.headers.location), { timeout: 60000 });
  }
  if (r.status !== 200 || r.body[0] !== 0x64) throw new Error('Le tracker n’a pas fourni le fichier torrent');
  return { file: r.body };
}

/* ---------- ruTorrent ---------- */

const RU = HOST + '/rutorrent';

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// Appel XML-RPC direct à rTorrent : réponses lues en liste à plat de valeurs.
async function call(method, ...params) {
  const body = '<?xml version="1.0"?><methodCall><methodName>' + method + '</methodName><params>' +
    params.map((p) => '<param><value>' + (Number.isInteger(p) ? '<i8>' + p + '</i8>' : '<string>' + xml(p) + '</string>') + '</value></param>').join('') +
    '</params></methodCall>';
  const r = await fetchAll(RU + '/plugins/httprpc/action.php', { method: 'POST', body, headers: { 'Content-Type': 'text/xml' } });
  const text = r.body.toString();
  if (r.status !== 200 || text.includes('<fault>')) throw new Error('rTorrent a refusé ' + method);
  return [...text.matchAll(/<(string|i4|i8|int)>([\s\S]*?)<\/\1>|<string\/>/g)].map((m) => m[1] === 'string' ? unxml(m[2]) : m[1] ? +m[2] : '');
}

// Les fichiers d'un torrent, avec leur avancement.
async function torrentFiles(hash) {
  const v = await call('f.multicall', hash, '', 'f.path=', 'f.size_chunks=', 'f.completed_chunks=', 'f.priority=', 'f.size_bytes=');
  const out = [];
  for (let i = 0; i + 4 < v.length; i += 5) {
    out.push({ index: out.length, path: String(v[i]), chunks: v[i + 1], done: v[i + 2], priority: v[i + 3], size: v[i + 4] });
  }
  return out;
}

async function setPriorities(hash, wanted) {
  for (const [index, priority] of wanted) await call('f.priority.set', hash + ':f' + index, priority);
  if (wanted.length) await call('d.update_priorities', hash);
}

// La liste des torrents est demandée de partout à la fois : gardée trois secondes, oubliée dès qu'on change quelque chose.
let listed = null;
const relist = () => { listed = null; };

async function rpc(form) {
  const asked = fetchAll(RU + '/plugins/httprpc/action.php', {
    method: 'POST', body: new URLSearchParams(form).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  const r = await (form.mode === 'list' ? asked : asked.finally(relist));
  if (r.status !== 200) throw new Error('rTorrent a répondu ' + r.status);
  return JSON.parse(r.body.toString() || 'null');
}

function torrents() {
  if (!configured()) return Promise.resolve([]);
  if (listed && listed.until > Date.now()) return listed.value;
  const entry = listed = { value: readTorrents(), until: Date.now() + 3000 };
  entry.value.catch(() => { if (listed === entry) relist(); });
  return entry.value;
}

async function readTorrents() {
  const d = await rpc({ mode: 'list' });
  return Object.entries((d && d.t) || {}).map(([hash, f]) => ({
    hash,
    open: f[0] === '1', active: f[3] === '1',
    name: f[4], size: +f[5], done: +f[8], uploaded: +f[9],
    up: +f[11], down: +f[12], label: decodeURIComponent(f[14] || ''),
    path: f.find((x) => typeof x === 'string' && x.startsWith('/home/')) || ''
  }));
}

async function diskSpace() {
  const r = await fetchAll(RU + '/plugins/diskspace/action.php');
  return JSON.parse(r.body);
}

async function addTorrent({ file, magnet, dir }) {
  if (!configured()) throw new Error('Aucune destination pour ce téléchargement : vérifie que le relais répond et qu’il reste de la place');
  let body, type;
  if (magnet) {
    body = new URLSearchParams({ url: magnet, label: 'bostream' }).toString();
    type = 'application/x-www-form-urlencoded';
  } else {
    const b = '----bostream' + crypto.randomBytes(12).toString('hex');
    type = 'multipart/form-data; boundary=' + b;
    body = Buffer.concat([
      // « dir » : le torrent reprend des données déjà en place, rTorrent les revérifie.
      Buffer.from((dir ? '--' + b + '\r\nContent-Disposition: form-data; name="dir_edit"\r\n\r\n' + dir + '\r\n' : '') +
        '--' + b + '\r\nContent-Disposition: form-data; name="label"\r\n\r\nbostream\r\n--' + b +
        '\r\nContent-Disposition: form-data; name="torrent_file"; filename="bostream.torrent"\r\nContent-Type: application/x-bittorrent\r\n\r\n'),
      file, Buffer.from('\r\n--' + b + '--\r\n')
    ]);
  }
  const r = await fetchAll(RU + '/php/addtorrent.php', { method: 'POST', body, headers: { 'Content-Type': type }, timeout: 60000 }).finally(relist);
  const answer = String(r.headers.location || '') + r.body.toString().slice(0, 300);
  if (r.status >= 400 || /Failed/i.test(answer)) throw new Error('ruTorrent a refusé le torrent');
}

/* ---------- Fichiers ---------- */

const decodeHtml = (s) => s.replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Liste un dossier du compte : [{ name, path, dir }].
async function list(path) {
  if (!configured()) return [];
  const r = await fetchAll(HOST + '/dl/home?p=' + encodeURIComponent(path));
  if (r.status !== 200) throw new Error('Listing refusé (' + r.status + ')');
  const html = r.body.toString();
  const seen = new Map();
  const re = /href="\/dl\/home\?p=([^"&]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const p = decodeURIComponent(m[1]);
    if (p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')) {
      seen.set(p, { name: p.slice(path.length + 1), path: p, dir: false });
    }
  }
  const folders = new Set((html.match(/data-folder="[^"]*"/g) || []).map((x) => decodeHtml(x.slice(13, -1))));
  seen.forEach((e) => { e.dir = folders.has(e.name) || !/\.[a-z0-9]{2,4}$/i.test(e.name); });
  return Array.from(seen.values());
}

/* ---------- API des fichiers : tous les comptes du serveur ---------- */

const apiKey = () => (store.secrets().api || {}).key || '';
const API = HOST + '/html/api/v1/';

async function apiList(path) {
  if (!apiKey()) throw halt('Clé API absente');
  const r = await fetchAll(API + 'files.php?path=' + encodeURIComponent(path), { headers: { Authorization: 'Bearer ' + apiKey() }, timeout: 30000 });
  if (r.status !== 200) throw Object.assign(new Error('L’API de fichiers a répondu ' + r.status), { status: r.status });
  return JSON.parse(r.body).entries || [];
}

// Un fichier à lire : un chemin de mon compte, ou « api:compte/... » pour l'API.
function openFile(ref, opt = {}) {
  if (ref.startsWith('nas:')) return require('./nas').open(ref, opt);
  if (!ref.startsWith('api:')) return open(fileUrl(ref), opt);
  if (!apiKey()) return Promise.reject(halt('Clé API absente'));
  const headers = Object.assign({}, opt.headers, { Authorization: 'Bearer ' + apiKey() });
  return open(API + 'download.php?path=' + encodeURIComponent(ref.slice(4)), Object.assign({}, opt, { headers }));
}

// /dl/home sert aussi bien les fichiers rangés par un rangement automatique que les téléchargements.
const fileUrl = (path) => HOST + '/dl/home?p=' + encodeURIComponent(path);

module.exports = { configured, pace, call, torrentFiles, setPriorities, apiKey, apiList, openFile, HOST, root, open, fetchAll, prowlarr, refreshKey, torrentFile, torrents, rpc, addTorrent, diskSpace, list, fileUrl };
