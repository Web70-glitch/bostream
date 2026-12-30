// Serveur de Bostream, sans dépendance : node server.js puis http://localhost:4173
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const api = require('./srv/api');
const play = require('./srv/play');
const store = require('./srv/store');
const gate = require('./srv/gate');
const auth = require('./srv/auth');
const cast = require('./srv/cast');
const squeeze = require('./srv/squeeze');
const setup = require('./srv/setup');
const setupPage = require('./srv/setuppage');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 4173;
// Sur le PC on n'écoute que la machine ; sur un serveur, HOST=0.0.0.0.
const BIND = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.apk': 'application/vnd.android.package-archive', '.json': 'application/json; charset=utf-8'
};

function send(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
}

function file(req, res, p, cache) {
  fs.stat(p, (err, stat) => {
    if (err || !stat.isFile()) return send(res, 404, 'Introuvable');
    // Aucune page ne s'affiche dans le cadre d'un autre site (posé avant les réponses 304, qui le transmettent aussi).
    if (/\.html$/i.test(p)) res.setHeader('X-Frame-Options', 'DENY');
    const etag = '"' + stat.size.toString(36) + '-' + Math.round(stat.mtimeMs).toString(36) + '"';
    if (req.headers['if-none-match'] === etag) return res.writeHead(304).end();
    const headers = {
      'Content-Type': TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size, 'Cache-Control': cache || 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff'
    };
    if (/\.(html|css|js|json|svg)$/i.test(p) && squeeze.file(req, res, p, stat, etag, headers)) return;
    res.writeHead(200, headers);
    fs.createReadStream(p).on('error', () => res.destroy()).pipe(res);
  });
}

// La configuration du navigateur vient du serveur : la clé TMDB est celle de cette installation.
// Depuis l'extérieur et sans session, elle n'est pas donnée.
function sendConfig(req, res) {
  const key = process.env.TMDB_KEY || (store.secrets().tmdb || {}).key || '';
  const open = !auth.outside(req) || !!auth.current(req);
  const safe = (v) => String(v).replace(/[^A-Za-z0-9.:-]/g, '');
  res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
    .end("window.BOSTREAM_CONFIG = { apiKey: '" + (open ? safe(key) : '') + "', language: 'fr-FR', region: 'FR', publicHost: '" + safe(gate.SITE) + "' };");
}

// N'accepte que les adresses locales : protège contre une page web qui viserait le serveur par un faux nom.
const LOCAL = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+|[a-z0-9-]+\.(local|lan|home|home\.arpa))(:\d+)?$/i;
// Une adresse « de la maison » n'est crue que si l'appelant y est vraiment : sans cela, un port ouvert sur Internet
// laisserait entrer sans compte quiconque annonce un nom local.
const NEAR = /^(::1$|(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|f[cd]|fe80:)/i;

const visitor = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();

// Une requête tordue reçoit une erreur, elle n'arrête pas le serveur.
const server = http.createServer((req, res) => {
  try { route(req, res); } catch (e) {
    console.log('Requête refusée :', e.message);
    if (!res.headersSent) send(res, 400, 'Demande illisible'); else res.destroy();
  }
});
function route(req, res) {
  const host = String(req.headers.host || '').toLowerCase();
  const published = !!gate.SITE && (host === gate.SITE || host === gate.MEDIA);
  if (!published && !(LOCAL.test(host) && NEAR.test(String(req.socket.remoteAddress)) && NEAR.test(visitor(req)))) return send(res, 403, 'Interdit');
  let url, rel;
  try {
    url = new URL(req.url, 'http://localhost');
    rel = decodeURIComponent(url.pathname);
  } catch (e) {
    return send(res, 400, 'Adresse invalide');
  }
  if (rel.includes('\0')) return send(res, 400, 'Adresse invalide');
  if (setup.handle(req, res, url, setupPage)) return;
  if (rel === '/js/config.js') return sendConfig(req, res);
  // Adresse signée donnée à une télé (voir srv/cast.js) : pas de session, mais valable peu de temps.
  const casted = /^\/cast\/([^/]+)\/video\.\w+$/.exec(rel);
  if (casted) {
    const f = cast.verify(casted[1]);
    if (!f) return send(res, 403, 'Lien expiré');
    return play.proxy(req, res, require('./srv/media').filePath(f)).catch(() => res.destroy());
  }
  if (gate.handle(req, res, url)) return;
  if (auth.handle(req, res, url)) return;
  if (rel.startsWith('/api/')) return api.handle(req, res, url);
  // L'application Android, et la version publiée écrite à côté (depuis l'administration).
  if (rel === '/bostream.apk') {
    res.setHeader('Content-Disposition', 'attachment; filename="bostream.apk"');
    return file(req, res, path.join(store.DIR, 'bostream.apk'));
  }
  if (rel === '/bostream.json') return file(req, res, path.join(store.DIR, 'bostream.json'), 'no-store');
  const relay = /^\/relay\/(\w+)$/.exec(rel);
  if (relay) return play.relay(req, res, relay[1]).catch(() => res.destroy());

  // Seuls ces dossiers sont publics.
  const asset = /^\/(css|js|avatars)\//.exec(rel);
  if (asset) {
    const p = path.join(ROOT, rel);
    if (!p.startsWith(path.join(ROOT, asset[1]) + path.sep)) return send(res, 403, 'Interdit');
    return file(req, res, p, asset[1] === 'avatars' ? 'max-age=604800' : 'no-cache');
  }
  // Les téléchargements hors ligne : leur page, et son service worker (servi à la racine pour couvrir /hors-ligne).
  if (rel === '/hors-ligne') return file(req, res, path.join(ROOT, 'hors-ligne.html'));
  if (rel === '/hors-ligne-sw.js') return file(req, res, path.join(ROOT, 'js', 'offline-sw.js'));
  // Toute autre adresse sans extension est une page de l'application.
  if (!path.extname(rel) && !/^\/(data|srv|_)/.test(rel)) return file(req, res, path.join(ROOT, 'index.html'));
  send(res, 404, 'Introuvable');
}

server.listen(PORT, BIND, () => {
  play.setPort(PORT);
  setup.installCode();
  require('./srv/follow').start();
  console.log('Bostream est ouvert sur http://localhost:' + PORT);
});

['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => { store.flush(); process.exit(0); }));
