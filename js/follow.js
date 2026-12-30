// Suivre une série : les nouveaux épisodes se téléchargent tout seuls.
(function () {
  'use strict';

  const V = window.Bostream;
  let cache = null;

  const load = function (force) {
    if (cache && !force) return cache;
    cache = V.store.server('follows').catch(function () { return []; });
    return cache;
  };
  const idOf = function (key) { return +String(key).split('-')[1]; };

  function paint(btn, on) {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on);
    btn.innerHTML = (on ? V.icons.check : V.icons.plus) + '<span>' + (on ? 'Série suivie' : 'Suivre') + '</span>';
    btn.title = on ? 'Les nouveaux épisodes se téléchargent tout seuls. Toucher pour arrêter.' : 'Télécharger automatiquement les nouveaux épisodes';
  }

  V.follow = {
    load: load,
    sync: function (root) {
      const btns = Array.prototype.slice.call((root || document).querySelectorAll('[data-act="follow"]'));
      if (!btns.length) return;
      load().then(function (list) { btns.forEach(function (b) { paint(b, list.some(function (x) { return x.id === idOf(b.dataset.key); })); }); });
    },
    toggle: function (btn, item) {
      const id = idOf(btn.dataset.key), on = !btn.classList.contains('is-on');
      btn.disabled = true;
      const call = on ? V.store.server('follows', 'POST', { item: { id: item.id, type: 'tv', title: item.title, poster: item.poster, genres: item.genres } }) : V.store.server('follows/' + id, 'DELETE', {});
      call.then(function () { cache = null; paint(btn, on); V.toast(on ? 'Série suivie : les nouveaux épisodes arriveront tout seuls' : 'Suivi arrêté'); })
        .catch(function (e) { V.toast(e.message); }).then(function () { btn.disabled = false; });
    }
  };
})();
