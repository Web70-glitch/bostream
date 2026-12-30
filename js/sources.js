// « Choisir sa qualité » : la vraie recherche sur les trackers, avec ses filtres.
// Et la bibliothèque : ce qui est déjà sur la seedbox.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc;

  /* ---------- Bibliothèque ---------- */

  let lib = null, libAt = 0;
  const library = {
    get: function (force) {
      if (!lib || force || Date.now() - libAt > 90000) {
        libAt = Date.now();
        lib = store.server('library').catch(function (e) { lib = null; throw e; });
      }
      return lib;
    },
    find: function (key) {
      return library.get().then(function (items) { return items.find(function (x) { return x.key === key; }) || null; });
    },
    // Le meilleur fichier pour un titre (et un épisode), selon la qualité préférée du profil.
    pick: function (entry, season, episode) {
      if (!entry) return null;
      const files = entry.files.filter(function (f) { return entry.type === 'movie' || (f.season === season && f.episode === episode); });
      const want = ((store.active() || {}).prefs || {}).quality;
      const rank = { '2160p': 4, '1080p': 3, '720p': 2, SD: 1 };
      return files.sort(function (a, b) {
        return (b.res === want) - (a.res === want) || (rank[b.res] || 0) - (rank[a.res] || 0);
      })[0] || null;
    }
  };
  V.library = library;
  // La bibliothèque grandit toute seule : les pastilles se mettent à jour de temps en temps.
  setInterval(function () { if (store.active() && !document.hidden && V.badges) V.badges.load(true); }, 600000);

  /* ---------- Mise en forme ---------- */

  const size = function (n) {
    if (!n) return '—';
    return n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace('.', ',') + ' Go' : Math.round(n / 1e6) + ' Mo';
  };
  V.size = size;
  const age = function (d) { return d < 1 ? 'aujourd’hui' : d < 31 ? d + ' j' : d < 730 ? Math.round(d / 30) + ' mois' : Math.round(d / 365) + ' ans'; };

  /* ---------- La recherche ---------- */

  const FACETS = [
    ['res', 'Résolution', ['2160p', '1080p', '720p', 'SD']],
    ['source', 'Source', ['REMUX', 'BluRay', 'WEB', 'HDTV', 'DVD', 'CAM']],
    ['lang', 'Langue', ['MULTI', 'VFF', 'VFQ', 'VF', 'VOSTFR', 'VO']],
    ['codec', 'Codec', ['AV1', 'H265', 'H264']],
    ['hdr', 'HDR', ['DV', 'HDR10+', 'HDR']],
    ['audio', 'Audio', ['Atmos', 'TrueHD', 'DTS-HD', 'DTS', 'EAC3', 'AC3', 'OPUS', 'AAC']]
  ];
  const SORTS = {
    best: ['Conseillés', null],
    seed: ['Plus de sources', function (a, b) { return b.seeders - a.seeders; }],
    big: ['Plus lourds', function (a, b) { return b.size - a.size; }],
    small: ['Plus légers', function (a, b) { return a.size - b.size; }],
    rate: ['Meilleur débit', function (a, b) { return b.bitrate - a.bitrate; }],
    new: ['Plus récents', function (a, b) { return a.age - b.age; }]
  };

  function score(r, prefs) {
    let s = Math.log2(1 + r.seeders) * 12;
    if (r.res === prefs.res) s += 40; else if (r.res === '2160p') s += 8; else if (r.res === '720p') s += 4;
    if (r.lang.indexOf(prefs.lang) !== -1) s += 26; else if (r.lang.some(function (l) { return /MULTI|VFF|VF/.test(l); })) s += 14;
    if (r.source === 'WEB' || r.source === 'BluRay') s += 10;
    if (r.source === 'CAM') s -= 80;
    if (r.freeleech) s += 6;
    if (!r.seeders) s -= 60;
    return s;
  }

  // o : { season, episode, scope }
  function open(it, o) {
    o = Object.assign({ season: 1, episode: 1, scope: it.type === 'movie' ? 'movie' : 'episode' }, o || {});
    const me = store.active();
    if (me && me.kid) { V.toast('Indisponible sur un profil enfant'); return; }
    ui.openModal(it.title,
      (it.type === 'tv' ? '<div class="src__scope">' +
        '<div class="seg" role="group" aria-label="Que télécharger">' + [['episode', 'Épisode'], ['season', 'Saison entière'], ['full', 'Intégrale']].map(function (x) {
          return '<button type="button" data-scope="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div><label class="src__sel">Saison <select name="season"></select></label><label class="src__sel">Épisode <select name="episode"></select></label></div>' : '') +
      '<div class="src__trackers" aria-live="polite"></div>' +
      '<div class="src__tools"><button type="button" class="pill" data-toggle="filters">' + I.filter + 'Filtres<b></b></button>' +
        '<label class="src__sel">Trier <select name="sort">' + Object.keys(SORTS).map(function (k) { return '<option value="' + k + '">' + SORTS[k][0] + '</option>'; }).join('') + '</select></label>' +
        '<input type="search" name="text" placeholder="Filtrer les noms…" aria-label="Filtrer les noms"><span class="src__count"></span></div>' +
      '<div class="src__filters" hidden></div>' +
      '<div class="src__list"></div>', 'panel--sources');

    const panel = $('#modal .panel');
    const list = $('.src__list', panel), trackers = $('.src__trackers', panel), filters = $('.src__filters', panel);
    const state = { results: [], pending: 0, run: 0, picked: {}, maxSize: 0, minSeed: 0, sort: 'best', text: '', shown: 60 };
    let prefs = { res: (me && me.prefs && me.prefs.quality !== 'auto' && me.prefs.quality) || '1080p', lang: 'MULTI' };

    const passes = function (r, skip) {
      for (let i = 0; i < FACETS.length; i++) {
        const k = FACETS[i][0], set = state.picked[k];
        if (k === skip || !set || !set.size) continue;
        const val = [].concat(r[k]);
        if (!val.some(function (v) { return set.has(v); })) return false;
      }
      if (state.picked.indexer && state.picked.indexer.size && skip !== 'indexer' && !state.picked.indexer.has(r.indexer)) return false;
      if (state.maxSize && r.size > state.maxSize * 1e9) return false;
      if (r.seeders < state.minSeed) return false;
      return !state.text || r.title.toLowerCase().indexOf(state.text) !== -1;
    };

    function facetRow(key, label, values) {
      const chips = values.map(function (v) {
        const n = state.results.filter(function (r) { return [].concat(r[key]).indexOf(v) !== -1 && passes(r, key); }).length;
        const on = state.picked[key] && state.picked[key].has(v);
        if (!n && !on) return '';
        return '<button type="button" class="chip' + (on ? ' is-on' : '') + '" data-f="' + key + '" data-v="' + esc(v) + '" aria-pressed="' + !!on + '">' + esc(v) + '<i>' + n + '</i></button>';
      }).join('');
      return chips ? '<div class="facet"><span>' + label + '</span><div>' + chips + '</div></div>' : '';
    }

    function paintFilters() {
      const names = Array.from(new Set(state.results.map(function (r) { return r.indexer; }))).sort();
      const active = Object.keys(state.picked).reduce(function (a, k) { return a + state.picked[k].size; }, 0) + (state.maxSize ? 1 : 0) + (state.minSeed ? 1 : 0);
      $('[data-toggle="filters"] b', panel).textContent = active || '';
      if (filters.hidden) return;
      filters.innerHTML = FACETS.map(function (f) { return facetRow(f[0], f[1], f[2]); }).join('') + facetRow('indexer', 'Tracker', names) +
        '<div class="src__ranges">' +
          '<label>Taille maximum <b>' + (state.maxSize ? state.maxSize + ' Go' : 'sans limite') + '</b><input type="range" name="maxSize" min="0" max="80" step="1" value="' + state.maxSize + '"></label>' +
          '<label>Sources minimum <b>' + state.minSeed + '</b><input type="range" name="minSeed" min="0" max="50" step="1" value="' + state.minSeed + '"></label>' +
          '<button type="button" class="pill" data-toggle="reset">Tout réinitialiser</button>' +
        '</div>';
    }

    function paint() {
      const rows = state.results.filter(function (r) { return passes(r); });
      rows.sort(SORTS[state.sort][1] || function (a, b) { return score(b, prefs) - score(a, prefs); });
      $('.src__count', panel).textContent = rows.length + (rows.length !== state.results.length ? ' sur ' + state.results.length : '') + ' version' + (rows.length > 1 ? 's' : '');
      if (!rows.length) {
        list.innerHTML = state.pending
          ? '<div class="src__wait"><i></i><i></i><i></i></div>'
          : '<p class="empty">' + (state.results.length ? 'Aucune version ne passe tes filtres.' : 'Aucune version trouvée. Essaie un autre épisode, la saison entière ou l’intégrale.') + '</p>';
        return;
      }
      list.innerHTML = rows.slice(0, state.shown).map(function (r, i) {
        const tags = [r.res, r.source, r.codec].concat(r.hdr, r.lang, r.audio).filter(Boolean);
        return '<article class="rel' + (i === 0 && state.sort === 'best' ? ' rel--top' : '') + '" style="--i:' + Math.min(i, 14) + '">' +
          '<div class="rel__main">' + (i === 0 && state.sort === 'best' ? '<em>Conseillée</em>' : '') +
            '<p class="rel__tags">' + tags.map(function (t) { return '<span data-t="' + esc(t) + '">' + esc(t) + '</span>'; }).join('') + (r.freeleech ? '<span class="rel__free">Freeleech</span>' : '') + '</p>' +
            '<p class="rel__name">' + esc(r.title) + '</p>' +
            '<p class="rel__meta"><span>' + esc(r.indexer) + '</span><span class="rel__seed' + (r.seeders ? '' : ' is-dead') + '">' + r.seeders + ' source' + (r.seeders > 1 ? 's' : '') + '</span><span>' + age(r.age) + '</span></p>' +
          '</div>' +
          '<div class="rel__num"><b>' + size(r.size) + '</b><span>≈ ' + String(r.bitrate).replace('.', ',') + ' Mbit/s</span>' +
            (r.episodes > 1 ? '<span>' + r.episodes + ' épisodes</span>' : '') + '</div>' +
          '<button type="button" class="rel__get' + (r.sent ? ' is-sent' : '') + '" data-get="' + r.token + '"' + (r.sent ? ' disabled' : '') + '>' + (r.sent ? I.check : I.download) + '<span>' + (r.sent || 'Télécharger') + '</span></button>' +
        '</article>';
      }).join('') + (rows.length > state.shown ? '<button type="button" class="pill src__morebtn" data-toggle="more">Afficher plus</button>' : '');
    }
    const repaint = function () { paintFilters(); paint(); };

    function search() {
      const run = ++state.run;
      state.results = [];
      state.shown = 60;
      list.scrollTop = 0;
      trackers.innerHTML = '<span class="tracker is-wait">Connexion aux trackers…</span>';
      state.pending = 1;
      paint();
      store.server('indexers').then(function (all) {
        if (run !== state.run || !panel.isConnected) return;
        const on = all.filter(function (x) { return x.enabled; });
        state.pending = on.length;
        trackers.innerHTML = on.map(function (x) { return '<span class="tracker is-wait" data-id="' + x.id + '">' + esc(x.name) + '<b></b></span>'; }).join('');
        if (!on.length) { paint(); return; }
        on.forEach(function (x) {
          const q = new URLSearchParams({ type: it.type, id: it.id, scope: o.scope, season: o.season, episode: o.episode, indexer: x.id });
          store.server('sources?' + q).then(function (rs) { return { rs: rs }; }, function (e) { return { error: e.message }; }).then(function (a) {
            if (run !== state.run || !panel.isConnected) return;
            state.pending--;
            const chip = $('.tracker[data-id="' + x.id + '"]', trackers);
            chip.classList.remove('is-wait');
            if (a.error) { chip.classList.add('is-ko'); chip.title = a.error; $('b', chip).textContent = '!'; }
            else {
              $('b', chip).textContent = a.rs.length;
              if (!a.rs.length) chip.classList.add('is-none');
              const have = new Set(state.results.map(function (r) { return r.token; }));
              state.results = state.results.concat(a.rs.filter(function (r) { return !have.has(r.token); }));
            }
            repaint();
          });
        });
      }).catch(function (e) {
        state.pending = 0;
        trackers.innerHTML = '';
        list.innerHTML = '<p class="empty">' + esc(e.message) + '</p>';
      });
    }

    /* ---------- Série : saison et épisode ---------- */

    function scopeUi() {
      $$('[data-scope]', panel).forEach(function (b) { b.classList.toggle('is-on', b.dataset.scope === o.scope); b.setAttribute('aria-pressed', b.dataset.scope === o.scope); });
      const s = $('select[name="season"]', panel), e = $('select[name="episode"]', panel);
      s.parentNode.hidden = o.scope === 'full';
      e.parentNode.hidden = o.scope !== 'episode';
    }
    if (it.type === 'tv') {
      api.details('tv', it.id).then(function (d) {
        if (!panel.isConnected) return;
        const seasons = (d.seasons || []).filter(function (x) { return x.season_number > 0 && x.episode_count > 0; });
        const s = $('select[name="season"]', panel), e = $('select[name="episode"]', panel);
        s.innerHTML = seasons.map(function (x) { return '<option value="' + x.season_number + '">' + x.season_number + '</option>'; }).join('');
        const fill = function () {
          const cur = seasons.find(function (x) { return x.season_number === o.season; });
          const n = cur ? cur.episode_count : 1;
          let out = '';
          for (let i = 1; i <= n; i++) out += '<option value="' + i + '">' + i + '</option>';
          e.innerHTML = out;
          o.episode = Math.min(o.episode, n);
          e.value = o.episode;
        };
        s.value = o.season;
        fill();
        s.addEventListener('change', function () { o.season = +s.value; o.episode = 1; fill(); search(); });
        e.addEventListener('change', function () { o.episode = +e.value; search(); });
      });
      scopeUi();
    }

    panel.addEventListener('click', function (e) {
      const scope = e.target.closest('[data-scope]');
      if (scope) { o.scope = scope.dataset.scope; scopeUi(); search(); return; }
      const t = e.target.closest('[data-toggle]');
      if (t) {
        if (t.dataset.toggle === 'filters') filters.hidden = !filters.hidden;
        if (t.dataset.toggle === 'reset') { state.picked = {}; state.maxSize = state.minSeed = 0; }
        if (t.dataset.toggle === 'more') state.shown += 60;
        repaint();
        return;
      }
      const chip = e.target.closest('[data-f]');
      if (chip) {
        const set = state.picked[chip.dataset.f] || (state.picked[chip.dataset.f] = new Set());
        if (set.has(chip.dataset.v)) set.delete(chip.dataset.v); else set.add(chip.dataset.v);
        repaint();
        return;
      }
      const get = e.target.closest('[data-get]');
      if (!get) return;
      // Premier clic : on demande confirmation. Second clic : le torrent part sur la seedbox.
      if (!get.classList.contains('is-sure')) {
        $$('.rel__get.is-sure', panel).forEach(function (b) { b.classList.remove('is-sure'); $('span', b).textContent = 'Télécharger'; });
        get.classList.add('is-sure');
        $('span', get).textContent = 'Confirmer';
        return;
      }
      const r = state.results.find(function (x) { return x.token === get.dataset.get; });
      get.disabled = true;
      get.classList.remove('is-sure');
      $('span', get).textContent = 'Envoi…';
      store.server('download', 'POST', { token: r.token }).then(function (a) {
        r.sent = a.already ? 'Déjà là' : 'Envoyé';
        V.toast(a.already ? 'Déjà sur la seedbox' : 'Téléchargement lancé : la lecture démarre dès que possible');
        library.get(true);
        // On file à l'écran de lecture : il attend le premier épisode (ou le film) et démarre tout seul.
        const first = it.type === 'movie' ? '' : '/S' + String(a.season || o.season).padStart(2, '0') + 'E' + String(a.scope === 'episode' ? a.episode : 1).padStart(2, '0');
        const url = '/lecture/' + ui.slugFor(it) + first;
        ui.closeModal();
        if (location.pathname !== url) V.go(url);
      }).catch(function (x) {
        get.disabled = false;
        $('span', get).textContent = 'Télécharger';
        V.toast(x.message);
      });
    });
    panel.addEventListener('input', function (e) {
      const n = e.target.name;
      if (n === 'sort') state.sort = e.target.value;
      else if (n === 'text') state.text = e.target.value.trim().toLowerCase();
      else if (n === 'maxSize' || n === 'minSeed') {
        state[n] = +e.target.value;
        $('b', e.target.parentNode).textContent = n === 'maxSize' ? (state.maxSize ? state.maxSize + ' Go' : 'sans limite') : state.minSeed;
        paint();
        return;
      } else return;
      paint();
    });
    panel.addEventListener('change', function (e) { if (e.target.name === 'maxSize' || e.target.name === 'minSeed') repaint(); });

    search();
  }

  /* ---------- Versions déjà là ---------- */

  function versions(it, season, episode, play) {
    ui.openModal('Lire une autre version', '<div class="vers"><span class="spinner"></span></div>', 'panel--sources');
    const box = $('#modal .vers');
    library.find(ui.keyOf(it)).then(function (entry) {
      if (!box.isConnected) return;
      const files = entry ? entry.files.filter(function (f) { return it.type === 'movie' || (f.season === season && f.episode === episode); }) : [];
      box.innerHTML = (files.length ? files.map(function (f) {
        return '<button type="button" class="ver" data-file="' + f.file + '">' + I.play + '<span><b>' + esc([f.res, f.codec, f.lang.join(' ')].filter(Boolean).join(' · ') || 'Version') + '</b><i>' + esc(f.name) + '</i></span><em>' + size(f.size) + '</em></button>';
      }).join('') : '<p class="empty">Aucune version de ' + (it.type === 'tv' ? 'cet épisode' : 'ce film') + ' sur la seedbox pour le moment.</p>') +
        '<button type="button" class="btn btn--glass" data-search>' + I.search + '<span>Chercher d’autres versions</span></button>';
      box.addEventListener('click', function (e) {
        const f = e.target.closest('[data-file]');
        if (f) { ui.closeModal(); play(f.dataset.file); }
        else if (e.target.closest('[data-search]')) { ui.closeModal(); open(it, it.type === 'tv' ? { season: season, episode: episode } : null); }
      });
    }).catch(function (e) { box.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
  }

  V.sources = { open: open, versions: versions };
})();
