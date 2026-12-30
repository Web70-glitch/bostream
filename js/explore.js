// Pages du menu « Explorer » : Watch Party (rejoindre un salon) et Application mobile (page dédiée).
(function () {
  'use strict';

  const V = window.Bostream;
  const esc = V.ui.esc;
  const I = V.icons;
  const h = V.ui.h;

  // Les titres du moment servent de décor aux deux pages ; sans eux elles restent lisibles.
  const trending = function () {
    return V.api.list('/trending/all/week').then(function (r) { return r.items.filter(function (it) { return it.poster && it.backdrop; }); });
  };

  /* ---------- Watch Party ---------- */

  const two = function (n) { return String(n).padStart(2, '0'); };

  // Reprises d'abord, puis Ma liste, sans doublon.
  function picks() {
    const seen = new Set(), out = [];
    const add = function (it, rec) {
      const key = V.ui.keyOf(it);
      if (seen.has(key)) return;
      seen.add(key);
      const tv = it.type === 'tv';
      const season = (rec && rec.season) || 1, episode = (rec && rec.episode) || 1;
      out.push({
        it: it,
        url: '/lecture/' + V.ui.slugFor(it) + (tv ? '/S' + two(season) + 'E' + two(episode) : ''),
        note: rec ? 'Reprendre' + (tv ? ' · saison ' + season + ', épisode ' + episode : '') : 'Dans ta liste'
      });
    };
    V.store.history().forEach(function (x) { add(x.item, x.rec); });
    V.store.list().forEach(function (it) { add(it, null); });
    return out.slice(0, 8);
  }

  function pickList() {
    const list = picks();
    if (!list.length) {
      return '<div class="ex-none"><p>Rien à reprendre et rien dans ta liste pour l’instant : choisis quelque chose dans le catalogue.</p>' +
        '<a class="btn btn--primary" href="/films">' + I.film + '<span>Choisir un film</span></a>' +
        '<a class="btn btn--plain" href="/series">' + I.tv + '<span>Choisir une série</span></a></div>';
    }
    return '<ul class="ex-picks">' + list.map(function (p) {
      const art = p.it.backdrop ? V.api.img(p.it.backdrop, 'w500') : p.it.poster ? V.api.img(p.it.poster, 'w342') : '';
      V.ui.remember(p.it);
      // Toucher un titre ouvre sa salle d'attente (action « party-pick », app.js).
      return '<li><a class="ex-pick" href="' + esc(p.url) + '" data-act="party-pick" data-key="' + V.ui.keyOf(p.it) + '"><span class="ex-pick__shot">' +
        (art ? '<img src="' + esc(art) + '" alt="" loading="lazy" decoding="async">' : '') +
        '<span class="ex-pick__go">' + I.users + '</span></span><b>' + esc(p.it.title) + '</b><small>' + esc(p.note) + '</small></a></li>';
    }).join('') + '</ul>';
  }

  // Cinq cases dessinées sous un seul vrai champ : coller et le clavier du téléphone marchent normalement.
  function codeForm() {
    const form = h('<form class="ex-code ex-in ex-in--3" novalidate><label class="ex-code__label" for="ex-code">Tu as un code ? Entre-le ici</label>' +
      '<div class="ex-code__row"><div class="ex-code__box">' +
        '<input class="ex-code__input" id="ex-code" name="code" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go">' +
        '<span class="ex-code__cells" aria-hidden="true"><i class="is-cur"></i><i></i><i></i><i></i><i></i></span>' +
      '</div><button type="submit" class="btn btn--primary ex-btn">' + I.users + '<span>Rejoindre</span></button></div></form>');
    const input = form.elements.code, cells = form.querySelectorAll('.ex-code__cells i');
    const clean = function (s) { return String(s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); };
    const paint = function () {
      const v = input.value;
      cells.forEach(function (c, i) {
        c.textContent = v.charAt(i);
        c.classList.toggle('is-full', i < v.length);
        c.classList.toggle('is-cur', i === Math.min(v.length, 4));
      });
    };
    const toEnd = function () { input.setSelectionRange(input.value.length, input.value.length); };
    // Ne réécrire le champ que s'il faut : le clavier d'Android n'aime pas qu'on le reprenne à chaque lettre.
    input.addEventListener('input', function () { const v = clean(input.value); if (v !== input.value) input.value = v; paint(); });
    input.addEventListener('focus', toEnd);
    input.addEventListener('click', toEnd);
    // Un lien d'invitation collé entier : seul son code est gardé.
    input.addEventListener('paste', function (e) {
      const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (!text) return;
      e.preventDefault();
      const link = /(?:salon=|\/salon\/)([a-z0-9]{5})/i.exec(text);
      input.value = clean(link ? link[1] : text);
      paint();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      V.party.enter(input.value).catch(function (x) { V.toast(x.message); });
    });
    return form;
  }

  function salon(page) {
    document.title = 'Watch Party · Bostream';
    // La toute première application Android a son propre lecteur : rien ne s'y synchronise, on le dit.
    const inApp = !V.party.ok();
    // Le chat est refusé aux profils enfants (voir srv/party.js).
    const chat = (V.store.active() || {}).kid ? '.' : ', et un petit chat reste à côté.';
    const box = h('<div class="ex ex--salon">' +
      '<section class="ex-hero ex-hero--salon"><div class="ex-hero__bg"></div><div class="ex-hero__art"></div><div class="ex-hero__shade"></div>' +
        '<div><h1 class="ex-title ex-in">Watch Party</h1>' +
        '<p class="ex-lead ex-in ex-in--2">Même film, même seconde, avec ceux que tu veux. La pause et la reprise valent pour tout le monde' + chat + '</p>' +
        '<div class="ex-slot"></div></div></section>' +
      (inApp ? '' : '<section class="ex-sec" data-dyn><h2 class="ex-h2">Lance une soirée avec…</h2><div class="ex-row"></div></section>') +
      '<section class="ex-sec"><h2 class="ex-h2">Comment ça marche</h2><ul class="ex-tiles ex-tiles--3">' +
        '<li><span class="ex-ico">' + I.users + '</span><b>1. Ouvre un salon</b><p>Sur la fiche d’un film ou d’une série, touche «\u00a0Regarder ensemble\u00a0». Pendant la lecture, c’est dans les réglages du lecteur.</p></li>' +
        '<li><span class="ex-ico">' + I.link + '</span><b>2. Invite ton monde</b><p>Envoie le lien ou les 5 caractères : chacun arrive dans la salle d’attente et se dit prêt.</p></li>' +
        '<li><span class="ex-ico">' + I.play + '</span><b>3. Lance la séance</b><p>Un compte à rebours, et c’est parti en même temps pour tout le monde. On attend celui qui charge.</p></li>' +
      '</ul></section></div>');

    box.querySelector('.ex-slot').replaceWith(inApp
      ? h('<p class="ex-notice ex-in ex-in--3">' + I.info + '<span>Cette version de l’application ne sait pas rejoindre un salon. Mets-la à jour, ou ouvre Bostream dans le navigateur.</span></p>')
      : codeForm());
    page.append(box);

    const art = box.querySelector('.ex-hero__art');
    const backdrop = function (it) { art.style.backgroundImage = 'url("' + V.api.img(it.backdrop, 'w1280') + '")'; };
    const mine = picks().filter(function (p) { return p.it.backdrop; })[0];
    if (mine) backdrop(mine.it);
    else trending().then(function (items) { if (items[0]) backdrop(items[0]); }).catch(function () {});

    const row = box.querySelector('.ex-row');
    if (!row) return;
    const paint = function () { row.innerHTML = pickList(); };
    paint();
    // app.js rappelle les blocs [data-dyn] quand le profil ou Ma liste change ; au retour sur la page, on rafraîchit aussi.
    row.parentNode._refresh = paint;
    new MutationObserver(function () { if (!page.hidden) paint(); }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
  }

  /* ---------- Application mobile ---------- */

  const mb = function (n) { return (n / 1048576).toFixed(0) + ' Mo'; };

  // Un téléphone dessiné en HTML, rempli avec les vraies affiches du moment.
  function devices() {
    const row = '<i></i><i></i><i></i><i></i>';
    return '<div class="ex-devices ex-in ex-in--3" aria-hidden="true">' +
      '<div class="ex-phone"><div class="ex-phone__screen">' +
        '<div class="ex-ph__top"><span class="wordmark">bostream<b>.</b></span><i class="ex-ph__me"></i></div>' +
        '<div class="ex-ph__hero"><img data-slot="hero" alt="" hidden><div class="ex-ph__shade"></div><div class="ex-ph__info"><strong data-slot="title"></strong>' +
          '<span class="ex-ph__play">' + I.play + 'Lire</span></div></div>' +
        '<p class="ex-ph__label">Tendances</p><div class="ex-ph__row" data-slot="row1">' + row + '</div>' +
        '<p class="ex-ph__label">À voir ensuite</p><div class="ex-ph__row" data-slot="row2">' + row + '</div>' +
        '<div class="ex-ph__dock">' + I.home + I.film + I.tv + I.search + I.grid + '</div>' +
      '</div></div>' +
      '<div class="ex-land"><div class="ex-land__screen"><img data-slot="land" alt="" hidden><span class="ex-land__title" data-slot="landtitle"></span>' +
        '<span class="ex-land__ctrl">' + I.pause + '</span><span class="ex-land__time">42:10<i></i>1:51:32</span></div></div>' +
    '</div>';
  }

  function dress(box) {
    trending().then(function (items) {
      if (items.length < 2) return;
      const slot = function (name) { return box.querySelector('[data-slot="' + name + '"]'); };
      const show = function (img, path, size) { img.src = V.api.img(path, size); img.hidden = false; };
      show(slot('hero'), items[0].poster, 'w500');
      slot('title').textContent = items[0].title;
      show(slot('land'), items[1].backdrop, 'w780');
      slot('landtitle').textContent = items[1].title;
      const fill = function (name, list) {
        if (list.length) slot(name).innerHTML = list.map(function (it) { return '<img src="' + esc(V.api.img(it.poster, 'w185')) + '" alt="">'; }).join('');
      };
      fill('row1', items.slice(2, 6));
      fill('row2', items.slice(6, 10));
      box.querySelector('.ex-wall').innerHTML = items.slice(0, 20).map(function (it) { return '<img src="' + esc(V.api.img(it.poster, 'w185')) + '" alt="" loading="lazy">'; }).join('');
    }).catch(function () {});
  }

  function application(page) {
    document.title = 'Application mobile · Bostream';
    const native = window.BostreamNative;
    // appupdate.js ne définit V.appUpdate que dans une application capable de se mettre à jour.
    const mode = !native ? 'web' : V.appUpdate ? 'app' : 'old';
    let installed = '';
    if (mode === 'app') { try { installed = String(native.versionName()); } catch (e) { installed = ''; } }

    // data-act sans action connue : app.js laisse le navigateur télécharger, au lieu de chercher une page « bostream.apk ».
    const copy = mode === 'web'
      ? '<h1 class="ex-title ex-in">Bostream dans <em>ta poche.</em></h1>' +
        '<p class="ex-lead ex-in ex-in--2">Une application Android native, avec son propre lecteur qui lit l’AV1 et le H265 directement sur ton téléphone.</p>' +
        '<div class="ex-cta ex-in ex-in--3"><a class="btn btn--primary ex-btn" href="/bostream.apk" download data-act="apk">' + I.download + '<span>Télécharger l’application</span></a><span class="ex-ver"></span></div>' +
        '<p class="ex-small ex-in ex-in--3">Android 8 ou plus récent, téléphone 64 bits. Pas de version iPhone pour le moment.</p>'
      : mode === 'app'
        ? '<h1 class="ex-title ex-in">Tu es dans <em>l’application.</em></h1>' +
          '<p class="ex-lead ex-in ex-in--2">' + (installed ? 'Version ' + esc(installed) + ' installée sur ce téléphone.' : 'Bostream est installé sur ce téléphone.') + '</p>' +
          '<p class="ex-status ex-in ex-in--3" role="status"></p>' +
          '<div class="ex-cta ex-in ex-in--3"><button type="button" class="btn btn--glass glass ex-btn" data-act="app-update">' + I.download + '<span>Rechercher une mise à jour</span></button></div>'
        : '<h1 class="ex-title ex-in">Il faut la <em>remplacer.</em></h1>' +
          '<p class="ex-lead ex-in ex-in--2">Cette version de l’application ne sait pas se mettre à jour. Ouvre le site dans le navigateur du téléphone, reviens sur cette page et télécharge-la une dernière fois.</p>';

    const tile = function (icon, title, text) { return '<li><span class="ex-ico">' + icon + '</span><b>' + title + '</b><p>' + text + '</p></li>'; };
    const step = function (n, title, text) { return '<li><em aria-hidden="true">' + n + '</em><div><b>' + title + '</b><p>' + text + '</p></div></li>'; };

    const box = h('<div class="ex ex--app' + (mode === 'web' ? '' : ' ex--inapp') + '">' +
      '<section class="ex-hero"><div class="ex-hero__bg"></div><div class="ex-wall" aria-hidden="true"></div><div class="ex-hero__shade"></div>' +
        '<div class="ex-app__in"><div>' + copy + '</div>' + devices() + '</div></section>' +
      '<section class="ex-sec"><h2 class="ex-h2">Ce que fait l’application</h2><ul class="ex-tiles">' +
        tile(I.home, 'Tout ton Bostream', 'Une vraie application, pas une page web emballée : mêmes profils, même liste, et tu reprends là où tu t’étais arrêté.') +
        tile(I.play, 'Lecteur natif', 'L’AV1 et le H265 sont lus par le téléphone, sans conversion quand il sait les décoder. La vidéo passe en paysage et l’écran reste allumé.') +
        tile(I.subs, 'Audio et sous-titres', 'Les pistes du fichier restent disponibles, et en qualité Originale les sous-titres «\u00a0image\u00a0» des Blu-ray s’affichent aussi.') +
        tile(I.fresh, 'Mises à jour', 'Quand une nouvelle version sort, l’application te la propose et l’installe. Android te demande juste de confirmer.') +
      '</ul></section>' +
      (mode === 'web'
        ? '<section class="ex-sec"><h2 class="ex-h2">Installée en trois gestes</h2><ol class="ex-steps">' +
            step(1, 'Télécharge', 'Depuis ton téléphone, ouvre cette page et touche «\u00a0Télécharger l’application\u00a0».') +
            step(2, 'Autorise', 'Ouvre le fichier. Si Android le demande, autorise l’installation depuis ce navigateur («\u00a0sources inconnues\u00a0»).') +
            step(3, 'Connecte-toi', 'Ouvre Bostream et connecte-toi avec ton compte. C’est prêt.') +
          '</ol></section>'
        : '') +
    '</div>');
    page.append(box);
    dress(box);
    if (mode === 'old') return;

    const status = box.querySelector('.ex-status');
    fetch('/bostream.json', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (d) {
      if (mode === 'web') {
        box.querySelector('.ex-ver').textContent = 'Version ' + d.name + (d.size ? ' · ' + mb(d.size) : '');
      } else if (d.code > native.version()) {
        status.innerHTML = I.fresh + '<span>La version ' + esc(d.name) + ' est disponible</span>';
        const button = box.querySelector('[data-act="app-update"]');
        button.className = 'btn btn--primary ex-btn';
        button.querySelector('span').textContent = 'Mettre à jour';
      } else {
        status.innerHTML = I.checkc + '<span>Tu es à jour</span>';
      }
    }).catch(function () {
      if (status) status.innerHTML = I.info + '<span>Impossible de vérifier les mises à jour pour le moment</span>';
    });
  }

  V.explore = { salon: salon, application: application };
})();
