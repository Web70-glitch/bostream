// Administration (/admin) et page des téléchargements (/telechargements).
(function () {
  'use strict';

  const V = window.Bostream;
  const store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h;

  const when = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  const size = function (n) { return V.size(n); };
  const speed = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' Mo/s' : Math.round(n / 1e3) + ' ko/s'; };
  const duration = function (s) { const d = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + ' j ' : '') + (hh ? hh + ' h ' : '') + m + ' min'; };

  function torrentRows(list, admin) {
    if (!list.length) return admin ? '<p class="empty">Aucun téléchargement pour le moment.</p>'
      : '<div class="dl__none">' + I.download + '<h2>Rien en route</h2><p>Sur la fiche d’un film ou d’une série, « Choisir sa qualité » lance son arrivée. Tu la suis ici.</p><a class="btn btn--primary" href="/films">Parcourir les films</a></div>';
    return '<ul class="dl">' + list.map(function (t) {
      const pct = t.size ? Math.min(100, t.done / t.size * 100) : 0;
      return '<li class="dl__item" data-hash="' + t.hash + '"><div class="dl__text"><b>' + esc((t.info && t.info.title) || t.name) +
          (t.info && t.info.season && t.info.type !== 'movie' ? ' · saison ' + t.info.season + (t.info.episode && t.info.scope === 'episode' ? ', épisode ' + t.info.episode : '') : '') + '</b>' +
          '<i>' + esc(t.name) + '</i>' +
          '<span class="dl__bar"><u style="width:' + pct + '%"></u></span>' +
          '<span class="dl__meta"><em data-state="' + t.state + '">' + t.state + '</em><span>' + Math.floor(pct) + ' % de ' + size(t.size) + '</span>' +
            (t.down ? '<span>↓ ' + speed(t.down) + '</span>' : '') + (t.up ? '<span>↑ ' + speed(t.up) + '</span>' : '') +
            (t.info ? '<span>' + esc(t.info.by || '') + ' · ' + when.format(t.info.at) + '</span>' : '') + '</span></div>' +
        (admin && t.bostream ? '<div class="dl__acts"><button type="button" class="pill" data-torrent="' + (t.state === 'en pause' || t.state === 'arrêté' ? 'start' : 'pause') + '">' + (t.state === 'en pause' || t.state === 'arrêté' ? 'Reprendre' : 'Pause') + '</button>' +
          '<button type="button" class="pill pill--danger" data-torrent="remove">Retirer</button></div>' : '') +
      '</li>';
    }).join('') + '</ul>';
  }

  // Rafraîchit tant que la page est à l'écran.
  function every(page, ms, fn) {
    let t = 0;
    const tick = function () {
      clearTimeout(t);
      if (!page.isConnected) return;
      const p = page.hidden || document.hidden ? Promise.resolve() : Promise.resolve(fn());
      p.catch(function () {}).then(function () { t = setTimeout(tick, ms); });
    };
    tick();
    return tick;
  }

  /* ---------- Tableau de bord : chiffres et graphiques ---------- */

  const DOWN = '#3987e5', UP = '#d95926';
  const clockOf = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const dayOf = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'numeric' });
  const W = 600, H = 180;

  function lines(points) {
    if (points.length < 2) return '<p class="empty">La courbe se dessine : un relevé par minute.</p>';
    const max = Math.max.apply(null, points.map(function (p) { return Math.max(p.down, p.up); }).concat([1e6]));
    const t0 = points[0].at, t1 = points[points.length - 1].at;
    const path = function (k) {
      return points.map(function (p, i) { return (i && p.at - points[i - 1].at < 180000 ? 'L' : 'M') + ((p.at - t0) / (t1 - t0) * W).toFixed(1) + ' ' + (H - 18 - p[k] / max * (H - 34)).toFixed(1); }).join('');
    };
    return '<div class="legend"><span><i style="background:' + DOWN + '"></i>Réception</span><span><i style="background:' + UP + '"></i>Envoi</span></div>' +
      '<div class="plot"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Débits sur les dernières 24 heures">' +
        [0, .5, 1].map(function (f) { const y = H - 18 - f * (H - 34); return '<line class="grid-line" x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '"/>'; }).join('') +
        '<path class="line" stroke="' + DOWN + '" d="' + path('down') + '"/><path class="line" stroke="' + UP + '" d="' + path('up') + '"/><line class="cross" y1="0" y2="' + (H - 18) + '" x1="-9" x2="-9"/></svg>' +
      '<div class="plot__tip" hidden></div></div>' +
      '<p class="adm__note">De ' + clockOf.format(t0) + ' à ' + clockOf.format(t1) + ' · sommet ' + speed(max) + '</p>';
  }

  function board(d) {
    const tile = function (label, value) { return '<div class="stat"><span>' + label + '</span><b>' + value + '</b></div>'; };
    const order = ['2160p', '1080p', '720p', 'SD', 'Autre'];
    const top = Math.max.apply(null, order.map(function (k) { return d.res[k] || 0; }).concat([1]));
    const most = Math.max.apply(null, d.days.map(function (x) { return x.n; }).concat([1]));
    const cat = d.catalog;
    return '<div class="stats">' + tile('Films', d.films) + tile('Séries', d.series) + tile('Épisodes présents', d.episodes) + tile('Fichiers vidéo', d.files) +
        tile('Téléchargements en cours', d.downloading) + tile('Envois en cours', d.uploading) + tile('En partage', d.seeding) + tile('Débit ↓ / ↑', '<small>' + speed(d.down) + ' / ' + speed(d.up) + '</small>') + '</div>' +
      (cat.scanning ? '<p class="adm__note">Lecture des autres comptes en cours : ' + cat.accounts + ' sur ' + cat.total + '. Les chiffres montent encore.</p>' : '') +
      '<div class="charts">' +
        '<div class="adm__card is-wide"><h3>Débits de la seedbox (24 h)</h3>' + lines(d.rates) + '</div>' +
        '<div class="adm__card"><h3>Fichiers par résolution</h3><div class="bars">' + order.filter(function (k) { return d.res[k]; }).map(function (k) {
          return '<div><span>' + (k === '2160p' ? '4K' : k) + '</span><u style="width:' + (d.res[k] / top * 100) + '%"></u><em>' + d.res[k] + '</em></div>';
        }).join('') + '</div></div>' +
        '<div class="adm__card"><h3>Téléchargements lancés (14 jours)</h3><div class="cols">' + d.days.map(function (x, i) {
          return '<div title="' + dayOf.format(x.at) + ' : ' + x.n + '">' + (x.n ? '<b>' + x.n + '</b>' : '') + '<u style="height:' + (x.n / most * 100) + '%"></u>' + (i % 2 ? '&nbsp;' : dayOf.format(x.at)) + '</div>';
        }).join('') + '</div></div>' +
      '</div>';
  }

  // Au survol de la courbe : l'heure et les deux débits.
  function hover(box, d) {
    const plot = $('.plot', box);
    if (!plot) return;
    const tip = $('.plot__tip', plot), cross = $('.cross', plot), pts = d.rates;
    const t0 = pts[0].at, t1 = pts[pts.length - 1].at;
    plot.addEventListener('pointermove', function (e) {
      const r = plot.getBoundingClientRect(), t = t0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (t1 - t0);
      let best = pts[0];
      pts.forEach(function (p) { if (Math.abs(p.at - t) < Math.abs(best.at - t)) best = p; });
      const x = (best.at - t0) / (t1 - t0);
      cross.setAttribute('x1', x * W); cross.setAttribute('x2', x * W);
      tip.hidden = false;
      tip.style.left = Math.max(15, Math.min(85, x * 100)) + '%';
      tip.textContent = clockOf.format(best.at) + ' · ↓ ' + speed(best.down) + ' · ↑ ' + speed(best.up);
    });
    plot.addEventListener('pointerleave', function () { tip.hidden = true; cross.setAttribute('x1', -9); cross.setAttribute('x2', -9); });
  }

  function downloads(page) {
    page.classList.add('page--pad');
    page.append(h('<header class="page__head"><h1 class="page__title">Téléchargements</h1><p class="page__sub">Ce que Bostream a envoyé sur la seedbox</p></header>'));
    const box = h('<div class="adm__wide"><span class="spinner"></span></div>');
    page.append(box);
    every(page, 3000, function () {
      return store.server('downloads').then(function (list) {
        box.innerHTML = torrentRows(list.filter(function (t) { return t.bostream; }), false);
      }).catch(function (e) { box.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
    });
  }

  // Rangé par ce qu'on veut faire, pas par ordre d'arrivée.
  const GROUPS = [
    ['', [['status', 'Aperçu', 'gauge'], ['app', 'Application', 'phone']]],
    ['Contenu', [['requests', 'Demandes', 'plus'], ['library', 'Bibliothèque', 'folder'], ['torrents', 'Téléchargements', 'download'], ['tv', 'Télé', 'screen']]],
    ['Personnes', [['accounts', 'Comptes', 'users'], ['profiles', 'Profils', 'user']]],
    ['Connexions', [['connection', 'Connexion seedbox', 'link'], ['sources', 'Sous-titres', 'subs'], ['indexers', 'Trackers', 'globe']]],
    ['Serveur', [['settings', 'Réglages', 'gears'], ['security', 'Sécurité', 'password'], ['journal', 'Journal', 'list'], ['backup', 'Sauvegarde', 'upload']]]
  ];

  /* ---------- L’application Android ---------- */

  const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

  function appCard(a) {
    return '<article class="app app--new"><div class="app__head"><span class="app__ico">' + I.phone + '</span><div><h3>Bostream</h3><p>Application native pour Android 8 et plus, téléphones 64 bits</p></div></div>' +
      (a ? '<p class="app__ver"><b>' + esc(a.name || '?') + '</b><span>numéro ' + a.code + '</span></p>' +
          '<p class="app__meta">' + size(a.size) + ' · publiée le ' + day.format(new Date(a.date)) + '</p>' +
          (a.notes ? '<p class="app__notes">' + esc(a.notes) + '</p>' : '') +
          (window.BostreamNative ? '<p class="app__meta">Cette application ne sait pas télécharger un fichier : ouvre le lien ci-dessous dans le navigateur du téléphone.</p>'
            : '<a class="btn btn--primary" href="/bostream.apk" download data-act="apk">' + I.download + '<span>Télécharger</span></a>')
        : '<p class="app__ver"><b class="is-none">Pas encore publiée</b></p><p class="app__meta">' + (window.BostreamNative ? 'Publie-la d’abord depuis un navigateur.' : 'Envoie son fichier ci-dessous pour pouvoir l’installer.') + '</p>') +
    '</article>';
  }

  function appsView(x) {
    const link = location.origin + '/bostream.apk', p = x.previous;
    return '<div class="apps">' + appCard(x.current) + '</div>' +
      (x.current ? '<div class="adm__card"><h3>Installer sur un téléphone</h3><ol class="app__steps">' +
        '<li><b>Ouvre ce lien sur le téléphone</b><span class="app__link"><code>' + esc(link) + '</code><button type="button" class="pill" data-do="apklink" data-link="' + esc(link) + '">Copier</button></span><span>Connecte-toi si le site le demande, puis rouvre le lien.</span></li>' +
        '<li><b>Autorise l’installation</b><span>Ouvre le fichier téléchargé. Android demande la permission : « Paramètres », puis « Autoriser depuis cette source », et reviens en arrière.</span></li>' +
        '<li><b>Installe, puis connecte-toi</b><span>Si Play Protect dit ne pas connaître l’application, choisis « Installer quand même ».</span></li>' +
      '</ol></div>' : '') +
      // Dans l’ancienne application, la page ne peut pas ouvrir le choix d’un fichier.
      (window.BostreamNative ? '<div class="adm__card"><h3>Publier une version</h3><p>Ça se fait depuis un navigateur, sur ordinateur de préférence.</p></div>' : '<form class="adm__card app__send" data-form="apk"><h3>Publier une version</h3><p>Le fichier « release » signé, avec un numéro de version plus grand que les précédents. Les téléphones proposeront la mise à jour tout seuls.</p>' +
        '<label class="app__drop">' + I.upload + '<b>Choisir le fichier .apk</b><span>ou le déposer ici · 200 Mo maximum</span><input type="file" name="apk" accept=".apk,application/vnd.android.package-archive" data-do="apkfile"></label>' +
        '<label class="app__label">Ce qui change (facultatif)<textarea name="notes" rows="2" maxlength="400" placeholder="Par exemple : la lecture démarre plus vite"></textarea></label>' +
        '<div class="app__progress" hidden><div class="meter"><u></u></div><span role="status"></span></div>' +
        '<p class="app__error" role="alert" hidden></p>' +
        '<button class="btn btn--primary" type="submit" disabled>' + I.upload + '<span>Publier</span></button></form>') +
      (p ? '<div class="adm__card app__prev"><div><h3>Version précédente gardée</h3><p>' + esc(p.name || '?') + ' (numéro ' + p.code + ') · ' + size(p.size) + ' · ' + day.format(new Date(p.date)) + '</p>' +
        '<p>Les téléphones déjà mis à jour ne reviennent pas en arrière : elle ne servira qu’aux nouvelles installations. Pour corriger les autres, publie une version avec un numéro plus grand.</p></div>' +
        '<button type="button" class="pill" data-do="apkback">Revenir à la précédente</button></div>' : '');
  }

  // Presse-papiers : la page ouverte en http sur le réseau de la maison n'a pas navigator.clipboard.
  function copy(text) {
    const old = function () {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.append(t);
      t.select();
      const ok = document.execCommand('copy');
      t.remove();
      V.toast(ok ? 'Lien copié' : text);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { V.toast('Lien copié'); }, old); else old();
  }

  function admin(page) {
    page.classList.add('page--pad', 'page--admin');
    let tab = 'status', run = 0, sending = null;

    function login(message) {
      page.innerHTML = '<form class="adm__login">' + I.lock + '<h1>Administration</h1><label>Mot de passe<input type="password" name="password" required autocomplete="current-password"></label>' +
        '<p class="gate__error" role="alert">' + esc(message || '') + '</p><button class="btn btn--primary" type="submit">Entrer</button><a href="/accueil">Retour au site</a></form>';
      $('input', page).focus();
      $('form', page).addEventListener('submit', function (e) {
        e.preventDefault();
        store.server('admin/login', 'POST', { password: e.target.password.value })
          .then(function () { return store.refresh(); }).then(shell)
          .catch(function (x) { $('.gate__error', page).textContent = x.message; });
      });
    }

    function shell() {
      page.innerHTML = '<div class="adm"><nav class="adm__nav" aria-label="Administration"><h1>Administration</h1>' +
        GROUPS.map(function (g) {
          return (g[0] ? '<h2 class="adm__group">' + g[0] + '</h2>' : '') + g[1].map(function (t) { return '<button type="button" data-tab="' + t[0] + '">' + I[t[2]] + '<span>' + t[1] + '</span></button>'; }).join('');
        }).join('') +
        '<button type="button" data-tab="logout">' + I.logout + '<span>Se déconnecter</span></button></nav><section class="adm__body"></section></div>';
      show(tab);
    }

    const body = function () { return $('.adm__body', page); };
    const card = function (title, inner) { return '<div class="adm__card">' + (title ? '<h3>' + title + '</h3>' : '') + inner + '</div>'; };
    const fail = function (e) {
      if (e.status === 401) { login(); return; }
      const on = $('[data-tab="' + tab + '"] span', page);
      body().innerHTML = (on ? '<h2>' + esc(on.textContent) + '</h2>' : '') + '<p class="empty">' + esc(e.message) + '</p>';
    };
    const put = function (title, inner) { body().innerHTML = '<h2>' + title + '</h2>' + inner; };

    // L'envoi d'un APK : le fichier tel quel, avec sa progression (fetch ne sait pas la donner).
    function publish(form) {
      const file = form.elements.apk.files[0];
      if (!file || sending) return;
      const bar = $('.app__progress', form), error = $('.app__error', form), button = $('button[type="submit"]', form);
      const oops = function (message) { sending = null; bar.hidden = true; button.disabled = false; error.hidden = false; error.textContent = message; };
      error.hidden = true;
      if (!/\.apk$/i.test(file.name)) { oops('Ce n’est pas un fichier .apk'); return; }
      button.disabled = true;
      bar.hidden = false;
      $('u', bar).style.width = '0';
      const x = sending = new XMLHttpRequest();
      x.open('POST', '/api/admin/apps/upload?' + new URLSearchParams({ notes: form.elements.notes.value }));
      x.setRequestHeader('Content-Type', 'application/vnd.android.package-archive');
      x.upload.onprogress = function (e) {
        if (!e.lengthComputable) return;
        const pct = e.loaded / e.total * 100;
        $('u', bar).style.width = pct + '%';
        $('span', bar).textContent = pct < 100 ? 'Envoi… ' + Math.floor(pct) + ' %' : 'Vérification…';
      };
      x.onload = function () {
        let d = {};
        try { d = JSON.parse(x.responseText); } catch (e) { /* réponse illisible */ }
        if (x.status !== 200) { oops(d.error || 'Le serveur a refusé le fichier'); return; }
        sending = null;
        V.toast('Version ' + d.rust.name + ' publiée');
        if (tab === 'app' && form.isConnected) put('Application', appsView(d));
      };
      x.onerror = function () { oops('Envoi interrompu : réessaie.'); };
      x.send(file);
    }

    const views = {
      app: function (mine) {
        return store.server('admin/apps').then(function (x) { if (mine === run) put('Application', appsView(x)); });
      },
      status: function (mine) {
        put('Aperçu', '<div class="todo"></div><div class="board"><span class="spinner"></span></div><div class="services"></div><div class="space"></div>');
        store.server('library').then(function (items) {
          if (mine !== run || !$('.space', page)) return;
          const rows = items.map(function (x) { return { t: x.title, n: x.files.length, s: x.files.reduce(function (a, f) { return a + (f.size || 0); }, 0) }; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 8);
          if (!rows.length) return;
          const top = rows[0].s || 1;
          $('.space', page).innerHTML = card('Ce qui prend le plus de place', '<div class="bars bars--wide">' + rows.map(function (r) {
            return '<div><span title="' + esc(r.t) + '">' + esc(r.t) + '</span><u style="width:' + (r.s / top * 100) + '%"></u><em>' + size(r.s) + '</em></div>';
          }).join('') + '</div>');
        }).catch(function () {});
        every(page, 20000, function () {
          if (mine !== run) return null;
          return store.server('admin/board').then(function (d) {
            const box = $('.board', page);
            if (mine !== run || !box) return;
            const first = !box.dataset.drawn;
            box.dataset.drawn = '1';
            const empty = !d.files && !d.downloading && !d.seeding && !d.films && !d.series;
            box.innerHTML = empty ? '<p class="adm__note">La bibliothèque est vide pour le moment : les chiffres et les courbes apparaîtront dès que des fichiers arrivent.</p>' : board(d);
            if (empty) return;
            if (!first) box.classList.add('is-still');
            hover(box, d);
          }).catch(fail);
        });
        return store.server('admin/status').then(function (d) {
          if (mine !== run) return;
          const used = d.disk ? d.disk.total - d.disk.free : 0;
          const todo = d.services.filter(function (s) { return s.ok !== true; });
          const head = $('.todo', page);
          if (head) head.innerHTML = todo.length
            ? '<div class="todo__box"><h3>À régler</h3><ul>' + todo.map(function (s) {
              return '<li class="' + (s.ok === false ? 'is-ko' : '') + '">' + (s.ok === false ? I.alert : I.plus) + '<div><b>' + esc(s.name) + '</b><span>' + esc(s.detail) + '</span></div><button type="button" class="pill" data-tab="' + (s.fix || 'sources') + '">' + (s.ok === false ? 'Vérifier' : 'Brancher') + '</button></li>';
            }).join('') + '</ul></div>'
            : '<div class="todo__box todo__box--ok">' + I.checkc + '<div><b>Tout est branché et répond.</b><span>Rien à régler pour le moment.</span></div></div>';
          $('.services', page).innerHTML =
            '<div class="adm__grid">' + d.services.filter(function (s) { return s.ok !== null; }).map(function (s) {
              return '<div class="svc' + (s.ok === false ? ' is-ko' : s.ok === null ? ' is-off' : '') + '">' + (s.ok === false ? I.alert : s.ok ? I.checkc : I.plus) + '<b>' + s.name + '</b><span>' + esc(s.detail) + '</span>' + (s.ok === null ? '' : '<i>' + s.ms + ' ms</i>') + '</div>';
            }).join('') + '</div>' +
            (d.disk ? card('Disque de la seedbox', '<div class="meter"><u style="width:' + (used / d.disk.total * 100) + '%"></u></div><p>' + size(used) + ' utilisés, <b>' + size(d.disk.free) + ' libres</b> sur ' + size(d.disk.total) + '</p>') : '') +
            card('Serveur Bostream', '<dl><dt>Machine</dt><dd>' + esc(d.server.host) + '</dd><dt>Node</dt><dd>' + d.server.node + '</dd><dt>Allumé depuis</dt><dd>' + duration(d.server.uptime) + '</dd><dt>Mémoire</dt><dd>' + size(d.server.memory) + '</dd><dt>Cœurs</dt><dd>' + d.server.cpus + '</dd></dl>');
        });
      },
      tv: function (mine) {
        return store.server('admin/tv').then(function (x) {
          if (mine !== run) return;
          put('Télé', '<p class="adm__note">Les 24 chaînes de la TNT. Les flux viennent d’une liste M3U' + (x.hasFile ? ' (actuellement : ta liste collée ici)' : '') + ', le programme de l’adresse BOSTREAM_EPG_URL.</p>' +
            '<form class="adm__form" data-form="tv"><label>Adresse de la liste (vide : la liste publique par défaut)<input name="playlist" value="' + esc(x.playlist) + '" placeholder="' + esc(x.fallback) + '"></label>' +
            '<button class="btn btn--primary" type="submit">Enregistrer</button></form>' +
            '<div class="adm__card"><h3>Ou un fichier M3U à toi</h3><input type="file" accept=".m3u,.m3u8" data-do="m3u">' + (x.hasFile ? ' <button type="button" class="pill" data-do="nom3u">Revenir à l’adresse</button>' : '') + '</div>');
        });
      },
      profiles: function (mine) {
        return store.server('profiles').then(function (list) {
          if (mine !== run) return;
          put('Profils', list.length ? '<ul class="adm__list">' + list.map(function (p) {
            return '<li data-id="' + p.id + '">' + V.avatar(p) + '<form class="adm__row"><input name="name" maxlength="18" value="' + esc(p.name) + '" aria-label="Nom">' +
              '<label class="switch"><input type="checkbox" name="kid"' + (p.kid ? ' checked' : '') + '><i></i>Enfant</label>' +
              '<input name="pin" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="' + (p.locked ? 'Nouveau code' : 'Code (4 chiffres)') + '" aria-label="Code">' +
              '<button class="pill" type="submit">Enregistrer</button>' + (p.locked ? '<button class="pill" type="button" data-do="unpin">Retirer le code</button>' : '') +
              '<button class="pill pill--danger" type="button" data-do="delprofile">Supprimer</button></form></li>';
          }).join('') + '</ul>' : '<p class="empty">Aucun profil.</p>');
        });
      },
      indexers: function (mine) {
        put('Trackers', '<span class="spinner"></span>');
        return store.server('indexers').then(function (list) {
          if (mine !== run) return;
          put('Trackers', '<p class="adm__note">Les trackers viennent de ton Prowlarr. Les désactiver ici ne change rien sur Prowlarr.</p><ul class="adm__list">' + list.map(function (x) {
            return '<li data-id="' + x.id + '"><div class="adm__row"><label class="switch"><input type="checkbox" data-do="indexer"' + (x.enabled ? ' checked' : '') + '><i></i>' + esc(x.name) + '</label>' +
              '<span class="adm__tag">' + (x.privacy === 'public' ? 'public' : 'privé') + '</span><span class="adm__result"></span><button class="pill" type="button" data-do="test">Tester</button></div></li>';
          }).join('') + '</ul>');
        });
      },
      torrents: function (mine) {
        put('Téléchargements', '<p class="adm__note">Tous les torrents du compte. Seuls ceux ajoutés par Bostream peuvent être mis en pause ou retirés. Retirer un torrent du moteur Bostream efface aussi ses fichiers ; sur une seedbox, ils sont gardés.</p><div class="adm__dl"><span class="spinner"></span></div>');
        every(page, 4000, function () {
          if (mine !== run) return null;
          return store.server('downloads').then(function (list) {
            const box = $('.adm__dl', page);
            if (mine === run && box && !$('.is-sure', box)) box.innerHTML = torrentRows(list, true);
          }, function (e) {
            const box = $('.adm__dl', page);
            if (mine === run && box) box.innerHTML = '<p class="empty">' + esc(e.message) + '</p>';
          });
        });
        return Promise.resolve();
      },
      library: function (mine) {
        put('Bibliothèque', '<span class="spinner"></span>');
        return store.server('library').then(function (items) {
          if (mine !== run) return;
          const files = items.reduce(function (a, x) { return a + x.files.length; }, 0);
          put('Bibliothèque', '<p class="adm__note">' + items.length + ' titres, ' + files + ' fichiers. <button class="pill" type="button" data-do="scan">Actualiser maintenant</button></p>' +
            '<div class="adm__lib">' + items.map(function (x) {
              const total = x.files.reduce(function (a, f) { return a + (f.size || 0); }, 0);
              return '<details><summary>' + (x.poster ? '<img src="' + V.api.img(x.poster, 'w92') + '" alt="">' : '<span></span>') + '<b>' + esc(x.title) + '</b><i>' + (x.type === 'tv' ? 'Série' : 'Film') + ' · ' + x.files.length + ' fichier' + (x.files.length > 1 ? 's' : '') + ' · ' + size(total) + '</i></summary>' +
                '<ul>' + x.files.map(function (f) { return '<li><span>' + esc(f.name) + '</span><i>' + esc([f.res, f.codec, f.lang.join(' '), f.origin].filter(Boolean).join(' · ')) + ' · ' + size(f.size) + '</i></li>'; }).join('') + '</ul></details>';
            }).join('') + '</div>');
        });
      },
      settings: function (mine) {
        return store.server('admin/settings').then(function (x) {
          if (mine !== run) return;
          const sel = function (name, values, cur) { return '<select name="' + name + '">' + values.map(function (v) { return '<option value="' + v[0] + '"' + (String(v[0]) === String(cur) ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select>'; };
          put('Réglages', '<form class="adm__form" data-form="settings">' +
            '<label class="switch"><input type="checkbox" name="downloadsAllowed"' + (x.downloadsAllowed ? ' checked' : '') + '><i></i>Les profils adultes peuvent lancer des téléchargements</label>' +
            '<label class="switch"><input type="checkbox" name="signup"' + (x.signup ? ' checked' : '') + '><i></i>Autoriser la création de nouveaux comptes</label>' +
            '<label class="switch"><input type="checkbox" name="hideCam"' + (x.hideCam ? ' checked' : '') + '><i></i>Masquer les versions filmées en salle (CAM, TS)</label>' +
            '<label class="switch"><input type="checkbox" name="trailers"' + (x.trailers ? ' checked' : '') + '><i></i>Jouer les bandes-annonces en fond (le serveur les télécharge avec yt-dlp)</label>' +
            '<label>Taille maximum d’un film ou d’une saison, en Go (0 : sans limite)<input type="number" name="maxSizeGb" min="0" max="500" value="' + x.maxSizeGb + '"></label>' +
            '<label>Qualité de conversion la plus haute' + sel('transcodeMax', [[1080, '1080p'], [720, '720p'], [480, '480p']], x.transcodeMax) + '</label>' +
            '<label>Mots interdits dans les noms, séparés par des virgules<input name="bannedWords" value="' + esc(x.bannedWords) + '"></label>' +
            '<button class="btn btn--primary" type="submit">Enregistrer</button></form>');
        });
      },
      requests: function (mine) {
        return store.server('requests').then(function (list) {
          if (mine !== run) return;
          const STATE = { pending: 'En attente', accepted: 'Acceptée', done: 'Disponible', declined: 'Refusée' };
          put('Demandes', '<p class="adm__note">Ce que les proches aimeraient voir. « Chercher » ouvre la recherche de sources sur la fiche ; marque ensuite la demande comme disponible.</p>' +
            (list.length ? '<ul class="adm__list">' + list.map(function (r) {
              return '<li data-id="' + r.id + '"><div class="adm__row">' + (r.item.poster ? '<img class="rq__img" src="' + V.api.img(r.item.poster, 'w92') + '" alt="">' : '') +
                '<div class="acct"><b>' + esc(r.item.title) + (r.item.year ? ' (' + esc(r.item.year) + ')' : '') + '</b><span>' + esc(r.by) + ' · ' + when.format(r.at) + ' · <em class="rq rq--' + r.status + '">' + STATE[r.status] + '</em></span></div>' +
                '<a class="pill" href="/media/' + r.item.type + '-' + r.item.id + '">Chercher</a>' +
                ['accepted', 'done', 'declined'].filter(function (x) { return x !== r.status; }).map(function (x) { return '<button type="button" class="pill' + (x === 'declined' ? ' pill--danger' : '') + '" data-do="answer" data-status="' + x + '">' + { accepted: 'Accepter', done: 'Disponible', declined: 'Refuser' }[x] + '</button>'; }).join('') +
                '</div></li>';
            }).join('') + '</ul>' : '<p class="empty">Aucune demande pour le moment.</p>'));
        });
      },
      accounts: function (mine) {
        return Promise.all([store.server('admin/accounts'), store.server('admin/settings')]).then(function (r) {
          const list = r[0], signup = r[1].signup;
          if (mine !== run) return;
          put('Comptes', '<p class="adm__note">Une adresse e-mail et un mot de passe donnent accès à un ou plusieurs profils. Supprimer un compte efface aussi ses profils et leur historique.</p>' +
            (list.length ? '<ul class="adm__list">' + list.map(function (a) {
              return '<li data-id="' + a.id + '"><div class="adm__row"><div class="acct"><b>' + esc(a.email) + '</b><span>' + (a.role === 'owner' ? 'Propriétaire · ' : '') + (a.profiles.length ? a.profiles.map(esc).join(', ') : 'aucun profil') + (a.created ? ' · créé le ' + when.format(a.created) : '') + '</span></div>' +
                (a.role === 'owner' ? '' : '<button class="pill pill--danger" type="button" data-do="delaccount">Supprimer</button>') + '</div></li>';
            }).join('') + '</ul>' : '<p class="empty">Aucun compte. Les profils sont ouverts à tous ceux qui atteignent le serveur.</p>') +
            '<form class="adm__form" data-form="settings"><label class="switch"><input type="checkbox" name="signup"' + (signup ? ' checked' : '') + '><i></i>Autoriser la création de nouveaux comptes</label><button class="btn btn--primary" type="submit">Enregistrer</button></form>');
        });
      },
      sources: function (mine) {
        return store.server('admin/sources').then(function (x) {
          if (mine !== run) return;
          const keep = function (isSet) { return isSet ? 'enregistré, vide pour garder' : ''; };
          const f = function (name, label, val, type, ph) { return '<label>' + label + '<input name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val || '') + '" autocomplete="off" placeholder="' + esc(ph || '') + '"></label>'; };
          put('Sous-titres', '<p class="adm__note">Avec une clé OpenSubtitles, le lecteur propose « Chercher en ligne » quand un fichier n’a pas les sous-titres voulus. La clé n’est jamais réaffichée : laisser vide la conserve, écrire <b>-</b> l’efface.</p>' +
            '<form class="adm__form" data-form="sources">' +
            card('OpenSubtitles', f('subsKey', 'Clé API', '', 'password', keep(x.subs.set)) + f('subsUser', 'Compte (pour télécharger)', x.subs.user) + f('subsPassword', 'Mot de passe du compte', '', 'password', keep(x.subs.passwordSet))) +
            '<button class="btn btn--primary" type="submit">Enregistrer</button></form>');
        });
      },
      connection: function (mine) {
        return store.server('admin/connection').then(function (c) {
          if (mine !== run) return;
          const cat = c.catalog || {};
          put('Connexion seedbox', '<dl><dt>Autres comptes</dt><dd>' + (!c.hasApi ? 'pas de clé API' : (cat.scanning ? 'lecture en cours, ' + cat.accounts + ' sur ' + cat.total + ' comptes · ' : '') + cat.files + ' vidéos reconnues' + (cat.error ? ' · ' + esc(cat.error) : '')) + '</dd><dt>Site</dt><dd>' + esc(c.host) + '</dd><dt>Prowlarr</dt><dd>' + esc(c.prowlarr) + '</dd><dt>Clé API</dt><dd>' + (c.hasKey ? 'enregistrée (jamais affichée)' : 'absente') + '</dd></dl>' +
            '<form class="adm__form" data-form="connection"><label>Utilisateur<input name="user" value="' + esc(c.user) + '" autocomplete="off"></label>' +
            '<label>Nouveau mot de passe<input type="password" name="password" autocomplete="new-password" placeholder="' + (c.hasPassword ? 'inchangé si vide' : '') + '"></label>' +
            '<label>Clé de l’API de fichiers<input type="password" name="apiKey" autocomplete="off" placeholder="' + (c.hasApi ? 'enregistrée, vide pour la garder' : '') + '"></label>' +
            '<button class="btn btn--primary" type="submit">Enregistrer et vérifier</button></form>');
        });
      },
      security: function () {
        put('Sécurité', '<form class="adm__form" data-form="password"><label>Mot de passe actuel<input type="password" name="old" required autocomplete="current-password"></label>' +
          '<label>Nouveau mot de passe<input type="password" name="password" required minlength="6" autocomplete="new-password"></label><button class="btn btn--primary" type="submit">Changer le mot de passe</button></form>');
      },
      journal: function (mine) {
        return store.server('admin/journal').then(function (list) {
          if (mine !== run) return;
          put('Journal', list.length ? '<table class="adm__table"><tbody>' + list.map(function (e) { return '<tr><td>' + when.format(e.at) + '</td><td>' + esc(e.who) + '</td><td>' + esc(e.what) + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="empty">Rien pour le moment.</p>');
        });
      },
      backup: function () {
        put('Sauvegarde', card('Exporter', '<p>Profils, listes, reprise, réglages. Les identifiants de la seedbox n’y sont pas.</p><button type="button" class="btn btn--primary" data-do="export">' + I.download + '<span>Télécharger la sauvegarde</span></button>') +
          card('Restaurer', '<p>Remplace les profils et leurs données par ceux du fichier.</p><input type="file" accept="application/json" data-do="import">'));
      }
    };

    function show(name) {
      if (name === 'logout') { store.server('admin/logout', 'POST', {}).then(function () { return store.refresh(); }).then(function () { login(); }); return; }
      tab = name;
      const mine = ++run;
      $$('[data-tab]', page).forEach(function (b) { b.classList.toggle('is-on', b.dataset.tab === name); });
      // Sur téléphone, les rubriques défilent : celle qu'on ouvre revient au milieu.
      const on = $('[data-tab="' + name + '"]', page), nav = $('.adm__nav', page);
      if (on && nav && nav.scrollWidth > nav.clientWidth) {
        const a = on.getBoundingClientRect(), b = nav.getBoundingClientRect();
        nav.scrollBy({ left: a.left - b.left - (b.width - a.width) / 2, behavior: 'smooth' });
      }
      const p = views[name](mine);
      if (p) p.catch(fail);
    }

    page.addEventListener('click', function (e) {
      const t = e.target.closest('[data-tab]');
      if (t) { show(t.dataset.tab); return; }
      const tor = e.target.closest('[data-torrent]');
      if (tor) {
        if (tor.dataset.torrent === 'remove' && !tor.classList.contains('is-sure')) { tor.classList.add('is-sure'); tor.textContent = 'Confirmer'; return; }
        const hash = tor.closest('[data-hash]').dataset.hash;
        tor.disabled = true;
        tor.classList.remove('is-sure');
        store.server('admin/torrents/' + hash + '/' + tor.dataset.torrent, 'POST', {}).then(function () { V.toast('Fait'); show('torrents'); }).catch(function (x) { V.toast(x.message); });
        return;
      }
      const d = e.target.closest('[data-do]');
      if (!d || d.tagName === 'INPUT') return;
      const li = d.closest('[data-id]');
      if (d.dataset.do === 'apklink') {
        copy(d.dataset.link);
      } else if (d.dataset.do === 'apkback') {
        if (!d.classList.contains('is-sure')) { d.classList.add('is-sure'); d.textContent = 'Confirmer le retour'; return; }
        d.disabled = true;
        store.server('admin/apps/rollback', 'POST', {}).then(function (x) { V.toast('Version ' + x.current.name + ' de nouveau publiée'); if (tab === 'app') put('Application', appsView(x)); }).catch(function (x) { V.toast(x.message); show('app'); });
      } else if (d.dataset.do === 'test') {
        const out = $('.adm__result', li);
        out.textContent = 'Test en cours…';
        store.server('admin/indexers/' + li.dataset.id + '/test', 'POST', {}).then(function (r) {
          out.textContent = r.ok ? r.results + ' résultats en ' + (r.ms / 1000).toFixed(1).replace('.', ',') + ' s' : r.error;
          out.classList.toggle('is-ko', !r.ok);
        }).catch(function (x) { out.textContent = x.message; });
      } else if (d.dataset.do === 'scan') {
        d.textContent = 'Lecture de la seedbox…';
        store.server('admin/library/scan', 'POST', {}).then(function () { V.library.get(true); show('library'); }).catch(fail);
      } else if (d.dataset.do === 'unpin') {
        store.server('profiles/' + li.dataset.id, 'PUT', { pin: '' }).then(function () { show('profiles'); }).catch(function (x) { V.toast(x.message); });
      } else if (d.dataset.do === 'delprofile') {
        if (!d.classList.contains('is-sure')) { d.classList.add('is-sure'); d.textContent = 'Confirmer la suppression'; return; }
        store.server('profiles/' + li.dataset.id, 'DELETE', {}).then(function () { return store.refresh(); }).then(function () { show('profiles'); }).catch(function (x) { V.toast(x.message); });
      } else if (d.dataset.do === 'answer') {
        store.server('admin/requests/' + li.dataset.id, 'PUT', { status: d.dataset.status }).then(function () { show('requests'); }).catch(function (x) { V.toast(x.message); });
      } else if (d.dataset.do === 'delaccount') {
        if (!d.classList.contains('is-sure')) { d.classList.add('is-sure'); d.textContent = 'Confirmer la suppression'; return; }
        store.server('admin/accounts/' + li.dataset.id, 'DELETE', {}).then(function () { show('accounts'); }).catch(function (x) { V.toast(x.message); });
      } else if (d.dataset.do === 'nom3u') {
        store.server('admin/tv', 'PUT', { text: '' }).then(function () { show('tv'); }).catch(fail);
      } else if (d.dataset.do === 'export') {
        store.server('admin/backup').then(function (data) {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
          a.download = 'bostream-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json';
          a.click();
          URL.revokeObjectURL(a.href);
        }).catch(fail);
      }
    });

    // Déposer l'APK sur sa case : comme le choisir.
    ['dragover', 'dragleave', 'drop'].forEach(function (type) {
      page.addEventListener(type, function (e) {
        const zone = e.target.closest && e.target.closest('.app__drop');
        if (!zone) return;
        if (type !== 'dragleave') e.preventDefault();
        zone.classList.toggle('is-over', type === 'dragover');
        if (type !== 'drop' || !e.dataTransfer.files.length) return;
        const input = $('input', zone);
        input.files = e.dataTransfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });

    page.addEventListener('change', function (e) {
      if (e.target.dataset.do === 'apkfile') {
        const file = e.target.files[0], form = e.target.form;
        $('.app__drop b', form).textContent = file ? file.name : 'Choisir le fichier .apk';
        $('.app__drop span', form).textContent = file ? size(file.size) : 'ou le déposer ici · 200 Mo maximum';
        $('.app__error', form).hidden = true;
        $('button[type="submit"]', form).disabled = !file || !!sending;
      } else if (e.target.dataset.do === 'indexer') {
        const off = $$('[data-do="indexer"]', page).filter(function (x) { return !x.checked; }).map(function (x) { return +x.closest('[data-id]').dataset.id; });
        store.server('admin/settings', 'PUT', { disabledIndexers: off }).then(function () { V.toast('Enregistré'); }).catch(function (x) { V.toast(x.message); });
      } else if (e.target.dataset.do === 'm3u' && e.target.files[0]) {
        e.target.files[0].text().then(function (text) { return store.server('admin/tv', 'PUT', { text: text }); })
          .then(function () { V.toast('Liste enregistrée'); show('tv'); }).catch(function (x) { V.toast(x.message); });
      } else if (e.target.dataset.do === 'import' && e.target.files[0]) {
        e.target.files[0].text().then(function (text) { return store.server('admin/restore', 'POST', JSON.parse(text)); })
          .then(function () { V.toast('Sauvegarde restaurée'); return store.refresh(); })
          .catch(function (x) { V.toast(x.message || 'Fichier illisible'); });
      }
    });

    page.addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target, li = f.closest('[data-id]');
      if (f.classList.contains('adm__login')) return;
      if (f.dataset.form === 'apk') { publish(f); return; }
      if (li) {
        const data = { name: f.elements.name.value, kid: f.elements.kid.checked };
        if (f.elements.pin.value) data.pin = f.elements.pin.value;
        store.server('profiles/' + li.dataset.id, 'PUT', data).then(function () { V.toast('Profil enregistré'); return store.refresh(); }).then(function () { show('profiles'); }).catch(function (x) { V.toast(x.message); });
        return;
      }
      const data = {};
      Array.from(f.elements).forEach(function (x) { if (x.name) data[x.name] = x.type === 'checkbox' ? x.checked : x.value; });
      const kind = f.dataset.form;
      store.server('admin/' + kind, 'PUT', data).then(function () {
        V.toast(kind === 'password' ? 'Mot de passe changé' : 'Enregistré');
        show(tab);
      }).catch(function (x) { V.toast(x.message); });
    });

    page.innerHTML = '<span class="spinner adm__boot"></span>';
    store.refresh().then(function () { if (store.isAdmin()) shell(); else login(); }).catch(function (e) { login(e.message); });
  }

  V.admin = { page: admin, downloads: downloads };
})();
