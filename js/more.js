// Pastilles de qualité, plateformes, sagas, télé, réglages du profil et petites apparitions.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h;

  /* ---------- Ce que l'appareil sait montrer ---------- */

  const mse = function (type) { return !!(window.MediaSource && MediaSource.isTypeSupported(type)); };
  const dolby = mse('audio/mp4; codecs="ec-3"');
  const hdrScreen = window.matchMedia('(dynamic-range: high)').matches;
  const DEVICE = {
    '4k': Math.max(screen.width, screen.height) * (window.devicePixelRatio || 1) >= 2500,
    hd: true,
    dv: hdrScreen && mse('video/mp4; codecs="dvh1.05.06"'),
    hdr: hdrScreen,
    atmos: dolby,
    surround: dolby
  };
  V.dolby = dolby;
  const LABEL = { '4k': '4K', hd: 'HD', dv: 'Dolby Vision', hdr: 'HDR', atmos: 'Dolby Atmos', surround: 'Son spatial' };
  const NOPE = {
    '4k': 'Ton écran affiche moins que de la 4K', dv: 'Cet appareil ne lit pas le Dolby Vision', hdr: 'Cet écran n’est pas HDR',
    atmos: 'Ce navigateur ne transmet pas le Dolby Atmos : le son sort en stéréo', surround: 'Ce navigateur sort le son en stéréo'
  };

  // La meilleure qualité parmi tous les fichiers d'un titre.
  function kinds(files) {
    const has = function (fn) { return files.some(fn); };
    const out = [];
    if (has(function (f) { return f.res === '2160p'; })) out.push('4k');
    else if (has(function (f) { return f.res === '1080p' || f.res === '720p'; })) out.push('hd');
    if (has(function (f) { return f.hdr && f.hdr.indexOf('DV') !== -1; })) out.push('dv');
    if (has(function (f) { return f.hdr && (f.hdr.indexOf('HDR') !== -1 || f.hdr.indexOf('HDR10+') !== -1); })) out.push('hdr');
    if (has(function (f) { return f.audio === 'Atmos'; })) out.push('atmos');
    else if (has(function (f) { return /TrueHD|DTS|EAC3|AC3/.test(f.audio || ''); })) out.push('surround');
    return out;
  }
  const pill = function (k) {
    return '<span class="q q--' + k + (DEVICE[k] ? '' : ' is-off') + '"' + (DEVICE[k] ? '' : ' title="' + NOPE[k] + '"') + '>' + LABEL[k] + '</span>';
  };

  const map = new Map();
  const wanted = function () { const me = store.active(); return !me || !me.prefs || me.prefs.badges !== false; };
  const badges = {
    all: function (key) { const k = map.get(key); return k && wanted() ? '<span class="qs">' + k.map(pill).join('') + '</span>' : ''; },
    // Sur une affiche, deux pastilles suffisent.
    card: function (key) {
      const k = map.get(key);
      if (!k || !wanted()) return '';
      return '<span class="card__q">' + k.filter(function (x) { return x !== 'surround'; }).slice(0, 2).map(function (x) {
        return '<span class="q q--' + x + (DEVICE[x] ? '' : ' is-off') + '">' + (x === 'dv' ? 'DV' : x === 'atmos' ? 'Atmos' : LABEL[x]) + '</span>';
      }).join('') + '</span>';
    },
    load: function (force) {
      return V.library.get(force).then(function (items) {
        map.clear();
        items.forEach(function (it) { const k = kinds(it.files); if (k.length) map.set(it.key, k); });
        badges.paint(document);
      }).catch(function () {});
    },
    paint: function (root) {
      $$('.card[data-key]', root).forEach(function (c) {
        const media = $('.card__media', c);
        if (!media || $('.card__q', media)) return;
        const html = badges.card(c.dataset.key);
        if (html) media.insertAdjacentHTML('beforeend', html);
      });
    }
  };
  V.badges = badges;

  /* ---------- Réglages du profil appliqués à la page ---------- */

  const ACCENTS = {
    ambre: ['Ambre', '#f5b942', '#ffcd6b', '#1b1404'], bleu: ['Bleu', '#74a9ff', '#95beff', '#05132c'], rose: ['Rose', '#ff8fb1', '#ffabc5', '#2e0714'],
    corail: ['Corail', '#ff8b6a', '#ffa68d', '#2c0c03'], lavande: ['Lavande', '#b6a3ff', '#cabcff', '#150c38'], creme: ['Crème', '#f1e6cf', '#fff6e2', '#1f190c']
  };
  function applyPrefs() {
    const me = store.active(), p = (me && me.prefs) || {};
    const a = ACCENTS[p.accent] || ACCENTS.ambre;
    const s = document.documentElement.style;
    s.setProperty('--amber', a[1]);
    s.setProperty('--amber-hi', a[2]);
    s.setProperty('--on-amber', a[3]);
    document.documentElement.classList.toggle('is-calm', !!p.calm);
    document.documentElement.dataset.cards = p.cardSize || 'm';
  }

  /* ---------- Plateformes ---------- */

  const PLATFORMS = [
    ['netflix', 'Netflix', /^netflix$/i], ['prime', 'Prime Video', /^amazon prime video$/i], ['disney', 'Disney+', /^disney ?(plus|\+)$/i],
    ['apple', 'Apple TV+', /^apple tv ?(plus|\+)?$/i], ['max', 'HBO Max', /^(hbo )?max$/i], ['paramount', 'Paramount+', /^paramount ?(plus|\+)/i],
    ['canal', 'Canal+', /^canal ?(plus|\+)$/i], ['crunchyroll', 'Crunchyroll', /^crunchyroll$/i]
  ];
  let providers = null;
  function platforms() {
    if (!providers) {
      providers = Promise.all(['movie', 'tv'].map(function (t) { return api.get('/watch/providers/' + t, { watch_region: 'FR' }); })).then(function (r) {
        const all = r[0].results.concat(r[1].results);
        return PLATFORMS.map(function (p) {
          const hits = all.filter(function (x) { return p[2].test(x.provider_name); });
          if (!hits.length) return null;
          return { slug: p[0], name: p[1], logo: api.img(hits[0].logo_path, 'w154'), ids: Array.from(new Set(hits.map(function (x) { return x.provider_id; }))).join('|') };
        }).filter(Boolean);
      });
      providers.catch(function () { providers = null; });
    }
    return providers;
  }

  function strip(title, more) {
    return h('<section class="row row--tiles"><header class="row__head"><h2 class="row__title">' + esc(title) + '</h2>' +
      (more ? '<a class="row__more" href="' + more + '">Tout voir' + I.right + '</a>' : '') + '</header><div class="tiles"></div></section>');
  }
  function platformStrip() {
    const el = strip('Par plateforme');
    platforms().then(function (list) {
      $('.tiles', el).innerHTML = list.map(function (p, i) {
        return '<a class="brand" style="--i:' + i + '" href="/plateforme/' + p.slug + '">' +
          '<img src="' + p.logo + '" alt=""><span>' + p.name + '</span></a>';
      }).join('');
    }).catch(function () { el.remove(); });
    return el;
  }

  function platformPage(page, slug) {
    page.classList.add('page--pad');
    page.innerHTML = '<span class="spinner adm__boot"></span>';
    platforms().then(function (list) {
      const p = list.find(function (x) { return x.slug === slug; });
      if (!p) { page.innerHTML = ''; V.pages.blank(page, 'Cette plateforme n’est pas proposée'); return; }
      page._title = p.name + ' · Bostream';
      if (!page.hidden) document.title = page._title;
      page.classList.remove('page--pad');
      page.innerHTML = '';
      const q = function (type, extra) {
        return function () {
          return api.list('/discover/' + type, Object.assign({ with_watch_providers: p.ids, watch_region: 'FR', sort_by: 'popularity.desc' }, extra || {}))
            .then(function (r) { return r.items; });
        };
      };
      const today = new Date().toISOString().slice(0, 10);
      page.append(ui.hero(q('tv')));
      page.append(h('<header class="page__head page__head--brand"><img src="' + p.logo + '" alt=""><h1 class="page__title">' + p.name + '</h1><p class="page__sub">Disponibilités fournies par JustWatch</p></header>'));
      page.append(ui.rows([
        { title: 'Les séries du moment', load: q('tv'), format: 'wide' },
        { title: 'Top 10 des films', load: q('movie'), ranked: true },
        { title: 'Films récents', load: q('movie', { sort_by: 'primary_release_date.desc', 'primary_release_date.lte': today, 'vote_count.gte': 30 }) },
        { title: 'Les mieux notés', load: q('tv', { sort_by: 'vote_average.desc', 'vote_count.gte': 500 }), format: 'wide' },
        { title: 'Films populaires', load: q('movie') },
        { title: 'Animation', load: q('tv', { with_genres: 16 }) }
      ]));
    }).catch(function (e) { page.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
  }

  /* ---------- Sagas ---------- */

  const SAGAS = ['Sonic', 'Super Mario', 'Harry Potter', 'Star Wars', 'Le Seigneur des anneaux', 'Avengers', 'Spider-Man', 'Fast and Furious', 'Jurassic Park',
    'Toy Story', 'Shrek', 'Pirates des Caraïbes', 'Mission Impossible', 'James Bond', 'Matrix', 'John Wick', 'Dune', 'Hunger Games', 'Alien', 'Indiana Jones',
    'Retour vers le futur', 'Moi, moche et méchant', 'L’Âge de glace', 'Kung Fu Panda', 'Dragons', 'Deadpool', 'Transformers', 'The Dark Knight', 'Le Hobbit', 'Rocky'];
  const sagaCache = {};
  function saga(name) {
    if (!sagaCache[name]) {
      sagaCache[name] = api.get('/search/collection', { query: name }).then(function (r) {
        const hit = (r.results || []).filter(function (x) { return x.backdrop_path && x.poster_path; })[0];
        return hit ? { id: hit.id, name: hit.name.replace(/\s*[-–:]?\s*[\[(]?(saga|collection)[\])]?\s*$/i, ''), back: hit.backdrop_path } : null;
      });
      sagaCache[name].catch(function () { delete sagaCache[name]; });
    }
    return sagaCache[name];
  }
  function fillSagas(box, names) {
    box.innerHTML = names.map(function (n, i) { return '<a class="saga is-wait" style="--i:' + Math.min(i, 12) + '" data-n="' + i + '"></a>'; }).join('');
    const used = new Set();
    names.forEach(function (n, i) {
      const el = $('[data-n="' + i + '"]', box);
      saga(n).then(function (s) {
        if (!s || used.has(s.id)) { el.remove(); return; }
        used.add(s.id);
        el.href = '/saga/' + s.id;
        el.classList.remove('is-wait');
        el.innerHTML = '<img src="' + api.img(s.back, 'w500') + '" alt="" loading="lazy"><span>' + esc(s.name) + '</span>';
      }).catch(function () { el.remove(); });
    });
  }
  function sagaStrip() {
    const el = strip('Les grandes sagas', '/sagas');
    el.classList.add('row--sagas');
    fillSagas($('.tiles', el), SAGAS.slice(0, 10));
    return el;
  }

  function sagasPage(page) {
    page.classList.add('page--pad');
    document.title = 'Sagas · Bostream';
    page.append(h('<header class="page__head"><h1 class="page__title">Sagas</h1></header>'));
    const box = h('<div class="sagas"></div>');
    page.append(box);
    fillSagas(box, SAGAS);
  }

  function sagaPage(page, id) {
    page.classList.add('page--media');
    page.innerHTML = '<span class="spinner adm__boot"></span>';
    api.get('/collection/' + id).then(function (c) {
      const me = store.active();
      let items = (c.parts || []).map(function (p) { return api.norm(p, 'movie'); }).filter(function (x) { return x && x.poster; })
        .sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : 1; });
      if (me && me.kid) items = items.filter(V.forKids);
      page._title = c.name + ' · Bostream';
      if (!page.hidden) document.title = page._title;
      page.innerHTML = '<div class="sagahead"><div class="sagahead__bg" style="background-image:url(\'' + api.img(c.backdrop_path, 'w1280') + '\')"></div>' +
        '<div><h1 class="page__title">' + esc(c.name) + '</h1><p>' + esc(c.overview || '') + '</p><p class="sagahead__here">' + items.length + ' films, dans l’ordre de sortie</p></div></div>' +
        '<div class="gridwrap"><div class="grid">' + items.map(function (it) { return ui.card(it); }).join('') + '</div></div>';
      ui.chunk($('.grid', page));
      V.library.get().then(function (lib) {
        const n = items.filter(function (it) { return lib.some(function (x) { return x.key === 'movie-' + it.id; }); }).length;
        if (n) $('.sagahead__here', page).textContent += ' · ' + n + (n > 1 ? ' prêts' : ' prêt') + ' à lire';
      }).catch(function () {});
    }).catch(function () { page.innerHTML = ''; V.pages.blank(page, 'Cette saga est introuvable'); });
  }

  /* ---------- Télé ---------- */

  function tvPage(page) {
    page.classList.add('page--pad');
    document.title = 'Télé · Bostream';
    page.innerHTML = '<header class="page__head"><h1 class="page__title">Télé</h1><p class="page__sub">La TNT en direct</p></header>' +
      '<div class="tv"><ol class="tv__list"><li><span class="spinner"></span></li></ol></div>';
    const list = $('.tv__list', page);
    let channels = [], timer = 0, ticks = 0;
    const hour = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const done = function (p) { return Math.max(0, Math.min(100, (Date.now() - p.start) / (p.stop - p.start) * 100)); };
    function paint(still) {
      list.classList.toggle('is-still', !!still);
      list.innerHTML = channels.map(function (c, i) {
        const next = c.programmes.filter(function (p) { return p.stop > Date.now(); }), p = next[0];
        const inner = '<span class="chan__num">' + c.num + '</span>' +
          '<span class="chan__logo">' + (c.logo ? '<img src="' + esc(c.logo) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : esc(c.name.charAt(0))) + '</span>' +
          '<span class="chan__text"><b>' + esc(c.name) + '</b>' +
            (p ? '<span>' + esc(p.title) + '</span><u><i style="width:' + done(p) + '%"></i></u>' + (next[1] ? '<em>' + hour.format(next[1].start) + ' · ' + esc(next[1].title) + '</em>' : '')
              : '<span>' + (c.live ? 'En direct' : 'Aucun flux dans la liste') + '</span>') + '</span>';
        return '<li style="--i:' + Math.min(i, 16) + '">' + (c.live ? '<a class="chan" href="/tv/' + c.num + '">' + inner + '</a>' : '<span class="chan is-off">' + inner + '</span>') + '</li>';
      }).join('');
    }
    const load = function (still) {
      return store.server('tv').then(function (all) { channels = all; paint(still); }).catch(function (e) { list.innerHTML = '<li class="empty">' + esc(e.message) + '</li>'; });
    };
    load();
    timer = setInterval(function () {
      if (page.hidden || document.hidden || !channels.length) return;
      if (++ticks % 20 === 0) load(true); else paint(true);
    }, 60000);
    page._destroy = function () { clearInterval(timer); };
  }

  /* ---------- Apparitions au défilement ---------- */

  const REVEAL = '.row, .block, .adm__card, .stat, .set__card, .dl__item, .page__head, .gridwrap';
  const seen = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      seen.unobserve(e.target);
      e.target.classList.add('is-seen');
    });
  }, { rootMargin: '0px 0px -40px' });
  let pending = false;
  const added = new Set();
  new MutationObserver(function (list) {
    list.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) added.add(n); }); });
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      added.forEach(function (n) {
        if (!n.isConnected) return;
        const hits = $$(REVEAL, n);
        if (n.matches(REVEAL)) hits.push(n);
        // Les listes qui se rafraîchissent toutes seules ne doivent pas clignoter.
        hits.forEach(function (x) { if (x.closest('.adm__dl, .adm__wide')) return; x.classList.add('reveal'); seen.observe(x); });
        badges.paint(n);
      });
      added.clear();
    });
  }).observe($('#view'), { childList: true, subtree: true });

  V.more = { applyPrefs: applyPrefs, platformStrip: platformStrip, sagaStrip: sagaStrip, platformPage: platformPage, sagasPage: sagasPage, sagaPage: sagaPage, tvPage: tvPage, accents: ACCENTS };
})();
