// Côté site : les boutons « Télécharger » des fiches et la feuille de choix de la qualité.
(function () {
  'use strict';

  const V = window.Bostream, DL = window.BostreamDL;
  const I = V.icons, ui = V.ui, esc = ui.esc, $ = ui.$, $$ = ui.$$;

  // Dans l’application Android, rien à télécharger ici : on retire aussi l’entrée du menu.
  if (window.BostreamNative) {
    const chip = document.querySelector('[data-act="offline-page"]');
    if (chip) chip.remove();
    return;
  }

  // La page hors ligne n’a pas accès aux profils : on lui dit qui regardait en dernier.
  V.store.on(function () {
    const p = V.store.active();
    if (p) try { localStorage.setItem('bostream:hl-profil', JSON.stringify({ kid: !!p.kid, id: p.id })); } catch (e) {}
  });

  const TRASH = I.trash;

  const infos = new Map(); // id -> ce qu’il faut pour télécharger ce titre
  let known = new Map();   // id -> fiche dans la base
  let open = null;         // feuille ouverte : { id, state }

  /* ---------- Boutons ---------- */

  function look(b) {
    const x = known.get(b.dataset.dl);
    const busy = x && (x.state === 'queued' || x.state === 'preparing' || x.state === 'downloading');
    const stuck = x && !busy && x.state !== 'ready';
    const d = x && DL.describe(x);
    const icon = !x ? I.download : x.state === 'ready' ? I.check : stuck ? I.alert : I.clock;
    const label = !x ? 'Télécharger' : x.state === 'ready' ? 'Téléchargé' : stuck ? 'En pause' : x.state === 'queued' ? 'En attente' : d.pct + ' %';
    const sign = icon + label;
    if (b._sign === sign) return;
    b._sign = sign;
    b.dataset.st = x ? x.state : '';
    b.innerHTML = icon + '<span>' + label + '</span>';
    b.classList.toggle('is-on', !!x && x.state === 'ready');
    const what = b.dataset.what || '';
    b.setAttribute('aria-label', label + (what ? ' : ' + what : ''));
    b.title = label;
  }
  function refresh() {
    if (!DL.ok) { $$('[data-dl]').forEach(look); return Promise.resolve(); }
    return DL.list().then(function (all) {
      const me = V.store.active() || {};
      const items = all.filter(function (x) { return DL.openTo(x, me.id); });
      known = new Map(items.map(function (x) { return [x.id, x]; }));
      $$('[data-dl]').forEach(look);
      if (open) follow();
    }).catch(function () { $$('[data-dl]').forEach(look); });
  }

  function button(info, cls, what) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.dl = info.id;
    b.dataset.what = what || '';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      sheet(infos.get(info.id));
    });
    look(b);
    return b;
  }

  const filesFor = function (entry, season, episode) {
    return entry.files.filter(function (f) { return entry.type === 'movie' || (f.season === season && f.episode === episode); });
  };
  function describe(it, slug, entry, season, episode) {
    const files = filesFor(entry, season, episode);
    if (!files.length) return null;
    const key = ui.keyOf(it);
    const code = season ? ':S' + season + 'E' + episode : '';
    return {
      id: key + code, key: key, slug: slug, type: it.type, title: it.title, poster: it.poster,
      season: season || null, episode: episode || null, epTitle: '', family: V.forKids(it),
      files: files, file: (V.library.pick(entry, season, episode) || files[0]).file
    };
  }

  // Appelé par la fiche quand on sait ce qui est prêt, puis à chaque saison affichée.
  function sync(page, it, slug, entry) {
    if (!entry) return;
    if (entry.type === 'movie') {
      const actions = $('.hero__actions', page);
      const info = describe(it, slug, entry);
      if (actions && info && !$('.dl-main', actions)) {
        infos.set(info.id, info);
        const b = button(info, 'btn btn--glass glass dl-main', it.title);
        // Un profil enfant n'a pas « Choisir sa qualité » : le bouton suit alors « Lire ».
        const after = $('[data-act="quality"]', actions) || $('.split', actions);
        if (after) after.after(b); else actions.append(b);
        V.glass(actions);
      }
    } else {
      $$('.ep', page).forEach(function (a) {
        const m = /S(\d+)E(\d+)$/.exec(a.getAttribute('href'));
        const li = a.parentNode;
        if (!m || li.querySelector('.dl-ep')) return;
        const info = describe(it, slug, entry, +m[1], +m[2]);
        if (!info) return;
        const name = $('.ep__text b', a);
        info.epTitle = name ? name.textContent.replace(/^\d+\.\s*/, '') : '';
        infos.set(info.id, info);
        li.classList.add('has-dl');
        li.append(button(info, 'dl-ep', 'épisode ' + info.episode));
      });
    }
    refresh();
  }

  /* ---------- La feuille ---------- */

  const episode = function (i) { return i.season ? 'Saison ' + i.season + ', épisode ' + i.episode + (i.epTitle ? ' · ' + i.epTitle : '') : ''; };
  const pageLink = '<a class="btn btn--glass" href="/hors-ligne" data-act="offline-page">Mes téléchargements</a>';

  function sheet(info) {
    if (!info) return;
    ui.openModal('Télécharger', '<div class="vdl" data-sheet="' + esc(info.id) + '">' +
      '<p class="vdl__title">' + esc(info.title) + (info.season ? '<span>' + esc(episode(info)) + '</span>' : '') + '</p><div class="vdl__body"></div></div>', 'panel--vdl');
    const body = $('#modal .vdl__body');
    if (!DL.ok) {
      body.innerHTML = '<p class="vdl__note">Le téléchargement dans le navigateur demande une connexion sécurisée (HTTPS).</p>' +
        '<div class="vdl__acts"><a class="btn btn--primary" href="' + esc(DL.publicUrl()) + '">Ouvrir l’adresse sécurisée</a></div>';
      return;
    }
    open = { id: info.id, info: info, body: body, state: '' };
    DL.get(info.id).then(function (x) {
      if (!alive()) return;
      if (x && DL.openTo(x, (V.store.active() || {}).id)) { known.set(x.id, x); follow(); } else choose();
    }).catch(function () {
      body.innerHTML = '<p class="vdl__note">Le stockage du navigateur est inaccessible (navigation privée ?).</p>';
    });
  }
  const alive = function () {
    if (open && open.body.isConnected) return true;
    open = null;
    return false;
  };

  // Le choix de la qualité (et de la version, s’il y en a plusieurs).
  function choose() {
    const info = open.info, body = open.body;
    open.state = 'choose';
    const versions = info.files.length > 1 ? '<label class="vdl__version">Version<select>' + info.files.map(function (f) {
      const tags = [f.res].concat(f.lang || [], f.codec || []).filter(Boolean).join(' · ') || f.name;
      return '<option value="' + esc(f.file) + '"' + (f.file === info.file ? ' selected' : '') + '>' + esc(tags) + '</option>';
    }).join('') + '</select></label>' : '';
    body.innerHTML = versions + '<div class="vdl__opts"><span class="spinner"></span></div>';
    const select = body.querySelector('select');
    if (select) select.addEventListener('change', function () { info.file = select.value; choose(); });
    const file = info.file;
    Promise.all([DL.api('options?f=' + encodeURIComponent(file)), DL.space()]).then(function (r) {
      if (!alive() || open.state !== 'choose' || info.file !== file) return;
      options(r[0], r[1]);
    }).catch(function (e) {
      if (!alive() || open.state !== 'choose') return;
      $('.vdl__opts', body).innerHTML = '<p class="vdl__note">' + esc(e.message) + '</p>';
    });
  }

  const MIME = { h264: 'video/mp4; codecs="avc1.640028"', hevc: 'video/mp4; codecs="hvc1.1.6.L120.90"', av1: 'video/mp4; codecs="av01.0.08M.10"', vp9: 'video/mp4; codecs="vp09.00.40.08"' };
  function playable(codec) {
    let c = String(codec || '').toLowerCase();
    if (/264|avc/.test(c)) c = 'h264'; else if (/265|hevc|hvc/.test(c)) c = 'hevc'; else if (/av0?1/.test(c)) c = 'av1'; else if (/vp0?9/.test(c)) c = 'vp9';
    return !!MIME[c] && !!document.createElement('video').canPlayType(MIME[c]);
  }

  function options(data, space) {
    const info = open.info, box = $('.vdl__opts', open.body);
    const list = (data.options || []).filter(function (o) { return o.q !== 'orig' || playable(data.source && data.source.codec); });
    const fits = function (o) { return !space || !o.size || o.size < space.free; };
    const pref = String(((V.store.active() || {}).prefs || {}).quality || '').replace('p', '');
    const chosen = list.filter(function (o) { return o.q === pref && fits(o); })[0] ||
      list.filter(function (o) { return o.q === '720' && fits(o); })[0] || list.filter(fits)[0];
    if (!list.length) { box.innerHTML = '<p class="vdl__note">Aucune qualité ne peut être préparée pour ce fichier.</p>'; return; }
    box.innerHTML = '<fieldset><legend>Qualité</legend>' + list.map(function (o) {
      return '<label class="vdl__opt' + (fits(o) ? '' : ' is-big') + '"><input type="radio" name="dlq" value="' + esc(o.q) + '"' + (o === chosen ? ' checked' : '') + (fits(o) ? '' : ' disabled') + '>' +
        '<span><b>' + esc(o.label) + '</b><small>' + esc(fits(o) ? o.detail || '' : 'Trop gros pour la place disponible') + '</small></span>' +
        '<i>' + (o.size ? '≈ ' + DL.size(o.size) : '') + '</i></label>';
    }).join('') + '</fieldset>' +
      (space ? '<p class="vdl__free">' + DL.size(space.free) + ' disponibles pour le navigateur sur cet appareil</p>' : '') +
      '<div class="vdl__acts"><button type="button" class="btn btn--primary" data-go' + (chosen ? '' : ' disabled') + '>' + I.download + '<span>Télécharger</span></button>' + pageLink + '</div>';
    const go = box.querySelector('[data-go]');
    go.addEventListener('click', function () {
      const q = box.querySelector('input[name="dlq"]:checked');
      if (!q) return;
      const o = list.filter(function (x) { return x.q === q.value; })[0];
      go.disabled = true;
      poster(info.poster).then(function (blob) {
        const me = V.store.active() || {};
        return DL.add({
          id: info.id, key: info.key, slug: info.slug, type: info.type, title: info.title, season: info.season, episode: info.episode, epTitle: info.epTitle,
          file: info.file, q: o.q, qLabel: o.label, duration: data.duration || 0, estimate: o.size || 0, poster: blob, kid: !!me.kid || info.family,
          // Pris depuis un profil à code : il ne se montre que si ce profil est le dernier utilisé sur l'appareil.
          owner: me.id || '', lock: !!me.locked
        });
      }).then(refresh).catch(function (e) {
        go.disabled = false;
        V.toast(e.name === 'QuotaExceededError' ? 'Plus assez de place sur cet appareil' : e.name === 'ConstraintError' || e.name === 'AbortError' ? 'Ce titre est déjà dans tes téléchargements' : 'Le téléchargement n’a pas pu démarrer');
        refresh();
      });
    });
  }

  // L’affiche est gardée avec le film ; si elle ne vient pas, on s’en passe.
  function poster(path) {
    if (!path) return Promise.resolve(null);
    const grab = function (url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(); return r.blob(); }); };
    const give = new Promise(function (resolve) { setTimeout(resolve, 6000, null); });
    const get = grab(V.api.img(path, 'w342')).catch(function () { return grab('https://image.tmdb.org/t/p/w342' + path); }).catch(function () { return null; });
    return Promise.race([get, give]);
  }

  // La feuille suit le téléchargement : préparation, puis réception.
  function follow() {
    if (!alive()) return;
    const x = known.get(open.id);
    if (!x) { if (open.state && open.state !== 'choose') choose(); return; }
    const body = open.body, d = DL.describe(x);
    const busy = x.state === 'queued' || x.state === 'preparing' || x.state === 'downloading';
    const state = x.state === 'ready' ? 'ready' : busy ? 'busy' : 'stuck';
    if (open.state !== state) {
      open.state = state;
      body.innerHTML = '<p class="vdl__state" role="status"></p>' +
        (state === 'ready' ? '' : '<div class="vdl__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div>') +
        (state === 'busy' ? '<p class="vdl__note">Tu peux fermer cette fenêtre et continuer à naviguer. Garde Bostream ouvert jusqu’à la fin ; sinon, ça reprendra à la prochaine visite.</p>' : '') +
        '<div class="vdl__acts">' +
          (state === 'ready' ? '<a class="btn btn--primary" href="/hors-ligne?lire=' + encodeURIComponent(x.id) + '" data-act="offline-page">' + I.play + '<span>Regarder</span></a>' : '') +
          (state === 'busy' ? '<button type="button" class="btn btn--glass" data-do="pause">' + I.pause + '<span>Pause</span></button>' : '') +
          (state === 'stuck' ? '<button type="button" class="btn btn--primary" data-do="resume">' + I.download + '<span>' + (x.state === 'error' ? 'Réessayer' : 'Reprendre') + '</span></button>' : '') +
          '<button type="button" class="btn btn--glass" data-do="remove">' + TRASH + '<span>' + (state === 'ready' ? 'Supprimer' : 'Annuler') + '</span></button>' +
          pageLink + '</div>';
      $$('[data-do]', body).forEach(function (b) {
        b.addEventListener('click', function () {
          const id = open && open.id, what = b.dataset.do;
          if (!id) return;
          DL[what](id).then(function () {
            if (what === 'remove') known.delete(id);
            return refresh();
          });
        });
      });
    }
    $('.vdl__state', body).textContent = (state === 'ready' ? (x.qLabel ? x.qLabel + ' · ' : '') + DL.size(x.size) + ' · ' : '') + d.text;
    const bar = $('.vdl__bar', body);
    if (bar) { bar.firstChild.style.width = d.pct + '%'; bar.setAttribute('aria-valuenow', d.pct); }
  }

  let soon = 0;
  DL.on(function () { if (!soon) soon = setTimeout(function () { soon = 0; refresh(); }, 150); });
  V.dl = { sync: sync };

  // Reprend ce qui a été interrompu, une fois le profil choisi.
  let started = false;
  V.store.on(function () { if (!started && V.store.active()) { started = true; DL.start(); } });
})();
