// La page Télé : la chaîne à l'affiche, ce qui passe, la soirée et le guide en grille. Remplace celle de more.js.
(function () {
  'use strict';

  const V = window.Bostream;
  const store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h, clamp = ui.clamp;

  const hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const dayLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const MIN = 60000, HALF = 30 * MIN, HOUR = 60 * MIN;
  // Le programme ne donne pas de famille de chaîne : la TNT change peu, on la range ici.
  const CATS = [
    ['all', 'Toutes les chaînes', null],
    ['gen', 'Généralistes', [1, 2, 3, 5, 6, 7]],
    ['info', 'Info', [8, 13, 14, 15, 16]],
    ['fun', 'Divertissement', [9, 10, 11, 17, 18, 19, 20, 22]],
    ['doc', 'Culture et découverte', [5, 7, 23, 24]],
    ['kid', 'Jeunesse', [4, 12]],
    ['sport', 'Sport', [21]]
  ];
  const broken = new Set();            // images qui ne répondent pas : on ne les redemande pas
  const calm = function () { return document.documentElement.classList.contains('is-calm') || window.matchMedia('(prefers-reduced-motion: reduce)').matches; };
  const behavior = function () { return calm() ? 'auto' : 'smooth'; };

  /* ---------- Petites briques ---------- */

  const logoSrc = function (c) { return [c.logo, c.alt].find(function (u) { return u && !broken.has(u); }) || ''; };
  function logo(c) {
    const src = logoSrc(c);
    return '<span class="tlogo' + (src ? '' : ' is-text') + '">' +
      (src ? '<img src="' + esc(src) + '" data-logo="' + c.num + '" alt="" decoding="async" referrerpolicy="no-referrer">' : '<span>' + esc(c.name) + '</span>') + '</span>';
  }
  const art = function (p) { return p && p.image && !broken.has(p.image) ? p.image : ''; };
  const shot = function (p, lazy) {
    return art(p) ? '<img class="tshot" src="' + esc(p.image) + '" alt=""' + (lazy ? ' loading="lazy"' : '') + ' decoding="async" referrerpolicy="no-referrer">' : '';
  };
  const current = function (c, t) { return c.programmes.find(function (p) { return p.start <= t && p.stop > t; }) || null; };
  const following = function (c, t) { return c.programmes.find(function (p) { return p.start >= t; }) || null; };
  const ratio = function (a, b) { return clamp((Date.now() - a) / (b - a), 0, 1); };
  const bar = function (p) {
    return '<span class="tbar" data-a="' + p.start + '" data-b="' + p.stop + '"><i style="transform:scaleX(' + ratio(p.start, p.stop).toFixed(4) + ')"></i></span>';
  };
  const remain = function (stop) {
    const m = Math.max(1, Math.ceil((stop - Date.now()) / MIN));
    return m < 60 ? 'encore ' + m + ' min' : 'encore ' + Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
  };
  const span = function (p) { return hm.format(p.start) + ' – ' + hm.format(p.stop); };
  const day = function (t) {
    const d = new Date(t).toDateString(), now = new Date();
    if (d === now.toDateString()) return 'Aujourd’hui';
    now.setDate(now.getDate() + 1);
    return d === now.toDateString() ? 'Demain' : dayLong.format(t);
  };
  // « Ce soir » vise 21 h 20 ; passé 22 h 30, c'est déjà la soirée du lendemain.
  function prime() {
    const t = new Date(), late = t.getHours() * 60 + t.getMinutes() > 22 * 60 + 30;
    if (late) t.setDate(t.getDate() + 1);
    t.setHours(21, 20, 0, 0);
    return { at: t.getTime(), label: late ? 'Demain soir' : 'Ce soir' };
  }
  // Le programme contient parfois des doublons ou des chevauchements : la grille n'en veut pas.
  function tidy(list) {
    const out = [];
    let end = 0;
    list.slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (p) {
      if (p.stop <= p.start || p.stop <= end) return;
      const q = Object.assign({}, p, { start: Math.max(p.start, end) });
      out.push(q);
      end = q.stop;
    });
    return out;
  }

  /* ---------- La page ---------- */

  function tvPage(page) {
    page.classList.add('page--pad', 'page--tvp');
    page.innerHTML =
      '<header class="tvp__head"><div><h1 class="page__title">Télé</h1><p class="tvp__clock"></p></div>' +
        '<div class="tvp__cats" role="group" aria-label="Familles de chaînes"></div></header>' +
      '<div class="tvp__body"><div class="tvp__sk" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><p class="sr" role="status">Chargement du programme</p></div>';
    const body = $('.tvp__body', page);

    let all = [], cat = 'all', sel = 0, look = null, loadedAt = 0, sign = '', gstart = 0, gend = 0, ppm = 6, chw = 150, dead = false, built = false;
    try { sel = +localStorage.getItem('bostream:tv-chan') || 0; } catch (e) { sel = 0; }

    const chan = function (num) { return all.find(function (c) { return c.num === +num; }); };
    const shown = function () {
      const nums = CATS.find(function (x) { return x[0] === cat; })[2];
      return all.filter(function (c) { return !nums || nums.indexOf(c.num) !== -1; });
    };
    const signature = function () {
      const t = Date.now();
      return all.map(function (c) { const p = current(c, t); return p ? p.start : 0; }).join() + prime().at;
    };

    /* ----- La chaîne à l'affiche ----- */

    function featureInfo(c) {
      const t = Date.now(), p = current(c, t), n = following(c, p ? p.stop : t);
      return '<p class="tvf__chan">' + logo(c) + '<b>' + esc(c.name) + '</b><span>chaîne ' + c.num + '</span></p>' +
        '<h2 class="tvf__title">' + esc(p ? p.title : c.name + ' en direct') + '</h2>' +
        '<p class="tvf__meta">' + (c.live ? '<span class="tvf__live">En direct</span>' : '<span>Aucun flux dans la liste</span>') +
          (p ? '<span>' + span(p) + '</span>' + (p.kind ? '<span>' + esc(p.kind) + '</span>' : '') + '<span data-left="' + p.stop + '">' + remain(p.stop) + '</span>' : '<span>Programme indisponible</span>') + '</p>' +
        (p ? bar(p) : '') +
        '<p class="tvf__text">' + esc(p ? (p.sub ? p.sub + '. ' : '') + p.text : '') + '</p>' +
        '<div class="tvf__actions">' +
          (c.live ? '<a class="btn btn--primary" href="/tv/' + c.num + '">' + I.play + '<span>Regarder en direct</span></a>' : '') +
          '<button type="button" class="btn btn--glass" data-tv="see" data-ch="' + c.num + '"' + (p ? ' data-at="' + p.start + '"' : '') + '>' + I.list + '<span>Voir dans le guide</span></button>' +
        '</div>' +
        '<p class="tvf__next">' + (n ? 'Ensuite à ' + hm.format(n.start) + ' · ' + esc(n.title) : '') + '</p>';
    }
    function featureArt(c) {
      const t = Date.now(), p = current(c, t) || following(c, t);
      return {
        wash: art(p) ? '<img src="' + esc(p.image) + '" alt="" referrerpolicy="no-referrer">' : '',
        screen: (shot(p) || '<span class="tvf__blank">' + logo(c) + '</span>') + (c.live ? '<span class="tvf__play">' + I.play + '</span>' : '')
      };
    }
    function feature() {
      const c = chan(sel), a = featureArt(c);
      return '<section class="tvf" aria-label="À l’affiche">' +
        '<div class="tvf__wash" aria-hidden="true">' + a.wash + '</div>' +
        '<div class="tvf__in"><div class="tvf__info">' + featureInfo(c) + '</div>' +
          '<a class="tvf__screen"' + (c.live ? ' href="/tv/' + c.num + '"' : '') + ' aria-label="Regarder ' + esc(c.name) + ' en direct" tabindex="-1">' + a.screen + '</a></div>' +
        '<div class="tvf__rail" role="group" aria-label="Choisir la chaîne à l’affiche">' + shown().map(function (x) {
          return '<button type="button" class="tvchip' + (x.num === sel ? ' is-on' : '') + '" data-tv="pick" data-ch="' + x.num + '" aria-pressed="' + (x.num === sel) + '" aria-label="' + x.num + ', ' + esc(x.name) + '" title="' + esc(x.name) + '">' + logo(x) + '</button>';
        }).join('') + '</div></section>';
    }
    // La chaîne choisie reste visible dans la bande, sans faire bouger la page.
    function centre() {
      const r = $('.tvf__rail', body), b = r && $('.tvchip.is-on', r);
      if (!b || !r.clientWidth) return;
      if (b.offsetLeft < r.scrollLeft || b.offsetLeft + b.offsetWidth > r.scrollLeft + r.clientWidth) r.scrollLeft = b.offsetLeft - (r.clientWidth - b.offsetWidth) / 2;
    }
    function pick(num) {
      const c = chan(num);
      if (!c || num === sel) return;
      sel = num;
      try { localStorage.setItem('bostream:tv-chan', sel); } catch (e) { /* stockage plein */ }
      const box = $('.tvf', body), info = $('.tvf__info', box), a = featureArt(c), screen = $('.tvf__screen', box);
      info.innerHTML = featureInfo(c);
      $('.tvf__wash', box).innerHTML = a.wash;
      screen.innerHTML = a.screen;
      if (c.live) screen.setAttribute('href', '/tv/' + c.num); else screen.removeAttribute('href');
      screen.setAttribute('aria-label', 'Regarder ' + c.name + ' en direct');
      $$('.tvchip', box).forEach(function (b) {
        const on = +b.dataset.ch === sel;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on);
      });
      centre();
      if (!calm()) [info, screen].forEach(function (el) { el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
    }

    /* ----- En ce moment, ce soir ----- */

    function card(c, p, mode) {
      const live = p.start <= Date.now() && p.stop > Date.now();
      const media = '<span class="tvc__media">' + (shot(p, true) || '<span class="tvc__blank">' + esc(p.title) + '</span>') + logo(c) +
        (mode === 'tonight' ? '<span class="tvc__time">' + hm.format(p.start) + '</span>' : '') + (live ? bar(p) : '') + '</span>';
      const text = '<b class="tvc__title">' + esc(p.title) + '</b><span class="tvc__meta">' + esc(c.name) + ' · ' +
        (mode === 'now' ? '<span data-left="' + p.stop + '">' + remain(p.stop) + '</span>' : esc(p.kind || span(p))) + '</span>';
      return live && c.live
        ? '<a class="tvc" href="/tv/' + c.num + '">' + media + text + '</a>'
        : '<button type="button" class="tvc" data-tv="see" data-ch="' + c.num + '" data-at="' + p.start + '">' + media + text + '</button>';
    }
    function rail(id, title, cards) {
      if (!cards.length) return '';
      return '<section class="tvs" data-rail="' + id + '"><header class="tvs__head"><h2>' + title + '</h2><div class="tvs__nav">' +
        '<button type="button" class="round" data-tv="prev" aria-label="Faire défiler vers la gauche">' + I.left + '</button>' +
        '<button type="button" class="round" data-tv="next" aria-label="Faire défiler vers la droite">' + I.right + '</button></div></header>' +
        '<div class="tvs__rail">' + cards.join('') + '</div></section>';
    }
    function rails() {
      const t = Date.now(), soir = prime();
      const now = shown().map(function (c) { const p = current(c, t); return p ? card(c, p, 'now') : ''; }).filter(Boolean);
      // Une chaîne dont la soirée a commencé (déjà dans « En ce moment ») montre la suite : jamais deux fois la même chose.
      let started = 0;
      const tonight = shown().map(function (c) {
        let p = current(c, soir.at);
        if (p && p.start <= t) { started++; p = following(c, p.stop); }
        return p ? card(c, p, 'tonight') : '';
      }).filter(Boolean);
      return rail('now', 'En ce moment', now) + rail('tonight', started > shown().length / 2 ? 'Plus tard dans la soirée' : soir.label, tonight);
    }

    /* ----- Le guide ----- */

    const x = function (t) { return (t - gstart) / MIN * ppm; };
    function measure() {
      const small = window.matchMedia('(max-width: 720px)').matches;
      ppm = small ? 4 : 6;
      chw = small ? 76 : 148;
    }
    function guide() {
      measure();
      const t = Date.now(), list = shown();
      gstart = Math.floor((t - 20 * MIN) / HALF) * HALF;
      gend = Math.min(gstart + 26 * HOUR, Math.max(gstart + 4 * HOUR, Math.max.apply(null, list.map(function (c) { return c.programmes.length ? c.programmes[c.programmes.length - 1].stop : 0; }))));
      const width = x(gend);
      let ticks = '';
      for (let at = gstart; at < gend; at += HALF) {
        const midnight = new Date(at).getHours() === 0 && new Date(at).getMinutes() === 0;
        ticks += '<span style="left:' + x(at) + 'px">' + (midnight ? '<b>' + day(at) + '</b> ' : '') + hm.format(at) + '</span>';
      }
      const rows = list.map(function (c, r) {
        let cells = c.programmes.map(function (p) {
          const a = Math.max(p.start, gstart), b = Math.min(p.stop, gend);
          if (b - a < MIN) return '';
          const w = x(b) - x(a) - 4;
          return '<button type="button" class="tvg__p' + (p.start <= t && p.stop > t ? ' is-live' : '') + (w < 56 ? ' is-tiny' : '') + '" data-tv="cell" data-ch="' + c.num + '" data-at="' + p.start + '" data-end="' + p.stop + '" tabindex="-1" style="left:' + x(a) + 'px;width:' + Math.max(2, w) + 'px" title="' + esc(p.title) + ' · ' + span(p) + '" aria-label="' + esc(c.name + ', ' + p.title + ', ' + day(p.start) + ' de ' + hm.format(p.start) + ' à ' + hm.format(p.stop)) + '">' +
            '<span class="tvg__t"><b>' + esc(p.title) + '</b><small>' + span(p) + '</small></span></button>';
        }).join('');
        if (!cells) cells = '<button type="button" class="tvg__p" data-tv="cell" data-ch="' + c.num + '" data-at="0" data-end="' + gend + '" tabindex="-1" style="left:0;width:' + (width - 4) + 'px"><span class="tvg__t"><b>Programme indisponible</b></span></button>';
        const head = '<span class="tvg__num">' + c.num + '</span>' + logo(c);
        return '<div class="tvg__row" data-row="' + r + '">' +
          (c.live ? '<a class="tvg__ch" href="/tv/' + c.num + '" aria-label="Regarder ' + esc(c.name) + ' en direct">' + head + '</a>' : '<span class="tvg__ch is-off">' + head + '</span>') +
          '<div class="tvg__lane">' + cells + '</div></div>';
      }).join('');
      return '<section class="tvg"><header class="tvs__head"><h2>Le guide</h2><div class="tvg__tools">' +
        '<button type="button" class="pill" data-tv="now">Maintenant</button><button type="button" class="pill" data-tv="prime">' + prime().label + '</button>' +
        '<button type="button" class="round" data-tv="earlier" aria-label="Deux heures plus tôt">' + I.left + '</button>' +
        '<button type="button" class="round" data-tv="later" aria-label="Deux heures plus tard">' + I.right + '</button></div></header>' +
        '<div class="tvg__info" aria-live="polite"></div>' +
        '<div class="tvg__scroll" role="region" aria-label="Grille des programmes : flèches pour se déplacer, Entrée pour choisir">' +
          '<div class="tvg__inner" style="width:' + (width + chw) + 'px;--chw:' + chw + 'px;--half:' + (30 * ppm) + 'px">' +
            '<div class="tvg__times"><span class="tvg__corner">Chaînes</span><div class="tvg__scale">' + ticks + '<span class="tvg__clock" style="transform:translateX(' + x(t) + 'px)">' + hm.format(t) + '</span></div></div>' +
            rows + '<i class="tvg__now" aria-hidden="true" style="transform:translateX(' + x(t) + 'px)"></i>' +
          '</div></div></section>';
    }

    // La fiche au-dessus de la grille suit la case choisie.
    function detail() {
      const box = $('.tvg__info', body);
      if (!box || !look) return;
      const c = chan(look.num), t = Date.now();
      if (!c) return;
      let p = c.programmes.find(function (q) { return q.start === look.at; });
      if (!p || p.stop <= t) p = current(c, t);
      if (p) look.at = p.start;
      const live = !p || (p.start <= t && p.stop > t);
      box.innerHTML = '<span class="tvg__thumb">' + (shot(p) || logo(c)) + '</span>' +
        '<div class="tvg__what"><p class="tvg__when">' + esc(c.name) + (p ? ' · ' + day(p.start) + ' · ' + span(p) + (p.kind ? ' · ' + esc(p.kind) : '') : '') + '</p>' +
          '<h3>' + esc(p ? p.title + (p.sub ? ' · ' + p.sub : '') : 'Programme indisponible') + '</h3>' +
          '<p class="tvg__desc">' + esc(p ? p.text || '' : '') + '</p></div>' +
        (c.live ? '<a class="btn ' + (live ? 'btn--primary' : 'btn--glass') + '" href="/tv/' + c.num + '">' + I.play + '<span>' + (live ? 'Regarder en direct' : 'Voir la chaîne') + '</span></a>' : '');
      $$('.tvg__p', body).forEach(function (b) {
        const on = +b.dataset.ch === look.num && +b.dataset.at === (p ? p.start : 0);
        b.classList.toggle('is-picked', on);
        b.setAttribute('aria-pressed', on);
      });
    }
    function choose(cell) {
      look = { num: +cell.dataset.ch, at: +cell.dataset.at };
      detail();
    }
    function rove(cell) {
      $$('.tvg__p[tabindex="0"]', body).forEach(function (b) { b.tabIndex = -1; });
      cell.tabIndex = 0;
    }
    // Amène une case sous les yeux sans la cacher derrière la colonne des chaînes ou les heures.
    function reveal(cell, smooth) {
      const sc = $('.tvg__scroll', body);
      const left = parseFloat(cell.style.left), width = parseFloat(cell.style.width);
      const view = sc.clientWidth - chw, row = cell.closest('.tvg__row');
      let sx = sc.scrollLeft, sy = sc.scrollTop;
      if (left < sx) sx = left - 8;
      else if (left + width > sx + view) sx = Math.min(left - 8, left + width - view + 8);
      const top = row.offsetTop, head = $('.tvg__times', sc).offsetHeight;
      if (top - head < sy) sy = top - head;
      else if (top + row.offsetHeight > sy + sc.clientHeight) sy = top + row.offsetHeight - sc.clientHeight + 4;
      sc.scrollTo({ left: Math.max(0, sx), top: Math.max(0, sy), behavior: smooth ? behavior() : 'auto' });
    }
    function cellAt(row, t) {
      const cells = $$('.tvg__p', row);
      return cells.find(function (b) { return +b.dataset.end > t; }) || cells[cells.length - 1];
    }
    function see(num, at) {
      if (!chan(num)) return;
      if (!shown().some(function (c) { return c.num === num; })) { cat = 'all'; paint(false); }
      const cells = $$('.tvg__p[data-ch="' + num + '"]', body);
      const cell = cells.find(function (b) { return +b.dataset.at === at; }) || cellAt(cells[0].closest('.tvg__row'), Date.now());
      choose(cell);
      rove(cell);
      $('.tvg', body).scrollIntoView({ behavior: behavior(), block: 'start' });
      reveal(cell, false);
      cell.focus({ preventScroll: true });
    }

    /* ----- Peindre et tenir à jour ----- */

    function cats() {
      $('.tvp__cats', page).innerHTML = CATS.filter(function (k) { return !k[2] || all.some(function (c) { return k[2].indexOf(c.num) !== -1; }); }).map(function (k) {
        return '<button type="button" class="pill' + (k[0] === cat ? ' is-on' : '') + '" data-tv="cat" data-cat="' + k[0] + '" aria-pressed="' + (k[0] === cat) + '">' + k[1] + '</button>';
      }).join('');
    }

    function paint(intro) {
      // On garde les défilements : un rafraîchissement ne doit pas déplacer ce qu'on regarde.
      const keep = {};
      $$('.tvs', body).forEach(function (s) { keep[s.dataset.rail] = $('.tvs__rail', s).scrollLeft; });
      const sc = $('.tvg__scroll', body), oldStart = gstart, oldPpm = ppm;
      const at = sc && sc.scrollLeft > 4 ? oldStart + sc.scrollLeft / oldPpm * MIN : 0, top = sc ? sc.scrollTop : 0;
      const chips = $('.tvf__rail', body), chipsX = chips ? chips.scrollLeft : 0;
      const held = document.activeElement && body.contains(document.activeElement) ? document.activeElement : null;
      const heldKey = held && held.dataset.tv ? { tv: held.dataset.tv, ch: held.dataset.ch, at: held.dataset.at } : held && held.getAttribute('href') ? { href: held.getAttribute('href') } : null;

      const list = shown(), t = Date.now();
      if (!list.some(function (c) { return c.num === sel; })) sel = (list.find(function (c) { return c.live && current(c, t); }) || list.find(function (c) { return c.live; }) || list[0]).num;
      cats();
      body.innerHTML = feature() + rails() + guide();
      sign = signature();
      if (intro && !calm()) {
        body.classList.add('is-in');
        setTimeout(function () { body.classList.remove('is-in'); }, 900);
      }

      $$('.tvs', body).forEach(function (s) { $('.tvs__rail', s).scrollLeft = keep[s.dataset.rail] || 0; });
      $('.tvf__rail', body).scrollLeft = chipsX;
      centre();
      const now = $('.tvg__scroll', body);
      now.scrollLeft = at ? Math.max(0, x(at)) : 0;
      now.scrollTop = top;
      if (!look || !list.some(function (c) { return c.num === look.num; })) {
        const c = chan(sel), p = current(c, t);
        look = { num: c.num, at: p ? p.start : 0 };
      }
      detail();
      const first = $('.tvg__p.is-picked', body) || $('.tvg__p.is-live', body) || $('.tvg__p', body);
      if (first) rove(first);
      if (heldKey) {
        const again = heldKey.href ? $('a[href="' + heldKey.href + '"]', body)
          : $$('[data-tv="' + heldKey.tv + '"]', body).find(function (b) { return b.dataset.ch === heldKey.ch && b.dataset.at === heldKey.at; });
        if (again) again.focus({ preventScroll: true });
      }
      edges();
    }

    // Les flèches d'une rangée ne servent que s'il reste quelque chose de ce côté.
    function edges() {
      $$('.tvs[data-rail]', body).forEach(function (s) {
        const r = $('.tvs__rail', s), prev = $('[data-tv="prev"]', s), next = $('[data-tv="next"]', s);
        if (!r.clientWidth) return;
        prev.disabled = r.scrollLeft < 4;
        next.disabled = r.scrollLeft > r.scrollWidth - r.clientWidth - 4;
      });
    }

    // Chaque demi-minute : les barres, les minutes restantes et le repère, sans rien reconstruire.
    function tick() {
      const t = Date.now();
      $('.tvp__clock', page).textContent = dayLong.format(t) + ', ' + hm.format(t);
      if (!built) return;
      if (signature() !== sign) { paint(false); return; }
      $$('.tbar', body).forEach(function (b) { b.firstChild.style.transform = 'scaleX(' + ratio(+b.dataset.a, +b.dataset.b).toFixed(4) + ')'; });
      $$('[data-left]', body).forEach(function (e) { e.textContent = remain(+e.dataset.left); });
      const line = $('.tvg__now', body), clock = $('.tvg__clock', body);
      if (line) line.style.transform = clock.style.transform = 'translateX(' + x(t) + 'px)';
      if (clock) clock.textContent = hm.format(t);
    }

    function load() {
      return store.server('tv').then(function (list) {
        if (dead) return;
        all = list.map(function (c) { return Object.assign({}, c, { programmes: tidy(c.programmes) }); });
        loadedAt = Date.now();
        if (!all.length) { body.innerHTML = '<p class="empty">Aucune chaîne pour le moment.</p>'; return; }
        const first = !built;
        built = true;
        paint(first);
        tick();
        if (!page.hidden) document.title = 'Télé · Bostream';
      }).catch(function (e) {
        if (dead) return;
        if (built) { tick(); return; }
        if (e.status === 403) { page._destroy(); page.innerHTML = ''; V.pages.blank(page, e.message); return; }
        body.innerHTML = '<div class="tvp__fail"><p>' + esc(e.message) + '</p><button type="button" class="btn btn--primary" data-tv="retry">Réessayer</button></div>';
      });
    }

    const slide = function (el, dir) { el.scrollBy({ left: dir * Math.max(200, el.clientWidth * .85), behavior: behavior() }); };
    const acts = {
      retry: function () { load(); },
      cat: function (b) { cat = b.dataset.cat; look = null; paint(false); const on = $('.tvp__cats .is-on', page); if (on) on.focus({ preventScroll: true }); },
      pick: function (b) { pick(+b.dataset.ch); },
      see: function (b) { see(+b.dataset.ch, +b.dataset.at || 0); },
      prev: function (b) { slide($('.tvs__rail', b.closest('.tvs')), -1); },
      next: function (b) { slide($('.tvs__rail', b.closest('.tvs')), 1); },
      cell: function (b) { choose(b); rove(b); },
      now: function () { $('.tvg__scroll', body).scrollTo({ left: 0, behavior: behavior() }); },
      prime: function () { $('.tvg__scroll', body).scrollTo({ left: Math.max(0, x(prime().at - 20 * MIN)), behavior: behavior() }); },
      earlier: function () { $('.tvg__scroll', body).scrollBy({ left: -120 * ppm, behavior: behavior() }); },
      later: function () { $('.tvg__scroll', body).scrollBy({ left: 120 * ppm, behavior: behavior() }); }
    };
    page.addEventListener('click', function (e) {
      const b = e.target.closest('[data-tv]');
      if (b && page.contains(b)) acts[b.dataset.tv](b);
    });
    page.addEventListener('dblclick', function (e) {
      const b = e.target.closest('.tvg__p.is-live');
      if (b && chan(b.dataset.ch).live) V.go('/tv/' + b.dataset.ch);
    });
    page.addEventListener('keydown', function (e) {
      const b = e.target.closest('.tvg__p');
      if (!b || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter' && b.classList.contains('is-live') && chan(b.dataset.ch).live) { e.preventDefault(); V.go('/tv/' + b.dataset.ch); return; }
      const row = b.closest('.tvg__row'), cells = $$('.tvg__p', row), i = cells.indexOf(b);
      const at = Math.max(+b.dataset.at, gstart, b.classList.contains('is-live') ? Date.now() : 0);
      let go = null;
      if (e.key === 'ArrowRight') go = cells[i + 1];
      else if (e.key === 'ArrowLeft') go = cells[i - 1];
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const other = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
        if (other && other.classList.contains('tvg__row')) go = cellAt(other, at);
      } else if (e.key === 'Home') go = cellAt(row, Date.now());
      else if (e.key === 'End') go = cells[cells.length - 1];
      else return;
      e.preventDefault();
      e.stopPropagation();
      if (!go) return;
      rove(go);
      go.focus({ preventScroll: true });
      choose(go);
      reveal(go, false);
    });
    page.addEventListener('scroll', function (e) { if (e.target.classList && e.target.classList.contains('tvs__rail')) edges(); }, true);
    // Les erreurs d'image ne remontent pas : on les attrape au passage.
    page.addEventListener('error', function (e) {
      const img = e.target;
      if (img.tagName !== 'IMG') return;
      broken.add(img.getAttribute('src'));
      if (img.dataset.logo) {
        const c = chan(img.dataset.logo), next = c && logoSrc(c);
        if (next) { img.src = next; return; }
        const box = img.parentNode;
        box.classList.add('is-text');
        box.innerHTML = '<span>' + esc(c ? c.name : '') + '</span>';
      } else {
        const media = img.parentNode;
        img.remove();
        if (media.classList.contains('tvc__media')) media.insertAdjacentHTML('afterbegin', '<span class="tvc__blank">' + esc($('.tvc__title', media.parentNode).textContent) + '</span>');
        else if (media.classList.contains('tvf__screen') || media.classList.contains('tvg__thumb')) {
          const c = chan(media.classList.contains('tvf__screen') ? sel : look.num);
          media.insertAdjacentHTML('afterbegin', media.classList.contains('tvg__thumb') ? logo(c) : '<span class="tvf__blank">' + logo(c) + '</span>');
        }
      }
    }, true);

    const timer = setInterval(function () {
      if (page.hidden || document.hidden) return;
      if (built && Date.now() - loadedAt > 10 * MIN) load(); else tick();
    }, 30000);
    // Quand on revient sur la page (gardée en mémoire), elle se remet à l'heure.
    const back = new MutationObserver(function () {
      if (page.hidden || !built) return;
      document.title = 'Télé · Bostream';
      if (Date.now() - loadedAt > 5 * MIN) load(); else tick();
      centre();
      edges();
    });
    back.observe(page, { attributes: true, attributeFilter: ['hidden'] });
    const resize = ui.debounce(function () {
      if (!built || page.hidden) return;
      const was = ppm;
      measure();
      if (was !== ppm) { ppm = was; paint(false); } else edges();
    }, 200);
    window.addEventListener('resize', resize);
    page._destroy = function () {
      dead = true;
      clearInterval(timer);
      back.disconnect();
      window.removeEventListener('resize', resize);
    };

    tick();
    load();
  }

  V.more.tvPage = tvPage;
})();
