// Briques d'interface : cartes qui s'élargissent, rangées, grilles, grand visuel, panneaux.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api;
  const store = V.store;
  const I = V.icons;

  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  const esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const h = function (html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  const debounce = function (fn, ms) {
    let t;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  };
  const note = function (v) { return (Math.round(v * 10) / 10).toFixed(1).replace('.', ','); };
  const typeLabel = function (t) { return t === 'tv' ? 'Série' : 'Film'; };
  const keyOf = function (it) { return it.type + '-' + it.id; };

  const registry = new Map();
  const remember = function (it) { registry.set(keyOf(it), it); return it; };

  /* ---------- Adresses lisibles : /media/<titre> ---------- */

  const SLUGS = 'bostream:slugs';
  let slugs = {};
  try { slugs = JSON.parse(localStorage.getItem(SLUGS)) || {}; } catch (e) { slugs = {}; }

  const slugify = function (s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/œ/g, 'oe').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  };

  function slugFor(it) {
    const key = keyOf(it), base = slugify(it.title) || key;
    const tries = [base, it.year ? base + '-' + it.year : base, base + '-' + key];
    const s = tries.find(function (x) { return !slugs[x] || slugs[x] === key; }) || base + '-' + key;
    if (!slugs[s]) {
      slugs[s] = key;
      try { localStorage.setItem(SLUGS, JSON.stringify(slugs)); } catch (e) { /* stockage plein */ }
    }
    return s;
  }

  // Retrouve le titre derrière une adresse, même ouverte directement.
  function resolveSlug(slug) {
    if (slugs[slug]) return Promise.resolve(slugs[slug]);
    const direct = slug.match(/(movie|tv)-(\d+)$/);
    if (direct) return Promise.resolve(direct[0]);
    const year = (slug.match(/-((19|20)\d\d)$/) || [])[1];
    const base = year ? slug.slice(0, -5) : slug;
    return api.list('/search/multi', { query: base.replace(/-/g, ' ') }).then(function (r) {
      const hit = r.items.find(function (it) { return slugify(it.title) === base && (!year || it.year === year); }) ||
        r.items.find(function (it) { return slugify(it.title) === slug; });
      return hit ? keyOf(hit) : null;
    });
  }

  const mediaUrl = function (it) { return '/media/' + slugFor(it); };

  /* ---------- Notes en étoiles ---------- */

  function stars(vote) {
    const row = I.star + I.star + I.star + I.star + I.star;
    return '<span class="stars" role="img" aria-label="Note ' + note(vote) + ' sur 10">' +
      '<span class="stars__off">' + row + '</span><span class="stars__on" style="width:' + (vote * 10) + '%">' + row + '</span></span>';
  }

  /* ---------- Cartes ---------- */

  function card(it, o) {
    o = o || {};
    remember(it);
    const fmt = o.format || 'poster';
    const src = fmt === 'wide'
      ? (it.backdrop ? api.img(it.backdrop, 'w500') : api.img(it.poster, 'w342'))
      : (it.poster ? api.img(it.poster, 'w342') : api.img(it.backdrop, 'w500'));
    return '<a class="card card--' + fmt + '" href="' + mediaUrl(it) + '" data-key="' + keyOf(it) + '">' +
      '<span class="card__media">' +
        (src ? '<img class="card__img" src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
        (o.rank ? '<span class="card__rank">' + o.rank + '</span>' : '') +
        (fmt === 'wide' || !it.poster ? '<span class="card__title">' + esc(it.title) + '</span>' : '<span class="sr">' + esc(it.title) + '</span>') +
        V.badges.card(keyOf(it)) +
        (o.progress != null ? '<span class="card__remove" role="button" tabindex="0" data-forget="' + keyOf(it) + '" aria-label="Retirer ' + esc(it.title) + ' de Continuer à regarder">×</span>' : '') +
        (o.progress != null ? '<span class="card__progress"><i style="width:' + o.progress + '%"></i></span>' : '') +
      '</span>' +
      (o.caption ? '<span class="card__caption">' + esc(o.caption) + '</span>' : '') +
    '</a>';
  }

  function skeletons(fmt, n) {
    let out = '';
    for (let i = 0; i < n; i++) out += '<span class="card card--' + fmt + ' card--sk"><span class="card__media"></span></span>';
    return out;
  }

  /* ---------- Carte qui se déroule ---------- */

  let openCard = null, openTimer = null;

  function collapse(c) {
    c = c || openCard;
    if (!c) return;
    c.classList.remove('is-open');
    const line = c.closest('.row, .grid__line');
    if (line) line.classList.remove('has-open');
    if (openCard === c) openCard = null;
  }

  function fillExpanded(c, it) {
    const media = $('.card__media', c);
    if ($('.card__x', media)) return;
    const genres = it.genres.slice(0, 3).map(api.genreName).filter(Boolean);
    const x = h('<span class="card__x">' +
      (it.backdrop ? '<img class="card__bd" src="' + api.img(it.backdrop, 'w780') + '" alt="">' : '') +
      '<span class="card__info">' +
        '<span class="card__name">' + esc(it.title) + '</span>' +
        '<span class="card__meta">' + (it.votes ? stars(it.vote) + '<b>' + note(it.vote) + '</b>' : '') +
          (it.year ? '<span>' + it.year + '</span>' : '') + '<span>' + typeLabel(it.type) + '</span><span class="card__extra"></span></span>' +
        (genres.length ? '<span class="card__genres">' + genres.map(esc).join(' · ') + '</span>' : '') +
        '<span class="card__text">' + esc(it.overview || 'Aucun résumé en français pour ce titre.') + '</span>' +
      '</span></span>');
    media.append(x);
    api.details(it.type, it.id).then(function (d) {
      const lg = api.logo(d);
      if (lg) {
        const name = $('.card__name', x);
        const pic = new Image();
        pic.alt = it.title;
        pic.onload = function () { name.textContent = ''; name.append(pic); };
        pic.src = lg;
      }
      const extra = [api.runtime(d, it.type), api.cert(d, it.type)].filter(Boolean);
      $('.card__extra', x).textContent = extra.join(' · ');
    }).catch(function () { /* la carte reste lisible sans ces précisions */ });
  }

  function warm(c) {
    const it = c && registry.get(c.dataset.key);
    if (!it) return;
    const img = c.querySelector && c.querySelector('.card__img');
    if (img) V.fx.preload(img.currentSrc || img.src);
    if (it.backdrop) V.fx.preload(api.img(it.backdrop, 'w1280'));
  }

  function expand(c) {
    const it = registry.get(c.dataset.key);
    warm(c);
    if (!it || !c.isConnected || openCard === c || !pref('hover')) return;
    collapse();
    openCard = c;
    fillExpanded(c, it);
    const line = c.closest('.row, .grid__line');
    if (line) line.classList.add('has-open');
    c.classList.add('is-open');
    const track = c.closest('.row__track');
    if (!track) return;
    // La carte reste entière à l'écran pendant qu'elle grandit, même en bout de rangée.
    const gutter = parseFloat(getComputedStyle(track).paddingLeft) || 16;
    const started = performance.now();
    (function follow() {
      if (openCard !== c) return;
      const r = c.getBoundingClientRect(), t = track.getBoundingClientRect();
      const over = r.right - (t.right - gutter);
      if (over > 0) track.scrollLeft += Math.min(over, Math.max(0, r.left - t.left - gutter));
      if (performance.now() - started < 620) requestAnimationFrame(follow);
    })();
  }

  const canHover = window.matchMedia('(hover: hover)');
  document.addEventListener('pointerover', function (e) {
    if (e.pointerType !== 'mouse') return;
    const c = e.target.closest && e.target.closest('.card');
    if (!c || c.classList.contains('card--sk') || c === openCard || c.dataset.hover) return;
    c.dataset.hover = '1';
    clearTimeout(openTimer);
    openTimer = setTimeout(function () { expand(c); }, 420);
    c.addEventListener('pointerleave', function () {
      delete c.dataset.hover;
      clearTimeout(openTimer);
      collapse(c);
    }, { once: true });
  });
  document.addEventListener('focusin', function (e) {
    const c = e.target.closest && e.target.closest('.card');
    if (c && c.matches(':focus-visible')) expand(c); else if (openCard && c !== openCard && !canHover.matches) collapse();
  });

  // Au doigt : un appui ouvre la fiche, un appui long déroule la carte.
  let press = null, swallow = false;
  const stopPress = function () { clearTimeout(press); };
  document.addEventListener('pointerdown', function (e) {
    swallow = false;
    const c = e.target.closest && e.target.closest('.card');
    warm(c);
    if (e.pointerType === 'mouse') return;
    if (openCard && c !== openCard) collapse();
    if (!c || c === openCard) return;
    press = setTimeout(function () { swallow = true; expand(c); }, 420);
  });
  ['pointerup', 'pointercancel'].forEach(function (n) { document.addEventListener(n, stopPress); });
  document.addEventListener('scroll', stopPress, { capture: true, passive: true });
  document.addEventListener('contextmenu', function (e) { if (swallow) e.preventDefault(); });
  // Le clic qui suit un appui long ne doit pas ouvrir la fiche.
  document.addEventListener('click', function (e) {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  /* ---------- Rangées ---------- */

  const lazyJobs = new WeakMap();
  const lazyObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      const fn = lazyJobs.get(e.target);
      lazyObserver.unobserve(e.target);
      lazyJobs.delete(e.target);
      if (fn) fn();
    });
  }, { rootMargin: '500px 0px' });

  function navState(el) {
    const t = $('.row__track', el);
    const max = t.scrollWidth - t.clientWidth;
    $('.row__nav--prev', el).disabled = t.scrollLeft < 4;
    $('.row__nav--next', el).disabled = t.scrollLeft > max - 4;
  }

  function fillRow(el, def, items) {
    const fmt = def.format || 'poster';
    items = items.filter(function (it) { return fmt === 'wide' ? it.backdrop : it.poster; })
      .slice(0, def.ranked ? 10 : 20);
    el.hidden = !items.length;
    if (!items.length) return;
    const track = $('.row__track', el);
    track.innerHTML = items.map(function (it, i) {
      return card(it, {
        format: fmt,
        rank: def.ranked ? i + 1 : 0,
        progress: it._progress,
        caption: def.caption ? def.caption(it) : ''
      });
    }).join('');
    track.scrollLeft = 0;
    navState(el);
  }

  function row(def) {
    const fmt = def.format || 'poster';
    const el = h(
      '<section class="row row--' + fmt + '">' +
        '<header class="row__head"><h2 class="row__title">' + esc(def.title || '') + '</h2>' +
          (def.more ? '<a class="row__more" href="' + def.more + '">Tout voir' + I.right + '</a>' : '') +
        '</header>' +
        '<div class="row__wrap">' +
          '<button class="row__nav row__nav--prev" type="button" data-act="row-prev" aria-label="Précédent" disabled>' + I.left + '</button>' +
          '<div class="row__track">' + skeletons(fmt, 8) + '</div>' +
          '<button class="row__nav row__nav--next" type="button" data-act="row-next" aria-label="Suivant">' + I.right + '</button>' +
        '</div>' +
      '</section>');
    $('.row__track', el).addEventListener('scroll', function () { navState(el); }, { passive: true });
    if (def.dyn) {
      el.hidden = true;
      el._refresh = function () {
        Promise.resolve(def.load()).then(function (r) {
          $('.row__title', el).textContent = r.title;
          if (!def.more) {
            const old = $('.row__more', el);
            if (old) old.remove();
            if (r.link) $('.row__head', el).append(h('<a class="row__more row__more--keep" href="' + r.link[0] + '">' + esc(r.link[1]) + I.right + '</a>'));
          }
          fillRow(el, def, r.items);
        }).catch(function () { el.hidden = true; });
      };
      el.dataset.dyn = '1';
      el._refresh();
    } else {
      lazyJobs.set(el, function () {
        def.load().then(function (items) { fillRow(el, def, items); }).catch(function () { el.remove(); });
      });
      lazyObserver.observe(el);
    }
    return el;
  }

  function rows(defs) {
    const wrap = h('<div class="rows"></div>');
    defs.forEach(function (d) { wrap.append(row(d)); });
    return wrap;
  }

  /* ---------- Grille : des lignes souples, la carte ouverte pousse ses voisines ---------- */

  function columns() {
    const w = document.documentElement.clientWidth;
    return clamp(Math.floor(w / clamp(w * .14, 118, 200)), 3, 9);
  }

  function chunk(box) {
    const n = columns();
    const cards = $$('.card', box);
    box.style.setProperty('--cols', n);
    box.innerHTML = '';
    for (let i = 0; i < cards.length; i += n) {
      const line = h('<div class="grid__line"></div>');
      cards.slice(i, i + n).forEach(function (c) { line.append(c); });
      for (let k = cards.length - i; k < n; k++) line.append(h('<span class="grid__pad"></span>'));
      box.append(line);
    }
  }

  function grid(loadPage, emptyText) {
    const el = h('<div class="gridwrap"><div class="grid"></div><div class="grid__more"><span class="spinner"></span></div></div>');
    const g = $('.grid', el), more = $('.grid__more', el);
    const seen = new Set(), all = [];
    let page = 0, pages = 1, busy = false;

    function paint(added) {
      g.insertAdjacentHTML('beforeend', added.map(function (it) { return card(it); }).join(''));
      chunk(g);
      g.dataset.n = columns();
    }
    function finish() {
      io.disconnect();
      more.remove();
      if (!all.length) g.insertAdjacentHTML('afterend', '<p class="empty">' + esc(emptyText || 'Rien à afficher ici.') + '</p>');
    }
    function next() {
      if (busy || !el.isConnected || !el.offsetParent) return;
      if (page >= pages || page >= 25) { finish(); return; }
      busy = true;
      loadPage(page + 1).then(function (r) {
        busy = false;
        page = r.page || page + 1;
        pages = r.pages || 1;
        const added = r.items.filter(function (it) {
          if (!it.poster || seen.has(keyOf(it))) return false;
          seen.add(keyOf(it));
          return true;
        });
        all.push.apply(all, added);
        paint(added);
        if (page >= pages) finish();
        else if (more.getBoundingClientRect().top < window.innerHeight + 600) next();
      }).catch(function () {
        busy = false;
        io.disconnect();
        more.innerHTML = '<p class="empty">Le chargement a échoué.</p>';
      });
    }
    const io = new IntersectionObserver(function (es) {
      if (es.some(function (e) { return e.isIntersecting; })) next();
    }, { rootMargin: '600px 0px' });
    io.observe(more);
    window.addEventListener('resize', debounce(function () {
      if (el.isConnected && +g.dataset.n !== columns()) { chunk(g); g.dataset.n = columns(); }
    }, 200));
    return el;
  }

  /* ---------- Grand visuel tiré au hasard ---------- */

  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  const DURATION = 9000;

  const pref = function (name) { const me = V.store.active(); return !me || !me.prefs || me.prefs[name] !== false; };

  function hero(load) {
    if (!pref('hero')) return h('<div class="hero--off" aria-hidden="true"></div>');
    const el = h(
      '<section class="hero" aria-label="À la une">' +
        '<div class="hero__bgs"></div><div class="hero__shade"></div>' +
        '<div class="hero__body"></div>' +
        '<div class="hero__picks"></div>' +
      '</section>');
    const bgs = $('.hero__bgs', el), body = $('.hero__body', el), picks = $('.hero__picks', el);
    let items = [], idx = 0, timer = 0, visible = true;
    let clip = null, clipRun = 0, clipTimer = 0;

    /* ----- la bande-annonce en fond ----- */
    const onScreen = function () { return el.isConnected && !el.hidden && el.offsetParent && visible && !document.hidden && $('#modal').hidden && $('#gate').hidden; };
    function stopClip() {
      clipRun++;
      clearTimeout(clipTimer);
      el.classList.remove('has-clip');
      const sound = $('.hero__sound', el);
      if (sound) sound.remove();
      if (!clip) return;
      const old = clip;
      clip = null;
      old.pause();
      setTimeout(function () { old.removeAttribute('src'); old.load(); old.remove(); }, 700);
      old.classList.remove('is-on');
    }
    function askClip(it) {
      stopClip();
      const run = clipRun;
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const me = V.store.active();
      if (me && me.prefs && (me.prefs.autoTrailer === false || me.prefs.calm)) return;
      if (calm || (navigator.connection && navigator.connection.saveData) || window.innerWidth < 700) return;
      let tries = 0;
      (function ask(delay) {
        clipTimer = setTimeout(function () {
          if (run !== clipRun) return;
          if (!onScreen()) { ask(2000); return; }
          V.store.server('trailer?type=' + it.type + '&id=' + it.id).then(function (r) {
            if (run !== clipRun) return;
            if (r.key) playClip(r, run);
            else if (r.wait && ++tries < 20) ask(2500);
          }).catch(function () { /* l'image reste */ });
        }, delay);
      })(1600);
    }
    function playClip(r, run) {
      const v = document.createElement('video');
      v.className = 'hero__clip';
      v.muted = V.heroSound !== true;
      v.playsInline = true;
      v.src = '/api/trailer/file?k=' + r.key;
      bgs.append(v);
      clip = v;
      v.addEventListener('playing', function () {
        if (run !== clipRun || v.classList.contains('is-on')) return;
        v.classList.add('is-on');
        el.classList.add('has-clip');
        clearTimeout(timer);
        el.classList.remove('is-running');
        const actions = $('.hero__actions', body);
        if (!actions) return;
        const b = h('<button class="round round--lg glass hero__sound" type="button"></button>');
        const paint = function () {
          b.innerHTML = v.muted ? I.mute : I.volume;
          b.setAttribute('aria-label', v.muted ? 'Activer le son' : 'Couper le son');
        };
        b.addEventListener('click', function () { v.muted = !v.muted; V.heroSound = !v.muted; paint(); });
        paint();
        actions.append(b);
        if (r.lang === 'fr') b.title = 'Bande-annonce en français';
        V.glass(actions);
      });
      trimBars(v, run);
      v.addEventListener('ended', function () { if (run === clipRun && !held()) show(idx + 1); });
      v.play().catch(function () { v.muted = true; v.play().catch(stopClip); });
    }
    // Beaucoup de bandes-annonces ont leurs bandes noires dans l'image : on les mesure et on agrandit juste assez.
    function trimBars(v, run) {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 36;
      const g = c.getContext('2d', { willReadFrequently: true });
      let least = 1, good = 0, looks = 0;
      (function look() {
        if (run !== clipRun || ++looks > 40) return;
        setTimeout(look, 800);
        if (v.paused || v.readyState < 2) return;
        let px;
        try { g.drawImage(v, 0, 0, 64, 36); px = g.getImageData(0, 0, 64, 36).data; } catch (e) { return; }
        const lit = function (y) {
          let n = 0;
          for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; if (px[i] + px[i + 1] + px[i + 2] > 60) n++; }
          return n;
        };
        // Une image sombre ne dit rien sur les bandes : on ne juge que les images éclairées au milieu.
        if (lit(18) < 40) return;
        let top = 0, bottom = 0;
        while (top < 12 && lit(top) <= 16) top++;
        while (bottom < 12 && lit(35 - bottom) <= 16) bottom++;
        least = Math.min(least, Math.min(top, bottom) / 36);
        if (++good < 3 || !v.videoHeight) return;
        const w = v.offsetWidth, hgt = v.offsetHeight;
        const tall = Math.max(w / v.videoWidth, hgt / v.videoHeight) * v.videoHeight;
        const scale = least < .03 ? 1.16 : Math.min(1.45, Math.max(1.16, hgt / (tall * (1 - 2 * (least + .015)))));
        v.style.transform = 'scale(' + scale.toFixed(3) + ')';
      })();
    }
    // Pas de changement tout seul avec les animations réduites, ni sous les doigts de qui navigue au clavier.
    function held() {
      const me = V.store.active();
      return !!(me && me.prefs && me.prefs.calm) || window.matchMedia('(prefers-reduced-motion: reduce)').matches || el.contains(document.activeElement);
    }
    function tick() {
      // Un panneau ouvert : on attend, pour que le bouton qui l'a ouvert existe encore à sa fermeture.
      if (!$('#modal').hidden) { timer = setTimeout(tick, 2000); return; }
      if (!held()) show(idx + 1);
    }

    // Hors de l'écran, la vidéo se met en pause.
    setInterval(function () {
      if (!clip) return;
      if (!onScreen()) { if (!clip.paused) clip.pause(); }
      else if (clip.paused && !clip.ended) clip.play().catch(function () {});
    }, 500);

    function arm() {
      clearTimeout(timer);
      el.classList.remove('is-running');
      if (clip && clip.classList.contains('is-on')) return;
      if (items.length < 2 || !visible || !el.offsetParent || document.hidden || el.matches(':hover') || held()) return;
      void el.offsetWidth;
      el.classList.add('is-running');
      timer = setTimeout(tick, DURATION);
    }

    function show(i) {
      idx = (i + items.length) % items.length;
      const it = items[idx];
      $$('.hero__bg', bgs).forEach(function (b, n) { b.classList.toggle('is-on', n === idx); });
      $$('.pick', picks).forEach(function (b, n) {
        b.classList.toggle('is-on', n === idx);
        b.setAttribute('aria-pressed', n === idx);
      });
      const genres = it.genres.slice(0, 3).map(api.genreName).filter(Boolean).join(' · ');
      body.innerHTML = '<div class="hero__in">' +
        '<h2 class="hero__title">' + esc(it.title) + '</h2>' +
        '<p class="hero__meta">' + (it.votes ? stars(it.vote) : '') +
          [typeLabel(it.type), it.year, genres].filter(Boolean).map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + V.badges.all(keyOf(it)) + '</p>' +
        '<p class="hero__overview">' + esc(it.overview) + '</p>' +
        '<div class="hero__actions">' +
          '<a class="btn btn--primary" href="' + mediaUrl(it) + '" data-key="' + keyOf(it) + '">' + I.info + '<span>Voir la fiche</span></a>' +
          '<button class="btn btn--glass glass" type="button" data-act="trailer" data-key="' + keyOf(it) + '">' + I.play + '<span>Bande-annonce</span></button>' +
          '<button class="round round--lg glass" type="button" data-act="list" data-key="' + keyOf(it) + '"></button>' +
        '</div></div>';
      V.syncToggles(body);
      V.glass(body);
      V.fx.preload(api.img(it.backdrop, 'w1280'));
      askClip(it);
      arm();
      api.details(it.type, it.id).then(function (d) {
        if (items[idx] !== it) return;
        const lg = api.logo(d);
        if (!lg) return;
        const pic = new Image();
        pic.onload = function () {
          const t = $('.hero__title', body);
          if (!t || items[idx] !== it) return;
          pic.className = 'hero__logo';
          pic.alt = it.title;
          t.textContent = '';
          t.append(pic);
          // Chargé avant d'être dans la page : son « load » n'est passé devant personne.
          lightenLogo(pic);
        };
        pic.src = lg;
      }).catch(function () { /* le titre en texte suffit */ });
    }

    el._show = show;
    el._wake = arm;
    el.addEventListener('pointerenter', arm);
    el.addEventListener('pointerleave', arm);
    el.addEventListener('focusin', arm);
    // Le focus sorti, la rotation reprend (ou passe au suivant si la bande-annonce s'est finie entre-temps).
    el.addEventListener('focusout', function () {
      setTimeout(function () {
        if (clip && clip.ended && !held() && $('#modal').hidden) show(idx + 1); else arm();
      }, 0);
    });
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; arm(); }, { threshold: .25 }).observe(el);

    load().then(function (list) {
      items = shuffle(list.filter(function (it) { return it.backdrop && it.overview; })).slice(0, 5);
      if (!items.length) { el.classList.add('hero--none'); return; }
      items.forEach(remember);
      bgs.innerHTML = items.map(function (it) {
        return '<div class="hero__bg" style="background-image:url(\'' + api.img(it.backdrop, 'w1280') + '\')"></div>';
      }).join('');
      picks.innerHTML = items.length > 1 ? items.map(function (it, n) {
        return '<button class="pick" type="button" data-act="pick" data-i="' + n + '" aria-label="' + esc(it.title) + '">' +
          '<img src="' + api.img(it.backdrop, 'w300') + '" alt=""></button>';
      }).join('') : '';
      show(0);
    }).catch(function () { el.classList.add('hero--none'); });
    return el;
  }

  /* ---------- Panneau en verre ---------- */

  const modal = $('#modal');
  let lastFocus = null;
  // La page derrière le panneau ne se touche plus, ni au clavier ni à la souris.
  function behind(on) {
    $('#foot').inert = on;
    // L'écran des profils verrouille lui-même le haut et la page (app.js).
    if (on || $('#gate').hidden) { $('#view').inert = on; $('#top').inert = on; }
  }

  function openModal(title, html, cls) {
    if (modal.hidden) lastFocus = document.activeElement;
    modal.innerHTML = '<div class="panel ' + (cls || '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<header class="panel__head"><h2>' + esc(title) + '</h2>' +
      '<button class="orb" type="button" data-act="modal-close" aria-label="Fermer">' + I.close + '</button></header>' + html + '</div>';
    modal.hidden = false;
    behind(true);
    document.documentElement.classList.add('is-locked');
    $('[data-act="modal-close"]', modal).focus({ preventScroll: true });
  }
  function closeModal() {
    if (modal.hidden) return;
    modal.hidden = true;
    modal.innerHTML = '';
    document.documentElement.classList.remove('is-locked');
    // Avant de rendre le focus : une zone inerte le refuserait.
    behind(false);
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  }

  const trailerFrame = function (key, name) {
    return '<iframe src="https://www.youtube-nocookie.com/embed/' + key + '?autoplay=1&rel=0&playsinline=1&hl=fr" title="' + esc(name) + '"' +
      ' allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
  };

  V.ui = {
    $: $, $$: $$, esc: esc, h: h, clamp: clamp, debounce: debounce, note: note, typeLabel: typeLabel, keyOf: keyOf,
    registry: registry, remember: remember, mediaUrl: mediaUrl, resolveSlug: resolveSlug, slugFor: slugFor,
    stars: stars, card: card, row: row, rows: rows, grid: grid, chunk: chunk, hero: hero, collapse: collapse,
    openModal: openModal, closeModal: closeModal, trailerFrame: trailerFrame
  };
})();

