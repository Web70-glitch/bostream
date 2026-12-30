// L'entrée depuis l'extérieur : un compte, et des adresses signées pour les vidéos.
// Tant qu'aucun compte n'existe, le mot de passe du site protège la création du premier.
// Rien de tout cela ne concerne les accès depuis la maison (adresse IP du serveur).
'use strict';

const crypto = require('crypto');
const store = require('./store');
const auth = require('./auth');

const SITE = (process.env.BOSTREAM_SITE_HOST || '').toLowerCase();
const MEDIA = (process.env.BOSTREAM_MEDIA_HOST || '').toLowerCase();
const DAY = 864e5;
const VIDEO = ['/api/play/stream', '/api/play/direct', '/api/tv/stream'];

const conf = () => store.secrets().public || {};
const sign = (text) => crypto.createHmac('sha256', conf().key).update(text).digest('base64url');
const make = (value, ms) => { const body = value + '.' + (Date.now() + ms); return body + '.' + sign(body); };
function read(token) {
  const [value, until, mac] = String(token || '').split('.');
  if (!mac) return null;
  const good = sign(value + '.' + until);
  const a = Buffer.from(mac), b = Buffer.from(good);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return +until > Date.now() ? value : null;
}
// Ticket vidéo : chiffré (il ne montre pas la session) et valable pour cette vidéo seulement.
// Un ticket HLS vaut pour la liste et ses morceaux, mais toujours pour ce fichier seulement.
const HLS = ['/api/hls/index', '/api/hls/seg'];
const key = (url) => url.pathname === '/api/tv/stream' ? 'c' : 'f';
const single = (url) => url.searchParams.getAll(key(url)).length === 1;
const target = (url) => (HLS.includes(url.pathname) ? '/api/hls' : url.pathname) + '|' + url.searchParams.get(key(url));
const aes = () => crypto.createHash('sha256').update('ticket' + conf().key).digest();
function seal(sid, url) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', aes(), iv);
  c.setAAD(Buffer.from(target(url)));
  const body = Buffer.concat([c.update(sid + '.' + (Date.now() + DAY / 2)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}
function unseal(ticket, url) {
  try {
    const b = Buffer.from(String(ticket || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', aes(), b.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(target(url)));
    d.setAuthTag(b.subarray(12, 28));
    const [sid, until] = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString().split('.');
    return +until > Date.now() ? sid : null;
  } catch (e) { return null; }
}
const cookie = (req, name) => ((req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '=')) || '').slice(name.length + 1);

// Six essais ratés par adresse, puis un quart d'heure d'attente ; et un plafond pour tout le monde.
const tries = new Map();
let total = { n: 0, since: 0 };
function blocked(ip) {
  if (Date.now() - total.since > 3600000) total = { n: 0, since: Date.now() };
  const t = tries.get(ip);
  return total.n > 100 || !!(t && t.n >= 6 && t.until > Date.now());
}
function missed(ip) {
  const t = tries.get(ip);
  const n = t && t.until > Date.now() ? t.n + 1 : 1;
  tries.set(ip, { n, until: Date.now() + 900000 });
  total.n++;
  // Table pleine : les périmés puis les plus anciens partent, jamais tout d'un coup.
  if (tries.size > 5000) {
    tries.forEach((x, k) => { if (x.until < Date.now()) tries.delete(k); });
    while (tries.size > 4500) tries.delete(tries.keys().next().value);
  }
}

const page = (message) => '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Bostream</title>' +
  '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0e16;color:#f1f0f6;font:600 16px system-ui,sans-serif}form{width:min(320px,86vw);display:grid;gap:14px;text-align:center}' +
  'h1{margin:0 0 8px;font:600 34px Georgia,serif}input,button{height:50px;border-radius:12px;font:inherit;padding:0 16px}input{border:1px solid #2c2f45;background:#14151f;color:inherit;text-align:center}button{border:0;background:#f5b942;color:#14100a;cursor:pointer}p{margin:0;color:#ff8a80;font-size:14px}</style>' +
  '<form method="post" action="/acces"><h1>Bostream</h1><input type="password" name="password" placeholder="Mot de passe" autocomplete="current-password" required autofocus><button>Entrer</button>' + (message ? '<p>' + message + '</p>' : '') + '</form></html>';

function html(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }).end(body);
}

// Rend true si la demande a reçu sa réponse ici et ne doit pas aller plus loin.
function handle(req, res, url) {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!SITE || (host !== SITE && host !== MEDIA)) return false;
  const end = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text); return true; };
  // La clé qui signe les tickets est tirée au premier passage.
  if (!conf().key) { const s = store.secrets(); s.public = Object.assign({}, s.public, { key: crypto.randomBytes(32).toString('hex') }); store.setSecrets(s); }
  if (!conf().password && !auth.accounts().length) return end(503, 'Accès extérieur pas encore configuré');
  res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  res.setHeader('Referrer-Policy', 'same-origin');

  // Les vidéos : uniquement une lecture, avec un ticket qui désigne la session de celui qui l'a demandée.
  if (host === MEDIA) {
    const sid = req.method === 'GET' && (VIDEO.includes(url.pathname) || HLS.includes(url.pathname)) && single(url) && unseal(url.searchParams.get('k'), url);
    if (!sid) return end(403, 'Interdit');
    // Le lecteur HLS va chercher les morceaux depuis la page du site : on l'y autorise, lui seul.
    res.setHeader('Access-Control-Allow-Origin', 'https://' + SITE);
    req.headers.cookie = 'vs=' + sid;
    return false;
  }

  // Seule l'adresse ajoutée par notre frontal est crue (la dernière de la liste).
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const members = auth.accounts().length;
  const account = auth.accountOf(auth.current(req));
  if (!members && req.method === 'POST' && url.pathname === '/acces') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      if (blocked(ip)) return html(res, 429, page('Trop d’essais, réessaie dans un quart d’heure.'));
      if (!store.verify(new URLSearchParams(body).get('password') || '', conf().password)) { missed(ip); return html(res, 403, page('Mot de passe incorrect.')); }
      tries.delete(ip);
      res.writeHead(303, { Location: '/', 'Set-Cookie': 'vg=' + make('ok', 30 * DAY) + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + 30 * 86400 }).end();
    });
    return true;
  }
  if (members) {
    if (auth.PUBLIC(url.pathname)) return false;
    if (!account) {
      if (url.pathname.startsWith('/api/')) return end(401, JSON.stringify({ error: 'Connexion requise' }));
      res.writeHead(302, { Location: '/connexion', 'Cache-Control': 'no-store' }).end();
      return true;
    }
    if (url.pathname.startsWith('/api/admin') && account.role !== 'owner') return end(403, JSON.stringify({ error: 'Réservé au propriétaire' }));
  } else {
    if (read(cookie(req, 'vg')) !== 'ok') {
      if (url.pathname.startsWith('/api/')) return end(401, JSON.stringify({ error: 'Accès réservé' }));
      html(res, 200, page(''));
      return true;
    }
    if (url.pathname === '/' || url.pathname === '/connexion') { res.writeHead(302, { Location: '/inscription' }).end(); return true; }
  }
  // Connecté : la vidéo part sur l'autre nom, avec son ticket.
  const sid = cookie(req, 'vs');
  if (MEDIA && req.method === 'GET' && VIDEO.includes(url.pathname) && sid) {
    if (!single(url)) return end(400, 'Adresse invalide');
    url.searchParams.set('k', seal(sid, url));
    res.writeHead(307, { Location: 'https://' + MEDIA + url.pathname + url.search, 'Cache-Control': 'no-store' }).end();
    return true;
  }
  return false;
}

const ticket = (sid, f) => seal(sid, new URL('http://x/api/hls/index?f=' + encodeURIComponent(f)));

module.exports = { handle, ticket, SITE, MEDIA };
