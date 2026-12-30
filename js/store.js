// Profils, Ma liste, coups de cœur et reprise : gardés sur le serveur, donc partagés entre appareils.
(function () {
  'use strict';

  const listeners = [];
  const state = { me: null, profiles: [], admin: false, account: null, data: empty() };

  function empty() { return { list: [], likes: {}, progress: {} }; }

  function server(path, method, body) {
    return fetch('/api/' + path, {
      method: method || 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        const e = new Error(d.error || 'Le serveur ne répond pas');
        e.status = r.status;
        // La session a expiré (depuis l'extérieur) : retour à l'écran de connexion.
        if (r.status === 401 && d.error === 'Connexion requise') location.replace('/connexion');
        throw e;
      });
    });
  }

  const emit = function () { listeners.forEach(function (fn) { fn(); }); };
  const keyOf = function (it) { return it.type + '-' + it.id; };
  const slim = function (it) {
    return {
      id: it.id, type: it.type, title: it.title, overview: it.overview, poster: it.poster, backdrop: it.backdrop,
      date: it.date, year: it.year, vote: it.vote, votes: it.votes, genres: it.genres || []
    };
  };
  const push = function (path, body) {
    server(path, 'POST', body).catch(function (e) { window.Bostream.toast && window.Bostream.toast(e.message); });
  };

  function loadData() {
    if (!state.me) { state.data = empty(); return Promise.resolve(); }
    return server('data').then(function (d) { state.data = d; });
  }

  const store = {
    on: function (fn) { listeners.push(fn); },
    server: server,

    refresh: function () {
      return Promise.all([server('me'), server('profiles')]).then(function (r) {
        state.me = r[0].profile;
        state.admin = r[0].admin;
        state.account = r[0].account;
        state.profiles = r[1];
        return loadData();
      }).then(emit);
    },
    profiles: function () { return state.profiles; },
    active: function () { return state.me; },
    isAdmin: function () { return state.admin; },
    account: function () { return state.account; },
    select: function (id, pin) {
      return server('session', 'POST', { profile: id, pin: pin }).then(function (p) {
        state.me = p;
        return loadData().then(function () { emit(); return p; });
      });
    },

    list: function () { return state.data.list; },
    inList: function (key) { return state.data.list.some(function (it) { return keyOf(it) === key; }); },
    toggleList: function (it) {
      const key = keyOf(it), had = store.inList(key);
      state.data.list = had ? state.data.list.filter(function (x) { return keyOf(x) !== key; }) : [slim(it)].concat(state.data.list);
      push('data/list', { item: slim(it), on: !had });
      emit();
      return !had;
    },

    liked: function (key) { return state.data.likes[key] === 1; },
    disliked: function (key) { return state.data.likes[key] === -1; },
    toggleDislike: function (key) {
      const on = state.data.likes[key] !== -1;
      if (on) state.data.likes[key] = -1; else delete state.data.likes[key];
      push('data/like', { key: key, on: on, down: true });
      emit();
      return on;
    },
    toggleLike: function (key) {
      const on = state.data.likes[key] !== 1;
      if (on) state.data.likes[key] = 1; else delete state.data.likes[key];
      push('data/like', { key: key, on: on });
      emit();
      return on;
    },

    history: function () {
      return Object.keys(state.data.progress).map(function (k) {
        const x = state.data.progress[k];
        return { item: x.item, progress: x.d ? Math.min(100, x.t / x.d * 100) : 0, rec: x };
      }).sort(function (a, b) { return b.rec.at - a.rec.at; });
    },
    progress: function (key) { return state.data.progress[key] || null; },
    // Pendant la lecture on enregistre sans redessiner les pages.
    setProgress: function (it, info, quiet) {
      const rec = Object.assign({ item: slim(it), at: Date.now() }, info);
      state.data.progress[keyOf(it)] = rec;
      push('data/progress', Object.assign({ item: rec.item }, info));
      if (!quiet) emit();
    },
    removeProgress: function (it) {
      delete state.data.progress[keyOf(it)];
      push('data/progress', { item: slim(it), remove: true });
      emit();
    }
  };

  window.Bostream = window.Bostream || {};
  window.Bostream.store = store;
})();
