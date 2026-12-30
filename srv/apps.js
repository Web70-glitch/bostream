// L'application Android à télécharger : deux fichiers dans les données, bostream.apk et bostream.json {code,name,size,sha256,notes,date}.
// Publiée depuis l'administration ; la précédente est gardée en « .precedent ».
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const store = require('./store');

const MAX = 200 * 1024 * 1024;
const APP_ID = 'app.bostream';
const at = (file) => path.join(store.DIR, file);
const fail = (status, message) => Object.assign(new Error(message), { status });
const there = (p) => fs.existsSync(p);

// null tant que rien n'est publié. « suffix » désigne la version mise de côté.
function describe(base, suffix = '') {
  let stat;
  try { stat = fs.statSync(at(base + '.apk' + suffix)); } catch (e) { return null; }
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(at(base + '.json' + suffix), 'utf8')) || {}; } catch (e) { /* pas de description */ }
  return { code: +meta.code || 0, name: String(meta.name || ''), notes: String(meta.notes || ''), size: stat.size, date: meta.date || stat.mtimeMs };
}

// « rust » double « current » : srv/api.js le lit encore pour son journal.
function overview() {
  const current = describe('bostream');
  return { current, rust: current, previous: describe('bostream', '.precedent'), max: MAX };
}

// Le plus grand numéro déjà distribué, version mise de côté comprise : après un retour en arrière,
// republier un numéro déjà installé ne serait proposé à aucun téléphone.
async function highest() {
  let max = 0;
  for (const suffix of ['', '.precedent']) {
    const d = describe('bostream', suffix);
    if (!d) continue;
    // Description absente ou illisible : le numéro est relu dans l'application elle-même.
    const code = d.code || await inspect(at('bostream.apk' + suffix)).then((a) => a.code, () => 0);
    max = Math.max(max, code);
  }
  return max;
}

/* ---------- Lecture de l'APK : ce qu'elle dit d'elle-même, sans rien installer ---------- */

// AndroidManifest.xml compilé : une table de textes, puis les balises avec leurs attributs.
function manifest(b) {
  const out = { package: '', code: 0, name: '', debuggable: false };
  const strings = [];
  let ids = [];
  for (let p = 8; p + 8 <= b.length;) {
    const type = b.readUInt16LE(p), head = b.readUInt16LE(p + 2), size = b.readUInt32LE(p + 4);
    if (size < 8 || p + size > b.length) break;
    if (type === 0x0001) {
      const count = b.readUInt32LE(p + 8), utf8 = !!(b.readUInt32LE(p + 16) & 0x100), start = p + b.readUInt32LE(p + 20);
      for (let i = 0; i < count; i++) {
        let q = start + b.readUInt32LE(p + head + i * 4);
        if (utf8) {
          q += b[q] & 0x80 ? 2 : 1;
          let n = b[q++];
          if (n & 0x80) n = ((n & 0x7f) << 8) | b[q++];
          strings.push(b.toString('utf8', q, q + n));
        } else {
          let n = b.readUInt16LE(q); q += 2;
          if (n & 0x8000) { n = ((n & 0x7fff) * 0x10000) + b.readUInt16LE(q); q += 2; }
          strings.push(b.toString('utf16le', q, q + n * 2));
        }
      }
    } else if (type === 0x0180) {
      ids = [];
      for (let q = p + head; q + 4 <= p + size; q += 4) ids.push(b.readUInt32LE(q));
    } else if (type === 0x0102) {
      const ext = p + head, tag = strings[b.readUInt32LE(ext + 4)];
      const first = ext + b.readUInt16LE(ext + 8), step = b.readUInt16LE(ext + 10), count = b.readUInt16LE(ext + 12);
      for (let i = 0; i < count; i++) {
        const a = first + i * step, key = b.readUInt32LE(a + 4), raw = b.readInt32LE(a + 8), kind = b[a + 15], data = b.readUInt32LE(a + 16);
        // Le numéro Android de l'attribut fait foi ; son nom sert à défaut.
        const attr = ids[key] || strings[key];
        const text = raw >= 0 ? strings[raw] : kind === 0x03 ? strings[data] : '';
        if (tag === 'manifest') {
          if (attr === 'package') out.package = text || '';
          else if (attr === 0x0101021b || attr === 'versionCode') out.code = data;
          else if (attr === 0x0101021c || attr === 'versionName') out.name = text || '';
        } else if (tag === 'application' && (attr === 0x0101000f || attr === 'debuggable')) out.debuggable = data !== 0;
      }
      if (tag === 'application') break;
    }
    p += size;
  }
  return out;
}