/* Un texte de logo presque noir ne se lit pas sur le fond sombre : on le passe en blanc.
   Le logo est jugé bande par bande, pour qu'un sous-titre noir sous un titre clair soit éclairci seul. */
document.addEventListener('load', function (e) { lightenLogo(e.target); }, true);
function lightenLogo(el) {
  if (!el || !el.matches || !el.matches('.hero__logo, .pl__plogo')) return;
  const src = el.currentSrc || el.src;
  if (!/^https?:/.test(src) || el.dataset.lit === src) return;
  el.dataset.lit = src;
  const probe = new Image();
  probe.crossOrigin = 'anonymous';
  probe.onload = function () {
    const c = document.createElement('canvas');
    c.width = probe.naturalWidth; c.height = probe.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(probe, 0, 0);
    let img;
    try { img = g.getImageData(0, 0, c.width, c.height); } catch (err) { return; }
    const px = img.data, w = c.width;
    let top = 0, seen = 0, sum = 0, bright = 0, changed = false;
    for (let y = 0; y <= c.height; y++) {
      let used = false;
      for (let i = y * w * 4, end = i + w * 4; y < c.height && i < end; i += 4) {
        if (px[i + 3] <= 128) continue;
        const l = .299 * px[i] + .587 * px[i + 1] + .114 * px[i + 2];
        seen++; sum += l; used = true; if (l > 110) bright++;
      }
      if (used) continue;
      if (seen && sum / seen < 55 && bright / seen < .12) {
        for (let i = top * w * 4; i < y * w * 4; i += 4) { px[i] = 244; px[i + 1] = 240; px[i + 2] = 232; }
        changed = true;
      }
      top = y + 1; seen = 0; sum = 0; bright = 0;
    }
    if (!changed) return;
    g.putImageData(img, 0, 0);
    // La nouvelle image déclenche un autre « load » : on la marque pour ne pas la relire.
    const done = c.toDataURL('image/png');
    el.dataset.lit = done;
    el.src = done;
  };
  // Une adresse à part : l'image déjà en cache a été reçue sans l'autorisation de lire ses points.
  probe.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'lum';
}
