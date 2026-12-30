// Les pages : accueil, films, séries, genres, nouveautés, ma liste, recherche, fiche, lecture.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h, note = ui.note;

  const dayFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
  const isoDay = function (offset) { return new Date(Date.now() + (offset || 0) * 864e5).toISOString().slice(0, 10); };

  const L = function (path, params) {
    return function () { return api.list(path, params).then(function (r) { return r.items; }); };
  };
  const TV_NOISE = '10763,10764,10766,10767';
  function discover(type, genre, extra) {
    const p = Object.assign({ sort_by: 'popularity.desc', 'vote_count.gte': 150, with_genres: genre }, extra || {});
    if (type === 'tv' && !p.without_genres) p.without_genres = TV_NOISE;
    return L('/discover/' + type, p);
  }

  const DYN = {
    resume: {
      dyn: true, format: 'wide',
      load: function () {
        const p = store.active();
        return {
          title: 'Continuer à regarder' + (p ? ' avec ' + p.name : ''),
          items: store.history().map(function (x) { return Object.assign({}, x.item, { _progress: x.progress }); })
        };
      }
    },
    list: { dyn: true, load: function () { return { title: 'Ma liste', items: store.list().slice() }; } }
  };

  const GENRES = {
    movie: [[28, 'Action'], [35, 'Comédies'], [53, 'Thrillers'], [878, 'Science-fiction'], [27, 'Horreur'],
      [10749, 'Romance'], [16, 'Animation'], [18, 'Drames'], [80, 'Crime'], [14, 'Fantastique'],
      [99, 'Documentaires'], [10751, 'En famille']],
    tv: [[18, 'Drames'], [35, 'Comédies'], [10765, 'SF et fantastique'], [80, 'Crime'], [10759, 'Action et aventure'],
      [16, 'Animation'], [9648, 'Mystère'], [99, 'Docuséries'], [10751, 'En famille']]
  };
  const base = function (type) { return type === 'tv' ? '/series' : '/films'; };

  // Les genres : une bande de bulles illustrées, à la place du vieux menu déroulant.
  function orbs(type, current) {
    const el = h('<nav class="orbs" aria-label="Genres">' +
      '<a class="genre' + (!current ? ' is-on' : '') + '" href="' + base(type) + '"><span class="genre__ball">' +
        (type === 'tv' ? I.tv : I.film) + '</span><span class="genre__name">Tout</span></a>' +
      GENRES[type].map(function (g) {
        return '<a class="genre' + (g[0] === current ? ' is-on' : '') + '" href="/genre/' + type + '/' + g[0] + '" data-g="' + g[0] + '">' +
          '<span class="genre__ball"></span><span class="genre__name">' + esc(g[1]) + '</span></a>';
      }).join('') + '</nav>');
    const used = new Set();
    GENRES[type].reduce(function (chain, g) {
      return chain.then(function () {
        return discover(type, g[0])().then(function (items) {
          const it = items.find(function (x) { return x.backdrop && !used.has(x.id); });
          if (!it) return;
          used.add(it.id);
          $('[data-g="' + g[0] + '"] .genre__ball', el).style.backgroundImage = 'url(' + api.img(it.backdrop, 'w300') + ')';
        });
      }).catch(function () { /* la bulle reste unie */ });
    }, Promise.resolve());
    return el;
  }

  // Les recommandations viennent du serveur ; une seule demande sert tous les rayons.
  let recoAt = 0, recoJob = null;
  const reco = function () {
    const me = store.active();
    const stamp = (me && me.id) + JSON.stringify((me && me.prefs && [me.prefs.love, me.prefs.never]) || []);
    if (!recoJob || recoJob.stamp !== stamp || Date.now() - recoAt > 120000) {
      recoAt = Date.now();
      recoJob = store.server('reco');
      recoJob.stamp = stamp;
    }
    return recoJob;
  };
  const recoRow = function (pick, wide) {
    return { dyn: true, format: wide ? 'wide' : undefined, load: function () {
      return reco().then(function (r) {
        const row = pick(r.rows);
        return row ? { title: row.title, items: row.items, link: row.tastes ? ['/reglages?onglet=gouts', 'Choisir mes goûts'] : null } : { title: '', items: [] };
      });
    } };
  };
  const byId = function (id) { return function (rows) { return rows.filter(function (x) { return x.id === id; })[0]; }; };
  const alike = function (n) { return function (rows) { return rows.filter(function (x) { return x.id.indexOf('comme-') === 0; })[n]; }; };

  function home(page) {
    const me = store.active();
    const hidden = String((me && me.prefs && me.prefs.hidden) || '').split('-');
    const on = function (id) { return hidden.indexOf(id) === -1; };
    page.append(ui.hero(L('/trending/all/week')));
    const list = [DYN.resume];
    const add = function (id) { if (on(id)) list.push.apply(list, Array.prototype.slice.call(arguments, 1)); };
    add('pourtoi', recoRow(byId('pourtoi')), recoRow(alike(0), true));
    add('tendances', { title: 'Tendances du jour', load: L('/trending/all/day'), format: 'wide' },
      { title: 'Top 10 des films aujourd’hui', load: L('/trending/movie/day'), ranked: true });
    add('liste', DYN.list);
    add('pourtoi', recoRow(alike(1)), recoRow(byId('pepites'), true), recoRow(byId('ailleurs')));
    add('tendances', { title: 'Les séries dont on parle', load: discover('tv', '', { 'vote_count.gte': 300 }), more: '/series' },
      { title: 'Top 10 des séries aujourd’hui', load: L('/trending/tv/day'), ranked: true });
    add('genres',
      { title: 'En salles en ce moment', load: L('/movie/now_playing'), format: 'wide', more: '/films' },
      { title: 'Acclamés par la critique', load: discover('movie', '', { sort_by: 'vote_average.desc', 'vote_count.gte': 4000 }) },
      { title: 'Action', load: discover('movie', 28), more: '/genre/movie/28' },
      { title: 'Séries à dévorer d’une traite', load: discover('tv', '', { sort_by: 'vote_average.desc', 'vote_count.gte': 2000 }), format: 'wide' },
      { title: 'Comédies', load: discover('movie', 35), more: '/genre/movie/35' },
      { title: 'Pour frissonner', load: discover('movie', '27|53', { 'vote_average.gte': 6 }) },
      { title: 'Science-fiction et fantastique', load: discover('tv', 10765), more: '/genre/tv/10765' },
      { title: 'Animation japonaise', load: discover('tv', 16, { with_original_language: 'ja', 'vote_count.gte': 80 }), format: 'wide' },
      { title: 'Documentaires', load: discover('movie', 99, { 'vote_count.gte': 60 }), more: '/genre/movie/99' },
      { title: 'À voir en famille', load: discover('movie', 10751), more: '/genre/movie/10751' });
    const rows = ui.rows(list);
    page.append(rows);
    // En décembre et en janvier : l'invitation à voir son Wrapped, s'il y a de quoi raconter.
    if (V.wrappedYear && V.wrappedYear() && !(me && me.kid)) {
      store.server('wrapped').then(function (d) {
        if (d.empty || d.total < 3600 || !page.isConnected) return;
        const a = document.createElement('a');
        a.className = 'wr-banner';
        a.href = '/wrapped';
        a.innerHTML = '<span><b>Ton Wrapped ' + d.year + ' est prêt</b><small>' + Math.round(d.total / 3600) + ' heures regardées en ' + d.year + '. Viens voir ce que ça donne.</small></span>' + V.icons.play;
        rows.before(a);
      }).catch(function () {});
    }
    // Les plateformes puis les sagas, après les premiers rayons.
    const after = rows.children[Math.min(2, rows.children.length - 1)];
    const strips = [];
    if (on('plateformes')) strips.push(V.more.platformStrip());
    if (on('sagas')) strips.push(V.more.sagaStrip());
    if (strips.length) after.after.apply(after, strips);
  }

  function browse(page, type) {
    const tv = type === 'tv';
    page.append(h('<h1 class="sr">' + (tv ? 'Séries' : 'Films') + '</h1>'));
    page.append(ui.hero(L('/trending/' + type + '/week')));
    page.append(orbs(type, 0));
    const defs = [
      { title: 'Populaires en ce moment', load: tv ? discover('tv', '', { 'vote_count.gte': 300 }) : L('/movie/popular'), format: 'wide' },
      { title: tv ? 'Top 10 des séries aujourd’hui' : 'Top 10 des films aujourd’hui', load: L('/trending/' + type + '/day'), ranked: true },
      { title: 'Les mieux notés', load: discover(type, '', { sort_by: 'vote_average.desc', 'vote_count.gte': tv ? 1500 : 5000 }) }
    ];
    GENRES[type].forEach(function (g, i) {
      defs.push({ title: g[1], load: discover(type, g[0]), more: '/genre/' + type + '/' + g[0], format: i % 4 === 2 ? 'wide' : 'poster' });
    });
    page.append(ui.rows(defs));
  }

  function genre(page, type, id, sort) {
    const date = type === 'movie' ? 'primary_release_date' : 'first_air_date';
    const SORTS = {
      pop: ['Populaires', { sort_by: 'popularity.desc', 'vote_count.gte': 40 }],
      top: ['Mieux notés', { sort_by: 'vote_average.desc', 'vote_count.gte': 600 }],
      neu: ['Récents', (function () { const p = { sort_by: date + '.desc', 'vote_count.gte': 60 }; p[date + '.lte'] = isoDay(0); return p; })()]
    };
    const chosen = SORTS[sort] ? sort : 'pop';
    const name = (GENRES[type].find(function (g) { return g[0] === id; }) || [0, api.genreName(id) || 'Genre'])[1];
    const params = Object.assign({ with_genres: id }, SORTS[chosen][1]);
    if (type === 'tv') params.without_genres = TV_NOISE;
    page.append(ui.hero(discover(type, id)));
    page.append(orbs(type, id));
    page.append(h('<header class="page__head"><h1 class="page__title">' + esc(name) + '</h1><nav class="pills" aria-label="Tri">' +
      Object.keys(SORTS).map(function (k) {
        return '<a class="pill' + (k === chosen ? ' is-on' : '') + '" href="/genre/' + type + '/' + id + (k === 'pop' ? '' : '?tri=' + k) + '">' + SORTS[k][0] + '</a>';
      }).join('') + '</nav></header>'));
    page.append(ui.grid(function (p) { return api.list('/discover/' + type, Object.assign({ page: p }, params)); }));
  }


  // Anime : séries et films d'animation japonais.
  function anime(page) {
    const tv = function (extra) { return discover('tv', 16, Object.assign({ with_original_language: 'ja', without_genres: '10763,10764,10766' }, extra || {})); };
    const film = function (extra) { return discover('movie', 16, Object.assign({ with_original_language: 'ja' }, extra || {})); };
    page.append(h('<h1 class="sr">Anime</h1>'));
    page.append(ui.hero(tv({ 'vote_count.gte': 300 })));
    page.append(ui.rows([
      { title: 'Animes du moment', load: tv() },
      { title: 'Mieux notés', load: tv({ sort_by: 'vote_average.desc', 'vote_count.gte': 1500 }) },
      { title: 'Nouveaux épisodes cette saison', load: tv({ sort_by: 'popularity.desc', 'first_air_date.gte': isoDay(-120), 'vote_count.gte': 10 }), format: 'wide' },
      { title: 'Films d’animation japonais', load: film({ 'vote_count.gte': 200 }) },
      { title: 'Classiques', load: tv({ sort_by: 'vote_average.desc', 'first_air_date.lte': '2012-12-31', 'vote_count.gte': 800 }) }
    ]));
  }

  function fresh(page) {
    const recent = discover('movie', '', { 'primary_release_date.gte': isoDay(-30), 'primary_release_date.lte': isoDay(0), 'vote_count.gte': 20 });
    page.append(h('<h1 class="sr">Nouveautés</h1>'));
    page.append(ui.hero(recent));
    page.append(ui.rows([
      { title: 'Sortis ces 30 derniers jours', load: recent, format: 'wide' },
      { title: 'Nouvelles séries', load: discover('tv', '', { 'first_air_date.gte': isoDay(-90), 'first_air_date.lte': isoDay(0), 'vote_count.gte': 15 }) },
      { title: 'Épisodes cette semaine', load: L('/tv/on_the_air'), format: 'wide' },
      {
        title: 'Bientôt au cinéma',
        load: function () {
          return api.list('/movie/upcoming').then(function (r) {
            const today = isoDay(0);
            return r.items.filter(function (it) { return it.date > today; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
          });
        },
        caption: function (it) { return 'Le ' + dayFmt.format(new Date(it.date + 'T12:00:00')); }
      },
      { title: 'Top 10 du jour', load: L('/trending/all/day'), ranked: true }
    ]));
  }

  function myList(page) {
    const items = store.list();
    const who = store.active();
    page.append(ui.hero(items.length ? function () { return Promise.resolve(items); } : L('/trending/all/week')));
    page.append(h('<header class="page__head"><h1 class="page__title">Ma liste</h1>' + (who ? '<p class="page__sub">Profil : ' + esc(who.name) + '</p>' : '') + '</header>'));
    if (!items.length) {
      page.append(h('<div class="blank ex-void"><span class="ex-ico">' + I.mylist + '</span><h2>Ta liste est vide</h2><p>Garde ici ce que tu veux voir : touche le + sur une affiche ou sur une fiche.</p>' +
        '<div class="ex-void__go"><a class="btn btn--primary" href="/films">' + I.film + '<span>Parcourir les films</span></a><a class="btn btn--plain" href="/series">' + I.tv + '<span>Parcourir les séries</span></a></div></div>'));
      page.append(ui.row({ title: 'Pour commencer ta liste', load: L('/trending/all/day') }));
      return;
    }
    const box = h('<div class="gridwrap"><div class="grid"></div></div>');
    $('.grid', box).innerHTML = items.map(function (it) { return ui.card(it); }).join('');
    page.append(box);
    ui.chunk($('.grid', box));
  }

  function search(page, q) {
    page.classList.add('page--pad');
    page.append(h('<header class="page__head"><h1 class="page__title">' + (q ? 'Résultats pour « ' + esc(q) + ' »' : 'Recherche') + '</h1></header>'));
    if (!q) return;
    page.append(ui.grid(function (p) { return api.list('/search/multi', { query: q, page: p }); }, 'Aucun titre ne correspond à « ' + q + ' ».'));
  }

  function blank(page, title) {
    page.classList.add('page--pad');
    // Sans profil (réglages), le catalogue reste fermé : un simple retour.
    if (!store.active()) {
      page.append(h('<div class="blank"><h2>' + esc(title) + '</h2><a class="btn btn--primary" href="/accueil">Retour à l’accueil</a></div>'));
      return;
    }
    page.append(h('<div class="blank ex-void"><span class="ex-ico">' + I.search + '</span><h2>' + esc(title) + '</h2><p>En attendant, voici de quoi trouver autre chose à regarder.</p>' +
      '<div class="ex-void__go"><a class="btn btn--primary" href="/accueil">' + I.home + '<span>Retour à l’accueil</span></a><a class="btn btn--plain" href="/nouveautes">' + I.fresh + '<span>Voir les nouveautés</span></a></div></div>'));
    page.append(ui.row({ title: 'Les tendances du jour', load: L('/trending/all/day') }));
  }

  /* ---------- Fiche : /media/<titre> ---------- */

  function media(page, slug) {
    page.classList.add('page--media');
    const known = ui.registry.get(page.dataset.key || '');
    const shell = function (it) {
      return '<div class="lead">' +
        (it && it.backdrop ? '<div class="lead__bg" style="background-image:url(\'' + api.img(it.backdrop, 'w1280') + '\')"></div>' : '<div class="lead__bg"></div>') +
        '<div class="hero__shade"></div><div class="lead__body"></div></div><div class="media__body"></div>';
    };
    page.innerHTML = shell(known);

    ui.resolveSlug(slug).then(function (key) {
      const m = key && key.match(/^(movie|tv)-(\d+)$/);
      if (!m) { page.innerHTML = ''; page.classList.remove('page--media'); blank(page, 'Ce titre est introuvable'); return null; }
      return api.details(m[1], m[2]).then(function (d) { render(d, m[1]); });
    }).catch(function () {
      $('.media__body', page).innerHTML = '<p class="empty">Cette fiche n’a pas pu être chargée. Vérifie ta connexion puis recharge la page.</p>';
    });

    function render(d, type) {
      const it = ui.remember(api.norm(d, type));
      const key = ui.keyOf(it);
      page.dataset.key = key;
      page._title = it.title + ' · Bostream';
      if (!page.hidden) document.title = page._title;
      const bg = $('.lead__bg', page);
      if (it.backdrop) bg.style.backgroundImage = 'url(\'' + api.img(it.backdrop, 'w1280') + '\')';
      V.fx.preload(api.img(it.backdrop, 'w1280'));

      const lg = api.logo(d);
      const facts = [it.year, api.runtime(d, type), api.cert(d, type),
        type === 'tv' ? ({ 'Returning Series': 'En cours', Ended: 'Terminée', Canceled: 'Annulée' }[d.status] || '') : '']
        .filter(Boolean);
      const seasons = type === 'tv' ? (d.seasons || []).filter(function (s) { return s.season_number > 0 && s.episode_count > 0; }) : [];
      const saved = store.progress(key);
      const playUrl = function (s) { return '/lecture/' + slug + (seasons.length ? '/' + code((s && s.season) || seasons[0].season_number, (s && s.episode) || 1) : ''); };
      const playLabel = function (s) { return s && s.t ? 'Reprendre' : 'Lire'; };
      // Relu au retour sur la fiche (app.js). La saison affichée ne change que si la reprise en a changé.
      let season = saved && saved.season;
      page._resume = function () {
        const link = $('.split__main', page);
        if (!link) return;
        const now = store.progress(key);
        link.setAttribute('href', playUrl(now));
        $('span', link).textContent = playLabel(now);
        if (!now || now.season === season) return;
        season = now.season;
        if (seasons.some(function (s) { return s.season_number === season; })) page._season(season);
      };
      const kid = !!(V.store.active() && V.store.active().kid);

      $('.lead__body', page).innerHTML =
        '<h1 class="hero__title">' + (lg ? '<img class="hero__logo" src="' + lg + '" alt="' + esc(it.title) + '">' : esc(it.title)) + '</h1>' +
        '<p class="hero__meta">' + (d.vote_count ? ui.stars(d.vote_average) + '<b>' + note(d.vote_average) + '</b>' : '') +
          facts.map(function (f) { return '<span>' + esc(f) + '</span>'; }).join('') + '<span class="lead__q">' + V.badges.all(key) + '</span></p>' +
        (d.tagline ? '<p class="tagline">' + esc(d.tagline) + '</p>' : '') +
        '<p class="lead__overview">' + esc(it.overview || 'Aucun résumé en français pour ce titre.') + '</p>' +
        '<button class="lead__more" type="button" aria-expanded="false">Lire la suite</button>' +
        '<div class="hero__actions">' +
          '<div class="split">' +
            '<a class="btn btn--primary split__main" href="' + esc(playUrl(saved)) + '" data-watch="1">' + I.play + '<span>' + playLabel(saved) + '</span></a>' +
            '<button class="btn btn--primary split__more" type="button" data-act="versions" data-key="' + key + '" aria-label="Lire une autre version" title="Lire une autre version">' + I.down + '</button>' +
          '</div>' +
          '<button class="btn btn--glass glass" type="button" data-act="party-create" data-key="' + key + '" hidden>' + I.users + '<span>Regarder ensemble</span></button>' +
          (kid ? '' : '<button class="btn btn--glass glass" type="button" data-act="quality" data-key="' + key + '">Choisir sa qualité</button>') +
          (type === 'tv' && !(V.store.active() && V.store.active().kid) ? '<button class="btn btn--glass glass btn--follow" type="button" data-act="follow" data-key="' + key + '"></button>' : '') +
          '<button class="btn btn--glass glass" type="button" data-act="request" data-key="' + key + '" hidden>' + I.plus + '<span>Demander</span></button>' +
          '<button class="round round--lg glass" type="button" data-act="list" data-key="' + key + '"></button>' +
          '<button class="round round--lg glass" type="button" data-act="like" data-key="' + key + '"></button>' +
          '<button class="round round--lg glass" type="button" data-act="dislike" data-key="' + key + '"></button>' +
        '</div><p class="lead__here" hidden></p>';
      if (V.follow) V.follow.sync(page);

      // Sur téléphone le résumé est replié : le bouton ne reste que s'il cache quelque chose.
      const over = $('.lead__overview', page), more = $('.lead__more', page);
      more.addEventListener('click', function () {
        const open = over.classList.toggle('is-open');
        more.textContent = open ? 'Réduire' : 'Lire la suite';
        more.setAttribute('aria-expanded', open);
      });
      requestAnimationFrame(function () { more.hidden = over.scrollHeight <= over.clientHeight + 2; });

      // Ce qui est déjà sur la seedbox.
      V.library.find(key).then(function (entry) {
        const here = $('.lead__here', page);
        const rq = $('[data-act="request"]', page);
        if (rq && !entry && !V.store.isAdmin() && !(V.store.active() && V.store.active().kid)) rq.hidden = false;
        if (!entry || !here) return;
        page._entry = entry;
        const together = $('[data-act="party-create"]', page);
        if (together && V.party && V.party.ok()) together.hidden = false;
        V.badges.load().then(function () { const q = $('.lead__q', page); if (q) q.innerHTML = V.badges.all(key); });
        const n = entry.files.length;
        here.innerHTML = I.checkc + (type === 'tv' ? n + (n > 1 ? ' épisodes prêts' : ' épisode prêt') : n > 1 ? n + ' versions prêtes à lire' : 'Prêt à lire' + (entry.files[0].res ? ' en ' + entry.files[0].res : ''));
        here.hidden = false;
        mark();
      }).catch(function () {});

      const mark = function () {
        if (!page._entry) return;
        $$('.ep', page).forEach(function (a) {
          const m = /S(\d+)E(\d+)$/.exec(a.getAttribute('href'));
          a.classList.toggle('is-here', !!m && page._entry.files.some(function (f) { return f.season === +m[1] && f.episode === +m[2]; }));
        });
        // Les boutons « Télécharger » (film, ou chaque épisode prêt) : js/offline-dl.js.
        if (V.dl) V.dl.sync(page, it, slug, page._entry);
      };

      const cast = ((d.credits && d.credits.cast) || []).slice(0, 14);
      const makers = type === 'movie'
        ? ((d.credits && d.credits.crew) || []).filter(function (x) { return x.job === 'Director'; })
        : (d.created_by || []);
      const vids = api.videos(d).slice(0, 8);
      const rec = (d.recommendations && d.recommendations.results.length ? d.recommendations : d.similar) || { results: [] };
      const recs = rec.results.map(function (r) { return api.norm(r, type); }).filter(Boolean);

      const body = $('.media__body', page);
      body.innerHTML =
        (seasons.length ? '<section class="block"><header class="block__head"><h2>Épisodes</h2><div class="pills" role="group" aria-label="Saison">' +
          seasons.map(function (s, i) {
            return '<button class="pill' + (i ? '' : ' is-on') + '" type="button" data-act="season" data-n="' + s.season_number + '">Saison ' + s.season_number + '</button>';
          }).join('') + '</div></header><ol class="eps"></ol></section>' : '') +
        (cast.length ? '<section class="block"><header class="block__head"><h2>Distribution</h2>' +
          (makers.length ? '<p class="block__note">' + (type === 'movie' ? 'Réalisation : ' : 'Création : ') + makers.slice(0, 3).map(function (x) { return esc(x.name); }).join(', ') + '</p>' : '') +
          '</header><ul class="cast">' + cast.map(function (p) {
            return '<li><span class="cast__face">' + (p.profile_path ? '<img src="' + api.img(p.profile_path, 'w185') + '" alt="" loading="lazy">' : esc(p.name.charAt(0))) + '</span>' +
              '<b>' + esc(p.name) + '</b><span>' + esc(p.character || '') + '</span></li>';
          }).join('') + '</ul></section>' : '') +
        (vids.length ? '<section class="block"><header class="block__head"><h2>Bandes-annonces et extraits</h2></header><div class="vids">' +
          vids.map(function (v) {
            return '<button class="vid" type="button" data-act="trailer" data-key="' + key + '" data-v="' + v.key + '">' +
              '<span class="vid__shot"><img src="https://i.ytimg.com/vi/' + v.key + '/mqdefault.jpg" alt="" loading="lazy">' + I.play + '</span>' +
              '<span class="vid__name">' + esc(v.name) + '</span></button>';
          }).join('') + '</div></section>' : '');
      if (recs.length) body.append(ui.row({ title: 'Dans le même esprit', load: function () { return Promise.resolve(recs); } }));

      page._season = function (n) {
        const box = $('.eps', page);
        $$('[data-act="season"]', page).forEach(function (b) { b.classList.toggle('is-on', +b.dataset.n === n); });
        box.innerHTML = '<li class="eps__wait"><span class="spinner"></span></li>';
        box.dataset.n = n;
        api.season(it.id, n).then(function (s) {
          if (+box.dataset.n !== n) return;
          const eps = s.episodes || [];
          box.innerHTML = eps.length ? eps.map(function (e) {
            return '<li><a class="ep" href="/lecture/' + esc(slug) + '/' + code(n, e.episode_number) + '" data-watch="1">' +
              '<span class="ep__still">' + (e.still_path ? '<img src="' + api.img(e.still_path, 'w300') + '" alt="" loading="lazy">' : '') + I.play + '</span>' +
              '<span class="ep__text"><b>' + e.episode_number + '. ' + esc(e.name || 'Épisode') + '</b>' +
              (e.runtime ? '<i>' + e.runtime + ' min</i>' : '') +
              '<span>' + esc(e.overview || 'Pas encore de résumé pour cet épisode.') + '</span></span></a></li>';
          }).join('') : '<li class="eps__wait">Aucun épisode répertorié pour cette saison.</li>';
          mark();
        }).catch(function () { box.innerHTML = '<li class="eps__wait">Les épisodes n’ont pas pu être chargés.</li>'; });
      };
      // La saison en cours de visionnage, sinon la première.
      if (seasons.length) {
        const on = saved && seasons.some(function (s) { return s.season_number === saved.season; });
        page._season(on ? saved.season : seasons[0].season_number);
      }
      V.syncToggles(page);
      V.glass(page);
    }
  }

  const code = function (s, e) { return 'S' + String(s).padStart(2, '0') + 'E' + String(e).padStart(2, '0'); };

  V.pages = { anime: anime, home: home, browse: browse, genre: genre, fresh: fresh, myList: myList, search: search, blank: blank, media: media };
})();
