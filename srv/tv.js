// La télé : la TNT de la 1 à la 24, les flux pris dans une liste M3U, le programme dans un fichier XMLTV.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const remote = require('./remote');
const store = require('./store');

const DEFAULT = '';   // aucune liste fournie : chacun colle la sienne dans l’administration
const FILE = path.join(store.DIR, 'tv.m3u');          // une liste collée à la main dans l'administration
const EPG = process.env.BOSTREAM_EPG_URL || '';   // programme (XMLTV zippé), facultatif

// Numéro, nom, identifiant dans la liste des flux, identifiant dans le programme.
const TNT = [
  [1, 'TF1', 'TF1'], [2, 'France 2', 'France2'], [3, 'France 3', 'France3'], [4, 'France 4', 'France4'], [5, 'France 5', 'France5'], [6, 'M6', 'M6'],
  [7, 'Arte', 'arte', 'Arte'], [8, 'LCP', 'LCP', 'LaChaineParlementaire'], [9, 'W9', 'W9'], [10, 'TMC', 'TMC'], [11, 'TFX', 'TFX', 'NT1'], [12, 'Gulli', 'Gulli'],
  [13, 'BFM TV', 'BFMTV'], [14, 'CNEWS', 'CNews'], [15, 'LCI', 'LCI'], [16, 'franceinfo', 'Franceinfo', 'FranceInfo'], [17, 'CSTAR', 'CStar'], [18, 'T18', 'T18'],
  [19, 'NOVO19', 'NOVO19'], [20, 'TF1 Séries Films', 'TF1SeriesFilms'], [21, 'L’Équipe', 'LEquipe', 'LEquipe21'], [22, '6ter', '6ter'],
  [23, 'RMC Story', 'RMCStory', 'Numero23'], [24, 'RMC Découverte', 'RMCDecouverte']
].map(([num, name, m3u, epg]) => ({ num, name, m3u: m3u.toLowerCase(), epg: (epg || m3u) + '.fr', id: 'c' + num }));

let cache = { at: 0, key: '', channels: [] };

// Jamais d'adresse de la maison : une liste ne doit pas pouvoir viser le réseau local.
function allowed(u) {
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) && !/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(x.hostname) && x.hostname.includes('.');
  } catch (e) { return false; }
}

const OFFICIAL = {};

// Tous les flux d'une liste, rangés par identifiant de chaîne.
function parse(text) {
  const out = new Map();
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF')) {
      const attr = (k) => (line.match(new RegExp(k + '="([^"]*)"')) || [])[1] || '';
      const [base, variant] = attr('tvg-id').split('@');
      cur = { base: base.replace(/\.fr$/i, '').toLowerCase(), variant: variant || '', logo: attr('tvg-logo') };
    } else if (line.startsWith('#EXTVLCOPT:http-user-agent=')) { if (cur) cur.agent = line.slice(27); }
    else if (line.startsWith('#EXTVLCOPT:http-referrer=')) { if (cur) cur.referer = line.slice(25); }
    else if (line && !line.startsWith('#') && cur) {
      // France 3 : l'édition nationale, pas une antenne régionale.
      if (allowed(line) && !(cur.base === 'france3' && !/^(National|SD|HD|)$/.test(cur.variant))) {
        cur.url = line;
        if (!/^https:\/\//.test(cur.logo)) cur.logo = '';
        if (!out.has(cur.base)) out.set(cur.base, []);
        out.get(cur.base).push(cur);
      }
      cur = null;
    }
  }
  // Le HTTPS d'abord : ce sont les flux qui tiennent le mieux.
  out.forEach((list) => list.sort((a, b) => b.url.startsWith('https') - a.url.startsWith('https')));
  for (const [key, url] of Object.entries(OFFICIAL)) {
    const list = out.get(key) || [];
    out.set(key, [{ url, logo: (list[0] || {}).logo || '' }, ...list]);
  }
  return out;
}

async function streams() {
  const own = fs.existsSync(FILE);
  const url = store.db.settings.tvPlaylist || DEFAULT;
  const key = own ? 'fichier' + fs.statSync(FILE).mtimeMs : url;
  if (cache.key === key && Date.now() - cache.at < 6 * 3600e3) return cache.streams;
  let text;
  if (own) text = fs.readFileSync(FILE, 'utf8');
  else {
    if (!allowed(url)) throw new Error('Adresse de liste refusée');
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('La liste des chaînes ne répond pas (' + r.status + ')');
    text = await r.text();
    if (text.length > 8e6) throw new Error('Liste trop grosse');
  }
  cache = { at: Date.now(), key, streams: parse(text) };
  return cache.streams;
}

