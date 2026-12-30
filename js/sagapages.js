// Les sagas : saga à l'honneur, rayons par univers, recherche, progression, et la page d'une saga. Remplace celles de more.js.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h;

  // Des identifiants TMDB fixes : la recherche par nom tombait parfois sur une autre collection.
  const UNIVERSES = [
    ['heros', 'Super-héros', [86311, 131292, 131295, 131296, 284433, 556, 531241, 573436, 263, 448150, 748]],
    ['sf', 'Science-fiction', [10, 726871, 2344, 8091, 87096, 264, 528, 173710, 8650]],
    ['magie', 'Fantasy et magie', [1241, 119, 121938, 435259, 295]],
    ['famille', 'Animation et famille', [10194, 2150, 86066, 8354, 77816, 89137, 1434561, 720879, 87118, 468222]],
    ['action', 'Action et aventure', [84, 328, 645, 87359, 9485, 404609, 131635, 1575, 553717, 8945, 31562, 1570, 391860]]
  ];
  const ALL = UNIVERSES.reduce(function (a, u) { return a.concat(u[2]); }, []);
  const ICONS = [1241, 10, 119, 86311, 726871, 87359, 10194, 645, 295, 2344];
  // Au-delà, on compte le film comme vu : le reste, c'est le générique.
  const SEEN = .88;

  const calm = function () { return document.documentElement.classList.contains('is-calm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
  const fold = function (s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  const today = function () { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const films = function (n) { return n + (n > 1 ? ' films' : ' film'); };
  const years = function (s) {
    if (!s.films.length) return '';
    const a = s.films[0].year, b = s.films[s.films.length - 1].year;
    return a === b ? a : a + ' – ' + b;
  };
  const length = function (min) { return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0'); };

  function saga(id) {
    return api.get('/collection/' + id).then(function (c) {
      const me = store.active(), now = today();
      let list = (c.parts || []).map(function (p) { return api.norm(p, 'movie'); }).filter(function (x) { return x && x.poster; });
      if (me && me.kid) list = list.filter(V.forKids);
      list.sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : 1; });
      const out = list.filter(function (x) { return x.date && x.date <= now; });
      return {
        id: c.id, name: String(c.name || '').replace(/\s*[-–:]?\s*[\[(]?(saga|collection)[\])]?\s*$/i, ''), overview: c.overview || '',
        back: c.backdrop_path || (out.length ? out[out.length - 1].backdrop : ''), films: out, soon: list.filter(function (x) { return out.indexOf(x) === -1; })
      };
    });
  }

  /* ---------- Où en est le profil ---------- */

  // Ce qui a été regardé, même retiré de « Continuer à regarder ».
  const history = function () { return store.server('data').then(function (d) { return d.seen || {}; }).catch(function () { return {}; }); };

  function film(it, seen) {
    const key = ui.keyOf(it), rec = store.progress(key), old = seen[key];
    const at = rec && rec.d ? rec.t / rec.d : 0;
    // Un film repris depuis le début redevient « en cours ».
    const going = at > .02 && at < SEEN;
    return { done: !going && ((old && old.r >= SEEN) || at >= SEEN), at: going ? at : 0, when: going ? rec.at : 0, touched: Math.max(rec ? rec.at : 0, old ? old.at : 0) };
  }

  function stats(s, seen) {
    const states = s.films.map(function (f) { return film(f, seen); });
    const done = states.filter(function (x) { return x.done; }).length;
    let going = -1;
    states.forEach(function (x, i) { if (x.at && (going < 0 || x.when > states[going].when)) going = i; });
    const next = going >= 0 ? going : states.findIndex(function (x) { return !x.done; });
    const all = s.films.length > 0 && next < 0;
    const i = all ? 0 : Math.max(0, next);
    return {
      states: states, done: done, total: s.films.length, index: i, going: going >= 0,
      started: going >= 0 || done > 0, finished: all,
      label: all ? 'Revoir' : going >= 0 || done > 0 ? 'Reprendre' : 'Commencer',
      touched: Math.max.apply(null, states.map(function (x) { return x.touched; }).concat(0))
    };
  }

  const playLink = function (s, st, cls) {
    const f = s.films[st.index];
    if (!f) return '';
    ui.remember(f);
    return '<a class="btn ' + cls + '" href="/lecture/' + ui.slugFor(f) + '">' + I.play + '<span>' + st.label + '</span></a>';
  };
  const nextLine = function (s, st) {
    const f = s.films[st.index];
    if (!f || st.finished) return st.finished ? 'Tu as vu toute la saga' : '';
    return (st.going ? 'En cours : ' : st.started ? 'À suivre : ' : 'Premier film : ') + (st.index + 1) + '. ' + f.title;
  };
  const bar = function (ratio) { return '<span class="sgbar"><i style="transform:scaleX(' + Math.max(0, Math.min(1, ratio)).toFixed(3) + ')"></i></span>'; };

  // Une page gardée en mémoire se met à jour quand on y revient.
  function onReturn(page, fn) {
    const watch = new MutationObserver(function () { if (!page.hidden) fn(); });
    watch.observe(page, { attributes: true, attributeFilter: ['hidden'] });
    page._destroy = function () { watch.disconnect(); };
  }
  function enter(el) {
    if (calm()) return;
    el.classList.add('is-in');
    setTimeout(function () { el.classList.remove('is-in'); }, 1000);
  }

  /* ---------- La page des sagas ---------- */

  function card(s, st) {
    return '<a class="sg" href="/saga/' + s.id + '" data-id="' + s.id + '">' +
      '<span class="sg__media">' + (s.back ? '<img src="' + api.img(s.back, 'w780') + '" alt="" loading="lazy" decoding="async">' : '') +
        '<span class="sg__name">' + esc(s.name) + '</span>' + (st.finished ? '<span class="sg__done">' + I.check + 'Vue</span>' : '') + '</span>' +
      '<span class="sg__foot"><span>' + films(st.total) + ' · ' + years(s) + '</span>' + (st.started ? '<b>' + st.done + '/' + st.total + ' vus</b>' : '') + '</span>' +
      (st.done ? bar(st.done / st.total) : '') +
    '</a>';
  }

  function sagasPage(page) {
    page.classList.add('page--pad', 'page--sgp');
    page.innerHTML =
      '<header class="sgp__head"><h1 class="page__title">Sagas</h1>' +
        '<label class="sgp__search">' + I.search + '<span class="sr">Chercher une saga ou un film</span><input type="search" placeholder="Chercher une saga ou un film" autocomplete="off" spellcheck="false"></label></header>' +
      '<div class="sgp__cats" role="group" aria-label="Univers"><button type="button" class="pill is-on" data-sg="cat" data-cat="" aria-pressed="true">Tous les univers</button>' +
        UNIVERSES.map(function (u) { return '<button type="button" class="pill" data-sg="cat" data-cat="' + u[0] + '" aria-pressed="false">' + u[1] + '</button>'; }).join('') + '</div>' +
      '<div class="sgp__body"><div class="sgp__sk" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><p class="sr" role="status">Chargement des sagas</p></div>';
    const body = $('.sgp__body', page), input = $('input', page);
    let list = [], seen = {}, stat = new Map(), picks = [], shown = 0, cat = '', print = '';

    const byId = function (id) { return list.find(function (s) { return s.id === +id; }); };
    const compute = function () { stat = new Map(list.map(function (s) { return [s.id, stats(s, seen)]; })); };
    const signature = function () { return list.map(function (s) { const x = stat.get(s.id); return x.done + ':' + x.index + ':' + x.label; }).join(); };

    function choosePicks() {
      const mine = list.filter(function (s) { const x = stat.get(s.id); return x.started && !x.finished; })
        .sort(function (a, b) { return stat.get(b.id).touched - stat.get(a.id).touched; });
      // Le reste change chaque jour.
      const day = Math.floor(Date.now() / 864e5);
      const rest = ICONS.map(function (_, i) { return byId(ICONS[(i + day) % ICONS.length]); }).filter(function (s) { return s && s.back && mine.indexOf(s) === -1; });
      // Un profil enfant perd la plupart des vitrines : on complète avec ce qui lui reste.
      const others = list.filter(function (s) { return s.back && mine.indexOf(s) === -1 && rest.indexOf(s) === -1; });
      picks = mine.concat(rest, others).filter(function (s) { return s.back; }).slice(0, 5);
    }

    function heroInfo(s) {
      const st = stat.get(s.id);
      return '<p class="sgh__kicker">' + (st.started && !st.finished ? 'Reprends où tu en étais' : 'Saga à l’honneur') + '</p>' +
        '<h2 class="sgh__title">' + esc(s.name) + '</h2>' +
        '<p class="sgh__meta"><span>' + films(st.total) + '</span><span>' + years(s) + '</span>' + (st.started ? '<b>' + st.done + '/' + st.total + ' vus</b>' : '') + '</p>' +
        '<p class="sgh__text">' + esc(s.overview || (s.films[0] && s.films[0].overview) || '') + '</p>' +
        '<div class="sgh__actions">' + playLink(s, st, 'btn--primary') + '<a class="btn btn--glass" href="/saga/' + s.id + '">' + I.list + '<span>Voir la saga</span></a></div>' +
        '<p class="sgh__next">' + esc(nextLine(s, st)) + '</p>';
    }
    function hero() {
      if (!picks.length) return '';
      const s = picks[shown] || picks[0];
      return '<section class="sgh" aria-label="Saga à l’honneur"><div class="sgh__bg" aria-hidden="true"><img class="is-on" src="' + api.img(s.back, 'w1280') + '" alt=""></div>' +
        '<div class="sgh__body">' + heroInfo(s) + '</div>' +
        '<div class="sgh__picks" role="group" aria-label="Autres sagas à l’honneur"' + (picks.length < 2 ? ' hidden' : '') + '>' + picks.map(function (p, i) {
          return '<button type="button" class="sgh__pick' + (i === shown ? ' is-on' : '') + '" data-sg="pick" data-i="' + i + '" aria-pressed="' + (i === shown) + '" aria-label="' + esc(p.name) + '" title="' + esc(p.name) + '"><img src="' + api.img(p.back, 'w300') + '" alt=""></button>';
        }).join('') + '</div></section>';
    }
    function feature(i) {
      const s = picks[i];
      if (!s || i === shown) return;
      shown = i;
      const bg = $('.sgh__bg', body), info = $('.sgh__body', body), img = new Image();
      img.alt = '';
      img.src = api.img(s.back, 'w1280');
      bg.append(img);
      (img.decode ? img.decode() : Promise.resolve()).catch(function () {}).then(function () {
        img.classList.add('is-on');
        setTimeout(function () { while (bg.firstChild && bg.firstChild !== img && img.parentNode === bg) bg.firstChild.remove(); }, 650);
      });
      info.innerHTML = heroInfo(s);
      if (!calm()) info.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' });
      $$('.sgh__pick', body).forEach(function (b) {
        const on = +b.dataset.i === shown;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on);
      });
    }

    function shelf(title, items, extra) {
      return '<section class="sgu"' + extra + '><h2>' + title + '<small>' + items.length + '</small></h2><div class="sgu__grid">' +
        items.map(function (s) { return card(s, stat.get(s.id)); }).join('') + '</div></section>';
    }
    function paint(intro) {
      const mine = list.filter(function (s) { const x = stat.get(s.id); return x.started && !x.finished; })
        .sort(function (a, b) { return stat.get(b.id).touched - stat.get(a.id).touched; });
      body.innerHTML = hero() + (mine.length ? shelf('Tes sagas en cours', mine, ' data-mine') : '') +
        UNIVERSES.map(function (u) {
          const items = u[2].map(byId).filter(Boolean);
          return items.length ? shelf(u[1], items, ' data-u="' + u[0] + '"') : '';
        }).join('') +
        '<p class="empty sgp__none" hidden></p>';
      print = signature();
      filter();
      if (intro) enter(body);
    }

    function filter() {
      const q = fold(input.value);
      let count = 0;
      const top = $('.sgh', body);
      if (top) top.hidden = !!(q || cat);
      $$('.sgu', body).forEach(function (sec) {
        const mine = sec.hasAttribute('data-mine');
        let n = 0;
        $$('.sg', sec).forEach(function (c) {
          const s = byId(c.dataset.id);
          const hit = !q || fold(s.name).indexOf(q) !== -1 || s.films.some(function (f) { return fold(f.title).indexOf(q) !== -1; });
          c.hidden = !hit;
          if (hit) n++;
        });
        sec.hidden = !n || (mine ? !!(q || cat) : !!(cat && sec.dataset.u !== cat));
        if (!sec.hidden) count += n;
      });
      const none = $('.sgp__none', body);
      if (none) {
        none.hidden = count > 0;
        none.textContent = q ? 'Aucune saga ne correspond à « ' + input.value.trim() + ' ».' : 'Aucune saga à montrer ici.';
      }
    }

    page.addEventListener('click', function (e) {
      const b = e.target.closest('[data-sg]');
      if (!b) return;
      if (b.dataset.sg === 'pick') feature(+b.dataset.i);
      else if (b.dataset.sg === 'retry') load();
      else {
        cat = b.dataset.cat;
        $$('[data-sg="cat"]', page).forEach(function (x) {
          x.classList.toggle('is-on', x === b);
          x.setAttribute('aria-pressed', x === b);
        });
        filter();
      }
    });
    input.addEventListener('input', filter);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; filter(); }
    });

    function load() {
      Promise.all([history()].concat(ALL.map(function (id) { return saga(id).catch(function () { return null; }); }))).then(function (r) {
        seen = r[0];
        list = r.slice(1).filter(function (s) { return s && s.films.length; });
        if (!list.length) {
          body.innerHTML = '<div class="sgp__fail"><p>Les sagas ne se chargent pas pour le moment.</p><button type="button" class="btn btn--primary" data-sg="retry">Réessayer</button></div>';
          return;
        }
        compute();
        choosePicks();
        // Un univers sans rien à montrer (profil enfant) n'a pas de bouton.
        $$('[data-sg="cat"]', page).forEach(function (b) {
          const u = UNIVERSES.find(function (x) { return x[0] === b.dataset.cat; });
          b.hidden = !!u && !u[2].some(byId);
        });
        paint(true);
        if (!page.hidden) document.title = 'Sagas · Bostream';
      });
    }
    onReturn(page, function () {
      document.title = 'Sagas · Bostream';
      if (!list.length) return;
      history().then(function (x) {
        seen = x;
        compute();
        if (signature() === print) return;
        choosePicks();
        shown = 0;
        paint(false);
      });
    });
    load();
  }

  /* ---------- La page d'une saga ---------- */

  function sagaPage(page, id) {
    page.classList.add('page--media', 'page--sgd');
    page.innerHTML = '<div class="sgd__wait" role="status"><span class="spinner"></span><span class="sr">Chargement de la saga</span></div>';
    let data = null, seen = {}, print = '', total = 0, ready = [];
    const runtimes = new Map();

    function row(it, i, st) {
      const soon = !st;
      const slug = ui.slugFor(it), key = ui.keyOf(it);
      ui.remember(it);
      const state = soon ? '<span class="sgl__tag">' + (it.date ? 'Prévu en ' + it.year : 'Bientôt') + '</span>'
        : st.done ? '<span class="sgl__tag is-done">' + I.check + 'Vu</span>'
          : st.at ? '<span class="sgl__tag is-going">' + Math.round(st.at * 100) + ' % vus</span>' : '';
      return '<li class="sgl__item' + (soon ? ' is-soon' : '') + '" style="--i:' + Math.min(i, 10) + '">' +
        '<span class="sgl__num" aria-hidden="true">' + (i + 1) + '</span>' +
        '<a class="sgl__media" href="/media/' + slug + '" tabindex="-1" aria-hidden="true">' +
          (it.backdrop || it.poster ? '<img src="' + api.img(it.backdrop || it.poster, 'w500') + '" alt="" loading="lazy" decoding="async">' : '') + (st && st.at ? bar(st.at) : '') + '</a>' +
        '<div class="sgl__what"><h3 data-n="' + (i + 1) + '"><a href="/media/' + slug + '">' + esc(it.title) + '</a></h3>' +
          '<p class="sgl__meta">' + (it.year ? '<span>' + it.year + '</span>' : '') +
            '<span data-run="' + it.id + '">' + (runtimes.get(it.id) ? length(runtimes.get(it.id)) : '') + '</span>' +
            (!soon && it.votes ? '<span>' + I.star + ui.note(it.vote) + '</span>' : '') + state +
            (ready.indexOf(key) !== -1 ? '<span class="sgl__tag is-ready">Prêt à lire</span>' : '') + '</p>' +
          '<p class="sgl__text">' + esc(it.overview || 'Aucun résumé en français pour ce film.') + '</p></div>' +
        '<div class="sgl__acts">' + (soon ? '' : '<a class="round" href="/lecture/' + slug + '" aria-label="Lire ' + esc(it.title) + '" title="Lire">' + I.play + '</a>') +
          '<button class="round" type="button" data-act="list" data-key="' + key + '"></button></div>' +
      '</li>';
    }

    function paint(intro) {
      const s = data, st = stats(s, seen);
      const votes = s.films.filter(function (f) { return f.votes; });
      const vote = votes.length ? votes.reduce(function (a, f) { return a + f.vote; }, 0) / votes.length : 0;
      const genres = [];
      s.films.forEach(function (f) { f.genres.forEach(function (g) { if (api.genreName(g) && genres.indexOf(api.genreName(g)) === -1) genres.push(api.genreName(g)); }); });
      page.innerHTML = '<div class="sgd">' +
        '<header class="sgd__head">' + (s.back ? '<div class="sgd__bg" style="background-image:url(\'' + api.img(s.back, 'w1280') + '\')"></div>' : '') +
          '<div class="sgd__body">' +
            '<a class="sgd__back" href="/sagas">' + I.left + 'Toutes les sagas</a>' +
            '<h1 class="sgd__title">' + esc(s.name) + '</h1>' +
            '<p class="sgd__meta">' + (vote ? ui.stars(vote) + '<b>' + ui.note(vote) + '</b>' : '') + '<span>' + films(st.total) + '</span><span>' + years(s) + '</span>' +
              '<span class="sgd__total">' + (total ? length(total) + ' au total' : '') + '</span>' + genres.slice(0, 3).map(function (g) { return '<span>' + esc(g) + '</span>'; }).join('') + '</p>' +
            '<p class="sgd__text">' + esc(s.overview || (s.films[0] && s.films[0].overview) || '') + '</p>' +
            '<div class="sgd__actions">' + playLink(s, st, 'btn--primary') + '</div>' +
            '<p class="sgd__next">' + esc(nextLine(s, st)) + '</p>' +
            (st.total ? '<div class="sgd__progress">' + bar(st.done / st.total) + '<b>' + st.done + '/' + st.total + ' vus</b></div>' : '') +
          '</div></header>' +
        '<h2 class="sgd__order">Dans l’ordre de sortie</h2>' +
        '<ol class="sgl">' + s.films.map(function (f, i) { return row(f, i, st.states[i]); }).join('') +
          s.soon.map(function (f, i) { return row(f, s.films.length + i, null); }).join('') + '</ol></div>';
      print = st.states.map(function (x) { return x.done + ':' + x.at.toFixed(2); }).join();
      V.syncToggles(page);
      if (intro) enter($('.sgd', page));
    }

    const missing = function (kid) { page.innerHTML = ''; V.pages.blank(page, kid === true ? 'Cette saga n’est pas disponible sur un profil enfant' : 'Cette saga est introuvable'); };
    Promise.all([saga(id), history()]).then(function (r) {
      data = r[0];
      seen = r[1];
      if (!data.films.length && !data.soon.length) return missing(!!(store.active() && store.active().kid));
      paint(true);
      if (!page.hidden) document.title = data.name + ' · Bostream';

      // Les durées ne sont pas dans la collection : une fiche par film, sans rien déplacer en arrivant.
      Promise.all(data.films.map(function (f) {
        return api.get('/movie/' + f.id).then(function (m) { if (m.runtime) runtimes.set(f.id, m.runtime); }).catch(function () {});
      })).then(function () {
        $$('[data-run]', page).forEach(function (e) { const m = runtimes.get(+e.dataset.run); e.textContent = m ? length(m) : ''; });
        // Un total seulement s'il est complet.
        if (data.films.length && data.films.every(function (f) { return runtimes.get(f.id); })) {
          total = data.films.reduce(function (a, f) { return a + runtimes.get(f.id); }, 0);
          const t = $('.sgd__total', page);
          if (t) t.textContent = length(total) + ' au total';
        }
      });
      V.library.get().then(function (lib) {
        ready = lib.map(function (x) { return x.key; });
        if (data.films.some(function (f) { return ready.indexOf(ui.keyOf(f)) !== -1; })) paint(false);
      }).catch(function () {});
    }).catch(missing);

    onReturn(page, function () {
      if (!data) return;
      document.title = data.name + ' · Bostream';
      history().then(function (x) {
        seen = x;
        if (stats(data, seen).states.map(function (y) { return y.done + ':' + y.at.toFixed(2); }).join() !== print) paint(false);
      });
    });
  }

  /* ---------- La rangée de l'accueil ---------- */

  function sagaStrip() {
    const el = h('<section class="row row--tiles row--sagas"><header class="row__head"><h2 class="row__title">Les grandes sagas</h2><a class="row__more" href="/sagas">Tout voir' + I.right + '</a></header><div class="tiles"></div></section>');
    const box = $('.tiles', el), me = store.active();
    // Un profil enfant ne garderait presque rien des grandes vitrines : on lui montre la famille.
    const ids = me && me.kid ? UNIVERSES.find(function (u) { return u[0] === 'famille'; })[2] : ICONS;
    box.innerHTML = ids.map(function (id, i) { return '<a class="saga is-wait" style="--i:' + i + '" data-id="' + id + '"></a>'; }).join('');
    ids.forEach(function (id) {
      const a = $('[data-id="' + id + '"]', box);
      saga(id).then(function (s) {
        if (!s.films.length || !s.back) { a.remove(); return; }
        a.href = '/saga/' + s.id;
        a.classList.remove('is-wait');
        a.innerHTML = '<img src="' + api.img(s.back, 'w500') + '" alt="" loading="lazy"><span>' + esc(s.name) + '</span>';
      }).catch(function () { a.remove(); });
    });
    return el;
  }

  Object.assign(V.more, { sagasPage: sagasPage, sagaPage: sagaPage, sagaStrip: sagaStrip });
})();
