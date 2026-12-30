// Recommandations pour un foyer : pas assez de monde pour apprendre « les gens comme toi ont aimé »,
// donc on part de ce que TOI tu fais, et on emprunte l'avis du grand public aux suggestions de TMDB.
//   1. signaux : j'aime / pas pour moi, ma liste, part regardée, abandons, genres choisis ;
//   2. candidats : tout ce qui est jouable ici ;
//   3. classement : ressemblance avec tes goûts + suggestions TMDB + qualité, puis on varie ;
//   4. début : sans historique, les genres choisis et les titres les mieux notés.
'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');

const FILE = path.join(store.DIR, 'features.json');
const DAY = 864e5;
const KEY = /^(movie|tv)-\d{1,9}$/;   // une clé mal formée n'ira jamais dans une adresse TMDB
let features = {};
try { features = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* premier passage */ }

/* ---------- Ce qu'on sait de chaque titre ---------- */

async function fetchOne(key) {
  const [type, id] = key.split('-');
  const d = await require('./media').tmdb('/' + type + '/' + id, { append_to_response: 'keywords,credits,recommendations' });
  const date = d.release_date || d.first_air_date || '';
  const crew = ((d.credits && d.credits.crew) || []).filter((c) => c.job === 'Director').concat(d.created_by || []);
  features[key] = {
    at: Date.now(), id: +id, type, title: d.title || d.name, overview: (d.overview || '').slice(0, 500), poster: d.poster_path, backdrop: d.backdrop_path,
    date, vote: d.vote_average || 0, votes: d.vote_count || 0, genres: (d.genres || []).map((g) => g.id), lang: d.original_language,
    keywords: ((d.keywords && (d.keywords.keywords || d.keywords.results)) || []).slice(0, 12).map((k) => k.id),
    cast: ((d.credits && d.credits.cast) || []).slice(0, 5).map((c) => c.id), makers: crew.slice(0, 3).map((c) => c.id),
    saga: d.belongs_to_collection ? d.belongs_to_collection.id : 0,
    reco: ((d.recommendations && d.recommendations.results) || []).slice(0, 20).map((r) => (r.media_type || type) + '-' + r.id)
  };
}

let filling = null;
function fill(keys) {
  if (filling) return filling;
  const missing = keys.filter((k) => !features[k] || Date.now() - features[k].at > 30 * DAY);
  if (!missing.length) return Promise.resolve();
  filling = (async () => {
    for (let i = 0; i < missing.length; i += 5) {
      await Promise.all(missing.slice(i, i + 5).map((k) => fetchOne(k).catch(() => {})));
      if (i % 100 === 0 || i + 5 >= missing.length) {
        fs.writeFileSync(FILE + '.tmp', JSON.stringify(features));
        fs.renameSync(FILE + '.tmp', FILE);
      }
    }
  })().then(() => { filling = null; }, () => { filling = null; });
  return filling;
}

/* ---------- Vecteurs ---------- */

const WEIGHTS = { g: 1, k: 0.7, p: 0.5, m: 0.8, l: 0.4, d: 0.3 };
function tokens(f) {
  return [...f.genres.map((x) => 'g' + x), ...f.keywords.map((x) => 'k' + x), ...f.cast.map((x) => 'p' + x), ...f.makers.map((x) => 'm' + x),
    ...(f.lang && f.lang !== 'en' ? ['l' + f.lang] : []), 'd' + String(f.date).slice(0, 3)];
}

// Un trait rare (un réalisateur) dit plus qu'un trait courant (« Drame »).
function vectors(keys) {
  const list = keys.filter((k) => features[k]);
  const count = new Map();
  list.forEach((k) => tokens(features[k]).forEach((t) => count.set(t, (count.get(t) || 0) + 1)));
  const make = (f) => {
    const v = new Map();
    for (const t of tokens(f)) v.set(t, WEIGHTS[t[0]] * Math.log(1 + list.length / (count.get(t) || 1)));
    const norm = Math.hypot(...v.values()) || 1;
    v.forEach((x, t) => v.set(t, x / norm));
    return v;
  };
  const cache = new Map();
  return (k) => { if (!cache.has(k)) cache.set(k, make(features[k])); return cache.get(k); };
}
const dot = (a, b) => { let s = 0; (a.size < b.size ? a : b).forEach((x, t) => { s += x * ((a.size < b.size ? b : a).get(t) || 0); }); return s; };