/* ---------- Programme ---------- */

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const when = (s) => {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d) ([+-])(\d\d)(\d\d)/.exec(s || '');
  if (!m) return 0;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - (m[7] === '+' ? 1 : -1) * (+m[8] * 3600000 + +m[9] * 60000);
};

// Le premier fichier d'une archive ZIP, sans dépendance.
function unzip(buf) {
  const dir = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), Math.max(0, buf.length - 70000));
  if (dir < 0 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error('Programme illisible');
  const method = buf.readUInt16LE(dir + 10), size = buf.readUInt32LE(dir + 20);
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  const data = buf.subarray(start, start + size);
  return (method ? zlib.inflateRawSync(data, { maxOutputLength: 3e8 }) : data).toString('utf8');
}

let guide = { at: 0, byChannel: new Map() }, loading = null, icons = new Map();
function loadGuide() {
  if (Date.now() - guide.at < 6 * 3600e3) return Promise.resolve(guide.byChannel);
  if (!loading) {
    loading = (async () => {
      const r = await fetch(EPG, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error('Le programme ne répond pas (' + r.status + ')');
      const xml = unzip(Buffer.from(await r.arrayBuffer()));
      const byChannel = new Map(TNT.map((c) => [c.epg, []]));
      const from = Date.now() - 6 * 3600e3, to = Date.now() + 36 * 3600e3;
      // Le logo de chaque chaîne selon le programme : il remplace ceux de la liste qui ont disparu.
      icons = new Map(TNT.map((c) => [c.epg, (new RegExp('<channel id="' + c.epg.replace('.', '\\.') + '">(?:(?!</channel>)[\\s\\S])*?<icon src="(https://[^"]+)"').exec(xml) || [])[1]]).map(([k, v]) => [k, v ? unxml(v) : '']));
      const re = /<programme start="([^"]+)" stop="([^"]+)" channel="([^"]+)">([\s\S]*?)<\/programme>/g;
      let m;
      while ((m = re.exec(xml))) {
        const list = byChannel.get(m[3]);
        if (!list) continue;
        const start = when(m[1]), stop = when(m[2]);
        if (stop < from || start > to) continue;
        const tag = (t) => unxml((m[4].match(new RegExp('<' + t + '[^>]*>([^<]*)</' + t + '>')) || [])[1] || '');
        const icon = unxml((m[4].match(/<icon src="(https?:\/\/[^"]+)"/) || [])[1] || '');
        list.push({ start, stop, title: tag('title'), sub: tag('sub-title'), kind: tag('category'), text: tag('desc').slice(0, 300), image: icon.replace(/^http:/, 'https:'), prime: /^\d{8}(20[3-9]|21|22[0-2])/.test(m[1]) });
      }
      byChannel.forEach((l) => l.sort((a, b) => a.start - b.start));
      guide = { at: Date.now(), byChannel };
      return byChannel;
    })().finally(() => { loading = null; });
  }
  // Un ancien programme vaut mieux qu'une page qui attend.
  return guide.at ? Promise.resolve(guide.byChannel) : loading;
}

async function publicList() {
  const [flux, epg] = await Promise.all([streams(), loadGuide().catch((e) => { console.log('Programme télé :', e.message); return new Map(); })]);
  const now = Date.now();
  // Le guide en grille montre un jour complet ; le résumé n'accompagne que le proche et la soirée.
  const shown = (p) => p.stop > now - 2 * 3600e3 && p.start < now + 28 * 3600e3;
  const slim = ({ prime, text, ...p }) => Object.assign(p, { text: prime || p.start < now + 3 * 3600e3 ? text : '' });
  return TNT.map((c) => {
    const list = flux.get(c.m3u) || [];
    const listed = (list.find((x) => x.logo) || {}).logo || '', icon = icons.get(c.epg) || '';
    // Les logos déposés sur le Wikipédia français finissent souvent effacés : celui du programme passe devant.
    const logo = icon && (!listed || listed.includes('/wikipedia/fr/')) ? icon : listed;
    return { id: c.id, num: c.num, name: c.name, logo, alt: icon, live: !!list.length,
      programmes: (epg.get(c.epg) || []).filter(shown).map(slim) };
  });
}

