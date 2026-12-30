// Deviner quel film ou quel épisode est un fichier, puis le retrouver chez TMDB.
// Mieux vaut un fichier absent qu'une mauvaise affiche : on n'accepte qu'une correspondance sûre.
'use strict';

const { parse, norm } = require('./release');

const VIDEO = /\.(mkv|mp4|m4v|avi|webm|ts|mov)$/i;
// Cours, tutoriels et bonus : ce ne sont ni des films ni des épisodes.
// Partout : contenu pour adultes et bonus. Dans les dossiers seulement : cours (« Chapitre 4 » d'un film reste un film).
const JUNK = /(?<![a-zà-ÿ])(xxx|bonus|featurettes?|making[ .-]of|sample|trailers?)(?![a-zà-ÿ])/i;
const COURSE = /(?<![a-zà-ÿ])(formations?|udemy|elephorm|video2brain|tuto(riel)?s?|masterclass|le cours|complete developer|trading|module ?\d+|section ?\d+)(?![a-zà-ÿ])/i;
const junk = (path) => JUNK.test(path) || path.split('/').slice(1, -1).some((f) => COURSE.test(f));
const MARK = /\b(19[2-9]\d|20[0-4]\d|S\d{1,2}(?: ?E\d+)?|saisons?|seasons?|int[eé]grale?|integral|complete|2160p|1080p|720p|576p|480p|4k|uhd|4klight|hdlight|mhd|multi|french|truefrench|vostfr|subfrench|vff|vfq|vf2|vfi|vof|vf|web|webrip|web-?dl|blu-?ray|bdrip|brrip|dvdrip|hdtv|remux|remastered|extended|unrated|repack|proper|imax|custom|x ?26[45]|h ?26[45]|hevc|avc|e?ac3|dts|10bit|hdr|hdr10)\b/i;
const SERIES_HINT = /\b(saisons?|seasons?|int[eé]grale?|livre|s\d{1,2}|\d{2,4} ?ep(isodes)?)\b/i;
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const isYear = (n) => n >= 1920 && n <= 2049;

const clean = (s) => String(s).replace(/(\+ ?ST)?\{[^}]*\}(\+ ?ST)?/g, ' ').replace(/[._]+/g, ' ').replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/^www \S+ \S+\s*-\s*/i, '').replace(/\s+/g, ' ').replace(/[\s+-]+$/, '').trim();

// L'année d'un nom : la dernière, sauf si elle ouvre le nom (« 1917 2019 », « 2001 A Space Odyssey 1968 »).
function yearOf(s) {
  const all = [...s.matchAll(/(?<![\d])(19[2-9]\d|20[0-4]\d)(?![\dp])/g)].filter((m) => m.index > 1);
  return all.length ? { year: +all[all.length - 1][1], at: all[all.length - 1].index } : { year: 0, at: -1 };
}

