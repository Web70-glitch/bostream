// Le Wrapped : le temps réellement regardé, rangé par année, et le récap qu'on en tire.
'use strict';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

// Bornes : un membre ne doit pas pouvoir faire grossir la base sans fin.
const MAX_TITLES = 2000, MAX_SEEN = 3000, MAX_GENRES = 40;
const genre = (g) => Number.isInteger(g) && g >= 12 && g <= 10800;   // les numéros de genres de TMDB

function year(b, y) {
  const all = b.wrapped || (b.wrapped = {});
  return all[y] || (all[y] = { days: {}, hours: Array(24).fill(0), titles: {}, genres: {}, firsts: {} });
}

// Ajoute `sec` secondes regardées sur ce titre.
function add(b, it, sec) {
  sec = Math.round(sec);
  if (!(sec > 0) || sec > 120) return;
  const now = new Date(), w = year(b, now.getFullYear()), k = it.type + '-' + it.id;
  const day = dayKey(now);
  w.days[day] = (w.days[day] || 0) + sec;
  w.hours[now.getHours()] += sec;
  let t = w.titles[k];
  if (!t && Object.keys(w.titles).length < MAX_TITLES) t = w.titles[k] = { id: it.id, type: it.type, title: it.title, poster: it.poster, backdrop: it.backdrop, s: 0 };
  if (t) { t.s += sec; t.title = it.title || t.title; }
  (it.genres || []).slice(0, 6).filter(genre).forEach((g) => { if (w.genres[g] || Object.keys(w.genres).length < MAX_GENRES) w.genres[g] = (w.genres[g] || 0) + sec; });
  const seen = b.wrappedSeen || (b.wrappedSeen = {});
  if (t && !seen[k]) {
    seen[k] = Date.now();
    w.firsts[k] = 1;
    const keys = Object.keys(seen);
    if (keys.length > MAX_SEEN) keys.sort((x, y) => seen[x] - seen[y]).slice(0, keys.length - MAX_SEEN).forEach((x) => delete seen[x]);
  }
}

const years = (b) => Object.keys(b.wrapped || {}).filter((y) => Object.keys(b.wrapped[y].days).length).sort();

function report(b, wanted) {
  const list = years(b);
  // Le Wrapped est un rendez-vous annuel : en janvier, on raconte encore l'année qui vient de finir.
  const now = new Date();
  const y = list.includes(String(wanted)) ? String(wanted) : String(now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));
  const w = (b.wrapped || {})[y];
  if (!w || !Object.keys(w.days).length) return { year: +y, years: list, empty: true };
  const days = Object.keys(w.days).sort();
  const total = days.reduce((a, d) => a + w.days[d], 0);
  const titles = Object.values(w.titles).sort((a, c) => c.s - a.s);
  const best = days.reduce((a, d) => (w.days[d] > w.days[a] ? d : a), days[0]);
  // Plus longue série de jours d'affilée.
  let streak = 0, run = 0, prev = null;
  days.forEach((d) => {
    const t = new Date(d + 'T12:00:00').getTime();
    run = prev !== null && Math.round((t - prev) / 864e5) === 1 ? run + 1 : 1;
    prev = t;
    streak = Math.max(streak, run);
  });
  const byType = { movie: 0, tv: 0 };
  titles.forEach((t) => { byType[t.type] += t.s; });
  const peak = w.hours.indexOf(Math.max.apply(null, w.hours));
  const months = Array(12).fill(0);
  days.forEach((d) => { months[+d.slice(5, 7) - 1] += w.days[d]; });
  return {
    year: +y, years: list, total, dayCount: days.length, best: { day: best, s: w.days[best] }, streak, peak, hours: w.hours, months,
    count: titles.length, fresh: Object.keys(w.firsts).length, movies: byType.movie, series: byType.tv,
    top: titles.slice(0, 5).map((t) => ({ id: t.id, type: t.type, title: t.title, poster: t.poster, backdrop: t.backdrop, s: t.s })),
    genres: Object.keys(w.genres).map((g) => ({ id: +g, s: w.genres[g] })).sort((a, c) => c.s - a.s).slice(0, 4)
  };
}

module.exports = { add, report };