/* ---------- Signaux d'un profil ---------- */

function signals(data, now) {
  const out = new Map();   // clé -> { w, at }
  const add = (k, w, at) => {
    if (!KEY.test(k)) return;
    const age = (now - (at || now)) / DAY;
    const s = out.get(k) || { w: 0, at: 0 };
    s.w += w * Math.pow(0.5, age / 90);      // ce qu'on aimait il y a un an compte moins
    s.at = Math.max(s.at, at || 0);
    out.set(k, s);
  };
  Object.entries(data.likes || {}).forEach(([k, v]) => add(k, v > 0 ? 3 : -4, now));
  (data.list || []).forEach((x) => add(x.type + '-' + x.id, 2, now));
  const seen = Object.assign({}, data.seen);
  Object.entries(data.progress || {}).forEach(([k, p]) => { if (!seen[k]) seen[k] = { r: p.d ? p.t / p.d : 0, at: p.at, t: p.t }; });
  Object.entries(seen).forEach(([k, s]) => {
    // Lancé, quitté tôt et jamais repris : ça n'a pas plu.
    const dropped = s.r < 0.12 && s.t > 180 && now - s.at > 3 * DAY;
    add(k, s.r >= 0.8 ? 2.5 : s.r >= 0.4 ? 1.5 : dropped ? -1 : 0.5, s.at);
  });
  return out;
}

const KID_OK = [16, 10751, 10762], KID_NO = [27, 53, 80, 10752, 10749];
// Une série animée sans « Famille » ni « Jeunesse » vise en général les adultes (hors anime).
const adultCartoon = (f) => f.type === 'tv' && f.genres.includes(16) && !f.genres.includes(10751) && !f.genres.includes(10762) && !!f.lang && f.lang !== 'ja';
const forKids = (f) => f.genres.some((g) => KID_OK.includes(g)) && !f.genres.some((g) => KID_NO.includes(g)) && !adultCartoon(f);
const quality = (f) => (f.votes * f.vote + 250 * 6.3) / (f.votes + 250) / 10;
const card = (f) => ({ id: f.id, type: f.type, title: f.title, overview: f.overview, poster: f.poster, backdrop: f.backdrop, date: f.date,
  year: String(f.date).slice(0, 4), vote: f.vote, votes: f.votes, genres: f.genres });

// Le meilleur d'abord, mais sans vingt fois le même genre de film.
function varied(ranked, vec, n) {
  const pool = ranked.slice(0, n * 5), chosen = [];
  while (pool.length && chosen.length < n) {
    let best = 0, bestScore = -Infinity;
    pool.forEach((c, i) => {
      const same = chosen.reduce((m, o) => Math.max(m, dot(vec(c.k), vec(o.k)) + (features[c.k].saga && features[c.k].saga === features[o.k].saga ? 0.6 : 0)), 0);
      const s = c.s - 0.12 * same;
      if (s > bestScore) { bestScore = s; best = i; }
    });
    chosen.push(pool.splice(best, 1)[0]);
  }
  return chosen.map((c) => card(features[c.k]));
}