// Ce qui précède le premier marqueur technique ; un marqueur tout au début fait partie du titre.
function cut(s) {
  const { year, at } = yearOf(s);
  let end = at > 1 ? at : s.length;
  const global = new RegExp(MARK.source, 'gi');
  for (const m of s.matchAll(global)) {
    if (m.index < 2 || isYear(+m[1])) continue;
    end = Math.min(end, m.index);
    break;
  }
  return { title: norm(s.slice(0, end).replace(/\[[^\]]*\]/g, ' ').replace(/[([{].*$/, ' ')), year };
}

// Les titres possibles d'un même texte : sans parenthèses, puis le contenu des parenthèses (souvent le titre original).
function titlesOf(s) {
  const out = [cut(s).title];
  const inside = /\(([^)]{4,})\)/.exec(s);
  if (inside && !isYear(+inside[1]) && !MARK.test(inside[1])) out.push(norm(inside[1]));
  return out.filter((t) => t && t.length > 1);
}

const uniq = (list) => [...new Set(list.filter((t) => t && t.length > 1 && !/^\d{1,2}$/.test(t)))].slice(0, 4);

// Les dossiers, du plus proche au plus lointain, sans ceux qui ne disent rien.
const folders = (path) => path.split('/').slice(1, -1).reverse()
  .filter((f) => !/^(downloads?_?\w*|films?( et series)?|series?|s[ée]ries|movies?|tv|vf|vostfr|poubelle|torrents?|complete|new)$/i.test(f));

function seasonFromFolders(list) {
  for (const f of list) {
    const c = clean(f);
    let m = /\b(?:S|saison|season) ?(\d{1,2})\b(?! ?(?:à|a|to|-) ?S?\d)/i.exec(c);
    if (m) return +m[1];
    m = /\b(\d{1,2}) ?(?:st|nd|rd|th|e|[eè]me) (?:season|saison)\b/i.exec(c);
    if (m) return +m[1];
    m = /\blivre ([ivx]{1,4})\b/i.exec(c);
    if (m && ROMAN[m[1].toLowerCase()]) return ROMAN[m[1].toLowerCase()];
  }
  return null;
}

// Le nom de la série d'après les dossiers : le premier qui ne soit pas juste « Saison 2 ».
function seriesFromFolders(list) {
  for (const f of list) {
    // Pour une série, tout ce qui suit la première année (« 1989-1996 ») n'est plus le titre.
    const c = clean(f).replace(/\b\d{1,2} ?(st|nd|rd|th|e|[eè]me) (saison|season)\b.*$/i, '').replace(/\b(saisons?|seasons?|livre|int[eé]grale?)\b.*$/i, '').replace(/\bS\d{1,2}\b.*$/i, '').replace(/(?<=.{3})\b(19|20)\d\d\b.*$/, '');
    const t = titlesOf(c);
    if (t.length && t[0].length > 2) return t;
  }
  return [];
}

// Dans chaque dossier : les noms qui ne diffèrent que par un numéro sont les épisodes d'une série.
function siblings(files) {
  const count = new Map();
  for (const f of files) {
    const dir = f.path.slice(0, f.path.lastIndexOf('/'));
    const name = clean(f.name.replace(VIDEO, ''));
    const m = /^(\d{1,4}) (.+)$/.exec(name) || /^(.+?) (\d{2,4})$/.exec(name);
    if (!m) continue;
    const rest = cut(/^\d/.test(m[1]) ? m[2] : m[1]).title;
    if (rest) count.set(dir + '|' + rest, (count.get(dir + '|' + rest) || 0) + 1);
  }
  return count;
}

function describe(file, group) {
  if (junk(file.path)) return null;
  const name = clean(file.name.replace(VIDEO, ''));
  const up = folders(file.path);
  const dir = file.path.slice(0, file.path.lastIndexOf('/'));
  const own = parse(file.name), folder = parse(up[0] || '');
  const fromFolder = () => seasonFromFolders(up);

  let season = null, episode = null, absolute = false, before = '', after = '', m;
  const found = (index, length) => { before = name.slice(0, index); after = name.slice(index + length); };

  if ((m = /\bS(\d{1,2}) ?E(\d{1,4})/i.exec(name))) {
    season = +m[1]; episode = +m[2]; found(m.index, m[0].length);
  } else if ((m = /\blivre ([ivx]{1,4})\b.*?\b(?:ep|episode|e|part) ?(\d{1,3})\b/i.exec(name)) && ROMAN[m[1].toLowerCase()]) {
    season = ROMAN[m[1].toLowerCase()]; episode = +m[2]; found(m.index, m[0].length);
  } else if ((m = /(?<![\dx])(\d{1,2})x(\d{2,3})(?!\d)/i.exec(name))) {
    season = +m[1]; episode = +m[2]; found(m.index, m[0].length);
  } else if ((m = /\b(?:[eé]pisode|ep) ?(\d{1,4})\b/i.exec(name) || /\bE(\d{2,4})\b/.exec(name))) {
    episode = +m[1]; found(m.index, m[0].length);
  } else if ((m = / - (\d{2,4})(?:v\d)?(?=\s|$|\[)/.exec(name)) && !isYear(+m[1])) {
    episode = +m[1]; found(m.index, m[0].length);
  } else if ((m = /^(\d{1,4})(?:v\d)?[ -]+(.+)$/.exec(name)) && !isYear(+m[1])) {
    const rest = cut(m[2]).title;
    if (up.some((f) => SERIES_HINT.test(clean(f))) || (group && group.get(dir + '|' + rest) >= 4)) { episode = +m[1]; before = ''; after = m[2]; }
  } else if ((m = /^(.+?) (\d{2,4})$/.exec(name)) && !isYear(+m[2])) {
    const rest = cut(m[1]).title;
    if (group && group.get(dir + '|' + rest) >= 6) { episode = +m[2]; before = m[1]; }
  }

  const movie = () => {
    let at = cut(name);
    const titles = titlesOf(name);
    // « 01 Titre » : le numéro d'une collection n'est pas dans le titre.
    const numbered = /^\d{1,3}[ -]+(.+)$/.exec(name);
    if (numbered) titles.push(cut(numbered[1]).title);
    let year = at.year;
    if (up.length && (!year || titles[0].length < 4)) {
      const f = cut(clean(up[0]));
      if (f.year && !SERIES_HINT.test(clean(up[0]))) { titles.push(f.title); year = year || f.year; }
    }
    // Numérotations de collection : « Walt Disney 09 Paperman », « 033 - 1989 Walt Disney - Titre », « 2000 - X-Men », « Titre Chapitre 1 ».
    const bare = name.replace(/^\d{3}[ .-]+/, '').replace(/^((?:19|20)\d\d) ?- /, (all, y) => { year = year || +y; return ''; });
    const shorter = bare.replace(/^((?:19|20)\d\d )?walt disney( \d{1,3})?[ -]+/i, (all, y) => { year = year || +y || 0; return ''; });
    if (shorter !== name) titles.push(cut(shorter).title);
    titles.slice().forEach((t) => {
      const plain = t.replace(/ chapitre ?\d+$/i, '').replace(/ 1$/, '');
      if (plain !== t) titles.push(plain);
    });
    const list = uniq(titles);
    return list.length ? { type: 'movie', titles: list, year, season: null, episode: null } : null;
  };

  if (episode === null) {
    const s = own.season ?? folder.season;
    // Une saison sans numéro d'épisode : rien à ranger.
    return s !== null && own.year === 0 ? null : movie();
  }
  if (season === null) {
    season = fromFolder();
    if (season === null) { absolute = true; }
  }
  const titles = [];
  const mine = before.replace(/\s*-\s*$/, '').replace(/\b\d{1,2} ?(st|nd|rd|th) season\b/i, '');
  const shelf = seriesFromFolders(up);
  if (mine.trim()) titles.push(...titlesOf(mine));
  titles.push(...shelf);
  // Sans titre devant ni dossier parlant (« S01E01 Les Simpson ») : ce qui suit. Sinon c'est le nom de l'épisode.
  if (!mine.trim() && !shelf.length && after.trim()) titles.push(cut(after.replace(/^\W+/, '')).title);
  const list = uniq(titles);
  if (!list.length) return movie();
  // Un épisode numéroté n'est repris comme film que si son nom porte une année (collections de courts métrages).
  const film = absolute && (own.year || !up.some((f) => SERIES_HINT.test(clean(f)))) ? movie() : null;
  return { type: 'tv', titles: list, year: 0, season: season ?? 1, episode, absolute, fallback: film };
}

const keyOf = (d) => d.type + '|' + d.titles[0] + '|' + (d.type === 'movie' ? d.year || '' : '');

/* ---------- Correspondance chez TMDB ---------- */

const ARTICLES = /\b(the|a|an|le|la|les|l|un|une|des|and|et)\b/g;
const loose = (s) => norm(s).replace(ARTICLES, ' ').replace(/\s+/g, ' ').trim() || norm(s);

function close(a, b) {
  if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.25) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length, 1);
}

