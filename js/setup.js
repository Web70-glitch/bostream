// Assistant de première configuration : cinq étapes, rien n'est enregistré avant la dernière.
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICON = {
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'
  };
  const svg = (n) => '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[n] + '</svg>';

  const STEPS = ['Compte', 'Profil', 'Administration', 'Sources', 'Terminé'];
  // Tout ce que la personne tape est gardé ici jusqu'à la fin.
  const data = { code: '', email: '', password: '', name: '', avatar: '', adminPassword: '', tmdb: { apiKey: '' }, prowlarr: { url: '', apiKey: '' }, engine: { url: '', token: '' }, seedbox: { user: '', password: '', apiKey: '' } };
  let step = 0, groups = null, busy = false;

  const form = $('.wiz__card'), view = $('.wiz__view'), alertBox = $('.wiz__alert');
  const back = $('[data-back]'), next = $('[data-next]');

  const field = (name, label, type, value, extra) =>
    '<div class="f"><input id="' + name + '" name="' + name + '" type="' + type + '" value="' + esc(value || '') + '" placeholder=" " autocomplete="off" ' + (extra || '') + '>' +
    '<label for="' + name + '">' + label + '</label>' +
    (type === 'password' ? '<button type="button" class="f__eye" data-eye="' + name + '" aria-label="Afficher ou masquer" aria-pressed="false">' + svg('eye') + '</button>' : '') +
    '<p class="f__err" data-err="' + name + '" role="alert"></p></div>';

  function error(name, text) {
    const p = $('[data-err="' + name + '"]');
    if (p) { p.textContent = text; p.parentNode.classList.add('is-bad'); const i = $('#' + name); if (i) i.focus(); } else showAlert(text);
  }
  function showAlert(text) { alertBox.hidden = !text; alertBox.textContent = text || ''; }

  const strength = (p) => {
    let s = 0;
    if (p.length >= 10) s++;
    if (p.length >= 14) s++;
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
    if (/\d/.test(p) && /[^\w]/.test(p)) s++;
    return Math.min(s, 4);
  };

  /* ---------- Les écrans ---------- */

  const views = [
    function () {
      return '<h1>Bienvenue</h1><p class="lead">Ce compte est celui du propriétaire. Il se crée une fois, ici, sur ton serveur.</p>' +
        field('code', 'Code d’installation', 'text', data.code, 'autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX"') +
        '<p class="hint">Il est affiché dans le journal du serveur (<code>docker compose logs bostream</code>) et dans le fichier <code>data/code-installation.txt</code>.</p>' +
        field('email', 'Adresse e-mail', 'email', data.email, 'inputmode="email" autocomplete="username"') +
        field('password', 'Mot de passe', 'password', data.password, 'autocomplete="new-password"') +
        '<div class="meter" aria-hidden="true"><i></i></div><p class="hint">10 caractères au minimum. Une phrase longue vaut mieux qu’un mot compliqué.</p>';
    },
    function () {
      return '<h1>Ton profil</h1><p class="lead">Un nom et une image. Les autres profils se créent plus tard, depuis l’application.</p>' +
        '<div class="pick"><div class="pick__face" data-face></div><div class="pick__side">' + field('name', 'Prénom ou pseudo', 'text', data.name, 'maxlength="18"') +
        '<p class="hint" data-chosen>Choisis une image ci-dessous.</p></div></div>' +
        '<div class="pick__bar"><span class="pick__icon">' + svg('search') + '</span><input type="search" class="pick__search" placeholder="Chercher une image" aria-label="Chercher une image"></div>' +
        '<div class="pick__grid" data-grid><span class="spin"></span></div>';
    },
    function () {
      return '<h1>Administration</h1><p class="lead">Un second mot de passe protège les réglages du serveur. Il est différent de celui de ton compte, pour qu’un profil prêté ne puisse pas y entrer.</p>' +
        field('adminPassword', 'Mot de passe d’administration', 'password', data.adminPassword, 'autocomplete="new-password"') +
        '<div class="meter" aria-hidden="true"><i></i></div><p class="hint">8 caractères au minimum. Ne le réutilise pas.</p>';
    },
    function () {
      const card = (key, title, text, body) => '<section class="src" data-src="' + key + '"><div class="src__head">' + svg('plug') + '<div><h2>' + title + '</h2><p>' + text + '</p></div></div>' + body +
        '<div class="src__foot"><button type="button" class="btn btn--small" data-test="' + key + '">Tester</button><span class="src__out" data-out="' + key + '" role="status"></span></div></section>';
      const meta = card('tmdb', 'Fiches des films et séries', 'TMDB fournit les titres, affiches et résumés. Il faut ta propre clé API (gratuite, version v3).', field('tmdb-key', 'Clé API TMDB', 'password', data.tmdb.apiKey));
      return '<h1>Sources</h1><p class="lead">Tout est facultatif et se change plus tard dans l’administration. Rien n’est fourni avec le logiciel : tu branches uniquement ce que tu possèdes déjà.</p>' + meta +
        card('prowlarr', 'Prowlarr', 'Pour chercher des sources.', field('prowlarr-url', 'Adresse', 'url', data.prowlarr.url, 'inputmode="url"') + field('prowlarr-key', 'Clé API', 'password', data.prowlarr.apiKey)) +
        card('engine', 'Moteur de téléchargement', 'Le moteur Bostream, ou un autre qui parle le même langage.', field('engine-url', 'Adresse', 'url', data.engine.url, 'inputmode="url"') + field('engine-token', 'Jeton', 'password', data.engine.token)) +
        '<section class="src src--plain"><div class="src__head">' + svg('plug') + '<div><h2>Seedbox ou tracker</h2><p>Le lien de ton compte et sa clé.</p></div></div>' +
        field('seed-user', 'Utilisateur', 'text', data.seedbox.user) + field('seed-pass', 'Mot de passe', 'password', data.seedbox.password) + field('seed-key', 'Clé API', 'password', data.seedbox.apiKey) + '</section>';
    },
    function () {
      return '<div class="done">' + svg('check') + '</div><h1>Prêt à installer</h1><p class="lead">Voici ce qui sera enregistré sur ce serveur. Rien ne part ailleurs.</p>' +
        '<dl class="recap"><dt>Compte</dt><dd>' + esc(data.email) + '</dd><dt>Profil</dt><dd>' + esc(data.name) + '</dd><dt>Administration</dt><dd>mot de passe défini</dd>' +
        '<dt>Fiches TMDB</dt><dd>' + (data.tmdb.apiKey ? 'clé enregistrée' : 'non branchées') + '</dd><dt>Prowlarr</dt><dd>' + (data.prowlarr.url ? esc(data.prowlarr.url) : 'non branché') + '</dd><dt>Moteur</dt><dd>' + (data.engine.url ? esc(data.engine.url) : 'non branché') + '</dd>' +
        '<dt>Seedbox</dt><dd>' + (data.seedbox.user ? esc(data.seedbox.user) : 'non branchée') + '</dd></dl>';
    }
  ];

  /* ---------- Lecture et vérification de chaque étape ---------- */

  const read = [
    function () { data.code = $('#code').value.trim(); data.email = $('#email').value.trim(); data.password = $('#password').value; },
    function () { data.name = $('#name').value.trim(); },
    function () { data.adminPassword = $('#adminPassword').value; },
    function () {
      data.tmdb = { apiKey: $('#tmdb-key').value.trim() };
      data.prowlarr = { url: $('#prowlarr-url').value.trim(), apiKey: $('#prowlarr-key').value.trim() };
      data.engine = { url: $('#engine-url').value.trim(), token: $('#engine-token').value.trim() };
      data.seedbox = { user: $('#seed-user').value.trim(), password: $('#seed-pass').value, apiKey: $('#seed-key').value.trim() };
    },
    function () {}
  ];
  const check = [
    function () {
      if (data.code.length < 11) return error('code', 'Recopie le code affiché sur le serveur'), false;
      if (!/^[^\s@<>"',;:]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(data.email)) return error('email', 'Cette adresse n’a pas l’air valide'), false;
      if (data.password.length < 10) return error('password', 'Dix caractères au minimum'), false;
      return true;
    },
    function () {
      if (!data.name) return error('name', 'Il faut un nom'), false;
      if (!data.avatar) return showAlert('Choisis une image pour ton profil'), false;
      return true;
    },
    function () {
      if (data.adminPassword.length < 8) return error('adminPassword', 'Huit caractères au minimum'), false;
      if (data.adminPassword === data.password) return error('adminPassword', 'Choisis un mot de passe différent de celui du compte'), false;
      return true;
    },
    function () {
      if (data.tmdb.apiKey && !/^[a-f0-9]{32}$/i.test(data.tmdb.apiKey)) return error('tmdb-key', 'Une clé v3 fait 32 caractères'), false;
      const half = (a, b) => (a && !b) || (!a && b);
      if (half(data.prowlarr.url, data.prowlarr.apiKey)) return error(data.prowlarr.url ? 'prowlarr-key' : 'prowlarr-url', 'Il faut l’adresse et la clé ensemble'), false;
      if (half(data.engine.url, data.engine.token)) return error(data.engine.url ? 'engine-token' : 'engine-url', 'Il faut l’adresse et le jeton ensemble'), false;
      return true;
    },
    function () { return true; }
  ];

  /* ---------- Rendu ---------- */

  const src = (f) => '/avatars/' + f.split('/').map(encodeURIComponent).join('/');

  function drawFace() {
    const face = $('[data-face]');
    if (!face) return;
    face.innerHTML = data.avatar ? '<img src="' + src(data.avatar) + '" alt="">' : '<span>?</span>';
    const c = $('[data-chosen]');
    if (c) c.textContent = data.avatar ? 'Image choisie' : 'Choisis une image ci-dessous.';
  }

  function drawGrid(filter) {
    const grid = $('[data-grid]');
    if (!grid || !groups) return;
    const q = (filter || '').trim().toLowerCase();
    const list = groups.filter((g) => !q || g.group.toLowerCase().replace(/[_-]/g, ' ').includes(q));
    grid.innerHTML = list.length ? list.map((g) => '<div class="grp"><h3>' + esc(g.group.replace(/[_/]/g, ' ')) + '</h3><div class="grp__row">' +
      g.files.slice(0, 40).map((f) => '<button type="button" class="av' + (f === data.avatar ? ' is-on' : '') + '" data-av="' + esc(f) + '" aria-label="Choisir cette image" aria-pressed="' + (f === data.avatar) + '"><img loading="lazy" src="' + src(f) + '" alt=""></button>').join('') +
      '</div></div>').join('') : '<p class="hint">Aucun résultat.</p>';
  }

  function meterOf(input) {
    const m = $('.meter i');
    if (m && input) m.style.setProperty('--s', strength(input.value));
  }

  function render(dir) {
    showAlert('');
    view.innerHTML = views[step]();
    view.dataset.dir = dir || 'in';
    view.classList.remove('is-in'); void view.offsetWidth; view.classList.add('is-in');
    $('.wiz__steps').innerHTML = STEPS.map((n, i) => '<li class="' + (i === step ? 'is-on' : i < step ? 'is-done' : '') + '" ' + (i === step ? 'aria-current="step"' : '') + '><i>' + (i < step ? svg('check') : i + 1) + '</i><span>' + n + '</span></li>').join('');
    back.hidden = step === 0;
    next.textContent = step === STEPS.length - 1 ? 'Installer' : step === 3 && !data.tmdb.apiKey && !data.prowlarr.url && !data.engine.url && !data.seedbox.user ? 'Passer' : 'Continuer';
    if (step === 1) {
      drawFace();
      (groups ? Promise.resolve(groups) : fetch('/api/avatars').then((r) => r.json())).then((g) => { groups = g; drawGrid(); }).catch(() => { $('[data-grid]').innerHTML = '<p class="hint">Les images n’ont pas pu être chargées.</p>'; });
    }
    if (step === 0 || step === 2) meterOf($('#password') || $('#adminPassword'));
    const first = $('input');
    if (first && step !== 1) first.focus({ preventScroll: true });
  }

  /* ---------- Envoi ---------- */

  function post(name, body) {
    return fetch('/api/setup/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => r.json().catch(() => ({})).then((j) => { if (!r.ok) throw Object.assign(new Error(j.error || 'Erreur ' + r.status), { field: j.field }); return j; }));
  }

  function finish() {
    busy = true; next.disabled = true; next.textContent = 'Installation…';
    post('finish', {
      code: data.code, email: data.email, password: data.password, name: data.name, avatar: data.avatar, adminPassword: data.adminPassword,
      sources: { tmdb: data.tmdb, prowlarr: data.prowlarr, engine: data.engine, seedbox: data.seedbox }
    }).then(() => { location.href = '/accueil'; }).catch((e) => {
      busy = false; next.disabled = false; next.textContent = 'Installer';
      const at = { code: 0, email: 0, password: 0, name: 1, avatar: 1, adminPassword: 2 }[e.field];
      if (at !== undefined) { step = at; render('back'); error(e.field === 'avatar' ? 'name' : e.field, e.message); } else showAlert(e.message);
    });
  }

  /* ---------- Événements ---------- */

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    read[step]();
    if (!check[step]()) return;
    if (step === STEPS.length - 1) { finish(); return; }
    step++;
    render('in');
  });
  back.addEventListener('click', () => { if (busy || !step) return; read[step](); step--; render('back'); });

  form.addEventListener('input', (e) => {
    const t = e.target;
    const f = t.closest('.f');
    if (f) { f.classList.remove('is-bad'); const p = $('.f__err', f); if (p) p.textContent = ''; }
    showAlert('');
    if (t.id === 'password' || t.id === 'adminPassword') meterOf(t);
    if (t.classList.contains('pick__search')) drawGrid(t.value);
  });

  form.addEventListener('click', (e) => {
    const eye = e.target.closest('[data-eye]');
    if (eye) {
      const i = $('#' + eye.dataset.eye), on = i.type === 'password';
      i.type = on ? 'text' : 'password';
      eye.setAttribute('aria-pressed', on);
      return;
    }
    const av = e.target.closest('[data-av]');
    if (av) {
      data.avatar = av.dataset.av;
      document.querySelectorAll('.av.is-on').forEach((b) => { b.classList.remove('is-on'); b.setAttribute('aria-pressed', 'false'); });
      av.classList.add('is-on'); av.setAttribute('aria-pressed', 'true');
      drawFace();
      showAlert('');
      return;
    }
    const test = e.target.closest('[data-test]');
    if (test) {
      read[3]();
      const kind = test.dataset.test, out = $('[data-out="' + kind + '"]');
      const body = kind === 'tmdb' ? { kind, apiKey: data.tmdb.apiKey } : kind === 'prowlarr' ? { kind, url: data.prowlarr.url, apiKey: data.prowlarr.apiKey } : { kind, url: data.engine.url, token: data.engine.token };
      out.className = 'src__out'; out.textContent = 'Essai en cours…'; test.disabled = true;
      post('test', Object.assign({ code: data.code }, body)).then((r) => { out.classList.add('is-ok'); out.textContent = r.detail + ' · ' + r.ms + ' ms'; })
        .catch((x) => { out.classList.add('is-ko'); out.textContent = x.message; }).then(() => { test.disabled = false; });
    }
  });

  render();
})();