// Parcourt le répertoire de l'archive : le manifeste, la signature et les processeurs visés.
async function inspect(file) {
  const handle = await fs.promises.open(file);
  const unreadable = () => fail(400, 'Ce fichier n’est pas une application Android lisible');
  try {
    const { size } = await handle.stat();
    const read = async (from, length) => {
      if (from < 0 || length < 0 || from + length > size) throw unreadable();
      const out = Buffer.alloc(length);
      await handle.read(out, 0, length, from);
      return out;
    };
    const tail = await read(Math.max(0, size - 65557), Math.min(size, 65557));
    let end = tail.length - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw unreadable();
    const count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
    if (length > 16e6) throw unreadable();
    const dir = await read(start, length);
    let entry = null, signed = false;
    const abis = new Set();
    for (let p = 0, i = 0; i < count && p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50; i++) {
      const nameLength = dir.readUInt16LE(p + 28);
      const name = dir.toString('utf8', p + 46, p + 46 + nameLength);
      if (name === 'AndroidManifest.xml') entry = { method: dir.readUInt16LE(p + 10), packed: dir.readUInt32LE(p + 20), local: dir.readUInt32LE(p + 42) };
      const lib = /^lib\/([^/]+)\//.exec(name);
      if (lib) abis.add(lib[1]);
      if (/^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(name)) signed = true;
      p += 46 + nameLength + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    if (!entry || entry.packed > 2e6) throw unreadable();
    // Les signatures récentes (v2, v3) sont dans un bloc posé juste avant le répertoire.
    if (!signed && start >= 24) signed = (await read(start - 16, 16)).toString('latin1') === 'APK Sig Block 42';
    const local = await read(entry.local, 30);
    const packed = await read(entry.local + 30 + local.readUInt16LE(26) + local.readUInt16LE(28), entry.packed);
    const xml = entry.method === 8 ? zlib.inflateRawSync(packed, { maxOutputLength: 4e6 }) : packed;
    return Object.assign(manifest(xml), { signed, abis: [...abis] });
  } catch (e) {
    throw e.status ? e : unreadable();
  } finally {
    await handle.close();
  }
}

// Ce qui ferait échouer l'installation sur les téléphones est refusé avant de publier.
function check(a) {
  if (a.package !== APP_ID) throw fail(400, a.package === APP_ID + '.rs' ? 'C’est l’ancienne version d’essai : envoie l’application « ' + APP_ID + ' »' : 'Ce n’est pas l’application Bostream (' + (a.package || 'identifiant illisible') + ')');
  if (!a.code || !a.name) throw fail(400, 'Numéro de version introuvable dans l’application');
  if (a.debuggable) throw fail(400, 'C’est une version d’essai : envoie la version « release »');
  if (a.abis.length && !a.abis.some((x) => /^(arm64-v8a|armeabi-v7a)$/.test(x))) throw fail(400, 'Cette version ne tourne que sur un téléphone virtuel : construis-la pour arm64');
  if (!a.signed) throw fail(400, 'Cette application n’est pas signée : Android refuserait de l’installer');
}

/* ---------- Publication ---------- */

let busy = false;
async function alone(fn) {
  if (busy) throw fail(409, 'Un envoi est déjà en cours');
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

// Le corps de la requête est le fichier lui-même : écrit à côté, vérifié, puis mis à sa place (l'APK avant sa description).
function upload(req, notes) {
  return alone(async () => {
    const tooBig = () => fail(413, 'Le fichier dépasse 200 Mo');
    if (+req.headers['content-length'] > MAX) throw tooBig();
    const apk = at('bostream.apk'), json = at('bostream.json'), tmp = apk + '.envoi';
    const hash = crypto.createHash('sha256');
    let size = 0;
    const meter = new Transform({
      transform(chunk, enc, done) {
        size += chunk.length;
        if (size > MAX) return done(tooBig());
        hash.update(chunk);
        done(null, chunk);
      }
    });
    try {
      await pipeline(req, meter, fs.createWriteStream(tmp)).catch((e) => {
        throw e.status ? e : e.code === 'ENOSPC' ? fail(507, 'Plus de place sur le serveur') : fail(400, 'Envoi interrompu');
      });
      const about = await inspect(tmp);
      check(about);
      // Vérifié avant de toucher à la version mise de côté.
      const max = await highest();
      if (about.code <= max) throw fail(400, 'Le numéro de version doit dépasser ' + max + ' (celui-ci est ' + about.code + ') : les téléphones ne proposeraient rien');
      if (describe('bostream')) {
        await fs.promises.copyFile(apk, apk + '.precedent');
        if (there(json)) await fs.promises.copyFile(json, json + '.precedent');
        else await fs.promises.rm(json + '.precedent', { force: true });
      }
      const meta = { code: about.code, name: about.name, size, sha256: hash.digest('hex'), notes: String(notes || '').trim().slice(0, 400), date: new Date().toISOString() };
      await fs.promises.writeFile(json + '.envoi', JSON.stringify(meta));
      await fs.promises.rename(tmp, apk);
      await fs.promises.rename(json + '.envoi', json);
      return overview();
    } finally {
      await fs.promises.rm(tmp, { force: true });
    }
  });
}

// Échange la version publiée et la précédente, sans que la publiée ne manque un instant.
function rollback() {
  return alone(async () => {
    const files = [at('bostream.apk'), at('bostream.json')];
    if (!there(files[0] + '.precedent')) throw fail(404, 'Aucune version précédente');
    for (const p of files) {
      if (!there(p + '.precedent')) continue;
      if (there(p)) await fs.promises.copyFile(p, p + '.bascule');
      await fs.promises.rename(p + '.precedent', p);
      if (there(p + '.bascule')) await fs.promises.rename(p + '.bascule', p + '.precedent');
    }
    return overview();
  });
}

module.exports = { overview, upload, rollback, inspect };