async function rows(profile, data, libraryKeys) {
  const now = Date.now();
  const sig = signals(data, now);
  const wanted = [...new Set([...libraryKeys, ...sig.keys()])];
  const job = fill(wanted);
  // La première fois on n'attend pas tout : ce qui est prêt suffit.
  await Promise.race([job, new Promise((ok) => setTimeout(ok, 6000).unref())]);

  const prefs = profile.prefs || {};
  const love = prefs.love || [], never = prefs.never || [];
  const allowed = (f) => f && !f.genres.some((g) => never.includes(g)) && (!profile.kid || forKids(f));
  const vec = vectors(wanted);

  const taste = new Map();
  const push = (t, x) => taste.set(t, (taste.get(t) || 0) + x);
  sig.forEach((s, k) => { if (features[k]) vec(k).forEach((x, t) => push(t, x * s.w)); });
  love.forEach((g) => push('g' + g, 2.5));
  const size = Math.hypot(...taste.values()) || 1;
  taste.forEach((x, t) => taste.set(t, x / size));

  const seeds = [...sig].filter(([k, s]) => s.w > 0.8 && features[k]).sort((a, b) => b[1].w - a[1].w).slice(0, 12);
  const top = seeds.length ? seeds[0][1].w : 1;
  const collab = new Map();
  seeds.forEach(([k, s]) => features[k].reco.forEach((r, i) => collab.set(r, Math.min(1, (collab.get(r) || 0) + (s.w / top) * (1 - i / 25) * 0.6))));

  const done = (k) => (sig.has(k) && (data.seen && data.seen[k] ? data.seen[k].r > 0.6 : false)) || (data.likes || {})[k] < 0;
  const inLibrary = libraryKeys.filter((k) => allowed(features[k]) && !done(k));
  // Un seul film entrevu ne dit presque rien : la confiance monte avec ce que tu as montré.
  let shownTaste = love.length * 2.5 + never.length;
  sig.forEach((s) => { shownTaste += Math.abs(s.w); });
  const trust = Math.min(1, shownTaste / 6);
  const scored = inLibrary.map((k) => {
    const f = features[k];
    const mine = 0.55 * dot(taste, vec(k)) + 0.25 * (collab.get(k) || 0) + 0.2 * quality(f);
    const crowd = 0.5 * quality(f) + 0.3 * Math.min(1, Math.log10(1 + f.votes) / 4.3);
    return { k, s: trust * mine + (1 - trust) * crowd };
  }).sort((a, b) => b.s - a.s);

  const out = [];
  const forYou = varied(scored, vec, 24);
  if (forYou.length >= 6) out.push({ id: 'pourtoi', title: trust >= 0.35 ? 'Pour toi' : 'Pour commencer', items: forYou, tastes: trust < 0.35 });

  const shown = new Set(forYou.slice(0, 5).map((x) => x.type + '-' + x.id));
  // D'abord ce que tu as vraiment regardé, ensuite tes coups de cœur.
  const watched = Object.entries(Object.assign({}, data.progress, data.seen))
    .filter(([k, x]) => KEY.test(k) && features[k] && (x.r !== undefined ? x.r : x.d ? x.t / x.d : 0) >= 0.3 && !((data.likes || {})[k] < 0))
    .sort((a, b) => b[1].at - a[1].at).map(([k]) => [k, 'regardé']);
  const liked = Object.keys(data.likes || {}).filter((k) => KEY.test(k) && data.likes[k] > 0 && features[k]).reverse().map((k) => [k, 'aimé']);
  const starts = [...new Map(liked.concat(watched))].sort((a, b) => (a[1] === 'regardé' ? 0 : 1) - (b[1] === 'regardé' ? 0 : 1));
  let made = 0;
  for (const [seed, verb] of starts.slice(0, 6)) {
    if (made === 2) break;
    const near = features[seed].reco;
    const like = inLibrary.filter((k) => k !== seed && !shown.has(k)).map((k) => ({ k, s: 0.7 * dot(vec(seed), vec(k)) + (near.includes(k) ? 0.5 - near.indexOf(k) / 60 : 0) +
      (features[seed].saga && features[k].saga === features[seed].saga ? 0.6 : 0) }))
      .filter((x) => x.s > 0.03).sort((a, b) => b.s - a.s).slice(0, 18);
    if (like.length < 4) continue;
    made++;
    out.push({ id: 'comme-' + seed, title: 'Parce que tu as ' + verb + ' ' + features[seed].title, items: like.map((x) => card(features[x.k])) });
    like.slice(0, 6).forEach((x) => shown.add(x.k));
  }

  // Bien notés, peu connus, et dans tes goûts.
  const gems = scored.filter((x) => { const f = features[x.k]; return f.vote >= 7.1 && f.votes >= 40 && f.votes < 2500 && !shown.has(x.k); });
  if (gems.length >= 6) out.push({ id: 'pepites', title: 'Des pépites qu’on oublie', items: varied(gems, vec, 18) });

  // Ce que le grand public associe à tes titres préférés et qui n'est pas encore là.
  if (!profile.kid && collab.size) {
    const have = new Set(libraryKeys);
    const out2 = [...collab].filter(([k]) => !have.has(k) && !sig.has(k)).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k]) => k);
    await Promise.race([fill(out2), new Promise((ok) => setTimeout(ok, 4000).unref())]);
    const extra = out2.filter((k) => allowed(features[k]) && features[k].poster).map((k) => card(features[k]));
    if (extra.length >= 6) out.push({ id: 'ailleurs', title: 'Pas encore sur la seedbox, mais pour toi', items: extra });
  }
  return { rows: out, ready: inLibrary.length, total: libraryKeys.length };
}

module.exports = { rows, fill };
