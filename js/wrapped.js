// Le Wrapped : ton année en diapositives, qui avancent seules (toucher à droite : suivant, à gauche : précédent).
(function () {
  'use strict';

  const V = window.Bostream;
  const esc = V.ui.esc;
  const nf = new Intl.NumberFormat('fr-FR');
  const dateOf = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const SLIDE_MS = 6500;

  const hours = (s) => Math.round(s / 3600);
  const hm = (s) => { const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? h + ' h ' + (m ? m + ' min' : '') : m + ' min'; };
  const poster = (t, size) => (t.poster ? V.api.img(t.poster, size || 'w500') : '');

  function persona(d) {
    if (d.peak >= 22 || d.peak < 4) return ['Oiseau de nuit', 'Ton pic de l’année : ' + d.peak + ' h. Les meilleurs épisodes se regardent quand tout le monde dort.'];
    if (d.peak < 10) return ['Lève-tôt', 'Ton pic : ' + d.peak + ' h du matin. Un café, un épisode.'];
    if (d.peak < 14) return ['Pause du midi', 'Ton pic : ' + d.peak + ' h. L’écran fait partie du déjeuner.'];
    if (d.peak < 19) return ['Séance de l’après-midi', 'Ton pic : ' + d.peak + ' h. Le canapé t’attend dès que la journée se calme.'];
    return ['Rendez-vous du soir', 'Ton pic : ' + d.peak + ' h. Le grand classique.'];
  }

  function slides(d) {
    const names = d.genres.map((g) => V.api.genreName(g.id)).filter(Boolean);
    const film = d.movies, serie = d.series;
    const mood = film + serie ? (serie > film * 1.5 ? 'Plutôt séries' : film > serie * 1.5 ? 'Plutôt films' : 'Autant films que séries') : '';
    const top = d.top[0];
    const [pName, pText] = persona(d);
    const best = new Date(d.best.day + 'T12:00:00');
    const maxMonth = Math.max.apply(null, d.months.concat([1]));
    const list = [];

    list.push({ tone: 0, html: '<p class="wr__kicker">Wrapped</p><h1 class="wr__giant">Ton année<br><em>' + d.year + '</em></h1><p class="wr__lead">Tout ce que tu as regardé, vraiment regardé. Touche pour avancer.</p>' });

    list.push({ tone: 1, html: '<p class="wr__kicker">Temps passé devant l’écran</p><div class="wr__count" data-count="' + hours(d.total) + '">0</div><p class="wr__unit">heures</p>' +
      '<p class="wr__lead">Soit environ <b>' + nf.format(Math.max(1, Math.round(d.total / 7200))) + '</b> film' + (d.total >= 14400 ? 's' : '') + ' de 2 heures, répartis sur <b>' + d.dayCount + '</b> jour' + (d.dayCount > 1 ? 's' : '') + '.</p>' });

    if (top) list.push({ tone: 2, art: top.backdrop ? V.api.img(top.backdrop, 'w780') : poster(top), html: '<p class="wr__kicker">Ton numéro 1</p>' + (poster(top) ? '<img class="wr__poster" src="' + poster(top) + '" alt="">' : '') +
      '<h2 class="wr__title">' + esc(top.title) + '</h2><p class="wr__lead">' + hm(top.s) + ' passées dessus.</p>' });

    if (d.top.length > 1) list.push({ tone: 3, html: '<p class="wr__kicker">Ton top ' + d.top.length + '</p><ol class="wr__top">' + d.top.map((t, i) =>
      '<li style="--i:' + i + '"><b>' + (i + 1) + '</b>' + (poster(t, 'w154') ? '<img src="' + poster(t, 'w154') + '" alt="">' : '<span class="wr__blank"></span>') + '<span><strong>' + esc(t.title) + '</strong><i>' + hm(t.s) + '</i></span></li>').join('') + '</ol>' });

    if (names.length) list.push({ tone: 4, html: '<p class="wr__kicker">Tes genres</p><ul class="wr__genres">' + names.map((n, i) => '<li style="--i:' + i + '">' + esc(n) + '</li>').join('') + '</ul>' + (mood ? '<p class="wr__lead">' + mood + '.</p>' : '') });

    list.push({ tone: 5, html: '<p class="wr__kicker">Ton rythme</p><h2 class="wr__title">' + pName + '</h2><p class="wr__lead">' + pText + '</p>' +
      '<div class="wr__bars" aria-hidden="true">' + d.hours.map((s, i) => '<i style="--h:' + Math.max(4, s / Math.max.apply(null, d.hours) * 100) + '%"' + (i === d.peak ? ' class="is-peak"' : '') + '></i>').join('') + '</div>' +
      '<div class="wr__axis" aria-hidden="true"><span>0 h</span><span>12 h</span><span>23 h</span></div>' });

    list.push({ tone: 6, html: '<p class="wr__kicker">Tes records</p><div class="wr__duo"><div><b>' + hm(d.best.s) + '</b><span>le ' + dateOf.format(best) + '</span></div><div><b>' + d.streak + ' jour' + (d.streak > 1 ? 's' : '') + '</b><span>d’affilée, ton plus long enchaînement</span></div></div>' +
      '<div class="wr__months" aria-hidden="true">' + d.months.map((s, i) => '<div><i style="--h:' + Math.max(3, s / maxMonth * 100) + '%"></i><span>' + MONTHS[i][0] + '</span></div>').join('') + '</div>' });

    list.push({ tone: 7, final: true, html: '<p class="wr__kicker">Ton ' + d.year + ' en bref</p><div class="wr__card"><div class="wr__stat"><b>' + nf.format(hours(d.total)) + ' h</b><span>regardées</span></div>' +
      '<div class="wr__stat"><b>' + d.count + '</b><span>titre' + (d.count > 1 ? 's' : '') + ' (' + d.fresh + ' nouveau' + (d.fresh > 1 ? 'x' : '') + ')</span></div>' +
      (top ? '<div class="wr__stat wr__stat--wide"><b>' + esc(top.title) + '</b><span>ton numéro 1</span></div>' : '') +
      '<div class="wr__stat"><b>' + esc(pName) + '</b><span>ton style</span></div><div class="wr__stat"><b>' + d.streak + ' j</b><span>de suite</span></div></div>' +
      '<div class="wr__acts"><button type="button" class="wr__btn" data-wr="again">Revoir</button><button type="button" class="wr__btn wr__btn--main" data-wr="close">Terminer</button></div>' });
    return list;
  }

  function count(el) {
    const to = +el.dataset.count, t0 = performance.now(), ms = 1600;
    const run = (now) => {
      const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      el.textContent = nf.format(Math.round(to * e));
      if (p < 1 && el.isConnected) requestAnimationFrame(run);
    };
    requestAnimationFrame(run);
  }

  // Une fois par an : ouvert en décembre et en janvier. Rend l'année racontée, ou 0 le reste du temps.
  V.wrappedYear = function () {
    const d = new Date();
    return d.getMonth() === 11 ? d.getFullYear() : d.getMonth() === 0 ? d.getFullYear() - 1 : 0;
  };

  function page(el) {
    el.classList.add('page--wr');
    el.innerHTML = '<div class="wr"><span class="spinner"></span></div>';
    const root = el.firstChild;
    if (!V.wrappedYear()) {
      root.innerHTML = '<div class="wr__slide is-on" data-tone="0"><p class="wr__kicker">Wrapped</p><h2 class="wr__title">Rendez-vous en décembre</h2><p class="wr__lead">Ton année se raconte une fois par an. Elle se construit au fil de tes lectures.</p>' +
        '<div class="wr__acts"><button type="button" class="wr__btn wr__btn--main" data-wr="close">Retour</button></div></div>';
      root.onclick = function (e) { if (e.target.closest('[data-wr="close"]')) leave(); };
      return;
    }
    // Page retirée (app.js) : le clavier et le défilement automatique s'arrêtent avec elle.
    let stop = null;
    el._destroy = function () { if (stop) stop(); };
    const year = new URLSearchParams(location.search).get('annee') || '';
    Promise.all([V.store.server('wrapped' + (year ? '?year=' + encodeURIComponent(year) : '')), V.api.loadGenres ? V.api.loadGenres().catch(function () {}) : null]).then(function (r) { if (root.isConnected) stop = start(root, r[0]); })
      .catch(function (e) { root.innerHTML = '<p class="wr__lead">' + esc(e.message) + '</p>'; });
  }

  function start(root, d) {
    if (d.empty) {
      root.innerHTML = '<div class="wr__slide is-on" data-tone="0"><p class="wr__kicker">Wrapped</p><h2 class="wr__title">Pas encore de récap</h2><p class="wr__lead">Il se construit au fil des lectures. Regarde quelques films ou épisodes, puis reviens ici.</p>' +
        '<div class="wr__acts"><button type="button" class="wr__btn wr__btn--main" data-wr="close">Retour</button></div></div>';
      root.onclick = function (e) { if (e.target.closest('[data-wr="close"]')) leave(); };
      return;
    }
    const list = slides(d);
    let at = 0, timer = 0, paused = false, t0 = 0, left = SLIDE_MS;
    root.innerHTML = '<div class="wr__bars-top">' + list.map(() => '<i><u></u></i>').join('') + '</div>' +
      '<button type="button" class="wr__x" data-wr="close" aria-label="Fermer"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
      '<div class="wr__stage"></div><button type="button" class="wr__tap wr__tap--l" data-wr="prev" aria-label="Précédent"></button><button type="button" class="wr__tap wr__tap--r" data-wr="next" aria-label="Suivant"></button>';
    const stage = root.querySelector('.wr__stage'), bars = root.querySelectorAll('.wr__bars-top u');

    function show(i) {
      clearTimeout(timer);
      at = Math.max(0, Math.min(list.length - 1, i));
      const s = list[at];
      root.dataset.tone = s.tone;
      stage.innerHTML = '<div class="wr__slide is-on">' + (s.art ? '<img class="wr__art" src="' + s.art + '" alt="">' : '') + s.html + '</div>';
      bars.forEach((b, n) => { b.style.transition = 'none'; b.style.width = n < at ? '100%' : '0'; });
      const c = stage.querySelector('[data-count]');
      if (c) count(c);
      left = SLIDE_MS; t0 = performance.now();
      if (!s.final) arm(); else bars[at].style.width = '100%';
    }
    function arm() {
      void bars[at].offsetWidth;
      bars[at].style.transition = 'width ' + left + 'ms linear';
      bars[at].style.width = '100%';
      timer = setTimeout(() => show(at + 1), left);
      t0 = performance.now();
    }
    function hold(on) {
      if (list[at].final) return;
      if (on && !paused) { paused = true; clearTimeout(timer); left -= performance.now() - t0; const w = getComputedStyle(bars[at]).width; bars[at].style.transition = 'none'; bars[at].style.width = w; }
      else if (!on && paused) { paused = false; arm(); }
    }
    root.addEventListener('pointerdown', (e) => { if (e.target.closest('.wr__tap')) hold(true); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((n) => root.addEventListener(n, () => hold(false)));
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-wr]');
      if (!b) return;
      const a = b.dataset.wr;
      if (a === 'next') show(at + 1); else if (a === 'prev') show(at - 1); else if (a === 'again') show(0); else if (a === 'close') leave();
    });
    const key = (e) => {
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); show(at + 1); } else if (e.key === 'ArrowLeft') show(at - 1); else if (e.key === 'Escape') leave();
    };
    const sight = () => hold(document.hidden);
    document.addEventListener('keydown', key);
    document.addEventListener('visibilitychange', sight);
    show(0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', sight);
    };
  }

  function leave() { if (history.length > 1) history.back(); else if (V.go) V.go('/accueil'); else location.href = '/accueil'; }

  V.wrapped = { page: page };
})();
