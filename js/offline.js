// La page /hors-ligne : la liste des téléchargements et leur lecture, réseau ou pas.
(function () {
  'use strict';

  const DL = window.BostreamDL, I = window.Bostream.icons;
  const TRASH = I.trash;
  const list = document.getElementById('off-list');
  const room = document.getElementById('off-space');
  const stage = document.getElementById('off-player');
  const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };

  if (!DL.ok) {
    list.innerHTML = '<div class="blank"><h2>Adresse sécurisée nécessaire</h2><p>Les téléchargements demandent une connexion HTTPS.</p>' +
      '<a class="btn btn--primary" href="' + esc(DL.publicUrl()) + '">Ouvrir l’adresse sécurisée</a></div>';
    document.querySelector('.off-hint').hidden = true;
    return;
  }

  // Sur un profil enfant, seuls les titres téléchargés depuis un profil enfant apparaissent.
  let viewer = null;
  try { viewer = JSON.parse(localStorage.getItem('bostream:hl-profil')); } catch (e) {}
  const mine = function (x) { return (!(viewer && viewer.kid) || x.kid) && DL.openTo(x, viewer && viewer.id); };

  const rows = new Map(); // id -> { el, item, url du visuel }
  const duration = function (s) {
    const m = Math.round((s || 0) / 60);
    return !m ? '' : m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min';
  };
  const episode = function (x) { return x.season ? 'S' + x.season + ' É' + x.episode + (x.epTitle ? ' · ' + x.epTitle : '') : ''; };

  function actions(x) {
    const busy = x.state === 'queued' || x.state === 'preparing' || x.state === 'downloading';
    const main = x.state === 'ready'
      ? '<button type="button" class="btn btn--primary" data-do="play">' + I.play + '<span>' + (x.watched ? 'Reprendre' : 'Lire') + '</span></button>'
      : busy
        ? '<button type="button" class="btn btn--glass" data-do="pause">' + I.pause + '<span>Pause</span></button>'
        : '<button type="button" class="btn btn--primary" data-do="resume">' + I.download + '<span>' + (x.state === 'error' ? 'Réessayer' : 'Reprendre') + '</span></button>';
    return main + '<button type="button" class="btn btn--glass off-del" data-do="remove" aria-label="' + (x.state === 'ready' ? 'Supprimer' : 'Annuler le téléchargement') + '">' +
      TRASH + '<span>' + (x.state === 'ready' ? 'Supprimer' : 'Annuler') + '</span></button>';
  }

  function paint(row, x) {
    const d = DL.describe(x);
    const watched = x.watched || 0;
    row.item = x;
    const sign = x.state + (watched ? 'w' : '');
    if (row.sign !== sign) { row.sign = sign; row.el.querySelector('.off-acts').innerHTML = actions(x); }
    row.el.querySelector('.off-state').textContent = x.state === 'ready' ? [x.qLabel, DL.size(x.size), duration(x.duration)].filter(Boolean).join(' · ') : d.text;
    row.el.classList.toggle('is-ko', x.state === 'error' || (x.state === 'paused' && x.why !== 'user'));
    const bar = row.el.querySelector('.off-bar');
    const pct = x.state === 'ready' ? watched : d.pct;
    bar.hidden = x.state === 'ready' && !watched;
    bar.firstChild.style.width = pct + '%';
    bar.setAttribute('aria-label', x.state === 'ready' ? 'Déjà vu' : 'Téléchargé');
    bar.setAttribute('aria-valuenow', Math.round(pct));
  }

  function create(x) {
    const el = document.createElement('article');
    el.className = 'off-item';
    el.dataset.id = x.id;
    const row = { el: el, item: x, src: x.poster ? URL.createObjectURL(x.poster) : '' };
    el.innerHTML = '<div class="off-art">' + (row.src ? '<img src="' + row.src + '" alt="">' : '<span>' + esc(x.title.charAt(0)) + '</span>') + '</div>' +
      '<div class="off-info"><h2>' + esc(x.title) + '</h2>' + (x.season ? '<p class="off-ep">' + esc(episode(x)) + '</p>' : '') +
      '<p class="off-state"></p><div class="off-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><div class="off-acts"></div></div>';
    return row;
  }

  let drawing = false, again = false;
  async function draw() {
    if (drawing) { again = true; return; }
    drawing = true;
    try {
      const items = (await DL.list()).filter(mine);
      for (const x of items) {
        const spot = await DL.spot(x.id);
        x.watched = spot && spot.d ? Math.min(100, spot.t / spot.d * 100) : 0;
      }
      const seen = new Set(items.map(function (x) { return x.id; }));
      rows.forEach(function (row, id) {
        if (seen.has(id)) return;
        if (row.src) URL.revokeObjectURL(row.src);
        row.el.remove();
        rows.delete(id);
      });
      const blank = list.querySelector('.blank');
      if (blank) blank.remove();
      items.forEach(function (x, i) {
        let row = rows.get(x.id);
        if (!row) { row = create(x); rows.set(x.id, row); }
        if (list.children[i] !== row.el) list.insertBefore(row.el, list.children[i] || null);
        paint(row, x);
      });
      if (!items.length) list.innerHTML = '<div class="blank"><h2>Rien pour le moment</h2><p>Ouvre un film ou une série et appuie sur « Télécharger » : il sera ici, prêt même sans réseau.</p><a class="btn btn--primary" href="/accueil">Parcourir le catalogue</a></div>';
      const s = await DL.space();
      const used = items.reduce(function (a, x) { return a + (x.done || 0); }, 0);
      room.textContent = (items.length ? items.length + (items.length > 1 ? ' titres · ' : ' titre · ') + DL.size(used) : '') +
        (s ? (items.length ? ' · ' : '') + DL.size(s.free) + ' disponibles pour le navigateur' : '') + (navigator.onLine ? '' : ' · hors ligne');
    } catch (e) {
      list.innerHTML = '<p class="empty">Le stockage du navigateur est inaccessible (navigation privée ?).</p>';
    } finally {
      drawing = false;
      if (again) { again = false; draw(); }
    }
  }

  let soon = 0;
  const redraw = function () { if (!soon) soon = setTimeout(function () { soon = 0; draw(); }, 120); };

  list.addEventListener('click', function (e) {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const id = b.closest('.off-item').dataset.id, what = b.dataset.do;
    if (what === 'play') { open(id); return; }
    // Suppression en deux temps, sans boîte de dialogue du navigateur.
    if (what === 'remove' && !b.classList.contains('is-sure')) {
      b.classList.add('is-sure');
      b.querySelector('span').textContent = 'Confirmer';
      setTimeout(function () {
        if (!b.isConnected) return;
        b.classList.remove('is-sure');
        b.querySelector('span').textContent = rows.get(id) && rows.get(id).item.state === 'ready' ? 'Supprimer' : 'Annuler';
      }, 3500);
      return;
    }
    DL[what](id).then(redraw);
  });

  /* ---------- Lecture ---------- */

  let playing = null;

  async function open(id) {
    if (playing) return;
    const item = await DL.get(id);
    if (!item || item.state !== 'ready') return;
    const now = playing = { id: id, url: '', video: null, timer: 0 };
    stage.innerHTML = '<div class="off-bartop"><button type="button" class="orb" data-close aria-label="Retour aux téléchargements">' + I.back + '</button>' +
      '<p><b>' + esc(item.title) + '</b><span>' + esc(episode(item)) + '</span></p></div>' +
      '<video controls playsinline preload="auto"></video><p class="off-fail" hidden></p>';
    stage.hidden = false;
    document.documentElement.classList.add('is-locked');
    history.pushState({ lecture: id }, '', '/hors-ligne#lecture');
    stage.querySelector('[data-close]').addEventListener('click', function () { history.back(); });

    const video = now.video = stage.querySelector('video');
    const fail = function () {
      const p = stage.querySelector('.off-fail');
      if (!p) return;
      p.textContent = 'Ce navigateur n’arrive pas à lire ce fichier. Supprime-le puis retélécharge-le dans une autre qualité (720p par exemple).';
      p.hidden = false;
    };
    video.addEventListener('error', fail);
    const [blob, spot] = await Promise.all([DL.file(id), DL.spot(id)]);
    if (playing !== now) return;
    now.url = URL.createObjectURL(blob);
    video.addEventListener('loadedmetadata', function () {
      if (spot && spot.t > 5 && spot.t < video.duration - 15) video.currentTime = spot.t;
      const p = video.play();
      if (p) p.catch(function () {});
    }, { once: true });
    video.addEventListener('timeupdate', function () { if (Date.now() - now.timer > 4000) keep(); });
    video.addEventListener('pause', keep);
    video.addEventListener('seeked', keep);
    video.src = now.url;
    if (navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: item.title, artist: episode(item) || 'Bostream' });
  }

  function keep() {
    const v = playing && playing.video;
    if (!v || !v.duration || v.readyState < 1) return;
    playing.timer = Date.now();
    // Presque fini : la prochaine lecture repart du début.
    const t = v.currentTime > v.duration - 15 ? 0 : v.currentTime;
    DL.setSpot(playing.id, { t: t, d: v.duration, at: Date.now() }).then(redraw).catch(function () {});
  }

  function close() {
    if (!playing) return;
    keep();
    const p = playing;
    playing = null;
    if (p.video) { p.video.pause(); p.video.removeAttribute('src'); p.video.load(); }
    if (p.url) URL.revokeObjectURL(p.url);
    stage.hidden = true;
    stage.innerHTML = '';
    document.documentElement.classList.remove('is-locked');
  }
  window.addEventListener('popstate', close);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && playing && !document.fullscreenElement) history.back(); });
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', function () { if (document.hidden) keep(); });
  window.addEventListener('online', redraw);
  window.addEventListener('offline', redraw);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/hors-ligne-sw.js', { scope: '/hors-ligne' }).catch(function () {});
  if (location.hash) history.replaceState(null, '', '/hors-ligne' + location.search);
  DL.on(redraw);
  draw().then(function () {
    const wanted = new URLSearchParams(location.search).get('lire');
    if (!wanted) return;
    history.replaceState(null, '', '/hors-ligne');
    if (rows.has(wanted)) open(wanted);
  });
  DL.start();
})();
