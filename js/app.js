// Bostream : routeur (vraies adresses), transitions entre pages, profils et actions.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, pages = V.pages, fx = V.fx, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc;

  const view = $('#view'), top = $('#top'), gate = $('#gate'), menuPop = $('#menu-pop'), explorePop = $('#explore-pop');
  const searchBox = $('#search'), qInput = $('#q'), dock = $('#dock'), foot = $('#foot'), toastEl = $('#toast');

  /* ---------- Boutons à état ---------- */

  V.syncToggles = function (root) {
    $$('[data-act="list"]', root || document).forEach(function (b) {
      const on = store.inList(b.dataset.key);
      const label = on ? 'Retirer de Ma liste' : 'Ajouter à Ma liste';
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', label);
      b.title = label;
      b.innerHTML = on ? I.check : I.plus;
    });
    $$('[data-act="dislike"]', root || document).forEach(function (b) {
      const on = store.disliked(b.dataset.key);
      const label = on ? 'Retirer « pas pour moi »' : 'Pas pour moi';
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', label);
      b.title = label;
      b.innerHTML = I.nope;
    });
    $$('[data-act="like"]', root || document).forEach(function (b) {
      const on = store.liked(b.dataset.key);
      const label = on ? 'Retirer le coup de cœur' : 'Coup de cœur';
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', label);
      b.title = label;
      b.innerHTML = I.heart;
    });
  };

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 2200);
  }

  /* ---------- Navbar : la goutte glisse d'une bulle à l'autre ---------- */

  const lens = $('.dock__lens', dock);
  function moveLens(animate) {
    const a = $('.dock__items > a.is-on', dock);
    lens.classList.toggle('is-off', !a);
    if (!a) return;
    // La goutte et les bulles n'ont pas le même parent : on ajoute la marge de la liste.
    const x = a.parentNode.offsetLeft + a.offsetLeft, w = a.offsetWidth;
    if (!w) return;
    const from = lens._x == null ? x : lens._x;
    lens._x = x;
    lens.style.transform = 'translateX(' + x + 'px)';
    lens.style.width = w + 'px';
    if (!animate || from === x || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const stretch = 1 + Math.min(1.1, Math.abs(x - from) / w * .55);
    lens.animate([
      { transform: 'translateX(' + from + 'px) scale(1, 1)' },
      { transform: 'translateX(' + (from + x) / 2 + 'px) scale(' + stretch + ', .72)', offset: .42 },
      { transform: 'translateX(' + x + 'px) scale(.9, 1.1)', offset: .76 },
      { transform: 'translateX(' + x + 'px) scale(1, 1)' }
    ], { duration: 520, easing: 'cubic-bezier(.4,0,.2,1)' });
  }

  /* ---------- Routeur ---------- */

  const cache = new Map();          // adresse -> page gardée en vie (retour instantané, même défilement)
  let current = null;               // { url, el, route }
  let depth = (history.state && history.state.d) || 0;
  let intent = null;                // carte ou bouton à l'origine de la navigation
  let chain = Promise.resolve();
  let listScroll = 0;               // où on en était dans « Ma liste », reconstruite à chaque changement

  function parse() {
    let p = location.pathname.replace(/\/+$/, '') || '/accueil';
    if (p === '/index.html') p = '/accueil';
    const q = new URLSearchParams(location.search);
    let m;
    if ((m = p.match(/^\/media\/([^/]+)$/))) return { name: 'media', slug: decodeURIComponent(m[1]), path: p };
    if ((m = p.match(/^\/lecture\/([^/]+)(?:\/(S\d+E\d+))?$/i))) return { name: 'watch', slug: decodeURIComponent(m[1]), ep: m[2], path: p };
    if ((m = p.match(/^\/genre\/(movie|tv)\/(\d+)$/))) return { name: 'genre', type: m[1], id: +m[2], sort: q.get('tri'), path: p };
    if ((m = p.match(/^\/plateforme\/([a-z]+)$/))) return { name: 'platform', slug: m[1], path: p };
    if ((m = p.match(/^\/saga\/(\d+)$/))) return { name: 'saga', id: +m[1], path: p };
    if (p === '/sagas') return { name: 'sagas', path: p };
    if (p === '/tv') return { name: 'tv', path: p };
    if ((m = p.match(/^\/tv\/(\d{1,2})$/))) return { name: 'live', num: +m[1], path: p };
    if (p === '/reglages') return { name: 'settings', path: p };
    if (p === '/wrapped') return { name: 'wrapped', path: p };
    if (p === '/anime') return { name: 'anime', path: p };
    if (p === '/salon') return { name: 'salon', path: p };
    if ((m = p.match(/^\/salon\/([A-Za-z0-9]{5})$/))) return { name: 'lobby', code: m[1].toUpperCase(), path: p };
    if (p === '/application') return { name: 'appmobile', path: p };
    if (p === '/admin') return { name: 'admin', path: p };
    if (p === '/telechargements') return { name: 'downloads', path: p };
    if (p === '/recherche') return { name: 'search', q: (q.get('q') || '').trim(), path: p };
    return { name: { '/accueil': 'home', '/films': 'films', '/series': 'series', '/nouveautes': 'fresh', '/ma-liste': 'list' }[p] || 'missing', path: p };
  }

  function build(route, key) {
    const el = document.createElement('div');
    el.className = 'page page--' + route.name;
    el.hidden = true;
    if (key) el.dataset.key = key;
    view.append(el);
    if (route.name === 'home') pages.home(el);
    else if (route.name === 'films') pages.browse(el, 'movie');
    else if (route.name === 'series') pages.browse(el, 'tv');
    else if (route.name === 'fresh') pages.fresh(el);
    else if (route.name === 'list') pages.myList(el);
    else if (route.name === 'search') pages.search(el, route.q);
    else if (route.name === 'genre') pages.genre(el, route.type, route.id, route.sort);
    else if (route.name === 'media') pages.media(el, route.slug);
    else if (route.name === 'watch') { V.player.mount(el, route.slug, route.ep, V.wanted); V.wanted = null; }
    else if (route.name === 'platform') V.more.platformPage(el, route.slug);
    else if (route.name === 'saga') V.more.sagaPage(el, route.id);
    else if (route.name === 'sagas') V.more.sagasPage(el);
    else if (route.name === 'tv') V.more.tvPage(el);
    else if (route.name === 'live') V.live.mount(el, route.num);
    else if (route.name === 'settings') V.settings.page(el);
    else if (route.name === 'wrapped') V.wrapped.page(el);
    else if (route.name === 'anime') pages.anime(el);
    else if (route.name === 'salon') V.explore.salon(el);
    else if (route.name === 'lobby') V.party.lobby(el, route.code);
    else if (route.name === 'appmobile') V.explore.application(el);
    else if (route.name === 'admin') V.admin.page(el);
    else if (route.name === 'downloads') V.admin.downloads(el);
    else pages.blank(el, 'Cette page n’existe pas');
    return el;
  }

  function chrome(route) {
    document.documentElement.dataset.page = route.name;
    const active = route.name === 'genre' ? (route.type === 'tv' ? '/series' : '/films') : route.name === 'live' ? '/tv' : route.path;
    $$('.dock__items a', dock).forEach(function (a) {
      const on = a.dataset.path === active;
      a.classList.toggle('is-on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    // Le bouton « Explorer » s'allume quand on est sur une des pages de son menu.
    $('.explore__btn', dock).classList.toggle('is-on', !!$('.explore__pop a.is-on', dock));
    hideExplore();
    const screenOnly = route.name === 'watch' || route.name === 'live';
    const bare = screenOnly || route.name === 'admin';
    top.hidden = screenOnly;
    foot.hidden = bare;
    moveLens(true);
    if (route.name === 'search') {
      searchBox.classList.add('is-open');
      if (document.activeElement !== qInput) qInput.value = route.q;
    } else {
      qInput.value = '';
      qInput.blur();
      searchBox.classList.remove('is-open');
    }
  }

  // Met la nouvelle page à l'écran (sans animation : les transitions s'en chargent).
  function show(route, url, key) {
    ui.collapse();
    ui.closeModal();
    hideMenu();
    if (current) {
      current.el._scroll = window.scrollY;
      current.el._title = document.title;
      if (current.el._leave) current.el._leave();
      current.el.hidden = true;
    }
    Array.from(cache.keys()).forEach(function (k) { if (k !== url && /^\/(lecture|admin|reglages|wrapped|tv\/|salon\/)/.test(k)) drop(k); });
    // Ailleurs que dans le salon ou sa lecture, on en sort (js/party.js).
    if (V.party) V.party.route(route);
    let el = cache.get(url);
    const restored = !!el;
    // Chaque page garde son titre : celle qu'on construit le pose, celle qu'on retrouve le reprend.
    document.title = (el && el._title) || 'Bostream';
    if (!el) el = build(route, key);
    cache.delete(url);
    cache.set(url, el);
    el.hidden = false;
    current = { url: url, el: el, route: route };
    chrome(route);
    V.syncToggles(el);
    // La fiche retrouvée : « Lire » ou « Reprendre » suit ce qui vient d'être regardé.
    if (restored && el._resume) el._resume();
    window.scrollTo(0, restored ? el._scroll || 0 : url === '/ma-liste' ? listScroll : 0);
    if (url === '/ma-liste') listScroll = 0;   // ne sert qu'une fois
    if (!restored) {
      el.classList.add('is-entering');
      setTimeout(function () { el.classList.remove('is-entering'); }, 1200);
    }
    $$('.hero', el).forEach(function (x) { if (x._wake) x._wake(); });
    // on ne garde que les six dernières pages
    Array.from(cache.keys()).slice(0, -6).forEach(drop);
    return el;
  }

  function artOf(it) {
    return { poster: it.poster ? api.img(it.poster, 'w342') : '', back: it.backdrop ? api.img(it.backdrop, 'w1280') : '' };
  }

  function visibleRect(el) {
    if (!el || !el.offsetParent) return null;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return null;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function render(how) {
    const route = parse();
    const url = location.pathname + location.search;
    if (current && current.url === url) return null;
    const prev = current;
    const origin = how && how.origin;
    if (route.name === 'search') Array.from(cache.keys()).forEach(function (k) {
      if (k.indexOf('/recherche') === 0 && k !== url) { cache.get(k).remove(); cache.delete(k); }
    });

    // Sans profil, seule l'administration est ouverte.
    if (prev && !store.active() && route.name !== 'admin' && gate.hidden) { showGate(false); return null; }

    // accueil (ou toute page) -> fiche : la carte plonge
    if (prev && route.name === 'media' && !how.back && origin && prev.route.name !== 'watch') {
      const it = ui.registry.get(origin.key);
      if (it && origin.rect) {
        const art = artOf(it);
        const fromCard = origin.media && origin.media.querySelector('.card__img');
        const open = origin.media && origin.media.closest('.card.is-open');
        return fx.dive({
          from: open || !fromCard ? art.back || art.poster : fromCard.src,
          to: art.back || art.poster,
          rect: origin.rect, radius: origin.radius, click: origin.click, title: it.title, source: origin.media,
          swap: function () { show(route, url, origin.key); }
        }).then(function () { if (current.url === url) current.el._origin = { key: origin.key, url: prev.url, img: fromCard && fromCard.src }; });
      }
    }

    // fiche -> retour : elle se replie dans sa carte
    if (prev && prev.route.name === 'media' && how.back && prev.el._origin && prev.el._origin.url === url) {
      const it = ui.registry.get(prev.el._origin.key);
      if (it) {
        const art = artOf(it), key = prev.el._origin.key;
        return fx.surface({
          // La fiche revient vers l'image que la carte montrait, pas vers une autre affiche.
          from: art.back || art.poster, to: prev.el._origin.img || art.back || art.poster,
          swap: function () {
            const el = show(route, url);
            const found = $$('.card[data-key="' + key + '"] .card__media', el)
              .map(function (m) { return { source: m, rect: visibleRect(m) }; })
              .find(function (x) { return x.rect; });
            return found || null;
          }
        });
      }
    }

    // fiche <-> lecture : l'aspiration puis l'iris
    const toWatch = prev && route.name === 'watch' && prev.route.name === 'media';
    const fromWatch = prev && prev.route.name === 'watch' && route.name === 'media';
    if (toWatch || fromWatch) {
      const it = ui.registry.get((toWatch ? prev : current).el.dataset.key);
      if (it && it.backdrop) {
        return fx.warp({
          image: api.img(it.backdrop, 'w1280'), back: fromWatch, title: it.title,
          at: origin && origin.point,
          swap: function () { show(route, url); }
        });
      }
    }

    show(route, url);
    return null;
  }

  function queue(how) {
    fx.skip();
    chain = chain.then(function () { return render(how); }).catch(function (e) { console.error(e); });
  }

  function go(url, origin) {
    if (url === location.pathname + location.search) return;
    history.pushState({ d: ++depth }, '', url);
    queue({ origin: origin });
  }

  window.addEventListener('popstate', function () {
    const d = (history.state && history.state.d) || 0;
    const back = d < depth;
    depth = d;
    queue({ back: back });
  });

  // Ce qu'on a touché : c'est de là que partira la transition.
  function originOf(a, e) {
    const card = a.closest('.card');
    const hero = a.closest('.hero');
    const media = card ? card.querySelector('.card__media') : hero && (hero.querySelector('.pick.is-on') || hero);
    const key = a.dataset.key;
    const point = e.clientX || e.clientY ? [e.clientX, e.clientY] : (function () {
      const r = a.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    })();
    if (!media) return { key: key, point: point };
    const r = media.getBoundingClientRect();
    return {
      key: key, point: point,
      media: card || media.classList.contains('pick') ? media : null,
      radius: media.classList.contains('pick') ? r.width / 2 : 18,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      click: [ui.clamp((point[0] - r.left) / r.width, 0, 1), ui.clamp((point[1] - r.top) / r.height, 0, 1)]
    };
  }

  /* ---------- Profils ---------- */

  function lock(on) {
    document.documentElement.classList.toggle('is-locked', on);
    view.inert = on;
    top.inert = on;
  }

  function showGate(manage) {
    hideMenu();
    ui.closeModal();
    V.profiles.open({ manage: manage === true, lock: lock, enter: function () { sessionStorage.setItem('bostream:vu', '1'); return reset(); } });
  }

  function renderMenu() {
    const me = store.active();
    $('.menu__btn').innerHTML = me ? V.avatar(me) : I.user;
    menuPop.innerHTML =
      store.profiles().filter(function (p) { return !me || p.id !== me.id; }).map(function (p) {
        return '<button type="button" data-act="profile-switch">' + V.avatar(p, 'avatar--sm') + '<span>' + esc(p.name) + '</span></button>';
      }).join('') +
      '<button type="button" data-act="profile-manage">' + I.edit + '<span>Gérer les profils</span></button>' +
      (me ? '<a href="/reglages">' + I.gauge + '<span>Réglages</span></a>' : '') +
      '<a href="/telechargements">' + I.download + '<span>Téléchargements</span></a>' +
      '<a href="/admin">' + I.gears + '<span>Administration</span></a>' +
      (store.account() ? '<button type="button" data-act="logout">' + I.back + '<span>Se déconnecter</span></button>' : '');
  }
  function hideExplore() {
    if (!explorePop || explorePop.hidden) return;
    explorePop.hidden = true;
    $('.explore__btn').setAttribute('aria-expanded', 'false');
  }
  function hideMenu() {
    menuPop.hidden = true;
    $('.menu__btn').setAttribute('aria-expanded', 'false');
  }

  function drop(url) {
    const el = cache.get(url);
    if (!el) return;
    if (el._destroy) el._destroy();
    el.remove();
    cache.delete(url);
  }

  function reset() {
    Array.from(cache.keys()).forEach(drop);
    current = null;
    listScroll = 0;
    queue({});
    return chain;
  }

  /* ---------- Actions ---------- */

  const row = function (b, dir) {
    const t = $('.row__track', b.closest('.row__wrap'));
    ui.collapse();
    t.scrollBy({ left: dir * t.clientWidth * .86, behavior: 'smooth' });
  };

  const actions = {
    trailer: function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (!it) return;
      ui.openModal(it.title, '<div class="panel__video"><span class="spinner"></span></div>', 'panel--video');
      const box = $('#modal .panel__video');
      api.details(it.type, it.id).then(function (d) {
        if (!box.isConnected) return;
        const all = api.videos(d);
        const vid = (b.dataset.v && all.find(function (x) { return x.key === b.dataset.v; })) || api.trailer(d);
        box.innerHTML = vid ? ui.trailerFrame(vid.key, vid.name || it.title) : '<p class="empty">Aucune bande-annonce pour ce titre.</p>';
      }).catch(function () { if (box.isConnected) box.innerHTML = '<p class="empty">La bande-annonce n’a pas pu être chargée.</p>'; });
    },
    quality: function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (it) V.sources.open(it);
    },
    versions: function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (!it) return;
      const main = b.parentNode.querySelector('a');
      const m = /S(\d+)E(\d+)$/.exec(main.getAttribute('href'));
      V.sources.versions(it, m ? +m[1] : null, m ? +m[2] : null, function (file) {
        V.wanted = file;
        go(main.getAttribute('href'));
      });
    },
    'modal-close': ui.closeModal,
    season: function (b) { current.el._season(+b.dataset.n); },
    'watch-back': function () {
      if (depth > 0) history.back(); else go('/media/' + current.route.slug);
    },
    list: function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (it) toast(store.toggleList(it) ? 'Ajouté à Ma liste' : 'Retiré de Ma liste');
    },
    request: function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (!it) return;
      b.disabled = true;
      store.server('requests', 'POST', { item: { id: it.id, type: it.type, title: it.title, poster: it.poster, year: it.year, overview: it.overview, genres: it.genres } })
        .then(function () { b.innerHTML = V.icons.check + '<span>Demande envoyée</span>'; V.toast('Demande envoyée à l’administrateur'); })
        .catch(function (e) { b.disabled = false; V.toast(e.message); });
    },
    follow: function (b) { const it = ui.registry.get(b.dataset.key); if (it) V.follow.toggle(b, it); },
    // « Regarder ensemble » : une salle d'attente pour le titre (ou l'épisode) du bouton « Lire ».
    'party-create': function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (it) V.party.start(it, b.closest('.hero__actions').querySelector('.split__main').getAttribute('href'), b);
    },
    'party-pick': function (b) {
      const it = ui.registry.get(b.dataset.key);
      if (it) V.party.start(it, b.getAttribute('href'), b);
    },
    like: function (b) { store.toggleLike(b.dataset.key); },
    dislike: function (b) {
      const on = store.toggleDislike(b.dataset.key);
      V.toast(on ? 'Noté : on te proposera moins ce genre de titre' : 'Avis retiré');
    },
    'row-prev': function (b) { row(b, -1); },
    'row-next': function (b) { row(b, 1); },
    pick: function (b) { b.closest('.hero')._show(+b.dataset.i); },
    'search-toggle': function () {
      if (searchBox.classList.contains('is-open') && !qInput.value) {
        searchBox.classList.remove('is-open');
        qInput.blur();
      } else {
        searchBox.classList.add('is-open');
        qInput.focus();
      }
    },
    'search-focus': function () { searchBox.classList.add('is-open'); qInput.focus(); qInput.select(); },
    'explore-toggle': function (b) {
      explorePop.hidden = !explorePop.hidden;
      b.setAttribute('aria-expanded', String(!explorePop.hidden));
    },
    'menu-toggle': function (b) {
      menuPop.hidden = !menuPop.hidden;
      b.setAttribute('aria-expanded', String(!menuPop.hidden));
    },
    'profile-manage': function () { showGate(true); },
    'profile-switch': function () { showGate(false); },
    'logout': function () {
      fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function () { sessionStorage.removeItem('bostream:vu'); localStorage.removeItem('bostream:hl-profil'); location.replace('/connexion'); });
    }
  };

  // La croix vit dans la carte : on l'intercepte avant que la carte ne s'ouvre.
  const forget = function (e) {
    const x = e.target.closest && e.target.closest('[data-forget]');
    if (!x || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    const rec = store.progress(x.dataset.forget);
    if (!rec) return;
    const card = x.closest('.card'), row = card.closest('.row');
    store.removeProgress(rec.item);
    card.remove();
    if (row && !row.querySelector('.card')) row.remove();
    V.toast('Retiré de Continuer à regarder');
  };
  document.addEventListener('click', forget, true);
  document.addEventListener('keydown', forget, true);

  document.addEventListener('click', function (e) {
    if (!menuPop.hidden && !e.target.closest('#menu')) hideMenu();
    if (!explorePop.hidden && !e.target.closest('#explore')) hideExplore();
    const b = e.target.closest('[data-act]');
    if (b) {
      const fn = actions[b.dataset.act];
      if (fn) { e.preventDefault(); fn(b); }
      return;
    }
    if (e.target === $('#modal')) { ui.closeModal(); return; }
    const a = e.target.closest('a[href^="/"]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button || e.defaultPrevented) return;
    e.preventDefault();
    go(a.getAttribute('href'), originOf(a, e));
  });

  document.addEventListener('submit', function (e) {
    e.preventDefault();
  });

  let beforeSearch = '/accueil';
  qInput.addEventListener('input', ui.debounce(function () {
    const q = qInput.value.trim();
    const onSearch = location.pathname === '/recherche';
    if (q) {
      const url = '/recherche?' + new URLSearchParams({ q: q });
      if (onSearch) { history.replaceState({ d: depth }, '', url); queue({}); }
      else { beforeSearch = location.pathname + location.search; go(url); }
    } else if (onSearch) go(beforeSearch);
  }, 260));
  qInput.addEventListener('blur', function () {
    if (!qInput.value && location.pathname !== '/recherche') searchBox.classList.remove('is-open');
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!gate.hidden) return;
      if (!$('#modal').hidden) ui.closeModal();
      else if (!menuPop.hidden) hideMenu();
      else if (!explorePop.hidden) hideExplore();
      else if (current && current.route.name === 'watch') actions['watch-back']();
      else ui.collapse();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && gate.hidden && $('#modal').hidden) {
      e.preventDefault();
      actions['search-focus']();
    } else if (e.key === '/' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && gate.hidden && $('#modal').hidden) {
      e.preventDefault();
      searchBox.classList.add('is-open');
      qInput.focus();
    }
  });

  window.addEventListener('scroll', function () { top.classList.toggle('is-scrolled', window.scrollY > 40); }, { passive: true });
  window.addEventListener('resize', ui.debounce(function () { moveLens(false); }, 150));
  document.addEventListener('visibilitychange', function () {
    if (current) $$('.hero', current.el).forEach(function (x) { if (x._wake) x._wake(); });
  });

  // Le menu et les boutons suivent ; les rangées personnelles se remplissent à nouveau.
  let badgesFor = null;
  store.on(function () {
    V.more.applyPrefs();
    const who = store.active();
    // La bibliothèque dépend du profil (enfant ou non) : les pastilles suivent.
    if (who && badgesFor !== who.id) { badgesFor = who.id; V.badges.load(true); }
    renderMenu();
    V.syncToggles();
    $$('[data-dyn]').forEach(function (el) { if (el._refresh) el._refresh(); });
    const mine = cache.get('/ma-liste');
    if (mine) {
      listScroll = current && current.el === mine ? window.scrollY : mine._scroll || 0;
      if (current && current.el === mine) { drop('/ma-liste'); current = null; queue({}); } else drop('/ma-liste');
    }
  });

  /* ---------- Démarrage ---------- */

  V.toast = toast;
  V.go = function (url) { go(url); };
  // Après un réglage : les autres pages seront reconstruites à leur prochaine visite.
  V.invalidate = function () { Array.from(cache.keys()).forEach(function (url) { if (!current || current.url !== url) drop(url); }); };
  // L'adresse change sans changer de page (salon créé depuis le lecteur).
  V.rename = function (url) {
    if (!current) return;
    history.replaceState({ d: depth }, '', url);
    cache.delete(current.url);
    cache.set(url, current.el);
    current.url = url;
  };
  // Épisode suivant : on remplace l'adresse, « retour » ramène toujours à la fiche.
  V.replaceWatch = function (url) {
    history.replaceState({ d: depth }, '', url);
    queue({});
  };

  $$('[data-icon]').forEach(function (el) { el.insertAdjacentHTML('afterbegin', I[el.dataset.icon]); });
  const wrapYear = V.wrappedYear ? V.wrappedYear() : 0;
  $$('.yr').forEach(function (el) { el.textContent = wrapYear || ''; });
  $$('.xm__wrap').forEach(function (el) { el.hidden = !wrapYear; });
  history.scrollRestoration = 'manual';
  if (location.pathname === '/' || location.hash) history.replaceState({ d: depth }, '', location.pathname === '/' ? '/accueil' : location.pathname);
  // Les onglets de Bostream se répondent entre eux.
  const tabs = window.BroadcastChannel ? new BroadcastChannel('bostream') : null;
  if (tabs) tabs.addEventListener('message', function (e) {
    if (e.data === 'ouvert ?' && sessionStorage.getItem('bostream:vu')) tabs.postMessage('oui');
  });
  function otherTab() {
    return new Promise(function (done) {
      if (!tabs) return done(false);
      tabs.addEventListener('message', function (e) { if (e.data === 'oui') done(true); });
      tabs.postMessage('ouvert ?');
      setTimeout(function () { done(false); }, 250);
    });
  }

  Promise.all([
    api.loadGenres().catch(function () { /* les noms de genres manqueront, le reste fonctionne */ }),
    store.refresh().then(function () {
      // Nouvelle visite sur un profil protégé : le code est redemandé, côté serveur aussi.
      const me = store.active();
      if (!me || !me.locked || sessionStorage.getItem('bostream:vu')) return null;
      return otherTab().then(function (open) {
        // Un autre onglet regarde peut-être un film : on ne lui retire pas son profil.
        return open ? null : store.server('session/close', 'POST', {}).then(function () { return store.refresh(); });
      });
    }).catch(function () { toast('Le serveur Bostream ne répond pas'); })
  ]).then(function () {
    // Si tout se passe mal, la page se montre quand même.
    setTimeout(function () { document.documentElement.classList.remove('is-booting'); }, 60);
    renderMenu();
    queue({});
    chain.then(function () { moveLens(false); });
    V.glass(document);
    if (document.fonts) document.fonts.ready.then(function () { moveLens(false); });
    // L'écran des profils s'affiche à chaque nouvelle visite, pas à chaque rechargement.
    if (location.pathname !== '/admin' && (!store.active() || !sessionStorage.getItem('bostream:vu'))) showGate(false);
  });
})();
