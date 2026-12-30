// Le lecteur de la télé : plein écran, zapping, programme. Seul le bouton retour est en verre, comme pour les films.
(function () {
  'use strict';

  const V = window.Bostream;
  const store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc;
  const hour = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const onAir = function (c) { const t = Date.now(); return c.programmes.filter(function (p) { return p.stop > t; }); };

  function mount(page, num) {
    const btn = function (act, icon, label, extra) { return '<button type="button" class="pl__btn ' + (extra || '') + '" data-live="' + act + '" aria-label="' + label + '" title="' + label + '">' + icon + '</button>'; };
    page.innerHTML =
      '<div class="pl live is-loading" tabindex="-1">' +
        '<video class="pl__video" playsinline></video>' +
        '<div class="pl__spin"><span class="spinner"></span><p></p></div>' +
        '<header class="pl__top"><button class="orb glass" type="button" data-live="leave" aria-label="Retour">' + I.back + '</button><div class="pl__names"><strong></strong><span></span></div></header>' +
        '<div class="live__zap" aria-hidden="true"></div>' +
        '<div class="pl__bottom">' +
          '<div class="live__now"><b></b><span></span><u><i></i></u><em></em></div>' +
          '<div class="pl__row">' +
            btn('toggle', I.pause, 'Pause', 'pl__main') + btn('prev', I.left, 'Chaîne précédente') + btn('next', I.right, 'Chaîne suivante') +
            '<div class="pl__vol">' + btn('mute', I.volume, 'Couper le son') + '<input type="range" min="0" max="1" step="0.02" aria-label="Volume"></div>' +
            '<span class="live__dot">Direct</span><span class="pl__space"></span>' +
            btn('list', I.playlist, 'Chaînes') + btn('pip', I.screen, 'Image dans l’image', 'pl__pip') + btn('full', I.full, 'Plein écran') +
          '</div>' +
        '</div>' +
        '<aside class="pl__panel" hidden></aside>' +
      '</div>';
    V.glass(page);
    const root = $('.pl', page), video = $('video', page), panel = $('.pl__panel', page), message = $('.pl__spin p', page), vol = $('.pl__vol input', page);
    let channels = [], chan = null, dead = false, idle = 0, timer = 0, retries = 0, retry = 0;

    const label = function (b, text) { b.setAttribute('aria-label', text); b.title = text; };

    const volume = localStorage.getItem('bostream:volume');
    video.volume = volume === null ? 1 : Math.max(0, Math.min(1, +volume || 0));
    vol.value = video.volume;
    vol.style.setProperty('--v', video.volume * 100 + '%');

    function info() {
      if (!chan) return;
      const next = onAir(chan), p = next[0];
      $('.pl__names strong', page).textContent = chan.num + ' · ' + chan.name;
      $('.pl__names span', page).textContent = p && p.kind ? p.kind : 'En direct';
      $('.live__now b', page).textContent = p ? p.title + (p.sub ? ' · ' + p.sub : '') : 'Programme indisponible';
      $('.live__now span', page).textContent = p ? hour.format(p.start) + ' – ' + hour.format(p.stop) : '';
      $('.live__now i', page).style.width = p ? Math.min(100, Math.max(0, (Date.now() - p.start) / (p.stop - p.start) * 100)) + '%' : '0';
      $('.live__now em', page).textContent = next[1] ? 'Ensuite à ' + hour.format(next[1].start) + ' : ' + next[1].title : '';
    }
    function paintList() {
      panel.innerHTML = '<header><h2>Chaînes</h2><button type="button" class="pl__btn" data-live="close" aria-label="Fermer">' + I.close + '</button></header>' +
        channels.map(function (c) {
          const p = onAir(c)[0];
          return '<button type="button" class="opt' + (c === chan ? ' is-on' : '') + '" data-num="' + c.num + '"' + (c.live ? '' : ' disabled') + '><i>' + c.num + '</i><span>' + esc(c.name) + (p ? '<small>' + esc(p.title) + '</small>' : '') + '</span></button>';
        }).join('');
    }
    function play() {
      clearTimeout(retry);
      root.classList.add('is-loading');
      message.textContent = '';
      video.src = '/api/tv/stream?c=' + chan.id + '&n=' + Date.now();
      video.play().catch(function () {});
    }
    function zap(c) {
      if (!c || dead) return;
      chan = c;
      retries = 0;
      history.replaceState(history.state, '', '/tv/' + c.num);
      document.title = c.name + ' · Télé · Bostream';
      const z = $('.live__zap', page);
      z.innerHTML = '<b>' + c.num + '</b>' + (c.logo ? '<img src="' + esc(c.logo) + '" alt="" referrerpolicy="no-referrer">' : '<span>' + esc(c.name) + '</span>');
      z.classList.remove('is-on');
      void z.offsetWidth;
      z.classList.add('is-on');
      info();
      if (!panel.hidden) paintList();
      play();
      wake();
    }
    function step(d) {
      const live = channels.filter(function (c) { return c.live; });
      const i = live.indexOf(chan);
      zap(live[(i + d + live.length) % live.length]);
    }
    function wake() {
      root.classList.remove('is-idle');
      clearTimeout(idle);
      idle = setTimeout(function () { if (!video.paused && panel.hidden) root.classList.add('is-idle'); }, 3200);
    }
    const acts = {
      // En reprenant après une pause, on revient au direct.
      toggle: function () { if (video.paused) play(); else video.pause(); },
      prev: function () { step(-1); }, next: function () { step(1); },
      mute: function () { video.muted = !video.muted; },
      list: function () { panel.hidden = !panel.hidden; if (!panel.hidden) { paintList(); const on = $('.is-on', panel); if (on) on.scrollIntoView({ block: 'center' }); } },
      close: function () { panel.hidden = true; },
      pip: function () { (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(function () { V.toast('Indisponible sur cette chaîne'); }); },
      full: function () {
        const no = function () { V.toast('Plein écran refusé par le navigateur'); };
        if (document.fullscreenElement) document.exitFullscreen();
        else if (root.requestFullscreen) root.requestFullscreen().catch(no);
        // Safari sur iPhone : seule la vidéo sait passer en plein écran.
        else { try { video.webkitEnterFullscreen(); } catch (e) { no(); } }
      },
      leave: function () { if (history.state && history.state.d) history.back(); else V.go('/tv'); }
    };

    root.addEventListener('click', function (e) {
      const b = e.target.closest('[data-live]');
      if (b) { acts[b.dataset.live](); wake(); return; }
      const n = e.target.closest('[data-num]');
      if (n) { panel.hidden = true; zap(channels.find(function (c) { return c.num === +n.dataset.num; })); return; }
      if (e.target !== video) return;
      if (!panel.hidden) { panel.hidden = true; return; }
      if (e.pointerType === 'touch') { if (root.classList.contains('is-idle')) wake(); else root.classList.add('is-idle'); }
    });
    video.addEventListener('dblclick', acts.full);
    vol.addEventListener('input', function () { video.muted = false; video.volume = +vol.value; });
    video.addEventListener('volumechange', function () {
      localStorage.setItem('bostream:volume', video.volume);
      const off = video.muted || !video.volume;
      $('[data-live="mute"]', page).innerHTML = off ? I.mute : I.volume;
      label($('[data-live="mute"]', page), off ? 'Rétablir le son' : 'Couper le son');
      vol.value = video.muted ? 0 : video.volume;
      vol.style.setProperty('--v', vol.value * 100 + '%');
    });
    const state = function () {
      const b = $('.pl__main', page);
      b.innerHTML = video.paused ? I.play : I.pause;
      label(b, video.paused ? 'Lecture' : 'Pause');
    };
    video.addEventListener('play', state);
    video.addEventListener('pause', function () { state(); wake(); });
    video.addEventListener('playing', function () { root.classList.remove('is-loading'); state(); wake(); });
    video.addEventListener('waiting', function () { root.classList.add('is-loading'); });
    // Un direct qui se coupe est relancé deux fois avant d'abandonner.
    const broken = function () {
      if (dead || !video.getAttribute('src')) return;
      if (retries++ < 2) { retry = setTimeout(play, 1500); return; }
      root.classList.add('is-loading');
      message.textContent = 'Cette chaîne ne répond pas en ce moment.';
    };
    video.addEventListener('error', broken);
    video.addEventListener('ended', broken);
    root.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') wake(); });

    function onKey(e) {
      if (page.hidden || e.ctrlKey || e.metaKey || e.altKey || !$('#modal').hidden) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') { e.stopImmediatePropagation(); if (!panel.hidden) panel.hidden = true; else acts.leave(); return; }
      if (k === ' ' && document.activeElement.tagName === 'BUTTON') return;
      const map = { ' ': acts.toggle, k: acts.toggle, f: acts.full, m: acts.mute, l: acts.list, arrowup: acts.next, arrowdown: acts.prev, pageup: acts.next, pagedown: acts.prev,
        arrowright: function () { video.volume = Math.min(1, video.volume + .05); }, arrowleft: function () { video.volume = Math.max(0, video.volume - .05); } };
      if (!map[k]) return;
      e.preventDefault();
      wake();
      map[k]();
    }
    document.addEventListener('keydown', onKey, true);

    page._destroy = function () {
      if (dead) return;
      dead = true;
      clearTimeout(idle); clearTimeout(retry); clearInterval(timer);
      video.pause();
      video.removeAttribute('src');
      video.load();
      document.removeEventListener('keydown', onKey, true);
      if (document.fullscreenElement) document.exitFullscreen();
    };

    store.server('tv').then(function (all) {
      if (dead) return;
      channels = all;
      const c = all.find(function (x) { return x.num === num && x.live; }) || all.find(function (x) { return x.live; });
      if (!c) { message.textContent = 'Aucune chaîne disponible.'; return; }
      zap(c);
      timer = setInterval(info, 20000);
    }).catch(function (e) { message.textContent = e.message; });
    root.focus({ preventScroll: true });
  }

  V.live = { mount: mount };
})();
