// Écrans de compte : envoi des formulaires, erreurs sous les champs, mur d'affiches.
(function () {
  'use strict';
  const screen = document.body.dataset.screen;
  const form = document.querySelector('form'), button = form.querySelector('.go'), alertBox = form.querySelector('.alert');
  const inputs = Array.from(form.querySelectorAll('.f input'));
  const token = new URLSearchParams(location.search).get('t') || '';
  if (token) history.replaceState(null, '', location.pathname);

  const say = function (text) { alertBox.textContent = text; alertBox.hidden = !text; };
  const bad = function (input, text) {
    input.closest('.f').classList.toggle('is-bad', !!text);
    input.setAttribute('aria-invalid', text ? 'true' : 'false');
    input.closest('.f').querySelector('.f__error').textContent = text || '';
  };
  const check = function (input) {
    const v = input.value;
    if (!v) return 'Ce champ est nécessaire';
    if (input.name === 'email' && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim())) return 'Adresse e-mail invalide';
    if (input.minLength > 0 && v.length < input.minLength) return 'Encore ' + (input.minLength - v.length) + ' caractères';
    return '';
  };

  inputs.forEach(function (input) {
    input.addEventListener('input', function () {
      if (input.closest('.f').classList.contains('is-bad')) bad(input, check(input));
      const meter = document.querySelector('.strength i');
      if (meter && input.name === 'password') {
        const v = input.value;
        const score = !v ? 0 : Math.min(1, v.length / 16 * 0.7 + [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter(function (r) { return r.test(v); }).length * 0.09);
        meter.style.transform = 'scaleX(' + score + ')';
        meter.style.background = score < 0.5 ? '#ff8f86' : score < 0.75 ? '#f5b942' : '#7ad3ff';
      }
    });
  });
  document.querySelectorAll('.f__eye').forEach(function (eye) {
    eye.addEventListener('click', function () {
      const input = document.getElementById(eye.getAttribute('aria-controls'));
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      input.classList.toggle('is-shown', show);
      eye.textContent = show ? 'Cacher' : 'Voir';
      eye.setAttribute('aria-pressed', String(show));
    });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    say('');
    let first = null;
    inputs.forEach(function (i) { const m = check(i); bad(i, m); if (m && !first) first = i; });
    if (first) return first.focus();
    const data = { token: token };
    inputs.forEach(function (i) { data[i.name] = i.value; });
    const remember = form.querySelector('[name="remember"]');
    if (remember) data.remember = remember.checked;
    button.disabled = true;
    fetch('/auth/' + screen, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); })
      .then(function () {
        if (screen !== 'forgot') return location.replace('/');
        form.hidden = true;
        document.querySelector('[data-done]').hidden = false;
        const intro = document.querySelector('.intro');
        if (intro) intro.hidden = true;
      })
      .catch(function (x) {
        button.disabled = false;
        const input = x && x.field && form.elements[x.field];
        if (input) { bad(input, x.error); input.focus(); } else say((x && x.error) || 'Impossible de joindre le serveur. Réessaie.');
      });
  });

  fetch('/auth/state').then(function (r) { return r.json(); }).then(function (s) {
    const link = document.querySelector('[data-signup]');
    if (link) link.hidden = !s.signup;
    if (screen === 'signup' && !s.signup) { form.hidden = true; document.querySelector('[data-closed]').hidden = false; }
  }).catch(function () {});
  if (screen === 'reset' && !token) { say('Ce lien est incomplet. Demandes-en un nouveau.'); button.disabled = true; }

  const base = 'https://image.tmdb.org/t/p/w342';
  fetch('/auth/posters').then(function (r) { return r.json(); }).then(function (list) {
    if (!list.length) return;
    const wall = document.querySelector('.wall');
    const columns = Math.max(4, Math.min(9, Math.round(window.innerWidth / 180)));
    for (let c = 0; c < columns; c++) {
      const col = document.createElement('div');
      col.className = 'wall__col';
      const set = [];
      for (let i = 0; i < 7; i++) set.push(list[(c * 7 + i) % list.length]);
      // Deux fois la même suite : la boucle ne se voit pas.
      set.concat(set).forEach(function (p) {
        const img = new Image();
        img.alt = '';
        img.decoding = 'async';
        img.onload = function () { img.classList.add('is-in'); };
        img.src = base + p;
        col.appendChild(img);
      });
      wall.appendChild(col);
    }
  }).catch(function () {});
  if (inputs[0]) inputs[0].focus();
})();
