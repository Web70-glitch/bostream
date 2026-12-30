// Sous-titres en ligne (OpenSubtitles) : recherche par fiche TMDB, conversion en WebVTT pour le lecteur.
'use strict';

const store = require('./store');

const BASE = () => (process.env.BOSTREAM_SUBS_BASE || 'https://api.opensubtitles.com/api/v1').replace(/\/+$/, '');
const conf = () => store.secrets().subs || {};
const ready = () => !!conf().key;
const fail = (status, message) => Object.assign(new Error(message), { status });
const UA = 'Bostream v1.0';

let token = { value: '', until: 0 };
async function call(path, init) {
  const c = conf();
  const headers = Object.assign({ 'Api-Key': c.key, 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' }, init && init.headers);
  const r = await fetch(BASE() + path, Object.assign({}, init, { headers, signal: AbortSignal.timeout(15000) }));
  const text = await r.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) { /* réponse non JSON */ }
  if (r.status === 401 || r.status === 403) throw fail(502, 'OpenSubtitles a refusé la clé ou le compte');
  if (r.status === 406) throw fail(429, 'Limite de téléchargements du jour atteinte sur OpenSubtitles');
  if (r.status === 429) throw fail(429, 'OpenSubtitles demande de patienter un peu');
  if (!r.ok) throw fail(502, 'OpenSubtitles a répondu ' + r.status + (data.message ? ' : ' + data.message : ''));
  return data;
}

async function login() {
  const c = conf();
  if (!c.user || !c.password) return '';
  if (token.value && token.until > Date.now()) return token.value;
  const d = await call('/login', { method: 'POST', body: JSON.stringify({ username: c.user, password: c.password }) });
  token = { value: d.token || '', until: Date.now() + 20 * 36e5 };
  return token.value;
}

// q : type (movie|tv), id (TMDB), season, episode, lang (fr,en…)
async function search(q) {
  if (!ready()) throw fail(400, 'Les sous-titres en ligne ne sont pas configurés (clé OpenSubtitles dans l’administration)');
  const lang = String(q.lang || 'fr').toLowerCase().replace(/[^a-z,\-]/g, '').slice(0, 20) || 'fr';
  const p = new URLSearchParams({ languages: lang, order_by: 'download_count', order_direction: 'desc' });
  if (q.type === 'tv') { p.set('parent_tmdb_id', String(+q.id)); p.set('season_number', String(+q.season || 1)); p.set('episode_number', String(+q.episode || 1)); p.set('type', 'episode'); }
  else { p.set('tmdb_id', String(+q.id)); p.set('type', 'movie'); }
  const d = await call('/subtitles?' + p);
  return (d.data || []).slice(0, 25).map((x) => {
    const a = x.attributes || {}, f = (a.files || [])[0] || {};
    return { id: /^\d{1,12}$/.test(String(f.file_id)) ? String(f.file_id) : '', lang: a.language || '', release: a.release || f.file_name || '', downloads: a.download_count || 0, hi: !!a.hearing_impaired, ai: !!a.ai_translated, trusted: !!a.from_trusted };
  }).filter((x) => x.id);
}

const cache = new Map();
// SRT -> WebVTT : l'en-tête, et la virgule des millisecondes devient un point.
function toVtt(srt) {
  const body = String(srt).replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return 'WEBVTT\n\n' + body;
}

async function get(id) {
  if (!ready()) throw fail(400, 'Sous-titres en ligne non configurés');
  if (!/^\d{1,12}$/.test(String(id))) throw fail(400, 'Sous-titre invalide');
  if (cache.has(id)) return cache.get(id);
  const bearer = await login();
  const d = await call('/download', { method: 'POST', headers: bearer ? { Authorization: 'Bearer ' + bearer } : {}, body: JSON.stringify({ file_id: +id, sub_format: 'srt' }) });
  if (!d.link || !/^https:\/\//.test(d.link) && !process.env.BOSTREAM_SUBS_BASE) throw fail(502, 'OpenSubtitles n’a pas donné de fichier');
  const r = await fetch(d.link, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw fail(502, 'Le fichier de sous-titres n’a pas pu être téléchargé');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 2e6) throw fail(502, 'Fichier de sous-titres trop gros');
  // Beaucoup de fichiers sont en latin1 : on retombe dessus si l'UTF-8 est invalide.
  let text = buf.toString('utf8');
  if (text.includes('\uFFFD')) text = buf.toString('latin1');
  const vtt = toVtt(text);
  cache.set(id, vtt);
  while (cache.size > 60) cache.delete(cache.keys().next().value);
  return vtt;
}

module.exports = { ready, search, get, toVtt };
