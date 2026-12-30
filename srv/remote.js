// Tout ffmpeg qui fabrique de l'image, du son ou des sous-titres tourne sur le relais.
'use strict';

const http = require('http');
const nas = require('./nas');

const fail = (status, message) => Object.assign(new Error(message), { status });

// job : { pre, input, post, patience } -> le flux produit (réponse 200 du relais). Pas de délai : une pause peut durer des heures.
function ffmpeg(job, signal) {
  return new Promise((ok, ko) => {
    const t = nas.target();
    if (!t.url || !t.token) return ko(fail(503, 'Le relais n’est pas configuré'));
    const body = JSON.stringify(job);
    const req = http.request(t.url + '/ffmpeg', {
      method: 'POST', signal,
      headers: { Authorization: 'Bearer ' + t.token, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      if (res.statusCode === 200) return ok(res);
      let text = '';
      res.on('data', (c) => { if (text.length < 2000) text += c; });
      res.on('end', () => {
        let m = '';
        try { m = JSON.parse(text).error; } catch (e) { /* pas du JSON */ }
        ko(fail(res.statusCode === 503 ? 503 : 502, m || 'Le relais a refusé'));
      });
    });
    req.on('error', () => ko(fail(502, 'Le relais ne répond pas')));
    req.end(body);
  });
}

// Les autres demandes au relais : la réponse brute, son texte ou son JSON.
function open(method, route, headers, body) {
  return new Promise((ok, ko) => {
    const t = nas.target();
    if (!t.url || !t.token) return ko(fail(503, 'Le relais n’est pas configuré'));
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(t.url + route, {
      method, headers: Object.assign({ Authorization: 'Bearer ' + t.token }, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, headers || {})
    }, (res) => {
      if (res.statusCode < 300) return ok(res);
      let text = '';
      res.on('data', (c) => { if (text.length < 2000) text += c; });
      res.on('end', () => {
        let m = '';
        try { m = JSON.parse(text).error; } catch (e) { /* pas du JSON */ }
        ko(fail(res.statusCode === 503 || res.statusCode === 404 ? res.statusCode : 502, m || 'Le relais a refusé'));
      });
    });
    req.on('error', () => ko(fail(502, 'Le relais ne répond pas')));
    req.setTimeout(90000, () => req.destroy(new Error('trop long')));
    req.end(data || undefined);
  });
}
function text(route, method, body) {
  return open(method || 'GET', route, {}, body).then((res) => new Promise((ok, ko) => {
    let out = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { out += c; });
    res.on('end', () => ok(out));
    res.on('error', ko);
  }));
}
const json = (method, route, body) => text(route, method, body).then(JSON.parse);

module.exports = { ffmpeg, open, text, json };
