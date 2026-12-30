// Le lecteur : panneaux opaques et nets ; seul le bouton retour est en verre.
(function () {
  'use strict';

  const V = window.Bostream;
  const api = V.api, store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc;

  const clock = function (s) {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  };
  const code = function (s, e) { return 'S' + String(s).padStart(2, '0') + 'E' + String(e).padStart(2, '0'); };

  const LANGS = { fre: 'Français', fra: 'Français', eng: 'Anglais', jpn: 'Japonais', spa: 'Espagnol', ger: 'Allemand', deu: 'Allemand', ita: 'Italien', kor: 'Coréen', por: 'Portugais', chi: 'Chinois', zho: 'Chinois', rus: 'Russe', ara: 'Arabe', dut: 'Néerlandais', und: 'Langue inconnue' };
  const lang = function (l) { return LANGS[l] || String(l).toUpperCase(); };
  const MIME = { h264: 'video/mp4; codecs="avc1.640028"', hevc: 'video/mp4; codecs="hvc1.1.6.L120.90"', av1: 'video/mp4; codecs="av01.0.08M.10"', vp9: 'video/mp4; codecs="vp09.00.40.08"' };
  const canCopy = function (codec) {
    return !!(MIME[codec] && window.MediaSource && MediaSource.isTypeSupported(MIME[codec]));
  };

  const stamp = function (t) {
    const p = t.trim().replace(',', '.').split(':').map(Number);
    return p.reduce(function (a, b) { return a * 60 + b; }, 0);
  };
  function parseVtt(text) {
    return text.replace(/\r/g, '').split(/\n\n+/).map(function (block) {
      const lines = block.split('\n');
      const i = lines.findIndex(function (l) { return l.indexOf('-->') !== -1; });
      if (i < 0) return null;
      const t = lines[i].split('-->');
      return { from: stamp(t[0]), to: stamp(t[1].trim().split(' ')[0]), text: lines.slice(i + 1).join('\n').replace(/<[^>]*>|\{[^}]*\}/g, '').trim() };
    }).filter(function (c) { return c && c.text; });
  }

  const btn = function (act, icon, label, extra) {
    return '<button type="button" class="pl__btn' + (extra ? ' ' + extra : '') + '" data-p="' + act + '" aria-label="' + label + '" title="' + label + '">' + icon + '</button>';
  };
  const skipIcon = function (back) {
    return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      (back ? '<path d="M4 4v5h5"/><path d="M4.6 9A8 8 0 1 1 4 13"/>' : '<path d="M20 4v5h-5"/><path d="M19.4 9A8 8 0 1 0 20 13"/>') +
      '<text x="12" y="15.6" font-size="7.5" font-weight="800" text-anchor="middle" stroke="none" fill="currentColor">10</text></svg>';
  };

  // Les images converties arrivent en morceaux (HLS) : la bibliothèque n'est chargée que si besoin.
  let hlsLib = null;
  const hlsScript = function () {
    if (!hlsLib) hlsLib = new Promise(function (ok, ko) {
      const x = document.createElement('script');
      x.src = '/js/vendor/hls.light.min.js';
      x.onload = function () { ok(window.Hls); };
      x.onerror = function () { hlsLib = null; x.remove(); ko(new Error('Le lecteur n’a pas pu se charger')); };
      document.head.appendChild(x);
    });
    return hlsLib;
  };

  // Dans l'application : gros boutons au centre, choix visibles en bas.
  const chip = function (act, icon, text, extra) {
    return '<button type="button" class="pl__chip' + (extra ? ' ' + extra : '') + '" data-p="' + act + '">' + icon + '<span>' + text + '</span></button>';
  };
  const appLayout = function () {
    return '<div class="pl is-loading is-app" tabindex="-1">' +
      '<div class="pl__art"></div>' +
      '<div class="pl__video"></div>' +
      '<div class="pl__subs" aria-live="off"></div>' +
      '<div class="pl__spin"><span class="spinner"></span><p></p></div>' +
      '<header class="pl__top"><button class="orb glass" type="button" data-act="watch-back" aria-label="Retour">' + I.back + '</button>' +
        '<div class="pl__names"><strong></strong><span></span></div><span class="pl__space"></span>' + btn('fill', I.full, 'Remplir l’écran', 'pl__fill') + '</header>' +
      '<div class="pl__center">' + btn('back', skipIcon(true), 'Reculer de 10 secondes') + btn('toggle', I.play, 'Lecture', 'pl__main') + btn('forward', skipIcon(false), 'Avancer de 10 secondes') + '</div>' +
      '<div class="pl__flash" aria-hidden="true"></div>' +
      '<button type="button" class="pl__skip" data-p="skip" hidden></button><div class="pl__next" hidden></div>' +
      '<div class="pl__bottom">' +
        '<div class="pl__times"><span class="pl__time"><b>0:00</b></span><span class="pl__total">--:--</span></div>' +
        '<div class="pl__line" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0"><span class="pl__rail"><i class="pl__buf"></i><i class="pl__done"></i></span><i class="pl__knob"></i><b class="pl__tip"></b></div>' +
        '<div class="pl__row">' +
          chip('quality', I.gauge, 'Qualité <b class="pl__q"></b>') + chip('tracks', I.subs, 'Audio et sous-titres') +
          chip('episodes', I.playlist, 'Épisodes', 'pl__epsbtn') + chip('next', I.next, 'Épisode suivant', 'pl__nextbtn') + chip('settings', I.gears, 'Plus') +
        '</div>' +
      '</div>' +
      '<aside class="pl__panel" hidden></aside>' +
    '</div>';
  };

  function mount(page, slug, ep, wanted) {
    // Application à jour : l'image est lue par le téléphone, la page porte les commandes.
    const app = V.nativeVideo ? window.BostreamNative : null;
    page.classList.add('page--watch');
    page.innerHTML = app ? appLayout() :
      '<div class="pl is-loading" tabindex="-1">' +
        '<div class="pl__art"></div>' +
        '<video class="pl__video" playsinline></video>' +
        '<div class="pl__subs" aria-live="off"></div>' +
        '<div class="pl__spin"><span class="spinner"></span><p></p></div>' +
        '<header class="pl__top"><button class="orb glass" type="button" data-act="watch-back" aria-label="Retour">' + I.back + '</button>' +
          '<div class="pl__names"><strong></strong><span></span></div></header>' +
        '<div class="pl__flash" aria-hidden="true"></div>' +
        '<button type="button" class="pl__skip" data-p="skip" hidden></button><div class="pl__next" hidden></div>' +
        '<div class="pl__bottom">' +
          '<div class="pl__line" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0"><span class="pl__rail"><i class="pl__buf"></i><i class="pl__done"></i></span><i class="pl__knob"></i><b class="pl__tip"></b></div>' +
          '<div class="pl__row">' +
            btn('toggle', I.play, 'Lecture', 'pl__main') + btn('back', skipIcon(true), 'Reculer de 10 secondes') + btn('forward', skipIcon(false), 'Avancer de 10 secondes') +
            '<div class="pl__vol">' + btn('mute', I.volume, 'Couper le son') + '<input type="range" min="0" max="1" step="0.02" aria-label="Volume"></div>' +
            '<span class="pl__time"><b>0:00</b><span> / </span><span class="pl__total">--:--</span></span>' +
            '<span class="pl__space"></span>' +
            btn('next', I.next, 'Épisode suivant', 'pl__nextbtn') + btn('episodes', I.playlist, 'Épisodes', 'pl__epsbtn') +
            btn('subs', I.subs, 'Sous-titres') + btn('settings', I.gears, 'Réglages') + btn('pip', I.screen, 'Image dans l’image', 'pl__pip') + btn('full', I.full, 'Plein écran') +
          '</div>' +
        '</div>' +
        '<aside class="pl__panel" hidden></aside>' +
      '</div>';
    V.glass(page);
    if (app) {
      V.nativeVideo($('.pl__video', page));
      document.documentElement.classList.add('is-app-video');
      app.watch(true);
    }

    const root = $('.pl', page), video = $('.pl__video', page), panel = $('.pl__panel', page), subsBox = $('.pl__subs', page);
    const line = $('.pl__line', page), message = $('.pl__spin p', page), vol = $('.pl__vol input', page);
    const me = store.active() || { prefs: {} };
    const s = {
      it: null, file: null, info: null, offset: 0, audio: 0, sub: -1, cues: [], delay: 0, quality: 'copy',
      subSize: me.prefs.subSize || 100, direct: false, season: null, episode: null, entry: null,
      subColor: me.prefs.subColor || 'blanc', subBack: !!me.prefs.subBack, thumbs: null, episodes: [], dead: false, seekRun: 0, saved: 0, view: 'main', nextTimer: null, want: true, nativeAt: null, webOnly: false, chaining: false, from: 'main', retries: 0, filled: false,
      srcRun: -1, ready: false, sync: null
    };
    const match = /^S(\d+)E(\d+)$/i.exec(ep || '');
    if (match) { s.season = +match[1]; s.episode = +match[2]; }

    let volume = +localStorage.getItem('bostream:volume');
    if (!(volume >= 0 && volume <= 1) || localStorage.getItem('bostream:volume') === null) volume = 1;
    video.volume = volume;
    if (vol) vol.value = volume;

    const duration = function () { return (s.info && s.info.duration) || 0; };
    const now = function () { return s.offset + (video.currentTime || 0); };
    const busy = function (text) { root.classList.add('is-loading'); message.textContent = text || ''; };

    /* ---------- Chargement du flux ---------- */

    /* ---------- HLS : image convertie au rythme de la lecture, par la puce vidéo de la maison ---------- */

    // Safari le lit tout seul ; les autres passent par hls.js ; sans l'un ni l'autre, on garde le flux continu.
    const nativeHls = /Apple/.test(navigator.vendor) && !!(video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl'));
    const hlsOk = !app && (nativeHls || !!(window.MediaSource || window.ManagedMediaSource));
    const stopRemote = function (id) { store.server('hls/stop', 'POST', { s: id }).catch(function () {}); };
    function dropHls() {
      if (s.hls) { s.hls.destroy(); s.hls = null; }
      if (s.hlsId) { stopRemote(s.hlsId); s.hlsId = null; }
    }
    function loadHls(run, at) {
      s.offset = at;
      draw();
      busy('Préparation de la vidéo…');
      store.server('hls/start?f=' + s.file + '&a=' + s.audio + '&t=' + at.toFixed(3) + '&h=' + s.quality).then(function (r) {
        if (run !== s.seekRun || s.dead) { stopRemote(r.id); return; }
        s.hlsId = r.id;
        const go = function () { s.srcRun = run; video.playbackRate = s.rate || 1; if (s.want) start(); };
        if (nativeHls) { video.src = r.url; go(); return; }
        return hlsScript().then(function (Hls) {
          if (run !== s.seekRun || s.dead) return;
          const h = s.hls = new Hls({ startPosition: 0, maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 60 });
          let mended = false;
          h.on(Hls.Events.ERROR, function (e, data) {
            if (!data.fatal || s.dead || s.hls !== h) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mended) { mended = true; h.recoverMediaError(); return; }
            if (s.retries++ < 2) load(now()); else busy('La lecture a échoué. Choisis la qualité Originale, ou réessaie.');
          });
          h.loadSource(r.url);
          h.attachMedia(video);
          go();
        });
      }).catch(function (e) { if (run === s.seekRun && !s.dead) busy(e.message); });
    }

    // Rend la position où l'image repart réellement (en copie : l'image clé qui précède).
    function load(at) {
      const run = ++s.seekRun;
      s.ready = false;
      at = ui.clamp(at || 0, 0, Math.max(0, duration() - 2));
      busy('');
      paintQuality();
      dropHls();
      if (s.direct) {
        s.offset = 0;
        s.srcRun = run;
        if (app) video.startAt = at;
        video.src = '/api/play/direct?f=' + s.file;
        if (app) {
          appTracks();
          video.playbackRate = s.rate || 1;
        } else video.addEventListener('loadedmetadata', function () { if (run === s.seekRun) video.currentTime = at; }, { once: true });
        if (s.want) start();
        return Promise.resolve(at);
      }
      if (s.quality !== 'copy' && hlsOk) { loadHls(run, at); return Promise.resolve(at); }
      // En copie, l'image ne peut repartir que d'une image clé : on demande laquelle.
      const from = s.quality === 'copy' && at > 0
        ? store.server('play/keyframe?f=' + s.file + '&t=' + at.toFixed(2)).then(function (r) { return r.t; }, function () { return at; })
        : Promise.resolve(at);
      s.offset = at;
      draw();
      return from.then(function (t) {
        if (run !== s.seekRun || s.dead) return t;
        s.offset = t;
        s.srcRun = run;
        const q = new URLSearchParams({ f: s.file, a: s.audio, t: (t ? t + (s.quality === 'copy' ? .05 : 0) : 0).toFixed(3), h: s.quality === 'copy' ? 0 : s.quality, pass: app || V.dolby ? 1 : 0 });
        video.src = '/api/play/stream?' + q;
        video.playbackRate = s.rate || 1;
        if (s.want) start();
        return t;
      });
    }

    function paintQuality() {
      const q = $('.pl__q', page);
      if (q) q.textContent = s.quality === 'copy' ? 'Originale' : s.quality + 'p';
    }
    // Le fichier d'origine porte toutes ses pistes : le téléphone en change sans recharger.
    function appTracks() {
      const a = s.info.audio[s.audio];
      if (a) video.selectAudio(s.audio, a.lang);
      video.selectImageSub(imageRank(s.sub));
    }
    // Rang d'un sous-titre « image » parmi ceux du fichier ; -1 si ce n'en est pas un.
    function imageRank(i) {
      const x = i >= 0 && s.info.subs[i];
      return !x || x.text ? -1 : s.info.subs.filter(function (y) { return !y.text && y.i < i; }).length;
    }

    function start() {
      const p = video.play();
      if (p) p.catch(function (e) {
        root.classList.remove('is-loading'); root.classList.add('is-paused');
        // Le navigateur refuse de démarrer seul : dans un salon, on demande le geste qu'il attend.
        if (s.sync && e && e.name === 'NotAllowedError') s.sync.blocked();
      });
    }

    function inBuffer(t) {
      const local = t - s.offset;
      // En HLS, tout ce qui est déjà fabriqué se rejoint sans rien relancer.
      if (s.hlsId && local >= 0 && local < (video.duration || 0) - 2) return true;
      for (let i = 0; i < video.buffered.length; i++) {
        if (local >= video.buffered.start(i) && local < video.buffered.end(i) - 1) {
          const sk = video.seekable;
          if (s.direct || (sk.length && local <= sk.end(sk.length - 1))) return true;
        }
      }
      return false;
    }
    function seek(t) {
      if (!s.info) return Promise.resolve(t);
      t = ui.clamp(t, 0, duration() - 1);
      followSubs(t);
      // Déjà chargé : saut immédiat. Sinon on redemande le flux à cet endroit.
      if (inBuffer(t)) { video.currentTime = t - s.offset; draw(); return Promise.resolve(t); }
      if (s.direct) { video.currentTime = t; return Promise.resolve(t); }
      return load(t);
    }
    // Un saut demandé ici : le salon le suit, avec la position où l'image a réellement atterri.
    function userSeek(t) {
      const sync = s.sync;
      if (!sync) { seek(t); return; }
      if (!sync.allow()) { draw(); return; }
      sync.seeking();
      seek(t).then(function (at) { sync.moved(at); });
    }
    // Plusieurs appuis rapides sur ±10 s ne relancent le flux qu'une fois.
    let pendingSeek = null, seekTimer = 0;
    function nudge(d) {
      pendingSeek = ui.clamp((pendingSeek === null ? now() : pendingSeek) + d, 0, duration() - 1);
      flash((d > 0 ? '+' : '−') + Math.abs(d) + ' s', d > 0 ? 'right' : 'left');
      clearTimeout(seekTimer);
      seekTimer = setTimeout(function () { const t = pendingSeek; pendingSeek = null; userSeek(t); }, 260);
      draw();
    }
    function flash(text, side) {
      const f = $('.pl__flash', page);
      f.textContent = text;
      f.dataset.side = side || '';
      f.classList.remove('is-on');
      void f.offsetWidth;
      f.classList.add('is-on');
    }

    /* ---------- Affichage ---------- */

    // « Passer l'intro » : le bouton n'apparaît que pendant le passage repéré par les chapitres du fichier.
    const SKIP_TEXT = { intro: 'Passer l’intro', recap: 'Passer le récap', credits: 'Passer le générique' };
    function skipNow(t) {
      const list = (s.info && s.info.skips) || [];
      return list.find(function (x) { return t >= x.start - 0.5 && t < x.end - 1.5; }) || null;
    }
    function skipButton(t) {
      const b = $('.pl__skip', page);
      if (!b) return;
      const seg = skipNow(t);
      if (!seg) { if (!b.hidden) b.hidden = true; return; }
      if (b.dataset.kind !== seg.kind) { b.dataset.kind = seg.kind; b.innerHTML = '<span>' + SKIP_TEXT[seg.kind] + '</span>' + I.next; }
      if (b.hidden) b.hidden = false;
    }
    function draw() {
      const d = duration();
      const t = pendingSeek !== null ? pendingSeek : dragging !== null ? dragging : now();
      const pct = d ? ui.clamp(t / d * 100, 0, 100) : 0;
      skipButton(now());
      $('.pl__done', page).style.width = pct + '%';
      $('.pl__knob', page).style.left = pct + '%';
      const end = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
      $('.pl__buf', page).style.width = (d ? Math.min(100, (s.offset + end) / d * 100) : 0) + '%';
      $('.pl__time b', page).textContent = clock(t);
      $('.pl__total', page).textContent = d ? clock(d) : '--:--';
      line.setAttribute('aria-valuemax', Math.round(d));
      line.setAttribute('aria-valuenow', Math.round(t));
      line.setAttribute('aria-valuetext', clock(t));
      cue(t);
    }
    let shownCue = '';
    function cue(t) {
      const x = t - s.delay;
      const text = s.sub >= 0 ? s.cues.filter(function (c) { return x >= c.from && x <= c.to; }).map(function (c) { return c.text; }).join('\n') : '';
      if (text === shownCue) return;
      shownCue = text;
      subsBox.innerHTML = text ? '<span>' + esc(text).replace(/\n/g, '<br>') + '</span>' : '';
    }
    let raf = 0;
    (function tick() {
      if (s.dead) return;
      raf = requestAnimationFrame(tick);
      if (!video.paused) draw();
    })();

    /* ---------- Sous-titres ---------- */

    function setSub(i) {
      s.sub = i;
      s.cues = [];
      if (s.subAbort) s.subAbort.abort();
      s.subAbort = null;
      cue(now());
      if (app && s.direct) video.selectImageSub(imageRank(i));
      if (i < 0 || !s.info.subs[i].text) return;
      readSubs(now());
    }
    // Les sous-titres arrivent en continu à partir de l'endroit regardé.
    function readSubs(from) {
      if (s.subAbort) s.subAbort.abort();
      const ctl = s.subAbort = new AbortController();
      const i = s.sub;
      s.subFrom = from;
      s.subTo = from;
      s.subEnded = false;
      const extUrl = s.info.subs[i] && s.info.subs[i].ext;
      fetch(extUrl || '/api/play/sub?f=' + s.file + '&i=' + i + '&t=' + Math.floor(from), { signal: ctl.signal }).then(function (r) {
        if (!r.ok) throw new Error('Ces sous-titres n’ont pas pu être lus');
        const reader = r.body.getReader(), text = new TextDecoder();
        let buf = '';
        return (function pump() {
          return reader.read().then(function (x) {
            if (ctl.signal.aborted) return null;
            buf += x.value ? text.decode(x.value, { stream: true }) : '';
            const cut = x.done ? buf.length : buf.replace(/\r/g, '').lastIndexOf('\n\n');
            if (cut > 0) {
              const clean = buf.replace(/\r/g, '');
              const found = parseVtt(clean.slice(0, x.done ? clean.length : cut));
              buf = x.done ? '' : clean.slice(cut);
              if (found.length) {
                s.cues = s.cues.concat(found);
                s.subTo = Math.max(s.subTo, found[found.length - 1].to);
                draw();
              }
            }
            if (x.done) { s.subEnded = true; return null; }
            return pump();
          });
        })();
      }).catch(function (e) { if (!ctl.signal.aborted) V.toast(e.message); });
    }
    // Après un grand saut, on reprend la lecture des sous-titres au bon endroit.
    function followSubs(t) {
      if (s.sub < 0 || !s.info.subs[s.sub].text) return;
      if (t < s.subFrom - 5 || (!s.subEnded && t > s.subTo + 180)) { s.cues = []; readSubs(t); }
    }

    /* ---------- Reprise ---------- */

    function remember(quiet) {
      if (!s.it || !s.info || !duration()) return;
      const t = s.nativeAt !== null ? s.nativeAt : now();
      if (t < 30) return;
      if (t > duration() * .95) {
        // Terminé : on propose l'épisode suivant à la reprise, sinon on retire le titre.
        const n = following();
        if (n) store.setProgress(s.it, { t: 0, d: 0, season: n.season, episode: n.episode }, quiet);
        else store.removeProgress(s.it);
        return;
      }
      store.setProgress(s.it, { t: Math.round(t), d: Math.round(duration()), file: s.file, season: s.season, episode: s.episode }, quiet);
    }

    function following() {
      if (!s.entry || s.season === null) return null;
      return s.entry.files.filter(function (f) { return f.season > s.season || (f.season === s.season && f.episode > s.episode); })
        .sort(function (a, b) { return a.season - b.season || a.episode - b.episode; })[0] || null;
    }
    function goEpisode(f) {
      let path = '/lecture/' + slug + '/' + code(f.season, f.episode);
      if (s.sync) {
        const file = f.file || (V.library.pick(s.entry, f.season, f.episode) || {}).file;
        if (!s.sync.episode(path, file, V.party.item(s.it, f.season, f.episode))) return;
        path += '?salon=' + V.party.code();
      }
      if (app) s.chaining = true;
      V.replaceWatch(path);
    }

    function nextCard() {
      const n = following();
      const box = $('.pl__next', page);
      if (!n || !box.hidden || s.noNext) return;
      let left = 10;
      const paint = function () {
        box.innerHTML = '<p>Épisode suivant dans <b>' + left + ' s</b></p><strong>' + code(n.season, n.episode) + '</strong>' +
          '<div><button type="button" class="btn btn--primary" data-p="next">' + I.play + '<span>Lire maintenant</span></button><button type="button" class="btn btn--plain" data-p="stay">Rester ici</button></div>';
      };
      box.hidden = false;
      paint();
      // Sans enchaînement automatique, on propose sans compter à rebours.
      if (me.prefs.autoNext === false) { $('p', box).textContent = 'Épisode suivant'; return; }
      s.nextTimer = setInterval(function () {
        if (video.paused && !video.ended) return;
        left--;
        if (left <= 0) { clearInterval(s.nextTimer); goEpisode(n); return; }
        paint();
      }, 1000);
    }
    const hideNext = function () { clearInterval(s.nextTimer); $('.pl__next', page).hidden = true; };

    /* ---------- Panneau de réglages ---------- */

    const qualities = function () {
      const h = (s.info.video && s.info.video.height) || 1080;
      const trouble = app ? ' · lue par le téléphone' : s.info.video && !canCopy(s.info.video.codec) ? ' · illisible sur ce navigateur' : '';
      const out = [['copy', 'Originale', (h >= 1500 ? '4K' : h + 'p') + ' · ' + String(s.info.bitrate).replace('.', ',') + ' Mbit/s' + trouble]];
      [1080, 720, 480].forEach(function (x) {
        // Dans l'application, inutile de proposer plus grand que la source.
        if (x <= s.info.transcodeMax && x <= (app ? h : Math.max(h, 1080))) out.push([String(x), x + 'p', s.info.video && s.info.video.width > 2000 ? 'Convertie par le serveur · une source 4K risque de saccader' : 'Convertie par le serveur']);
      });
      return out;
    };
    const audioName = function (a) {
      return lang(a.lang) + (a.title ? ' · ' + a.title : '') + ' · ' + (a.channels > 2 ? a.channels - 1 + '.1' : 'stéréo');
    };
    const imageSubs = function () { return !!app && s.direct; };
    const subName = function (x) { return lang(x.lang) + (x.title ? ' · ' + x.title : '') + (x.forced ? ' · forcés' : '') + (x.text ? '' : imageSubs() ? ' (image)' : app ? ' (image, en qualité Originale)' : ' (image, non affichables)'); };

    function paintPanel() {
      if (panel.hidden || !s.info) return;
      if (s.subsOnline === undefined && !me.kid) { s.subsOnline = false; store.server('subs/state').then(function (r) { s.subsOnline = !!r.ready; s.castOk = !!r.cast; if (!panel.hidden) paintPanel(); }, function () {}); }
      const v = s.view;
      const direct = v === 'main' || v === 'episodes' || v === 'tracks' || (app && v === s.from);
      const head = function (title) { return '<header>' + (direct ? '' : '<button type="button" class="pl__btn" data-view="main" aria-label="Revenir">' + I.left + '</button>') + '<h2>' + title + '</h2><button type="button" class="pl__btn" data-p="close" aria-label="Fermer">' + I.close + '</button></header>'; };
      const opt = function (kind, value, label, note, on, off) {
        return '<button type="button" class="opt' + (on ? ' is-on' : '') + '" data-set="' + kind + '" data-v="' + value + '"' + (off ? ' disabled' : '') + '><i>' + (on ? I.check : '') + '</i><span>' + esc(label) + (note ? '<small>' + esc(note) + '</small>' : '') + '</span></button>';
      };
      const nav = function (view, icon, label, value) {
        return '<button type="button" class="opt opt--nav" data-view="' + view + '">' + icon + '<span>' + label + '</span><em>' + esc(value) + '</em>' + I.right + '</button>';
      };
      let html = '';
      if (v === 'main') {
        const q = qualities().find(function (x) { return x[0] === s.quality; }) || qualities()[0];
        html = head('Réglages') +
          nav('quality', I.gauge, 'Qualité', q[1]) +
          nav('audio', I.audio, 'Audio', s.info.audio[s.audio] ? lang(s.info.audio[s.audio].lang) : 'Aucun') +
          nav('subs', I.subs, 'Sous-titres', s.sub < 0 ? 'Désactivés' : lang(s.info.subs[s.sub].lang)) +
          nav('style', I.edit, 'Apparence des sous-titres', s.subSize + ' %') +
          (s.sync ? '' : nav('speed', I.clock, 'Vitesse', (s.rate || 1) === 1 ? 'Normale' : (s.rate + '×').replace('.', ','))) +
          nav('version', I.folder, 'Version du fichier', s.entry ? String(versionsHere().length) : '1') +
          (app || me.kid || !s.castOk || s.sync ? '' : nav('cast', I.tv, 'Diffuser sur une télé', s.castTo ? s.castTo.name : 'Réseau de la maison')) +
          (!V.party || !V.party.ok() ? '' : s.sync
            ? '<button type="button" class="opt opt--nav" data-p="partyPanel">' + I.users + '<span>Regarder ensemble</span><em>Salon ' + V.party.code() + '</em>' + I.right + '</button>'
            : nav('party', I.users, 'Regarder ensemble', 'Inviter')) +
          nav('infos', I.info, 'Informations', s.direct ? 'Lecture directe' : s.quality === 'copy' ? 'Image d’origine' : 'Convertie');
      } else if (v === 'quality') {
        html = head('Qualité') + qualities().map(function (x) { return opt('quality', x[0], x[1], x[2], s.quality === x[0]); }).join('');
      } else if (v === 'audio') {
        html = head('Audio') + (s.info.audio.map(function (a) { return opt('audio', a.i, audioName(a), a.codec.toUpperCase(), s.audio === a.i); }).join('') || '<p class="pl__none">Aucune piste audio.</p>');
      } else if (v === 'subs') {
        html = head('Sous-titres') + subList();
      } else if (v === 'tracks') {
        html = head('Audio et sous-titres') + '<div class="pl__cols"><section><h3>Audio</h3>' +
          (s.info.audio.map(function (a) { return opt('audio', a.i, audioName(a), a.codec.toUpperCase(), s.audio === a.i); }).join('') || '<p class="pl__none">Aucune piste audio.</p>') +
          '</section><section><h3>Sous-titres</h3>' + subList() + nav('style', I.edit, 'Apparence', s.subSize + ' %') + '</section></div>';
      } else if (v === 'style') {
        html = head('Apparence des sous-titres') +
          '<div class="stepper"><span>Taille</span><button type="button" data-set="size" data-v="-10" aria-label="Plus petit">' + I.minus + '</button><b>' + s.subSize + ' %</b><button type="button" data-set="size" data-v="10" aria-label="Plus grand">' + I.plus + '</button></div>' +
          '<div class="stepper"><span>Décalage</span><button type="button" data-set="delay" data-v="-0.25" aria-label="Plus tôt">' + I.minus + '</button><b>' + (s.delay > 0 ? '+' : '') + String(s.delay).replace('.', ',') + ' s</b><button type="button" data-set="delay" data-v="0.25" aria-label="Plus tard">' + I.plus + '</button></div>' +
          opt('back', s.subBack ? 0 : 1, 'Fond derrière le texte', '', !!s.subBack);
      } else if (v === 'subsearch') {
        if (s.ext === undefined) {
          s.ext = null;
          const q = new URLSearchParams({ type: s.it.type, id: s.it.id, season: s.season || 1, episode: s.episode || 1, lang: 'fr,en' });
          store.server('subs/search?' + q).then(function (l) { s.ext = l; }, function (e) { s.ext = []; V.toast(e.message); }).then(function () { if (s.view === 'subsearch') paintPanel(); });
        }
        html = head('Sous-titres en ligne') + (s.ext === null ? '<p class="pl__none">Recherche…</p>' : s.ext.length ? s.ext.map(function (x) {
          return opt('ext', x.id, ({ fr: 'Français', en: 'Anglais' }[x.lang] || lang(x.lang)) + (x.hi ? ' · malentendants' : '') + (x.ai ? ' · traduction automatique' : ''), x.release + ' · ' + x.downloads + ' téléchargements', false);
        }).join('') : '<p class="pl__none">Aucun sous-titre trouvé.</p>');
      } else if (v === 'speed') {
        html = head('Vitesse') + [.5, .75, 1, 1.25, 1.5, 1.75, 2].map(function (x) { return opt('speed', x, x === 1 ? 'Normale' : (x + '×').replace('.', ','), '', (s.rate || 1) === x); }).join('');
      } else if (v === 'version') {
        html = head('Version du fichier') + versionsHere().map(function (f) { return opt('file', f.file, [f.res, f.codec, f.lang.join(' ')].filter(Boolean).join(' · ') || 'Version', f.name + ' · ' + V.size(f.size), f.file === s.file); }).join('') +
          (me.kid || s.sync ? '' : '<button type="button" class="opt opt--nav" data-p="more">' + I.search + '<span>Chercher d’autres versions</span></button>');
      } else if (v === 'cast') {
        if (s.castList === undefined) {
          s.castList = null;
          store.server('cast/devices').then(function (l) { s.castList = l; }, function (e) { s.castList = []; V.toast(e.message); }).then(function () { if (s.view === 'cast') paintPanel(); });
        }
        html = head('Diffuser sur une télé') + (s.castTo ? '<p class="pl__none">En cours sur <b>' + esc(s.castTo.name) + '</b></p>' +
            '<div class="pl__cast"><button type="button" class="pill" data-p="castDo" data-a="pause">Pause</button><button type="button" class="pill" data-p="castDo" data-a="play">Reprendre</button><button type="button" class="pill pill--danger" data-p="castDo" data-a="stop">Arrêter</button></div>' : '') +
          (s.castList === null ? '<p class="pl__none">Recherche des appareils…</p>' : s.castList.length ? s.castList.map(function (d) {
            return '<button type="button" class="opt opt--nav" data-p="castTo" data-d="' + d.id + '" data-n="' + esc(d.name) + '">' + I.tv + '<span>' + esc(d.name) + '</span></button>';
          }).join('') : '<p class="pl__none">Aucune télé ou enceinte compatible DLNA trouvée sur le réseau. Elle doit être allumée et sur le même réseau que le serveur.</p>') +
          '<button type="button" class="opt opt--nav" data-p="castAgain">' + I.search + '<span>Chercher à nouveau</span></button>';
      } else if (v === 'party') {
        html = head('Regarder ensemble') + '<p class="pl__none">Lecture, pause et sauts sont partagés en direct avec ceux que tu invites.</p>' +
          '<button type="button" class="opt opt--nav" data-p="partyCreate">' + I.plus + '<span>Créer un salon sur cette lecture</span></button>';
      } else if (v === 'infos') {
        const vi = s.info.video || {};
        html = head('Informations') + '<dl>' + [['Fichier', s.info.name], ['Taille', V.size(s.info.size)], ['Image', (vi.codec || '?').toUpperCase() + ' ' + vi.width + '×' + vi.height + (vi.hdr ? ' HDR' : '')],
          ['Débit', String(s.info.bitrate).replace('.', ',') + ' Mbit/s'], ['Lecture', s.direct ? 'directe' : s.quality === 'copy' ? 'image copiée, son converti en AAC' : 'convertie en ' + s.quality + 'p']]
          .map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl>';
      } else if (v === 'episodes') {
        html = head('Épisodes') + (s.entry ? s.entry.files.slice().sort(function (a, b) { return a.season - b.season || a.episode - b.episode; })
          .filter(function (f, i, all) { return f.episode && (!i || all[i - 1].season !== f.season || all[i - 1].episode !== f.episode); })
          .map(function (f) {
            const meta = s.episodes.find(function (x) { return x.season_number === f.season && x.episode_number === f.episode; });
            return opt('episode', f.season + '.' + f.episode, code(f.season, f.episode) + (meta ? ' · ' + meta.name : ''), '', f.season === s.season && f.episode === s.episode);
          }).join('') : '');
      }
      panel.classList.toggle('is-wide', v === 'tracks');
      panel.innerHTML = html;
      function subList() {
        return opt('sub', -1, 'Désactivés', '', s.sub < 0) + s.info.subs.map(function (x) { return opt('sub', x.i, subName(x), '', s.sub === x.i, !x.text && !imageSubs()); }).join('') +
          (s.subsOnline ? '<button type="button" class="opt opt--nav" data-view="subsearch">' + I.search + '<span>Chercher en ligne</span></button>' : '');
      }
    }
    const versionsHere = function () {
      return s.entry ? s.entry.files.filter(function (f) { return s.it.type === 'movie' || (f.season === s.season && f.episode === s.episode); }) : [];
    };
    function openPanel(view) {
      if (!s.info) return;
      if (s.sync) s.sync.closePanel();
      if (!panel.hidden && s.view === view) { panel.hidden = true; return; }
      s.view = s.from = view;
      panel.hidden = false;
      paintPanel();
      const on = $('.is-on', panel) || $('button', panel);
      if (on && !app) on.focus({ preventScroll: true });
      wake();
    }

    function apply(kind, value) {
      const at = now();
      if (kind === 'quality') {
        s.quality = value;
        // Dans l'application, « Originale » est toujours le fichier lui-même.
        s.direct = !!app && value === 'copy';
        if (!s.direct && imageRank(s.sub) >= 0) { s.sub = -1; V.toast('Sous-titres image : disponibles en qualité Originale seulement'); }
        load(at);
      }
      else if (kind === 'audio') {
        s.audio = +value;
        if (app && s.direct) appTracks(); else { s.direct = false; load(at); }
      }
      else if (kind === 'sub') setSub(+value);
      else if (kind === 'ext') {
        const x = (s.ext || []).find(function (y) { return y.id === String(value); });
        if (!x) return;
        const i = s.info.subs.length;
        s.info.subs.push({ i: i, lang: x.lang, title: 'En ligne', codec: 'srt', text: true, forced: false, ext: '/api/subs/get?id=' + encodeURIComponent(x.id) });
        s.view = 'subs';
        setSub(i);
        paintPanel();
        V.toast('Sous-titres chargés');
      }
      else if (kind === 'size') { s.subSize = ui.clamp(s.subSize + +value, 60, 200); styleSubs(); savePrefs({ subSize: s.subSize }); }
      else if (kind === 'delay') { s.delay = Math.round((s.delay + +value) * 100) / 100; shownCue = null; draw(); }
      else if (kind === 'back') { s.subBack = !!+value; styleSubs(); savePrefs({ subBack: s.subBack }); }
      else if (kind === 'speed') { s.rate = +value; video.playbackRate = s.rate; }
      else if (kind === 'file') { if (value !== s.file) { if (s.sync) s.sync.version(value); open(value, at); } }
      else if (kind === 'episode') { const p = value.split('.'); goEpisode({ season: +p[0], episode: +p[1] }); return; }
      paintPanel();
    }
    function styleSubs() {
      subsBox.style.setProperty('--sub', s.subSize / 100);
      subsBox.classList.toggle('has-back', !!s.subBack);
      subsBox.dataset.color = s.subColor;
    }
    function savePrefs(patch) {
      if (me.id) store.server('profiles/' + me.id, 'PUT', { prefs: patch }).then(function (p) { Object.assign(me, p); }).catch(function () {});
    }

    /* ---------- Commandes ---------- */

    function toggle() {
      if (!s.info || (s.sync && !s.sync.allow())) return;
      if (video.paused) { s.want = true; if (video.ended) { if (s.sync) userSeek(0); else load(0); } else { start(); if (s.sync) s.sync.gesture(); } if (!app) flash('▶'); }
      else { s.want = false; video.pause(); if (s.sync) s.sync.gesture(); if (!app) flash('❚❚'); }
    }
    function full() {
      const no = function () { V.toast('Plein écran refusé par le navigateur'); };
      if (document.fullscreenElement) document.exitFullscreen();
      else if (root.requestFullscreen) root.requestFullscreen().catch(no);
      // Safari sur iPhone : seule la vidéo sait passer en plein écran (et refuse tant qu'elle n'est pas chargée).
      else { try { video.webkitEnterFullscreen(); } catch (e) { no(); } }
    }
    const actions = {
      toggle: toggle,
      back: function () { nudge(-10); },
      forward: function () { nudge(10); },
      mute: function () { video.muted = !video.muted; },
      next: function () { const n = following(); if (n) goEpisode(n); },
      stay: function () { s.noNext = true; hideNext(); },
      castAgain: function () { s.castList = undefined; paintPanel(); },
      castTo: function (e) {
        const b = e && e.target ? e.target.closest('[data-d]') : null;
        if (!b) return;
        V.toast('Envoi vers ' + b.dataset.n + '…');
        store.server('cast/play', 'POST', { device: b.dataset.d, f: s.file, t: Math.round(now()), title: s.it.title })
          .then(function () { s.castTo = { id: b.dataset.d, name: b.dataset.n }; video.pause(); paintPanel(); V.toast('Diffusion lancée sur ' + b.dataset.n); })
          .catch(function (x) { V.toast(x.message); });
      },
      castDo: function (e) {
        const b = e && e.target ? e.target.closest('[data-a]') : null;
        if (!b || !s.castTo) return;
        store.server('cast/control', 'POST', { device: s.castTo.id, action: b.dataset.a }).then(function () { if (b.dataset.a === 'stop') { s.castTo = null; paintPanel(); } }).catch(function (x) { V.toast(x.message); });
      },
      partyCreate: function () {
        V.party.create({ path: location.pathname, file: s.file, item: V.party.item(s.it, s.season, s.episode) }).then(function (r) {
          return V.party.connect(r.code).then(function () {
            if (s.dead) return;
            V.rename(location.pathname + '?salon=' + r.code);
            panel.hidden = true;
            s.rate = 1;
            s.sync = V.party.attach(syncPlayer, { lead: true });
            s.sync.openPanel();
          });
        }).catch(function (e) { V.toast(e.message); });
      },
      partyPanel: function () { panel.hidden = true; if (s.sync) s.sync.openPanel(); },
      skip: function () {
        const seg = skipNow(now());
        if (!seg) return;
        // Un générique de fin qui va jusqu'au bout : on passe à la suite plutôt que de rester sur une image fixe.
        if (seg.kind === 'credits' && duration() - seg.end < 5 && following()) { goEpisode(following()); return; }
        userSeek(seg.end);
      },
      episodes: function () { openPanel('episodes'); },
      subs: function () { openPanel('subs'); },
      settings: function () { openPanel('main'); },
      quality: function () { openPanel('quality'); },
      tracks: function () { openPanel('tracks'); },
      fill: function () {
        s.filled = !s.filled;
        app.fill(s.filled);
        V.toast(s.filled ? 'L’image remplit l’écran' : 'Image entière');
      },
      close: function () { panel.hidden = true; },
      more: function () { video.pause(); V.sources.open(s.it, s.it.type === 'tv' ? { season: s.season, episode: s.episode } : null); },
      pip: function () {
        (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(function () { V.toast('Indisponible sur cette vidéo'); });
      },
      full: full
    };

    let touchAt = 0, swiped = false;
    root.addEventListener('click', function (e) {
      const p = e.target.closest('[data-p]');
      if (app && (p || e.target.closest('.pl__panel'))) wake();
      if (p) { actions[p.dataset.p](e); return; }
      // Sur l'écran de pause : un clic relance, un appui du doigt ramène les commandes.
      if (card.contains(e.target)) { if (app || e.pointerType === 'touch') wake(); else toggle(); return; }
      const view = e.target.closest('[data-view]');
      if (view) { s.view = view.dataset.view; paintPanel(); return; }
      const set = e.target.closest('[data-set]');
      if (set) { if (!set.disabled) apply(set.dataset.set, set.dataset.v); return; }
      if (e.target !== video && e.target !== subsBox && !e.target.classList.contains('pl__art')) return;
      if (swiped) { swiped = false; return; }
      if (!panel.hidden) { panel.hidden = true; return; }
      // Au doigt : un appui montre les commandes, deux appuis sautent de 10 s. À la souris : pause.
      if (app || e.pointerType === 'touch') {
        const t = performance.now(), x = e.clientX / innerWidth;
        if (t - touchAt < 320 && (x < .35 || x > .65)) nudge(x < .5 ? -10 : 10);
        else if (root.classList.contains('is-idle')) wake();
        else root.classList.add('is-idle');
        touchAt = t;
      } else toggle();
    });
    // Gestes au doigt dans le navigateur : glisser à droite = volume, à gauche = luminosité, maintenir = vitesse ×2.
    (function gestures() {
      if (app) return;
      let g = null, hold = 0, bright = 1;
      const end = function () { clearTimeout(hold); if (g && g.fast) { video.playbackRate = 1; flash('1×', 'right'); } g = null; };
      video.addEventListener('pointerdown', function (e) {
        if (e.pointerType !== 'touch') return;
        g = { x: e.clientX, y: e.clientY, side: e.clientX < innerWidth / 2 ? 'left' : 'right', v: video.volume, b: bright, moved: false, fast: false };
        hold = setTimeout(function () { if (g && !g.moved && !video.paused && !s.sync) { g.fast = true; swiped = true; video.playbackRate = 2; flash('Vitesse ×2', 'right'); } }, 450);
      });
      video.addEventListener('pointermove', function (e) {
        if (!g || g.fast) return;
        const dy = g.y - e.clientY, dx = e.clientX - g.x;
        if (!g.moved && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { g.moved = true; clearTimeout(hold); }
        if (!g.moved) return;
        swiped = true;
        const d = dy / (innerHeight * .6);
        if (g.side === 'right') { video.volume = ui.clamp(g.v + d, 0, 1); flash('Volume ' + Math.round(video.volume * 100) + ' %', 'right'); }
        else { bright = ui.clamp(g.b + d, .3, 1.6); video.style.filter = 'brightness(' + bright + ')'; flash('Luminosité ' + Math.round(bright * 100) + ' %', 'left'); }
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { video.addEventListener(n, end); });
    })();
    video.addEventListener('dblclick', function (e) { if (!app && e.pointerType !== 'touch') full(); });

    let dragging = null;
    const at = function (e) {
      const r = line.getBoundingClientRect();
      return ui.clamp((e.clientX - r.left) / r.width, 0, 1) * duration();
    };
    line.addEventListener('pointerdown', function (e) {
      if (!duration()) return;
      line.setPointerCapture(e.pointerId);
      dragging = at(e);
      root.classList.add('is-scrubbing');
      if (app) preview(dragging);
      draw();
    });
    line.addEventListener('pointermove', function (e) {
      preview(at(e));
    });
    // Aperçu de l'image à l'endroit visé, puis suivi du doigt.
    function preview(t) {
      const tip = $('.pl__tip', page), th = s.thumbs;
      const n = th && th.interval ? Math.min(th.count - 1, Math.floor(t / th.interval)) : -1;
      if (n >= 0 && n < th.ready) {
        let img = $('img', tip);
        if (!img) { tip.innerHTML = '<img alt=""><span></span>'; img = $('img', tip); }
        const src = '/api/trickplay/img?id=' + th.id + '&n=' + n;
        if (img.getAttribute('src') !== src) img.src = src;
        $('span', tip).textContent = clock(t);
        tip.classList.add('has-thumb');
      } else {
        tip.textContent = clock(t);
        tip.classList.remove('has-thumb');
      }
      const pct = (duration() ? t / duration() * 100 : 0) + '%';
      tip.style.left = app ? 'clamp(84px, ' + pct + ', calc(100% - 84px))' : pct;
      if (dragging !== null) { dragging = t; draw(); }
    }
    const endScrub = function () { root.classList.remove('is-scrubbing'); if (app) wake(); };
    line.addEventListener('pointerup', function () {
      if (dragging === null) return;
      const t = dragging;
      dragging = null;
      endScrub();
      hideNext();
      userSeek(t);
    });
    line.addEventListener('pointercancel', function () { dragging = null; endScrub(); });
    if (vol) vol.addEventListener('input', function () { video.muted = false; video.volume = +vol.value; });

    video.addEventListener('volumechange', function () {
      localStorage.setItem('bostream:volume', video.volume);
      $('[data-p="mute"]', page).innerHTML = video.muted || !video.volume ? I.mute : I.volume;
      vol.value = video.muted ? 0 : video.volume;
      vol.style.setProperty('--v', vol.value * 100 + '%');
    });
    if (vol) vol.style.setProperty('--v', volume * 100 + '%');
    const playing = function (on) {
      const b = $('.pl__main', page);
      b.innerHTML = on ? I.pause : I.play;
      b.setAttribute('aria-label', on ? 'Pause' : 'Lecture');
      root.classList.toggle('is-paused', !on);
      wake();
    };
    video.addEventListener('play', function () { playing(true); });
    video.addEventListener('pause', function () { playing(false); remember(true); });
    const settle = function () { if (s.srcRun === s.seekRun) s.ready = true; };
    video.addEventListener('playing', function () { settle(); s.retries = 0; root.classList.remove('is-loading', 'has-art'); playing(true); });
    video.addEventListener('waiting', function () { busy(''); });
    video.addEventListener('canplay', function () { settle(); root.classList.remove('is-loading', 'has-art'); });
    video.addEventListener('progress', draw);
    video.addEventListener('timeupdate', function () {
      if (Date.now() - s.saved > 10000 && !video.paused) { s.saved = Date.now(); remember(true); }
      if (duration() && s.season !== null && now() > duration() - 25) nextCard();
    });
    video.addEventListener('ended', function () {
      // Un flux converti qui s'arrête avant la fin est relancé là où il s'est coupé.
      if (now() < duration() - 15) { load(now()); return; }
      remember();
      nextCard();
    });
    // Au retour dans l'application, un flux converti est redemandé, en pause, là où on était.
    video.addEventListener('reload', function () { s.want = false; playing(false); load(now()); });
    function appError(kind) {
      const at = now();
      if (kind === 'video' && (s.direct || s.quality === 'copy')) {
        s.quality = String(Math.min(720, s.info.transcodeMax));
        s.direct = false;
        V.toast('Image illisible sur ce téléphone : conversion en ' + s.quality + 'p');
      } else if (kind === 'audio' && s.direct) {
        s.direct = false;
        V.toast('Son illisible sur ce téléphone : converti par le serveur');
      } else if (s.retries++ >= 2) {
        busy('La lecture a échoué. Vérifie ta connexion, ou choisis une autre qualité.');
        return;
      }
      if (!s.direct && imageRank(s.sub) >= 0) s.sub = -1;
      const run = s.seekRun;
      // Rien d'autre n'a été demandé entre-temps : on relance.
      setTimeout(function () { if (!s.dead && run === s.seekRun) load(at); }, s.retries ? 1500 : 0);
    }
    video.addEventListener('error', function () {
      if (s.dead || !video.getAttribute('src') || !s.info || s.hls) return;
      if (app) { appError(video.errorKind); return; }
      if (s.direct) { s.direct = false; load(now()); return; }
      if (s.quality === 'copy') {
        s.quality = String(Math.min(720, s.info.transcodeMax));
        V.toast('Image d’origine illisible ici : conversion en ' + s.quality + 'p');
        load(now());
        return;
      }
      busy('La lecture a échoué. Si un autre écran convertit déjà une vidéo, choisis la qualité Originale.');
    });

    let idle = 0;
    function wake() {
      root.classList.remove('is-idle');
      clearTimeout(idle);
      idle = setTimeout(function () {
        if (!video.paused && panel.hidden && dragging === null) root.classList.add('is-idle');
      }, app ? 3500 : 2800);
      armPause();
    }

    /* ---------- Écran de pause ---------- */
    // Trois secondes de pause sans rien toucher : on rappelle ce qu'on regarde. Le moindre geste le retire.
    const card = document.createElement('div');
    card.className = 'pl__pause';
    card.hidden = true;
    root.insertBefore(card, panel);
    let pauseTimer = 0;
    function hidePause() {
      clearTimeout(pauseTimer);
      if (card.hidden) return;
      card.hidden = true;
      root.classList.remove('has-pausecard');
    }
    function armPause() {
      hidePause();
      if (!video.paused) return;
      pauseTimer = setTimeout(function () {
        if (s.dead || !s.meta || !video.paused || video.ended || !video.currentTime || !panel.hidden || dragging !== null) return;
        if (/is-loading|is-missing/.test(root.className) || !$('.pl__next', page).hidden || (s.sync && s.sync.holding())) return;
        showPause();
      }, 3000);
    }
    function showPause() {
      const it = s.it, d = s.meta, logo = api.logo(d);
      const ep = s.season !== null ? s.episodes.find(function (y) { return y.episode_number === s.episode; }) : null;
      const vote = (ep && ep.vote_average) || d.vote_average;
      const min = ep ? ep.runtime : d.runtime;
      const facts = [it.year, min ? (min >= 60 ? Math.floor(min / 60) + ' h ' + ('0' + (min % 60)).slice(-2) : min + ' min') : '',
        (d.genres || []).slice(0, 3).map(function (g) { return g.name; }).join(', ')].filter(Boolean);
      const about = (ep && ep.overview) || d.overview || '';
      card.innerHTML = '<div class="pl__pbox">' +
        '<p class="pl__pkick">Tu regardes</p>' +
        (logo ? '<img class="pl__plogo" src="' + ui.esc(logo) + '" alt="' + ui.esc(it.title) + '">' : '<h2 class="pl__ptitle">' + ui.esc(it.title) + '</h2>') +
        (ep ? '<p class="pl__pep">' + ui.esc(ep.name) + '<small>Saison ' + s.season + ', épisode ' + s.episode + '</small></p>' : '') +
        '<p class="pl__pfacts"><span>' + ui.esc(facts.join(' · ')) + '</span>' + (vote ? '<b>' + I.star + vote.toFixed(1).replace('.', ',') + '<small>/10</small></b>' : '') + '</p>' +
        (about ? '<p class="pl__pover">' + ui.esc(about) + '</p>' : '') + '</div>';
      card.hidden = false;
      root.classList.add('has-pausecard');
    }
    root.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') wake(); });
    root.addEventListener('focusin', wake);

    function onKey(e) {
      if (page.hidden || !$('#modal').hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.type !== 'range') return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'escape' && !panel.hidden) { e.stopImmediatePropagation(); panel.hidden = true; return; }
      if (k === ' ' && document.activeElement.tagName === 'BUTTON') return;
      const map = {
        ' ': toggle, k: toggle, arrowleft: actions.back, arrowright: actions.forward, f: full, m: actions.mute, n: actions.next,
        arrowup: function () { video.volume = Math.min(1, video.volume + .05); flash(Math.round(video.volume * 100) + ' %'); },
        arrowdown: function () { video.volume = Math.max(0, video.volume - .05); flash(Math.round(video.volume * 100) + ' %'); },
        c: function () { if (!s.info) return; const x = s.info.subs.find(function (y) { return y.text; }); setSub(s.sub < 0 && x ? x.i : -1); paintPanel(); }
      };
      if (!map[k]) return;
      e.preventDefault();
      wake();
      map[k]();
    }
    document.addEventListener('keydown', onKey, true);
    const leaving = function () { remember(true); };
    window.addEventListener('pagehide', leaving);

    // Bouton retour du téléphone : on ferme d'abord ce qui est ouvert par-dessus la vidéo.
    if (app) window.BostreamBack = function () {
      if (!$('#modal').hidden) { ui.closeModal(); return true; }
      if (!panel.hidden) { panel.hidden = true; wake(); return true; }
      return false;
    };

    // Ce que le salon « regarder ensemble » (js/party.js) sait faire du lecteur.
    const syncPlayer = {
      root: root, video: video, now: now, duration: duration, seek: seek, buffered: inBuffer,
      jump: function (t) { video.currentTime = t - s.offset; draw(); },
      want: function (on) {
        s.want = on;
        if (!s.info || s.srcRun !== s.seekRun) return;
        if (on) { if (video.paused && !video.ended) start(); } else if (!video.paused) video.pause();
      },
      direct: function () { return s.direct; },
      loading: function () { return !root.classList.contains('is-missing') && (!s.info || s.srcRun !== s.seekRun || !s.ready); },
      alive: function () { return !s.dead; },
      rate: function () { return s.rate || 1; },
      file: function () { return s.file; },
      open: function (file, at) { open(file, at); },
      chain: function () { if (app) s.chaining = true; },
      closePanel: function () { panel.hidden = true; },
      hidePause: function () { hidePause(); },
      wake: function () { wake(); },
      left: function () { s.sync = null; paintPanel(); }
    };

    page._destroy = function () {
      if (s.dead) return;
      remember();
      s.dead = true;
      s.seekRun++;
      if (s.sync) { s.sync.destroy(); s.sync = null; }
      dropHls();
      if (s.subAbort) s.subAbort.abort();
      cancelAnimationFrame(raf);
      clearInterval(s.nextTimer);
      clearTimeout(idle);
      clearTimeout(seekTimer);
      clearTimeout(thumbTimer);
      clearTimeout(waitTimer);
      video.pause();
      // D'un épisode au suivant, le lecteur du téléphone reste en place : cette page cesse seulement de l'écouter.
      if (app && s.chaining) video.detach();
      else { video.removeAttribute('src'); video.load(); }
      if (app) {
        window.BostreamBack = null;
        document.documentElement.classList.remove('is-app-video');
        if (!s.chaining) { app.watch(false); app.close(); }
      }
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pagehide', leaving);
      if (!app && window.BostreamNative && window.BostreamPlayer) { window.BostreamPlayer = null; if (!s.chaining) window.BostreamNative.close(); }
      if (document.fullscreenElement) document.exitFullscreen();
    };

    /* ---------- Ouverture d'un fichier ---------- */

    let thumbTimer = 0, waitTimer = 0;
    // Les aperçus se fabriquent sur le serveur pendant qu'on regarde.
    function thumbs(file) {
      clearTimeout(thumbTimer);
      store.server('trickplay?f=' + file).then(function (t) {
        if (s.dead || s.file !== file) return;
        s.thumbs = t;
        if (!t.count || t.ready < t.count) thumbTimer = setTimeout(function () { thumbs(file); }, 20000);
      }).catch(function () {});
    }

    const leavePlayer = function () {
      const back = $('[data-act="watch-back"]', page);
      if (back) back.click();
    };
    function playNative(at, info) {
      s.nativeAt = at;
      busy('Lecture dans le lecteur de l’application');
      window.BostreamPlayer = {
        time: function (t, d) {
          if (s.dead || !s.info) return;
          s.nativeAt = t;
          if (d > 0 && !s.info.duration) s.info.duration = d;
          remember(true);
        },
        closed: function (t, d) {
          if (s.dead) return;
          // Quitté avant que le fichier soit chargé : rien à retenir.
          if (d > 0) { s.nativeAt = t; remember(true); }
          leavePlayer();
        },
        ended: function () {
          if (s.dead) return;
          const n = following();
          if (n) { s.chaining = true; s.nativeAt = null; s.info = null; store.setProgress(s.it, { t: 0, d: 0, season: n.season, episode: n.episode }, true); goEpisode(n); return; }
          s.info = null;          // sinon la sortie de la page réenregistre l’ancienne position
          store.removeProgress(s.it);
          leavePlayer();
        },
        // Format que ce téléphone ne sait pas décoder : on repasse par la conversion du serveur.
        unsupported: function (kind) {
          if (s.dead || !s.info) return;
          const from = s.nativeAt || at;
          s.webOnly = true;
          s.nativeAt = null;
          s.direct = false;
          // L'image n'est pas lisible ici : la copier telle quelle ne servirait à rien.
          if (kind === 'video') s.quality = String(Math.min(720, s.info.transcodeMax));
          V.toast('Ce fichier passe par la conversion du serveur');
          load(from);
        }
      };
      const name = s.season !== null ? $('.pl__names span', page).textContent : (s.it.year || '');
      window.BostreamNative.play(JSON.stringify({
        url: new URL('/api/play/direct?f=' + s.file, location.href).href, title: s.it.title, subtitle: String(name || ''), start: at,
        next: !!following(), audio: me.prefs.audio || 'fre', sub: me.prefs.sub || '', subSize: s.subSize
      }));
    }

    function open(file, at) {
      s.file = file;
      s.thumbs = null;
      s.info = null;
      video.pause();
      busy('Analyse du fichier sur la seedbox…');
      return store.server('play/info?f=' + file).then(function (info) {
        if (s.dead || s.file !== file) return;
        s.info = info;
        thumbTimer = setTimeout(function () { thumbs(file); }, 4000);
        const pref = me.prefs.audio || 'fre';
        const same = function (l, want) { return l === want || (want === 'fre' && l === 'fra'); };
        const a = info.audio.find(function (x) { return same(x.lang, pref); }) || info.audio.find(function (x) { return x.default; }) || info.audio[0];
        s.audio = a ? a.i : 0;
        const q = me.prefs.quality;
        const vcodec = info.video && info.video.codec;
        const lower = (q === '720p' || q === '480p') && info.video && info.video.height > parseInt(q, 10) + 100 ? String(Math.min(parseInt(q, 10), info.transcodeMax)) : '';
        s.quality = !app && !canCopy(vcodec) ? String(Math.min(720, info.transcodeMax)) : lower || 'copy';
        s.direct = app ? s.quality === 'copy' : info.mp4 && s.quality === 'copy' && info.audio.length <= 1 && (!a || a.codec === 'aac' || a.codec === 'mp3');
        s.sub = -1;
        s.retries = 0;
        styleSubs();
        // Dans l'application, le lecteur du téléphone lit le fichier tel quel (AV1, H265) sans conversion.
        if (window.BostreamNative && !app && !s.webOnly) { playNative(at || 0, info); paintPanel(); return; }
        load(at);
        // Sous-titres préférés ; à défaut, les sous-titres forcés de la langue écoutée.
        const want = me.prefs.sub;
        const shown = function (x) { return x.text || imageSubs(); };
        const sub = want ? info.subs.find(function (x) { return shown(x) && same(x.lang, want) && !x.forced; })
          : a && info.subs.find(function (x) { return shown(x) && x.forced && same(x.lang, a.lang); });
        setSub(-1);
        if (sub) {
          s.sub = sub.i;
          if (sub.text) readSubs(at || 0); else video.selectImageSub(imageRank(sub.i));
        }
        paintPanel();
      }).catch(function (e) { if (window.BostreamNative) window.BostreamNative.close(); busy(e.message); });
    }

    function missing() {
      if (window.BostreamNative) window.BostreamNative.close();
      root.classList.remove('is-loading');
      root.classList.add('is-missing', 'has-art');
      const what = s.season !== null ? 'Cet épisode' : 'Ce film';
      const box = document.createElement('div');
      box.className = 'pl__missing';
      box.innerHTML = '<h2>' + what + ' n’est pas encore sur la seedbox</h2><p></p><div>' +
        (me.kid ? '' : '<button type="button" class="btn btn--primary" data-p="more">' + I.search + '<span>Choisir une version</span></button>') +
        '<button type="button" class="btn btn--plain" data-act="trailer" data-key="' + ui.keyOf(s.it) + '">' + I.play + '<span>Bande-annonce</span></button></div>';
      root.append(box);
      // S'il est en route, on suit son arrivée et la lecture démarre toute seule.
      const q = new URLSearchParams({ type: s.it.type, id: s.it.id });
      if (s.season !== null) { q.set('season', s.season); q.set('episode', s.episode); }
      const eta = function (sec) { return sec < 60 ? 'moins d’une minute' : sec < 3600 ? 'environ ' + Math.ceil(sec / 60) + ' min' : 'plus d’une heure'; };
      (function follow() {
        if (s.dead) return;
        store.server('waiting?' + q).then(function (w) {
          if (s.dead) return;
          if (w.ready) {
            return V.library.get(true).then(function () { return V.library.find(ui.keyOf(s.it)); }).then(function (entry) {
              s.entry = entry;
              root.classList.toggle('has-next', !!following());
              root.classList.toggle('has-eps', !!entry && s.it.type === 'tv');
              root.classList.remove('is-missing');
              box.remove();
              V.badges.load(true);
              return open(w.ready, 0);
            });
          }
          if (!w.none) {
            let ring = $('.pl__wait', box);
            if (!ring) {
              $('h2', box).textContent = w.finishing ? 'Presque prêt' : what + ' arrive';
              ring = document.createElement('div');
              ring.className = 'pl__wait';
              ring.innerHTML = '<span class="pl__ring"><b></b></span><span></span>';
              $('p', box).replaceWith(ring);
            }
            $('.pl__ring', ring).style.setProperty('--p', w.percent);
            $('.pl__ring b', ring).textContent = Math.floor(w.percent) + ' %';
            ring.lastElementChild.textContent = w.finishing ? 'Préparation de la lecture…'
              : w.paused ? 'Téléchargement en pause.'
              : w.down ? (w.down / 1e6).toFixed(1).replace('.', ',') + ' Mo/s · ' + eta(w.left) + '. La lecture démarrera toute seule.' : 'En attente de sources…';
          }
          waitTimer = setTimeout(follow, w.none ? 6000 : 3000);
        }).catch(function () { waitTimer = setTimeout(follow, 8000); });
      })();
    }

    // Le salon de cette lecture, s'il y en a un (?salon=CODE, ou celui déjà ouvert sur ce titre).
    const party = V.party ? V.party.here() : '';
    const joining = party ? V.party.connect(party).catch(function (e) { V.toast(e.message); return null; }) : Promise.resolve(null);
    ui.resolveSlug(slug).then(function (key) {
      const m = key && key.match(/^(movie|tv)-(\d+)$/);
      if (!m) throw new Error('Titre introuvable');
      return api.details(m[1], m[2]).then(function (d) {
        if (s.dead) return null;
        const it = s.it = ui.remember(api.norm(d, m[1]));
        s.meta = d;
        page.dataset.key = key;
        document.title = it.title + ' · Lecture · Bostream';
        const prog = store.progress(key);
        if (it.type === 'tv' && s.season === null) {
          s.season = (prog && prog.season) || 1;
          s.episode = (prog && prog.episode) || 1;
        }
        $('.pl__names strong', page).textContent = it.title;
        $('.pl__names span', page).textContent = s.season !== null ? code(s.season, s.episode) : it.year || '';
        if (it.backdrop) {
          $('.pl__art', page).style.backgroundImage = 'url(\'' + api.img(it.backdrop, 'w1280') + '\')';
          root.classList.add('has-art');
        }
        root.classList.toggle('is-series', it.type === 'tv');
        if (it.type === 'tv') {
          api.season(it.id, s.season).then(function (x) {
            s.episodes = x.episodes || [];
            const e = s.episodes.find(function (y) { return y.episode_number === s.episode; });
            if (e && !s.dead) $('.pl__names span', page).textContent = code(s.season, s.episode) + ' · ' + e.name;
          }).catch(function () {});
        }
        busy('Recherche sur la seedbox…');
        return V.library.find(key).then(function (entry) {
          if (s.dead) return null;
          s.entry = entry;
          root.classList.toggle('has-next', !!following());
          root.classList.toggle('has-eps', !!entry && it.type === 'tv');
          const same = prog && (it.type === 'movie' || (prog.season === s.season && prog.episode === s.episode));
          let file = wanted || (same && prog.file && entry && entry.files.some(function (f) { return f.file === prog.file; }) ? prog.file : null);
          if (!file) { const f = V.library.pick(entry, s.season, s.episode); file = f && f.file; }
          let from = same && prog.t && prog.d && prog.t < prog.d * .95 ? prog.t : 0;
          return joining.then(function (room) {
            if (s.dead) return null;
            if (room && V.party.code() === party) {
              // Pas encore lancé : on attend les autres dans la salle. Passé à un autre épisode : on le suit.
              if (room.phase === 'lobby') { V.replaceWatch('/salon/' + party); return null; }
              if (room.path !== location.pathname) { V.replaceWatch(room.path + '?salon=' + party); return null; }
              s.sync = V.party.attach(syncPlayer);
              if (room.file && entry && entry.files.some(function (f) { return f.file === room.file; })) file = room.file;
              from = s.sync.at();
              s.want = s.sync.play();
            } else if (from && file) flash('Reprise à ' + clock(from));
            if (!file) { missing(); return null; }
            return open(file, from);
          });
        });
      });
    }).catch(function (e) { busy(e.message); });

    root.focus({ preventScroll: true });
  }

  V.player = { mount: mount };
})();
