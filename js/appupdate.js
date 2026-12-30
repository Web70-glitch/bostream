// Mise à jour de l'application Android : la page compare les versions, le téléphone télécharge et installe.
(function () {
  'use strict';

  const app = window.BostreamNative;
  if (!app || typeof app.version !== 'function') return;

  const V = window.Bostream, I = V.icons, esc = V.ui.esc;
  let box = null, later = 0;

  function close() {
    if (box) box.remove();
    box = null;
  }

  function show(latest) {
    close();
    box = document.createElement('div');
    box.className = 'update';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Mise à jour de l’application');
    box.innerHTML = '<h2>Bostream ' + esc(latest.name) + ' est disponible</h2>' +
      '<p class="update__text">' + esc(latest.notes || 'Une nouvelle version de l’application.') + '</p>' +
      '<div class="update__bar" hidden><i></i></div>' +
      '<div class="update__actions"><button type="button" class="btn btn--primary" data-update="go">' + I.download + '<span>Mettre à jour</span></button>' +
      '<button type="button" class="btn btn--plain" data-update="later">Plus tard</button></div>';
    box.addEventListener('click', function (e) {
      const b = e.target.closest('[data-update]');
      if (!b) return;
      if (b.dataset.update === 'go') app.update();
      else { later = latest.code; close(); }
    });
    document.body.append(box);
  }

  // Suivi du téléchargement, envoyé par l'application.
  window.BostreamUpdate = function (o) {
    if (!box) return;
    const text = box.querySelector('.update__text'), bar = box.querySelector('.update__bar');
    const busy = o.state === 'progress' || o.state === 'install';
    text.textContent = o.text + (o.state === 'progress' && o.percent ? ' ' + o.percent + ' %' : '');
    bar.hidden = !busy;
    bar.firstChild.style.width = o.percent + '%';
    box.querySelector('[data-update="go"]').disabled = busy;
  };

  function check(asked) {
    return fetch('/bostream.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (latest) {
        if (!(latest.code > app.version())) { if (asked) V.toast('Bostream est à jour'); return; }
        // Jamais au milieu d'un film.
        if (!asked && (latest.code === later || document.documentElement.dataset.page === 'watch')) return;
        show(latest);
      })
      .catch(function () { if (asked) V.toast('Impossible de vérifier les mises à jour'); });
  }

  V.appUpdate = { check: check };
  document.addEventListener('click', function (e) { if (e.target.closest('[data-act="app-update"]')) check(true); });
  setTimeout(function () { check(false); }, 5000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !box) check(false); });
})();