function setPlaylist(text) {
  if (!text) fs.rmSync(FILE, { force: true });
  else fs.writeFileSync(FILE, String(text).slice(0, 8e6));
}

const running = new Map();   // session -> ffmpeg : changer de chaîne coupe la précédente

// Une liste HLS à plusieurs qualités égare ffmpeg : on choisit nous-mêmes la variante, et son audio s'il est à part.
async function variant(c) {
  const whole = { video: c.url };
  try {
    const headers = {};
    if (c.agent) headers['User-Agent'] = c.agent;
    if (c.referer) headers.Referer = c.referer;
    const r = await fetch(c.url, { headers, signal: AbortSignal.timeout(7000) });
    if (!r.ok || !/mpegurl|m3u8/i.test((r.headers.get('content-type') || '') + r.url)) return whole;
    const lines = (await r.text()).split(/\r?\n/);
    const attr = (l, k) => (l.match(new RegExp('[:,]' + k + '=("[^"]*"|[^,]*)')) || [])[1]?.replace(/"/g, '') || '';
    const sounds = lines.filter((l) => l.startsWith('#EXT-X-MEDIA:') && attr(l, 'TYPE') === 'AUDIO' && attr(l, 'URI'));
    const all = [];
    lines.forEach((l, i) => {
      if (!l.startsWith('#EXT-X-STREAM-INF') || !lines[i + 1]) return;
      const sound = sounds.find((x) => attr(x, 'GROUP-ID') === attr(l, 'AUDIO'));
      all.push({ bw: +attr(l, 'BANDWIDTH') || 0, video: new URL(lines[i + 1], r.url).href, audio: sound ? new URL(attr(sound, 'URI'), r.url).href : '' });
    });
    all.sort((a, b) => b.bw - a.bw);
    const best = all.find((x) => x.bw <= 6e6) || all[all.length - 1];
    return best && allowed(best.video) && (!best.audio || allowed(best.audio)) ? best : whole;
  } catch (e) { return whole; }
}

// Essaie les flux d'une chaîne l'un après l'autre jusqu'à ce que l'un réponde.
async function stream(req, res, id, owner) {
  const chan = TNT.find((x) => x.id === id);
  const list = chan && (await streams()).get(chan.m3u);
  if (!list) return res.writeHead(404).end();
  if (res.destroyed) return;
  if (running.has(owner)) running.get(owner).kill('SIGKILL');
  running.delete(owner);
  if (running.size >= 3) return res.writeHead(503).end('Trop d’écrans sur la télé en même temps');
  let child = null, gone = false;
  const slot = { kill: () => { gone = true; if (child) child.kill('SIGKILL'); } };
  running.set(owner, slot);
  res.on('close', () => { gone = true; if (child) child.kill('SIGKILL'); if (running.get(owner) === slot) running.delete(owner); });
  // Le relais lit la chaîne ; il ne répond « oui » qu'au premier octet (sinon flux suivant).
  const attempt = async (c, src) => {
    const ac = new AbortController();
    const me = child = { kill: () => ac.abort() };
    running.set(owner, me);
    let out;
    try {
      out = await remote.ffmpeg({
        pre: [], patience: 30000,
        input: { kind: 'tv', urls: [src.video, src.audio].filter(Boolean), agent: c.agent || '', referer: c.referer || '' },
        post: ['-map', '0:v:0?', '-map', (src.audio ? '1' : '0') + ':a:0?', '-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-sn',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000', '-f', 'mp4', 'pipe:1']
      }, ac.signal);
    } catch (e) {
      if (running.get(owner) === me) running.delete(owner);
      if (!ac.signal.aborted) console.log('Télé ' + chan.name + ' :', e.message.slice(0, 160));
      return false;
    }
    if (gone) { ac.abort(); return true; }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    out.on('error', () => res.destroy());
    out.on('end', () => { if (running.get(owner) === me) running.delete(owner); });
    out.pipe(res);
    return true;
  };
  for (const c of list.slice(0, 3)) {
    const src = await variant(c);
    if (gone) return;
    if (await attempt(c, src)) return;
    if (!gone && !running.has(owner)) running.set(owner, slot);
  }
  if (running.get(owner) === slot) running.delete(owner);
  if (!gone && !res.headersSent) res.writeHead(502).end();
}

module.exports = { publicList, stream, setPlaylist, DEFAULT, hasFile: () => fs.existsSync(FILE) };
