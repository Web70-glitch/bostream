// Accès à TMDB : requêtes mises en cache, mise en forme des titres.
(function () {
  'use strict';

  const cfg = window.BOSTREAM_CONFIG;
  const ROOT = 'https://api.themoviedb.org/3';
  const IMG = 'https://image.tmdb.org/t/p/';
  const cache = new Map();
  const genreNames = {};
  const genreLists = { movie: [], tv: [] };

  function get(path, params) {
    const url = new URL(ROOT + path);
    const all = Object.assign(
      { api_key: cfg.apiKey, language: cfg.language, region: cfg.region, include_adult: 'false' },
      params || {}
    );
    Object.keys(all).forEach(function (k) {
      if (all[k] != null && all[k] !== '') url.searchParams.set(k, all[k]);
    });
    const key = url.toString();
    if (cache.has(key)) return cache.get(key);
    const p = fetch(key).then(function (r) {
      if (!r.ok) throw new Error('TMDB a répondu ' + r.status);
      return r.json();
    });
    cache.set(key, p);
    p.catch(function () { cache.delete(key); });
    return p;
  }

  function img(path, size) {
    return path ? IMG + (size || 'w500') + path : '';
  }

  function typeOf(path) {
    if (path.indexOf('/tv') !== -1) return 'tv';
    if (path.indexOf('/movie') !== -1) return 'movie';
    return undefined;
  }

  // Ramène un résultat TMDB (film ou série) à une forme commune.
  function norm(raw, type) {
    const t = raw.media_type || type;
    if (t !== 'movie' && t !== 'tv') return null;
    const date = raw.release_date || raw.first_air_date || '';
    return {
      id: raw.id,
      type: t,
      title: raw.title || raw.name || raw.original_title || raw.original_name || '',
      overview: raw.overview || '',
      poster: raw.poster_path || null,
      backdrop: raw.backdrop_path || null,
      date: date,
      year: date ? date.slice(0, 4) : '',
      vote: raw.vote_average || 0,
      votes: raw.vote_count || 0,
      genres: raw.genre_ids || (raw.genres || []).map(function (g) { return g.id; }),
      lang: raw.original_language || ''
    };
  }

  window.Bostream = window.Bostream || {};
  window.Bostream.forKids = function (it) {
    const g = it.genres || [];
    const has = function () { return Array.prototype.some.call(arguments, function (x) { return g.indexOf(x) !== -1; }); };
    // Une série animée sans « Famille » ni « Jeunesse » vise en général les adultes (hors anime).
    const adultCartoon = it.type === 'tv' && has(16) && !has(10751, 10762) && !!it.lang && it.lang !== 'ja';
    return has(16, 10751, 10762) && !has(27, 53, 80, 10752, 10749) && !adultCartoon;
  };

  function list(path, params) {
    const type = typeOf(path);
    return get(path, params).then(function (d) {
      const me = window.Bostream.store && window.Bostream.store.active();
      let items = (d.results || []).map(function (r) { return norm(r, type); }).filter(Boolean);
      // Profil enfant : seulement l'animation, le familial et la jeunesse, sans horreur ni crime.
      if (me && me.kid) items = items.filter(window.Bostream.forKids);
      return {
        items: items,
        page: d.page || 1,
        pages: d.total_pages || 1
      };
    });
  }

  function details(type, id) {
    return get('/' + type + '/' + id, {
      append_to_response: 'videos,credits,recommendations,similar,images,' +
        (type === 'movie' ? 'release_dates' : 'content_ratings'),
      include_image_language: 'fr,en,null',
      include_video_language: 'fr,en'
    });
  }

  function season(id, n) {
    return get('/tv/' + id + '/season/' + n);
  }

  function loadGenres() {
    return Promise.all([get('/genre/movie/list'), get('/genre/tv/list')]).then(function (r) {
      genreLists.movie = r[0].genres || [];
      genreLists.tv = r[1].genres || [];
      genreLists.movie.concat(genreLists.tv).forEach(function (g) { genreNames[g.id] = g.name; });
    });
  }

  function genreName(id) { return genreNames[id] || ''; }

  function videos(d) {
    return ((d.videos && d.videos.results) || []).filter(function (v) {
      return v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key);
    });
  }

  // La meilleure bande-annonce : française d'abord, officielle d'abord.
  function trailer(d) {
    const vs = videos(d);
    if (!vs.length) return null;
    function score(v) {
      let s = 0;
      if (v.type === 'Trailer') s += 8; else if (v.type === 'Teaser') s += 4;
      if (v.iso_639_1 === 'fr') s += 3;
      if (v.official) s += 1;
      return s;
    }
    return vs.slice().sort(function (a, b) { return score(b) - score(a); })[0];
  }

  function logo(d) {
    const ls = (d.images && d.images.logos) || [];
    const pick = ls.find(function (l) { return l.iso_639_1 === 'fr'; }) ||
      ls.find(function (l) { return l.iso_639_1 === 'en'; }) || ls[0];
    return pick ? img(pick.file_path, 'w500') : '';
  }

  function cert(d, type) {
    let c = '';
    const wanted = [cfg.region, 'US'];
    if (type === 'movie') {
      const rs = (d.release_dates && d.release_dates.results) || [];
      for (let i = 0; i < wanted.length && !c; i++) {
        const r = rs.find(function (x) { return x.iso_3166_1 === wanted[i]; });
        const f = r && r.release_dates.map(function (x) { return x.certification; }).find(Boolean);
        if (f) c = f;
      }
    } else {
      const rs = (d.content_ratings && d.content_ratings.results) || [];
      for (let i = 0; i < wanted.length && !c; i++) {
        const r = rs.find(function (x) { return x.iso_3166_1 === wanted[i] && x.rating; });
        if (r) c = r.rating;
      }
    }
    if (!c) return '';
    if (/^(U|TP)$/i.test(c)) return 'Tous publics';
    if (/^\d+$/.test(c)) return c + '+';
    return c;
  }

  function runtime(d, type) {
    if (type === 'tv') {
      const n = d.number_of_seasons || 0;
      return n ? n + (n > 1 ? ' saisons' : ' saison') : '';
    }
    const m = d.runtime || 0;
    if (!m) return '';
    const h = Math.floor(m / 60), mm = m % 60;
    return h ? h + ' h ' + (mm < 10 ? '0' : '') + mm : mm + ' min';
  }

  window.Bostream = window.Bostream || {};
  window.Bostream.api = {
    get: get, img: img, norm: norm, list: list, details: details, season: season,
    loadGenres: loadGenres, genreName: genreName, genreLists: genreLists,
    videos: videos, trailer: trailer, logo: logo, cert: cert, runtime: runtime
  };
})();
