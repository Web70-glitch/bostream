// Compression gzip des textes (pages, styles, scripts, réponses de l'API) : la bibliothèque passe de 3 Mo à 500 Ko,
// ce qui compte au téléphone. Les vidéos et les images ne passent jamais par ici.
'use strict';

const fs = require('fs');
const zlib = require('zlib');

const accepts = (req) => /\bgzip\b/.test((req && req.headers['accept-encoding']) || '');
const files = new Map(); // chemin -> { etag, body } déjà compressé

// Envoie un fichier texte compressé ; rend false si le navigateur n'en veut pas.
function file(req, res, p, stat, etag, headers) {
  if (!accepts(req) || stat.size < 1400 || stat.size > 5e6) return false;
  const tag = etag.slice(0, -1) + '-gz"';
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, { ETag: tag, Vary: 'Accept-Encoding' }).end(); return true; }
  const send = (body) => {
    res.writeHead(200, Object.assign({}, headers, { 'Content-Length': body.length, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', ETag: tag }));
    res.end(body);
  };
  const kept = files.get(p);
  if (kept && kept.etag === etag) { send(kept.body); return true; }
  fs.readFile(p, (err, data) => {
    if (err) return res.destroy();
    zlib.gzip(data, { level: 9 }, (e, body) => {
      if (e) return res.destroy();
      files.set(p, { etag, body });
      send(body);
    });
  });
  return true;
}

// Termine une réponse JSON, compressée quand elle en vaut la peine.
function json(res, status, headers, text) {
  if (!accepts(res.req) || text.length < 1400) { res.writeHead(status, headers); res.end(text); return; }
  res.writeHead(status, Object.assign({ 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }, headers));
  zlib.gzip(text, { level: 5 }, (e, body) => (e ? res.destroy() : res.end(body)));
}

module.exports = { file, json };
