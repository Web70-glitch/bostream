// Réglages du profil : une rubrique à la fois, tout s'enregistre tout seul.
(function () {
  'use strict';
  const V = window.Bostream, ui = V.ui, api = V.api, store = V.store, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h;

  const BASE = { audio: 'fre', sub: '', quality: 'auto', subSize: 100, accent: 'ambre', subColor: 'blanc', subBack: false, autoNext: true, autoTrailer: true,
    calm: false, badges: true, cardSize: 'm', hero: true, hover: true, hidden: '', love: [], never: [] };
  const TABS = [['profil', 'Profil', 'user'], ['gouts', 'Mes goûts', 'taste'], ['apparence', 'Apparence', 'palette'], ['accueil', 'Accueil', 'home'],
    ['lecture', 'Lecture', 'play'], ['soustitres', 'Audio et sous-titres', 'bubble'], ['compte', 'Compte', 'lock']];
  const LANGS = [['fre', 'Français'], ['eng', 'Anglais'], ['jpn', 'Japonais'], ['spa', 'Espagnol'], ['ger', 'Allemand'], ['ita', 'Italien'], ['kor', 'Coréen']];
  const ROWS = [['pourtoi', 'Pour toi', 'Ce qui colle à tes goûts'], ['tendances', 'Tendances et top 10', 'Ce que tout le monde regarde'],
    ['liste', 'Ma liste', 'Les titres que tu as mis de côté'], ['plateformes', 'Plateformes', 'Netflix, Disney+, Prime…'],
    ['sagas', 'Sagas', 'Mario, Sonic, Harry Potter…'], ['genres', 'Rayons par genre', 'Action, comédies, science-fiction…']];
  const GENRES = [[28, 'Action'], [12, 'Aventure'], [16, 'Animation'], [35, 'Comédie'], [80, 'Crime'], [99, 'Documentaire'], [18, 'Drame'], [10751, 'Famille'],
    [14, 'Fantastique'], [36, 'Histoire'], [27, 'Horreur'], [10402, 'Musique'], [9648, 'Mystère'], [10749, 'Romance'], [878, 'Science-fiction'],
    [53, 'Thriller'], [10752, 'Guerre'], [37, 'Western'], [10759, 'Action et aventure (séries)'], [10765, 'SF et fantastique (séries)'], [10764, 'Téléréalité']];
  let tab = 'profil';

  const prefsOf = function (me) { return Object.assign({}, BASE, me.prefs); };

  const toggle = function (name, on, title, text) {
    return '<label class="pf__line"><span><b>' + title + '</b>' + (text ? '<small>' + text + '</small>' : '') + '</span>' +
      '<span class="switch"><input type="checkbox" name="' + name + '"' + (on ? ' checked' : '') + '><i></i></span></label>';
  };
  // Des choix côte à côte : plus lisible qu'une liste déroulante.
  const chips = function (name, value, list, label) {
    return '<div class="pf__chips" role="radiogroup" aria-label="' + label + '">' + list.map(function (v) {
      return '<label><input type="radio" name="' + name + '" value="' + v[0] + '"' + (String(v[0]) === String(value) ? ' checked' : '') + '><span>' + v[1] + '</span></label>';
    }).join('') + '</div>';
  };
  const block = function (title, text, inner) {
    return '<section class="pf__block"><h2>' + title + '</h2>' + (text ? '<p>' + text + '</p>' : '') + inner + '</section>';
  };

  // Les séries suivies : se remplit après l'affichage, depuis le serveur.
  function fillFollows(body) {
    const sec = document.createElement('section');
    sec.className = 'pf__block';
    sec.innerHTML = '<h2>Séries suivies</h2><p>Les nouveaux épisodes de ces séries se téléchargent tout seuls. On suit une série depuis sa fiche.</p><div class="pf__follows"><span class="spinner"></span></div>';
    body.append(sec);
    V.follow.load(true).then(function (list) {
      const box = sec.querySelector('.pf__follows');
      if (!box) return;
      box.innerHTML = list.length ? '<ul class="pf__fl">' + list.map(function (x) {
        return '<li data-follow="' + x.id + '">' + (x.poster ? '<img src="' + V.api.img(x.poster, 'w92') + '" alt="">' : '<span></span>') +
          '<div><b>' + esc(x.title) + '</b><small>' + (x.last ? 'Dernier : ' + esc(x.last.code) : 'En attente du prochain épisode') + (x.waiting.length ? ' · recherche de ' + esc(x.waiting.join(', ')) : '') + '</small></div>' +
          '<button type="button" class="btn btn--plain" data-unfollow="' + x.id + '">Arrêter</button></li>';
      }).join('') + '</ul>' : '<p class="empty">Aucune série suivie pour le moment.</p>';
    });
    sec.addEventListener('click', function (e) {
      const b = e.target.closest('[data-unfollow]');
      if (!b) return;
      b.disabled = true;
      store.server('follows/' + b.dataset.unfollow, 'DELETE', {}).then(function () { b.closest('li').remove(); V.follow.load(true); }).catch(function (x) { V.toast(x.message); });
    });
  }

  function fillParty(body) {
    const sec = document.createElement('section');
    sec.className = 'pf__block';
    sec.innerHTML = '<h2>Regarder ensemble</h2><p>Quelqu’un t’a donné un code de salon ? Entre-le : tu arrives dans la salle d’attente, puis sur la même lecture, en direct. Pour créer un salon, ouvre la fiche d’un film et touche « Regarder ensemble ».</p>' +
      '<form class="pf__join"><input name="code" maxlength="5" placeholder="CODE" autocomplete="off" aria-label="Code du salon" style="text-transform:uppercase"><button type="submit" class="btn btn--primary">Rejoindre</button></form>';
    body.append(sec);
    sec.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      V.party.enter(e.target.elements.code.value).catch(function (x) { V.toast(x.message); });
    });
  }
  const STATE = { pending: 'En attente', accepted: 'Acceptée', done: 'Disponible', declined: 'Refusée' };
  function fillRequests(body) {
    const sec = document.createElement('section');
    sec.className = 'pf__block';
    sec.innerHTML = '<h2>Demandes</h2><p>Ce qui a été demandé à l’administrateur, par toi et par les autres.</p><div class="pf__rq"><span class="spinner"></span></div>';
    body.append(sec);
    store.server('requests').then(function (list) {
      const box = sec.querySelector('.pf__rq');
      if (!box) return;
      box.innerHTML = list.length ? '<ul class="pf__fl">' + list.map(function (r) {
        const mine = r.profile === store.active().id;
        return '<li data-rq="' + r.id + '">' + (r.item.poster ? '<img src="' + V.api.img(r.item.poster, 'w92') + '" alt="">' : '<span></span>') +
          '<div><b>' + esc(r.item.title) + '</b><small>' + esc(mine ? 'Toi' : r.by) + ' · <em class="rq rq--' + r.status + '">' + STATE[r.status] + '</em>' + (r.note ? ' · ' + esc(r.note) : '') + '</small></div>' +
          (mine && r.status === 'pending' ? '<button type="button" class="btn btn--plain" data-unrq="' + r.id + '">Retirer</button>' : '<span></span>') + '</li>';
      }).join('') + '</ul>' : '<p class="empty">Aucune demande. Sur la fiche d’un titre qui n’est pas encore là, le bouton « Demander » apparaît.</p>';
    }).catch(function () {});
    sec.addEventListener('click', function (e) {
      const b = e.target.closest('[data-unrq]');
      if (!b) return;
      b.disabled = true;
      store.server('requests/' + b.dataset.unrq, 'DELETE', {}).then(function () { b.closest('li').remove(); }).catch(function (x) { V.toast(x.message); });
    });
  }

  const PANELS = {
    profil: function (me) {
      return (V.wrappedYear() ? block('Ton Wrapped', 'Ton année en diapositives : temps regardé, ton numéro 1, ton rythme.', '<a class="btn btn--primary" href="/wrapped" data-link>' + I.play + '<span>Voir mon Wrapped</span></a>') : '') + block('Ton profil', '', '<div class="pf__id"><button type="button" class="pf__face" data-pf="avatars" aria-label="Changer d’avatar">' + V.avatar(me, 'avatar--xl') + '<i>' + I.edit + '</i></button>' +
          '<label class="pf__field">Prénom<input name="name" value="' + esc(me.name) + '" maxlength="18" autocomplete="off"></label></div><div class="pf__avatars" hidden></div>') +
        block('Code du profil', me.locked ? 'Un code est demandé pour ouvrir ce profil.' : 'Demande 4 chiffres à l’ouverture du profil.',
          '<div class="pf__row"><label class="pf__field pf__field--pin">Nouveau code<input name="pin" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000"></label>' +
          '<button type="button" class="btn btn--plain" data-pf="pin">Enregistrer le code</button>' + (me.locked ? '<button type="button" class="btn btn--plain" data-pf="unpin">Retirer le code</button>' : '') + '</div>') +
        (me.kid && !store.isAdmin() ? '' : block('Profil enfant', '', toggle('kid', me.kid, 'Réservé aux enfants', 'Seuls l’animation et les films de famille sont proposés ; pas de téléchargement ni de télé.')));
    },
    gouts: function (me, p) {
      return block('Ce que tu aimes', 'Touche un genre : une fois pour « j’adore », deux fois pour « jamais », trois fois pour revenir à « sans avis ».',
          '<div class="pf__genres">' + GENRES.map(function (g) {
            const state = p.love.indexOf(g[0]) !== -1 ? 'love' : p.never.indexOf(g[0]) !== -1 ? 'never' : '';
            return '<button type="button" data-pf="genre" data-g="' + g[0] + '" data-state="' + state + '">' + (state === 'love' ? I.heart : state === 'never' ? I.nope : '') + '<span>' + g[1] + '</span></button>';
          }).join('') + '</div>') +
        block('Comment sont faites tes recommandations', '',
          '<ul class="pf__how"><li>' + I.heart + '<span><b>Ce que tu fais</b> : tes coups de cœur, ta liste, ce que tu finis et ce que tu abandonnes.</span></li>' +
          '<li>' + I.users + '<span><b>L’avis du grand public</b> : les titres que TMDB rapproche de tes préférés.</span></li>' +
          '<li>' + I.star + '<span><b>La qualité</b> : les notes, sans se laisser tromper par trois votes à 10.</span></li></ul>') +
        block('Repartir de zéro', 'Efface « Continuer à regarder » et ce que Bostream a retenu de tes visionnages. Ta liste et tes coups de cœur restent.',
          '<button type="button" class="btn btn--plain pf__danger" data-pf="forget">Effacer mon historique</button>');
    },
    apparence: function (me, p) {
      const accents = V.more.accents;
      return block('Couleur', '', '<div class="swatches" role="radiogroup" aria-label="Couleur du site">' + Object.keys(accents).map(function (k) {
          return '<label style="--c:' + accents[k][1] + '"><input type="radio" name="accent" value="' + k + '"' + (p.accent === k ? ' checked' : '') + '><i></i><span>' + accents[k][0] + '</span></label>';
        }).join('') + '</div>') +
        block('Taille des affiches', '', chips('cardSize', p.cardSize, [['s', 'Compactes'], ['m', 'Normales'], ['l', 'Grandes']], 'Taille des affiches') +
          '<div class="pf__shelf" data-size="' + p.cardSize + '"><i></i><i></i><i></i><i></i></div>') +
        block('Détails', '', toggle('badges', p.badges, 'Pastilles de qualité', '4K, HDR, Dolby Atmos sur les affiches.') +
          toggle('calm', p.calm, 'Réduire les animations', 'Transitions plus courtes, sans vidéo d’introduction.'));
    },
    accueil: function (me, p) {
      const hidden = p.hidden.split('-');
      return block('En haut de page', '', toggle('hero', p.hero, 'Grande image à la une', 'Le titre mis en avant au sommet des pages.') +
          toggle('autoTrailer', p.autoTrailer, 'Bandes-annonces en fond', 'Elles démarrent toutes seules derrière le titre à la une.') +
          toggle('hover', p.hover, 'Cartes qui se déroulent', 'Au survol, une affiche s’agrandit et montre le résumé.')) +
        block('Rayons affichés', '« Continuer à regarder » reste toujours en tête.', ROWS.map(function (r) {
          return toggle('row-' + r[0], hidden.indexOf(r[0]) === -1, r[1], r[2]);
        }).join(''));
    },
    lecture: function (me, p) {
      return block('Qualité préférée', 'Utilisée pour choisir une version et, au besoin, pour la conversion.',
          chips('quality', p.quality, [['auto', 'La meilleure'], ['2160p', '4K'], ['1080p', '1080p'], ['720p', '720p'], ['480p', 'Économie']], 'Qualité')) +
        block('Enchaînement', '', toggle('autoNext', p.autoNext, 'Épisode suivant automatique', 'Compte à rebours de 10 secondes à la fin d’un épisode.'));
    },
    soustitres: function (me, p) {
      return block('Langue audio', 'Choisie d’office quand le fichier la propose.', chips('audio', p.audio, LANGS, 'Langue audio')) +
        block('Sous-titres', '« Aucun » garde quand même les passages en langue étrangère (sous-titres forcés).', chips('sub', p.sub, [['', 'Aucun']].concat(LANGS), 'Langue des sous-titres')) +
        block('Style', '', '<p class="set__demo' + (p.subBack ? ' has-back' : '') + '" style="--sub:' + p.subSize / 100 + '" data-color="' + p.subColor + '"><span>Voici à quoi ressemblent tes sous-titres.</span></p>' +
          chips('subSize', p.subSize, [[80, 'Petit'], [100, 'Normal'], [130, 'Grand'], [160, 'Très grand']], 'Taille') +
          chips('subColor', p.subColor, [['blanc', 'Blanc'], ['jaune', 'Jaune'], ['rose', 'Rose'], ['bleu', 'Bleu clair']], 'Couleur') +
          toggle('subBack', p.subBack, 'Fond derrière le texte', ''));
    },
    compte: function () {
      const app = window.BostreamNative;
      // Dans l'application à jour : sa version et la recherche de mise à jour. Dans l'ancienne : comment la remplacer.
      const phone = app ? (V.appUpdate
        ? block('Application Android', 'Version ' + esc(app.versionName()) + ' sur ce téléphone.', '<button type="button" class="btn btn--plain" data-act="app-update">' + I.download + '<span>Rechercher une mise à jour</span></button>')
        : block('Application Android', 'Cette version de l’application ne sait pas se mettre à jour. Ouvre l’adresse publique du site dans le navigateur du téléphone, puis Réglages, Compte : télécharge-la une dernière fois.', ''))
        : block('Application Android', 'Une application Android native, avec un lecteur qui lit l’AV1 et le H265 sans conversion. Android 8 ou plus récent, téléphone 64 bits.',
        '<a class="btn btn--primary" href="/bostream.apk" download data-act="apk">' + I.download + '<span>Télécharger l’application</span></a>');
      const email = store.account();
      if (!email) {
        return block('Compte', 'À la maison, Bostream ne demande pas de connexion. Pour changer de mot de passe ou te déconnecter, ouvre l’adresse publique du site.', '') + phone;
      }
      return block('Compte', 'Connecté avec ' + esc(email) + '.', '<button type="button" class="btn btn--plain" data-act="logout">Se déconnecter</button>') +
        block('Changer de mot de passe', 'Tes autres appareils seront déconnectés.',
          '<form class="pf__password" novalidate><label class="pf__field">Mot de passe actuel<input type="password" name="current" autocomplete="current-password"></label>' +
          '<label class="pf__field">Nouveau mot de passe (10 caractères minimum)<input type="password" name="password" autocomplete="new-password"></label>' +
          '<p class="gate__error" role="alert"></p><button class="btn btn--primary" type="submit">Changer</button></form>') + phone;
    }
  };

  function page(root) {
    root.classList.add('page--pad');
    const asked = new URLSearchParams(location.search).get('onglet');
    if (TABS.some(function (t) { return t[0] === asked; })) tab = asked;
    document.title = 'Réglages · Bostream';
    if (!store.active()) { V.pages.blank(root, 'Choisis d’abord un profil'); return; }
    root.innerHTML = '<header class="page__head"><h1 class="page__title">Réglages</h1><p class="page__sub"></p></header>' +
      '<div class="pf"><nav class="pf__nav" aria-label="Rubriques des réglages">' + TABS.map(function (t) {
        return '<button type="button" data-pf="tab" data-tab="' + t[0] + '">' + I[t[2]] + '<span>' + t[1] + '</span></button>';
      }).join('') + '</nav><div class="pf__body"></div></div>';
    const body = $('.pf__body', root), sub = $('.page__sub', root);

    const paint = function () {
      const me = store.active();
      sub.textContent = 'Profil : ' + me.name;
      $$('[data-tab]', root).forEach(function (b) {
        const on = b.dataset.tab === tab;
        b.classList.toggle('is-on', on);
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      });
      body.innerHTML = PANELS[tab](me, prefsOf(me));
      if (tab === 'profil' && V.follow) { fillFollows(body); fillRequests(body); fillParty(body); }
    };

    // Les envois se suivent : deux réglages touchés vite ne s'écrasent pas.
    let queue = Promise.resolve();
    const save = function (data, redraw) {
      const id = store.active().id;
      queue = queue.then(function () { return store.server('profiles/' + id, 'PUT', data); })
        .then(function () { return store.refresh(); })
        .then(function () { V.toast('Enregistré'); if (V.invalidate) V.invalidate(); if (redraw) paint(); })
        .catch(function (x) { V.toast(x.message); });
    };

    const avatars = function (box) {
      if (!box.hidden) { box.hidden = true; return; }
      box.hidden = false;
      box.innerHTML = '<span class="spinner"></span>';
      store.server('avatars').then(function (groups) {
        box.innerHTML = groups.map(function (g) {
          return '<h3>' + esc(g.group.replace(/[-_\/]+/g, ' ')) + '</h3><div>' + g.files.map(function (f) {
            return '<button type="button" data-pf="avatar" data-file="' + esc(f) + '"><img loading="lazy" alt="" src="/avatars/' + f.split('/').map(encodeURIComponent).join('/') + '"></button>';
          }).join('') + '</div>';
        }).join('');
      }).catch(function (x) { box.textContent = x.message; });
    };

    root.addEventListener('click', function (e) {
      const b = e.target.closest('[data-pf]');
      if (!b) return;
      const what = b.dataset.pf, me = store.active(), p = prefsOf(me);
      if (what === 'tab') { tab = b.dataset.tab; paint(); }
      else if (what === 'avatars') avatars($('.pf__avatars', body));
      else if (what === 'avatar') save({ avatar: b.dataset.file }, true);
      else if (what === 'pin') {
        const v = $('[name="pin"]', body).value;
        if (!/^\d{4}$/.test(v)) return V.toast('Le code fait 4 chiffres');
        save({ pin: v }, true);
      } else if (what === 'unpin') save({ pin: '' }, true);
      else if (what === 'genre') {
        const g = +b.dataset.g;
        const next = b.dataset.state === '' ? 'love' : b.dataset.state === 'love' ? 'never' : '';
        const love = p.love.filter(function (x) { return x !== g; }), never = p.never.filter(function (x) { return x !== g; });
        if (next === 'love') love.push(g);
        if (next === 'never') never.push(g);
        b.dataset.state = next;
        const label = $('span', b).textContent;
        b.innerHTML = (next === 'love' ? I.heart : next === 'never' ? I.nope : '') + '<span></span>';
        $('span', b).textContent = label;
        save({ prefs: { love: love, never: never } });
      } else if (what === 'forget') {
        if (!window.confirm('Effacer ton historique de visionnage ?')) return;
        store.server('data/clear', 'POST', {}).then(function () { return store.refresh(); })
          .then(function () { if (V.invalidate) V.invalidate(); V.toast('Historique effacé'); });
      }
    });

    root.addEventListener('change', function (e) {
      const x = e.target;
      if (!x.name || x.closest('.pf__password')) return;
      if (x.name === 'pin') return;
      if (x.name === 'name') { if (x.value.trim()) save({ name: x.value.trim() }, true); return; }
      if (x.name === 'kid') return save({ kid: x.checked }, true);
      const data = {};
      if (x.name.indexOf('row-') === 0) {
        data.hidden = $$('[name^="row-"]', body).filter(function (c) { return !c.checked; }).map(function (c) { return c.name.slice(4); }).join('-');
      } else data[x.name] = x.type === 'checkbox' ? x.checked : x.value;
      const demo = $('.set__demo', body);
      if (demo && x.name === 'subSize') demo.style.setProperty('--sub', x.value / 100);
      if (demo && x.name === 'subColor') demo.dataset.color = x.value;
      if (demo && x.name === 'subBack') demo.classList.toggle('has-back', x.checked);
      const shelf = $('.pf__shelf', body);
      if (shelf && x.name === 'cardSize') shelf.dataset.size = x.value;
      save({ prefs: data });
    });

    root.addEventListener('submit', function (e) {
      e.preventDefault();
      const f = e.target.closest('.pf__password');
      if (!f) return;
      const error = $('.gate__error', f);
      error.textContent = '';
      fetch('/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current: f.elements.current.value, password: f.elements.password.value }) })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; }); })
        .then(function () { f.reset(); V.toast('Mot de passe changé'); })
        .catch(function (x) { error.textContent = x.error || 'Impossible de joindre le serveur.'; });
    });

    paint();
  }

  V.settings = { page: page };
})();