const names = (x) => [x.title, x.name, x.original_title, x.original_name].filter(Boolean);
const yearOfHit = (x) => +String(x.release_date || x.first_air_date || '').slice(0, 4) || 0;

// Note de confiance d'un résultat : 0 = refusé.
function score(x, query, year, type) {
  const q = loose(query);
  const tight = (v) => loose(v).replace(/ /g, '');   // « Widows Bay » et « Widow's Bay »
  const near = !year || !yearOfHit(x) || Math.abs(yearOfHit(x) - year) <= 1;
  if (type === 'movie' && !near) return 0;
  let best = 0;
  for (const n of names(x)) {
    if (loose(n) === q || tight(n) === tight(query)) return 100;
    // « The Handmaid's Tale : La Servante écarlate » : une des deux moitiés suffit.
    if (String(n).split(/\s*[:–—]\s*| - /).some((p) => loose(p) === q && q.length >= 5)) best = Math.max(best, 90);
    const c = close(q, loose(n));
    if (c >= (year ? 0.82 : 0.92) && q.length >= 7) best = Math.max(best, Math.round(c * 80));
  }
  return best;
}

async function match(d, search) {
  for (const title of d.titles) {
    let first = null;
    for (const language of ['fr-FR', 'en-US']) {
      const params = { query: title, language };
      let results = [];
      if (d.type === 'movie' && d.year) results = (await search('/search/movie', Object.assign({ year: d.year }, params))).results || [];
      if (!results.length) results = (await search('/search/' + d.type, params)).results || [];
      first = first || results[0];
      const best = results.slice(0, 8).map((x) => ({ x, s: score(x, title, d.year, d.type) })).filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s || (d.type === 'movie' && !d.year ? b.x.vote_count - a.x.vote_count : b.x.popularity - a.x.popularity))[0];
      if (best) return best.x.id;
    }
    // Titre japonais romanisé ou titre d'exploitation : les autres noms du premier résultat.
    if (first && (!d.year || Math.abs(yearOfHit(first) - d.year) <= 1)) {
      const alt = await search('/' + d.type + '/' + first.id + '/alternative_titles', {});
      if ((alt.titles || alt.results || []).some((a) => loose(a.title) === loose(title))) return first.id;
    }
  }
  return 0;
}

