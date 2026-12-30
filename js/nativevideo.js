// Dans l'application Android, l'image est lue par le téléphone, derrière la page. L'élément préparé ici se
// comporte comme une balise <video> : le lecteur du site s'en sert sans rien savoir de plus.
(function () {
  'use strict';

  const app = window.BostreamNative;
  // Navigateur, ou première version de l'application (qui a son propre lecteur).
  if (!app || typeof app.version !== 'function') return;

  let active = null, ids = 0;
  window.BostreamVideo = {
    emit: function (m) { if (active && m.id === active.id) active.receive(m); }
  };

  window.Bostream.nativeVideo = function (el) {
    let time = 0, buffered = 0, paused = true, ended = false, waiting = true, ready = false;
    let rate = 1, volume = 1, muted = false, seq = 0, token = 0, pending = false, audio = null, image = -1;
    const self = { id: 0, receive: receive };

    const fire = function (name) { el.dispatchEvent(new Event(name)); };
    // Comme une vraie balise : les évènements partent après coup, et un changement de média les annule.
    const later = function (name) {
      const at = token;
      setTimeout(function () { if (at === token) fire(name); }, 0);
    };

    // L'ouverture attend la fin du script en cours : play() ou un saut demandés aussitôt partent avec elle.
    function flush() {
      const src = el.getAttribute('src');
      if (!pending || active !== self || !src) return;
      pending = false;
      const direct = src.indexOf('/api/play/direct') === 0;
      app.open(JSON.stringify({ id: self.id, url: new URL(src, location.href).href, start: direct ? time : 0, seekable: direct, play: !paused, seq: seq }));
      if (rate !== 1) app.rate(rate);
      if (direct && audio) app.audio(audio.i, audio.lang);
      if (direct && image >= 0) app.imageSubtitle(image);
    }

    function receive(m) {
      if (m.error) { el.errorKind = m.error; fire('error'); return; }
      if (m.reload) { paused = true; fire('reload'); return; }
      const was = waiting, first = !ready;
      // Un message parti avant le dernier ordre ne doit pas l'annuler.
      if (m.seq >= seq) {
        time = m.t;
        if (m.play === paused && !m.end) { paused = !m.play; fire(paused ? 'pause' : 'play'); if (!paused && !m.wait) fire('playing'); }
      }
      buffered = m.b;
      waiting = !!m.wait;
      if (!waiting && !ready) { ready = true; fire('loadedmetadata'); }
      if (waiting && !was) fire('waiting');
      if (!waiting && (was || first)) { fire('canplay'); if (!paused) fire('playing'); }
      fire('progress');
      fire('timeupdate');
      if (m.end && !ended) { ended = true; paused = true; fire('pause'); fire('ended'); }
    }

    const ranges = function (from, to) {
      return { length: ready ? 1 : 0, start: function () { return from(); }, end: function () { return to(); } };
    };
    Object.defineProperties(el, {
      src: {
        get: function () { return el.getAttribute('src') || ''; },
        set: function (v) {
          el.setAttribute('src', v);
          active = self;
          self.id = ++ids;
          token++;
          time = el.startAt || 0;
          el.startAt = 0;
          buffered = time;
          paused = true; ended = false; waiting = true; ready = false; audio = null; image = -1;
          pending = true;
          Promise.resolve().then(flush);
        }
      },
      currentTime: {
        get: function () { return time; },
        set: function (v) { time = v; ended = false; if (!pending) { app.seek(v, ++seq); later('seeked'); } }
      },
      // Comme une balise : 0 rien, 2 en train de charger, 4 prêt. Le salon s'en sert pour savoir qui attendre.
      readyState: { get: function () { return !ready ? 0 : waiting ? 2 : 4; } },
      paused: { get: function () { return paused; } },
      ended: { get: function () { return ended; } },
      buffered: { get: function () { return ranges(function () { return time; }, function () { return buffered; }); } },
      // Un flux converti ne se parcourt pas : le lecteur du site le redemande à la bonne position.
      seekable: { get: function () { return { length: 0, end: function () { return 0; } }; } },
      playbackRate: { get: function () { return rate; }, set: function (v) { rate = v; if (!pending) app.rate(v); } },
      volume: { get: function () { return volume; }, set: function (v) { volume = v; } },
      muted: { get: function () { return muted; }, set: function (v) { muted = v; } }
    });

    el.play = function () {
      if (paused) { paused = false; ended = false; later('play'); }
      if (!pending && active === self) app.play(++seq);
      return Promise.resolve();
    };
    el.pause = function () {
      if (paused) return;
      paused = true;
      if (!pending && active === self) app.pause(++seq);
      later('pause');
    };
    // video.removeAttribute('src') puis video.load() : on ferme le lecteur du téléphone.
    el.load = function () {
      if (el.getAttribute('src') || active !== self) return;
      token++;
      pending = false;
      active = null;
      app.close();
    };
    el.detach = function () { token++; pending = false; if (active === self) active = null; };
    el.selectAudio = function (i, lang) { audio = { i: i, lang: lang || '' }; if (!pending && active === self) app.audio(i, audio.lang); };
    el.selectImageSub = function (n) { image = n; if (!pending && active === self) app.imageSubtitle(n); };
    return el;
  };
})();
