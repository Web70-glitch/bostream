// Diffuser sur une télé ou une enceinte du réseau (UPnP / DLNA) : le serveur la trouve, lui donne une adresse signée et la commande.
'use strict';

const dgram = require('dgram');
const crypto = require('crypto');
const store = require('./store');

const fail = (status, message) => Object.assign(new Error(message), { status });
const AV = 'urn:schemas-upnp-org:service:AVTransport:1';
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

/* ---------- Adresses signées : la télé n'a pas de session ---------- */

const secret = () => {
  const { db, save } = store;
  if (!db.castKey) { db.castKey = crypto.randomBytes(32).toString('hex'); save(); }
  return db.castKey;
};
const mac = (body) => crypto.createHmac('sha256', secret()).update(body).digest('base64url');
const sign = (file, ms) => { const body = Buffer.from(JSON.stringify({ f: file, e: Date.now() + ms })).toString('base64url'); return body + '.' + mac(body); };
function verify(token) {
  const [body, m] = String(token || '').split('.');
  if (!body || !m) return null;
  const good = Buffer.from(mac(body)), got = Buffer.from(m);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try { const d = JSON.parse(Buffer.from(body, 'base64url')); return d.e > Date.now() ? d.f : null; } catch (e) { return null; }
}

/* ---------- Découverte (SSDP) ---------- */

let cache = { at: 0, list: [] };
const known = new Map();

function parseDescription(xml, location) {
  const name = (/<friendlyName>([^<]+)<\/friendlyName>/.exec(xml) || [])[1];
  const svc = /<service>[\s\S]*?<serviceType>urn:schemas-upnp-org:service:AVTransport:1<\/serviceType>[\s\S]*?<controlURL>([^<]+)<\/controlURL>[\s\S]*?<\/service>/.exec(xml);
  if (!name || !svc) return null;
  return { name: name.replace(/&amp;/g, '&'), control: new URL(svc[1], location).href };
}

function search(ms = 2200) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const msg = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2', 'ST: urn:schemas-upnp-org:device:MediaRenderer:1', '', ''].join('\r\n'));
    sock.on('message', (m) => { const loc = /^location:\s*(\S+)/im.exec(m.toString()); if (loc) found.set(loc[1], 1); });
    sock.on('error', () => {});
    sock.bind(0, () => { try { sock.send(msg, 1900, '239.255.255.250'); setTimeout(() => { try { sock.send(msg, 1900, '239.255.255.250'); } catch (e) { /* pas de réseau */ } }, 600); } catch (e) { /* pas de réseau */ } });
    setTimeout(() => { try { sock.close(); } catch (e) { /* déjà fermé */ } resolve([...found.keys()]); }, ms);
  });
}

async function devices(force) {
  if (!force && Date.now() - cache.at < 30000) return cache.list;
  const locations = await search();
  const list = [];
  await Promise.all(locations.map(async (loc) => {
    try {
      const u = new URL(loc);
      if (!/^https?:$/.test(u.protocol)) return;
      const r = await fetch(loc, { signal: AbortSignal.timeout(3000) });
      const d = parseDescription(await r.text(), loc);
      if (!d) return;
      const id = crypto.createHash('sha1').update(d.control).digest('hex').slice(0, 12);
      known.set(id, d);
      list.push({ id, name: d.name });
    } catch (e) { /* appareil muet : on l'ignore */ }
  }));
  cache = { at: Date.now(), list: list.sort((a, b) => a.name.localeCompare(b.name)) };
  return cache.list;
}

/* ---------- Commandes (SOAP) ---------- */

async function soap(dev, action, args) {
  const body = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:' + action + ' xmlns:u="' + AV + '">' +
    Object.entries(args).map(([k, v]) => '<' + k + '>' + (k === 'CurrentURIMetaData' ? esc(v) : esc(v)) + '</' + k + '>').join('') + '</u:' + action + '></s:Body></s:Envelope>';
  const r = await fetch(dev.control, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: '"' + AV + '#' + action + '"' }, body, signal: AbortSignal.timeout(8000) });
  const text = await r.text();
  if (!r.ok) throw fail(502, 'L’appareil a refusé la commande (' + action + ')' + ((/<errorDescription>([^<]+)/.exec(text) || [])[1] ? ' : ' + RegExp.$1 : ''));
  return text;
}

const MIME = { mkv: 'video/x-matroska', mp4: 'video/mp4', m4v: 'video/mp4', avi: 'video/x-msvideo', webm: 'video/webm', ts: 'video/mp2t', mov: 'video/quicktime' };
const clock = (s) => { s = Math.max(0, Math.round(s)); return String(Math.floor(s / 3600)).padStart(1, '0') + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const device = (id) => known.get(id) || (() => { throw fail(404, 'Appareil introuvable : relance la recherche'); })();

async function play(id, url, title, ext, at) {
  const dev = device(id);
  const mime = MIME[ext] || 'video/mp4';
  const meta = '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>' + esc(title) +
    '</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:' + mime + ':*">' + esc(url) + '</res></item></DIDL-Lite>';
  await soap(dev, 'SetAVTransportURI', { InstanceID: 0, CurrentURI: url, CurrentURIMetaData: meta });
  await soap(dev, 'Play', { InstanceID: 0, Speed: 1 });
  if (at > 5) { await new Promise((r) => setTimeout(r, 1500)); await soap(dev, 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: clock(at) }).catch(() => {}); }
  return { ok: true };
}

async function control(id, action, t) {
  const dev = device(id);
  if (action === 'pause') await soap(dev, 'Pause', { InstanceID: 0 });
  else if (action === 'play') await soap(dev, 'Play', { InstanceID: 0, Speed: 1 });
  else if (action === 'stop') await soap(dev, 'Stop', { InstanceID: 0 });
  else if (action === 'seek') await soap(dev, 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: clock(+t || 0) });
  else throw fail(400, 'Commande inconnue');
  return { ok: true };
}

async function status(id) {
  const dev = device(id);
  const pos = await soap(dev, 'GetPositionInfo', { InstanceID: 0 });
  const st = await soap(dev, 'GetTransportInfo', { InstanceID: 0 });
  const sec = (v) => { const m = /(\d+):(\d+):(\d+)/.exec(v || ''); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };
  return { state: (/<CurrentTransportState>([^<]+)/.exec(st) || [])[1] || '', t: sec((/<RelTime>([^<]+)/.exec(pos) || [])[1]), duration: sec((/<TrackDuration>([^<]+)/.exec(pos) || [])[1]) };
}

module.exports = { devices, play, control, status, sign, verify, parseDescription, soap, known };