/* ---------- Numérotation continue (One Piece, Dragon Ball…) ---------- */

// [[saison, numéro du premier épisode, nombre d'épisodes], …] d'une série.
async function seasonsOf(id, search) {
  const d = await search('/tv/' + id, {});
  const out = [];
  const long = (d.number_of_episodes || 0) > 100;
  for (const s of (d.seasons || []).filter((x) => x.season_number > 0 && x.episode_count)) {
    let first = 1;
    if (long && s.season_number > 1) {
      const e = await search('/tv/' + id + '/season/' + s.season_number, {});
      first = (e.episodes && e.episodes[0] && e.episodes[0].episode_number) || 1;
    }
    out.push([s.season_number, first, s.episode_count]);
  }
  return out;
}

// Ramène un épisode à la numérotation de TMDB ; null s'il n'existe pas.
function place(d, seasons) {
  if (!seasons || !seasons.length) return d.absolute ? { season: d.season, episode: d.episode } : d;
  if (d.absolute) {
    let before = 0;
    for (const [season, first, count] of seasons) {
      if (d.episode <= before + count) return { season, episode: first + (d.episode - before) - 1 };
      before += count;
    }
    return null;
  }
  const s = seasons.find((x) => x[0] === d.season);
  // « S21E136 » alors que TMDB numérote la saison à partir de 892.
  return { season: d.season, episode: s && d.episode < s[1] ? s[1] + d.episode - 1 : d.episode };
}

module.exports = { describe, keyOf, siblings, match, seasonsOf, place, VIDEO };
