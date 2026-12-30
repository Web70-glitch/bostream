// Regarder ensemble : un salon à code, où chacun voit la même chose à la même seconde.
// Ici : la connexion (SSE), la synchro avec le lecteur, le volet dans le lecteur et la salle d'attente (/salon/CODE).
// Le protocole est décrit dans srv/party.js.
(function () {
  'use strict';

  const V = window.Bostream;
  const I = V.icons;
  const ui = V.ui, esc = ui.esc, $ = ui.$, h = ui.h;
  const server = function (path, method, body) { return V.store.server(path, method, body); };

  const EMOJIS = ['❤️', '😂', '😮', '😢', '👏', '🔥'];
  const NAMES = ['Cœur', 'Rire', 'Surprise', 'Tristesse', 'Bravo', 'Feu'];
  const kid = function () { return !!(V.store.active() || {}).kid; };
  const people = function (names) { return names.length > 2 ? names.length + ' personnes' : names.join(' et '); };
  const clock = function (s) {
    s = Math.max(0, Math.floor(s || 0));
    const hh = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = String(s % 60).padStart(2, '0');
    return hh ? hh + ':' + String(mm).padStart(2, '0') + ':' + ss : mm + ':' + ss;
  };
  // La première application Android avait son propre lecteur : le salon n'y marche pas.
  const ok = function () { return !window.BostreamNative || !!V.nativeVideo; };

  /* ---------- Cet appareil ---------- */

  // L'identifiant survit à un rechargement, mais un onglet dupliqué en reçoit un autre (lu puis effacé à l'ouverture).
  const KEY = 'bostream:cid';
  let ident = null;
  try { ident = JSON.parse(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch (e) { ident = null; }
  window.addEventListener('pagehide', function () { if (ident) try { sessionStorage.setItem(KEY, JSON.stringify(ident)); } catch (e) { /* stockage plein */ } });
  window.addEventListener('pageshow', function (e) { if (e.persisted) sessionStorage.removeItem(KEY); });
  function cid() {
    const who = (V.store.active() || {}).id || '';
    if (!ident || !ident.cid || ident.who !== who) {
      const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
      ident = { who: who, cid: Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return abc[b % 36]; }).join('') };
    }
    return ident.cid;
  }

  /* ---------- Le salon : une seule connexion, partagée par la salle d'attente et le lecteur ---------- */

  let room = null;
  const listeners = new Set();
  const on = function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; };
  const emit = function (type, data) { Array.from(listeners).forEach(function (fn) { try { fn(type, data || {}); } catch (e) { console.error(e); } }); };

  const serverNow = function () { return Date.now() + ((room && room.off) || 0); };
  // Où la lecture devrait en être, d'après le dernier état reçu.
  const expected = function () {
    const s = room.data.state;
    return s.waiting.length || !s.playing ? s.t : s.t + Math.max(0, serverNow() - s.at) / 1000;
  };
  const me = function () { return room && room.data ? room.data.members.find(function (m) { return m.cid === room.cid; }) : null; };
  const isHost = function () { const m = me(); return !!(m && m.host); };
  const canControl = function () { return !room || !room.data || !room.data.hostOnly || isHost(); };

  function setClock(r, now) {
    if (!now) return;
    const off = now - Date.now();
    r.off = r.off === null || Math.abs(off - r.off) > 800 ? off : r.off * .8 + off * .2;
  }
  const newer = function (r, state) { if (state && (!r.data.state || state.seq >= r.data.state.seq)) r.data.state = state; };

  const APPLY = {
    members: function (r, d) { r.data.members = d.members; },
    state: function (r, d) { newer(r, d.state); },
    sync: function (r, d) { newer(r, d.state); },
    phase: function (r, d) { r.data.phase = d.phase; r.data.startAt = d.startAt; newer(r, d.state); },
    chat: function (r, d) { r.data.chat.push(d.msg); if (r.data.chat.length > 50) r.data.chat.shift(); },
    reaction: function () {},
    path: function (r, d) { r.data.path = d.path; r.data.file = d.file; r.data.item = d.item; r.data.startAt = 0; newer(r, d.state); },
    settings: function (r, d) { r.data.hostOnly = d.hostOnly; },
    closed: function () { disconnect(false); }
  };

  function listen(r) {
    const es = r.es = new EventSource('/api/party/' + r.code + '/events?cid=' + r.cid);
    const current = function () { return room === r && r.es === es; };
    es.addEventListener('hello', function (e) {
      if (!current()) return;
      const d = JSON.parse(e.data);
      setClock(r, d.now);
      r.data = d; r.retry = 0; r.lost = false;
      r.ok(d);
      emit('hello', d);
    });
    Object.keys(APPLY).forEach(function (type) {
      es.addEventListener(type, function (e) {
        if (!current() || !r.data) return;
        const d = JSON.parse(e.data);
        setClock(r, d.now);
        APPLY[type](r, d);
        emit(type, d);
      });
    });
    es.onerror = function () {
      if (!current()) return;
      // Coupure passagère : le navigateur réessaie tout seul.
      if (es.readyState !== 2) { if (!r.lost) { r.lost = true; emit('lost'); } return; }
      // Refus du serveur : salon fermé, plein, ou serveur qui redémarre.
      es.close();
      const again = function () { if (room === r) setTimeout(function () { if (room === r) listen(r); }, 3000); };
      const give = function (message) { disconnect(false); r.ko(new Error(message)); emit('closed', { error: message }); };
      server('party/' + r.code).then(function (d) {
        if (++r.retry > 4) give(d.members.length >= 12 ? 'Le salon est plein' : 'Le salon ne répond pas'); else again();
      }, function (x) {
        if (x.status === 404 || ++r.retry > 6) give(x.message); else again();
      });
    };
  }

  function connect(code) {
    code = String(code || '').toUpperCase();
    if (room && room.code === code) return room.ready;
    disconnect(true);
    const r = room = { code: code, cid: cid(), who: (V.store.active() || {}).id, data: null, off: null, es: null, retry: 0 };
    r.ready = new Promise(function (done, failed) {
      r.ok = done; r.ko = failed;
      server('party/' + code).then(function () { if (room === r) listen(r); }, function (e) { if (room === r) room = null; failed(e); });
    });
    return r.ready;
  }

  // Page quittée, ou gardée en mémoire pour « retour » : la connexion se ferme, sinon le serveur me croit toujours là.
  // Un simple rechargement revient avant la fin du délai de grâce : personne ne me voit partir.
  window.addEventListener('pagehide', function () { if (room && room.es) room.es.close(); });
  window.addEventListener('pageshow', function (e) { if (e.persisted && room) listen(room); });

  function disconnect(goodbye) {
    const r = room;
    if (!r) return;
    room = null;
    if (r.es) r.es.close();
    if (goodbye && r.data) server('party/' + r.code + '/leave', 'POST', { cid: r.cid }).catch(function () {});
  }

  function leave(quiet) {
    if (!room) return;
    disconnect(true);
    emit('left');
    if (!quiet) V.toast('Tu as quitté le salon');
  }

  const send = function (name, body) {
    if (!room) return Promise.reject(new Error('Aucun salon'));
    return server('party/' + room.code + '/' + name, 'POST', Object.assign({ cid: room.cid }, body));
  };

  // Changer de profil, c'est quitter le salon.
  V.store.on(function () { const who = V.store.active(); if (room && (!who || who.id !== room.who)) leave(true); });

  // app.js prévient à chaque page : ailleurs que dans le salon ou sa lecture, on s'en va.
  function route(r) {
    if (!room) return;
    if (r.name === 'lobby' && r.code === room.code) return;
    if (r.name === 'watch') {
      const q = (new URLSearchParams(location.search).get('salon') || '').toUpperCase();
      if (q === room.code || (room.data && location.pathname === room.data.path)) return;
    }
    const code = room.code;
    leave(true);
    V.toast('Tu as quitté le salon ' + code);
  }

  // Le salon dont fait partie la lecture affichée : celui de l'adresse, ou celui déjà ouvert sur ce titre.
  function here() {
    if (!ok() || !V.store.active() || !$('#gate').hidden) return '';
    const q = (new URLSearchParams(location.search).get('salon') || '').toUpperCase();
    if (/^[A-Z0-9]{5}$/.test(q)) return q;
    return room && room.data && room.data.path === location.pathname ? room.code : '';
  }

  /* ---------- Invitation, chat, réactions (communs au lecteur et à la salle d'attente) ---------- */

  const link = function (code) { return location.origin + '/salon/' + code; };

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    // Sur le réseau de la maison (http), l'ancienne méthode reste la seule.
    return new Promise(function (done, failed) {
      const t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;opacity:0';
      (document.fullscreenElement || document.body).append(t);
      t.select();
      let good = false;
      try { good = document.execCommand('copy'); } catch (e) { good = false; }
      t.remove();
      if (good) done(); else failed();
    });
  }

  function share(say) {
    const url = link(room.code), title = room.data.item ? room.data.item.title : 'un film';
    const fallback = function () { copy(url).then(function () { say('Lien d’invitation copié'); }, function () { window.prompt('Copie ce lien', url); }); };
    if (navigator.share) navigator.share({ title: 'Watch Party · ' + title, text: 'Regarde « ' + title + ' » avec moi sur Bostream (code ' + room.code + ')', url: url }).catch(function (e) { if (e.name !== 'AbortError') fallback(); });
    else fallback();
  }

  const message = function (m) {
    const mine = room && m.cid === room.cid;
    return '<li class="pt-msg' + (mine ? ' is-mine' : '') + '">' + (mine ? '' : V.avatar({ avatar: m.avatar, name: m.from }, 'avatar--sm')) +
      '<p>' + (mine ? '' : '<b>' + esc(m.from) + '</b>') + esc(m.text) + '</p></li>';
  };

  // Le fil, les réactions et la saisie. paint() réaffiche les messages.
  function talk(box) {
    box.innerHTML = kid() ? '<p class="pt__off">Le chat est désactivé sur un profil enfant.</p>'
      : '<ol class="pt__chat" role="log" aria-label="Discussion"></ol>' +
        '<div class="pt__react">' + EMOJIS.map(function (e, i) { return '<button type="button" data-react="' + e + '" aria-label="Réagir : ' + NAMES[i] + '">' + e + '</button>'; }).join('') + '</div>' +
        '<form class="pt__say" novalidate><input name="text" maxlength="200" autocomplete="off" enterkeyhint="send" placeholder="Écris aux autres…" aria-label="Message"><button type="submit" aria-label="Envoyer">' + I.right + '</button></form>';
    const list = box.querySelector('.pt__chat'), form = box.querySelector('form');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const input = form.elements.text, text = input.value.trim();
        if (!text) return;
        input.value = '';
        send('say', { text: text }).catch(function (x) { input.value = text; V.toast(x.message); });
      });
      box.addEventListener('click', function (e) {
        const b = e.target.closest('[data-react]');
        if (b) send('react', { emoji: b.dataset.react }).catch(function (x) { V.toast(x.message); });
      });
    }
    return {
      paint: function () {
        if (!list || !room || !room.data) return;
        list.innerHTML = room.data.chat.length ? room.data.chat.map(message).join('') : '<li class="pt__empty">Personne n’a encore écrit.</li>';
        list.scrollTop = list.scrollHeight;
      }
    };
  }

  // Une réaction monte depuis le bas de l'écran, avec le nom de qui l'envoie.
  function float(layer, d) {
    if (kid()) return;
    const x = h('<span class="pt-float"><i>' + esc(d.emoji) + '</i><small>' + esc(room && d.cid === room.cid ? 'Toi' : d.from) + '</small></span>');
    x.style.setProperty('--x', Math.round(Math.random() * 120) + 'px');
    x.style.setProperty('--d', (Math.random() * 24 - 12).toFixed(1) + 'deg');
    layer.append(x);
    setTimeout(function () { x.remove(); }, 3000);
    while (layer.children.length > 24) layer.firstElementChild.remove();
  }

  /* ---------- Dans le lecteur ---------- */

  // p : root, video, now(), duration(), seek(t), buffered(t), jump(t), want(on), direct(), loading(), alive(), rate(),
  // file(), open(file, at), chain(), closePanel(), hidePause(), wake(), left(). Voir player.js.
  function attach(p, opts) {
    const r = room;
    if (!r || !r.data) return null;
    const video = p.video, root = p.root;
    const st = function () { return r.data.state; };
    let dead = false, leaving = false, blocked = false, settled = false, reported = false;
    let pending = 0, moving = 0, ack = 0, mark = st().seq, reloaded = -1, stalledAt = 0, countTimer = 0, unread = 0, counted = '', drifting = 0;
    let previous = st();

    video.preload = 'auto';
    video.playbackRate = 1;
    root.classList.add('has-room');

    const button = h('<button type="button" class="pt-btn" data-pt="panel" aria-expanded="false">' + I.users + '<span></span><em hidden></em></button>');
    const side = h('<aside class="pt" aria-label="Salon" hidden>' +
      '<header class="pt__head"><p>Salon<b>' + r.code + '</b></p>' +
        '<button type="button" class="pt__ico" data-pt="share" aria-label="Inviter" title="Inviter">' + I.link + '</button>' +
        '<button type="button" class="pt__ico" data-pt="close" aria-label="Fermer le volet" title="Fermer">' + I.close + '</button></header>' +
      '<ul class="pt__who" aria-label="Dans le salon"></ul>' +
      '<div class="pt__talk"></div>' +
      '<footer class="pt__foot"><button type="button" class="pt__only" data-pt="only" role="switch" hidden><i></i><span>Seul l’hôte contrôle</span></button>' +
        '<button type="button" class="pt__leave" data-pt="leave">Quitter le salon</button></footer>' +
    '</aside>');
    const layer = h('<div class="pt-layer"><div class="pt-floats" aria-hidden="true"></div><div class="pt-bubbles" aria-hidden="true"></div>' +
      '<p class="sr" role="status"></p><p class="pt-wait" role="status" hidden></p><div class="pt-count" aria-live="assertive" hidden></div>' +
      '<div class="pt-block" hidden><button type="button" class="btn btn--primary" data-pt="unblock">' + I.play + '<span>Rejoindre la séance</span></button><p>Ton navigateur attend ce geste pour lancer le son.</p></div></div>');
    $('.pl__top', root).append(button);
    root.append(layer, side);
    const chat = talk($('.pt__talk', side));
    const floats = $('.pt-floats', layer), bubbles = $('.pt-bubbles', layer), block = $('.pt-block', layer);

    /* ---- Synchro ---- */

    const live = function () { return !dead && !leaving && room === r && r.data.phase === 'live' && p.alive(); };
    // « Dans le futur » = un compte à rebours. L'heure du serveur n'est qu'estimée, à quelques millisecondes près :
    // sans cette marge, une reprise toute fraîche paraît encore à venir, et ma propre pause partirait aux autres.
    const ahead = function () { return st().at - serverNow() > 150; };
    const counting = function () { return st().playing && !st().waiting.length && ahead(); };
    const holding = function () { return st().playing && (st().waiting.length > 0 || ahead()); };
    const shouldPlay = function () { return live() && st().playing && !st().waiting.length && !ahead(); };
    const over = function () { return video.ended || (p.duration() > 0 && expected() >= p.duration() - 2); };
    const rate = function (x) { if (video.playbackRate !== x) video.playbackRate = x; };

    function correct() {
      if (!live() || pending || moving || st().seq < ack || p.loading() || over()) return;
      const target = expected(), drift = p.now() - target, far = Math.abs(drift), play = shouldPlay();
      if (far <= 1.5) {
        rate(play && far > .35 ? (drift < 0 ? 1.05 : .95) : 1);
        if (far <= 1) settled = true;
        return;
      }
      if (p.buffered(target)) { p.jump(target); rate(1); return; }
      // Un flux préparé par le serveur repart d'une image clé, un peu avant : le redemander deux fois pour le même
      // geste tournerait en rond. On rattrape en accélérant.
      if (!p.direct() && reloaded === mark && drift < 0 && far < 25) { rate(play ? 1.5 : 1); return; }
      rate(1);
      reloaded = mark;
      p.seek(target);
    }

    function apply() {
      if (!live() || pending || moving || st().seq < ack) return;
      clearTimeout(countTimer);
      if (st().playing && ahead()) countTimer = setTimeout(apply, st().at - serverNow() - 20);
      overlays();
      if (over()) return;
      p.want(shouldPlay());
      if (holding()) p.hidePause();
      correct();
    }

    // Mon geste : affiché tout de suite, confirmé par le serveur.
    function act(playing, t) {
      pending++;
      r.data.state = Object.assign({}, st(), { playing: playing, t: t, at: serverNow(), waiting: [], cid: r.cid });
      overlays();
      send('state', { playing: playing, t: Math.round(t * 100) / 100 }).then(function (res) {
        if (res.seq) ack = Math.max(ack, res.seq);
      }, function (e) {
        note(e.message);
        return server('party/' + r.code).then(function (d) { r.data.state = d.state; }, function () {});
      }).then(function () { pending--; if (!pending) apply(); });
    }

    // Lecture ou pause venues d'ailleurs que du salon : clavier, casque, commandes du lecteur.
    function local(by) {
      // Un appui sur le bouton (by === true) passe même si le précédent n'est pas encore confirmé, ou pendant un chargement.
      if (!live() || moving || video.ended || (by !== true && (pending || p.loading()))) return;
      // Un onglet ou un téléphone mis de côté s'arrête tout seul : ça ne concerne que lui.
      if (document.hidden) return;
      const playing = !video.paused;
      if (playing === shouldPlay()) return;
      if (counting()) { p.want(false); return; }
      if (!canControl()) { note('Seul l’hôte contrôle la lecture'); p.want(shouldPlay()); return; }
      // Pendant un chargement, ma position ne veut rien dire : c'est celle du salon qui compte.
      act(playing, p.loading() ? expected() : p.now());
    }

    // Quelqu'un charge : la séance l'attend (au début, ou s'il suivait ; pas un retardataire qui arrive).
    function report(yes) {
      if (yes === reported) return;
      reported = yes;
      send('buffer', { buffering: yes }).catch(function () { reported = !yes; });
    }
    function buffering() {
      if (!live() || blocked || over()) return report(false);
      if (!p.loading() && video.readyState >= 3) { stalledAt = 0; return report(false); }
      if (!stalledAt) stalledAt = Date.now();
      if (Date.now() - stalledAt > 1200 && (settled || expected() < 3)) report(true);
    }

    function overlays() {
      if (dead) return;
      const s = st();
      const left = s.playing && !s.waiting.length && r.data.startAt ? s.at - serverNow() : 0;
      const text = left > 0 ? (left > 3000 ? 'Prêts ?' : String(Math.ceil(left / 1000))) : '';
      if (text !== counted) {
        counted = text;
        const box = $('.pt-count', layer);
        box.hidden = !text;
        box.innerHTML = text ? '<b' + (text.length > 1 ? ' class="is-word"' : '') + '>' + text + '</b>' : '';
      }
      const names = s.playing ? s.waiting.slice() : [];
      const mine = reported ? names.indexOf((me() || {}).name) : -1;
      if (mine >= 0) names.splice(mine, 1);
      const wait = $('.pt-wait', layer);
      const phrase = names.length ? 'On attend ' + people(names) + '…' : '';
      if (wait.dataset.text !== phrase) {
        wait.dataset.text = phrase;
        wait.hidden = !phrase;
        wait.innerHTML = phrase ? '<span class="spinner" aria-hidden="true"></span>' + esc(phrase) : '';
      }
      root.classList.toggle('is-holding', holding());
    }

    /* ---- Volet, bulles, annonces ---- */

    function bubble(html, cls, ms) {
      const b = h('<div class="pt-bubble ' + (cls || '') + '">' + html + '</div>');
      bubbles.append(b);
      while (bubbles.children.length > 4) bubbles.firstElementChild.remove();
      setTimeout(function () { b.classList.add('is-out'); setTimeout(function () { b.remove(); }, 320); }, ms || 5000);
    }
    function note(text) {
      $('.sr', layer).textContent = text;
      bubble('<p>' + esc(text) + '</p>', 'is-note', 3200);
    }
    function badge() {
      const count = r.data.members.length;
      const dot = $('em', button);
      $('span', button).textContent = count;
      dot.hidden = !unread;
      dot.textContent = unread > 9 ? '9+' : unread;
      button.setAttribute('aria-label', 'Salon : ' + count + (count > 1 ? ' personnes' : ' personne') + (unread ? ', ' + unread + ' nouveau(x) message(s)' : ''));
    }
    function who() {
      $('.pt__who', side).innerHTML = r.data.members.map(function (m) {
        return '<li>' + V.avatar(m, 'avatar--sm') + '<span>' + esc(m.name) + (m.cid === r.cid ? ' <small>toi</small>' : '') + '</span>' +
          (m.buffering ? '<em class="is-wait">charge…</em>' : m.host ? '<em>Hôte</em>' : '') + '</li>';
      }).join('');
      const only = $('.pt__only', side);
      only.hidden = !isHost() && !r.data.hostOnly;
      only.disabled = !isHost();
      only.setAttribute('aria-checked', String(r.data.hostOnly));
      badge();
    }
    function panel(yes, keep) {
      side.hidden = !yes;
      button.setAttribute('aria-expanded', String(yes));
      root.classList.toggle('has-pt', yes);
      if (keep !== false) try { localStorage.setItem('bostream:pt', yes ? '1' : '0'); } catch (e) { /* stockage plein */ }
      if (yes) { p.closePanel(); unread = 0; badge(); chat.paint(); bubbles.innerHTML = ''; }
    }

    function click(e) {
      const b = e.target.closest('[data-pt]');
      if (!b) return;
      const act_ = b.dataset.pt;
      if (act_ === 'panel') panel(side.hidden);
      else if (act_ === 'close') { panel(false); button.focus({ preventScroll: true }); }
      else if (act_ === 'share') share(note);
      else if (act_ === 'leave') leave();
      else if (act_ === 'only') send('settings', { hostOnly: !r.data.hostOnly }).catch(function (x) { note(x.message); });
      // Le flux préparé pendant l'attente du geste date : on repart de l'endroit où en est la séance maintenant,
      // en retardataire (elle ne s'arrête pas pour ça).
      else if (act_ === 'unblock') { blocked = false; block.hidden = true; reloaded = -1; settled = false; p.want(true); apply(); }
      p.wake();
    }
    root.addEventListener('click', click);
    // Échap ferme le volet, sans faire quitter la lecture (app.js écoute la même touche).
    side.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); panel(false); button.focus(); } });

    /* ---- Ce qui arrive du salon ---- */

    function moveTo(d) {
      if (location.pathname !== d.path) {
        leaving = true;
        p.chain();
        V.replaceWatch(d.path + '?salon=' + r.code);
      } else if (d.file && d.file !== p.file()) p.open(d.file, expected());
      else apply();
    }

    const off = on(function (type, d) {
      if (dead) return;
      if (type === 'left' || type === 'closed') {
        destroy();
        p.left();
        // L’adresse ne doit plus désigner ce salon, sinon un rechargement y retournerait.
        if (new URLSearchParams(location.search).get('salon') === r.code) V.rename(location.pathname);
        if (type === 'closed') V.toast(d.error || 'Le salon a fermé');
        return;
      }
      if (room !== r) return;
      if (type === 'hello') { reported = false; mark = st().seq; previous = st(); who(); chat.paint(); apply(); }
      else if (type === 'state') {
        // Quelqu'un agit alors que mon image est là : je fais partie de la séance, si je charge ensuite elle m'attend.
        if (d.state.cid) { mark = d.state.seq; if (!p.loading()) settled = true; }
        if (d.state.cid && d.state.cid !== r.cid) {
          const verb = d.state.playing !== previous.playing ? (d.state.playing ? 'a relancé la lecture' : 'a mis en pause') : 'est allé à ' + clock(d.state.t);
          note(d.state.by + ' ' + verb);
        }
        previous = d.state;
        apply(); overlays();
      }
      else if (type === 'sync') { previous = d.state; apply(); }
      else if (type === 'phase') { mark = d.state.seq; previous = d.state; apply(); }
      else if (type === 'path') { mark = d.state.seq; previous = d.state; moveTo(d); }
      else if (type === 'members') {
        who();
        if (d.joined) note(d.joined + ' a rejoint le salon');
        if (d.left) note(d.left + ' a quitté le salon');
      }
      else if (type === 'settings') { who(); note(d.hostOnly ? 'Seul l’hôte contrôle la lecture' : 'Tout le monde peut contrôler la lecture'); }
      else if (type === 'chat') {
        chat.paint();
        if (side.hidden && d.msg.cid !== r.cid && !kid()) {
          unread++; badge();
          bubble(V.avatar({ avatar: d.msg.avatar, name: d.msg.from }, 'avatar--sm') + '<p><b>' + esc(d.msg.from) + '</b>' + esc(d.msg.text) + '</p>');
        }
      }
      else if (type === 'reaction') float(floats, d);
      else if (type === 'lost') note('Connexion au salon perdue, on réessaie…');
    });

    video.addEventListener('play', local);
    video.addEventListener('pause', local);
    const back = function () { if (!document.hidden) setTimeout(apply, 400); };
    document.addEventListener('visibilitychange', back);
    const tick = setInterval(function () {
      if (!p.alive()) { destroy(); return; }
      buffering(); correct(); overlays();
      // Filet : retour d'arrière-plan, flux redemandé… l'image reprend le pas du salon.
      // Filet : seul un écart qui dure (deux relevés de suite) est corrigé. video.play() change « paused » tout de suite
      // mais son évènement arrive après : sans ce délai, un geste qu'on vient de faire serait annulé avant d'être vu.
      const off = live() && !pending && !moving && !blocked && st().seq >= ack && !p.loading() && !document.hidden && !over() && video.paused === shouldPlay();
      drifting = off ? drifting + 1 : 0;
      if (drifting >= 2) p.want(shouldPlay());
    }, 500);

    function destroy() {
      if (dead) return;
      if (reported && room === r) report(false);
      dead = true;
      off();
      clearInterval(tick);
      clearTimeout(countTimer);
      video.removeEventListener('play', local);
      video.removeEventListener('pause', local);
      document.removeEventListener('visibilitychange', back);
      root.removeEventListener('click', click);
      root.classList.remove('has-room', 'has-pt', 'is-holding');
      video.playbackRate = p.rate();
      button.remove(); side.remove(); layer.remove();
    }

    who();
    chat.paint();
    let pref = null;
    try { pref = localStorage.getItem('bostream:pt'); } catch (e) { pref = null; }
    // Sur grand écran le volet s'ouvre de lui-même (la vidéo se resserre à côté) ; sur téléphone, des bulles suffisent.
    if (innerWidth >= 1100 && !window.BostreamNative && pref !== '0') panel(true, false);
    // Salon créé depuis le lecteur : c'est ma position qui fait foi.
    if (opts && opts.lead) act(!video.paused, p.now()); else apply();

    return {
      allow: function () { if (canControl()) return true; note('Seul l’hôte contrôle la lecture'); return false; },
      play: shouldPlay,
      at: expected,
      holding: holding,
      openPanel: function () { panel(true); },
      closePanel: function () { if (!side.hidden) panel(false, false); },
      // Un appui sur lecture ou pause : annoncé sur-le-champ, avant qu'une mise à jour du salon ne le défasse.
      gesture: function () { local(true); },
      // Un saut de ma part : on suspend les corrections jusqu'à savoir où l'image a réellement atterri.
      seeking: function () { moving++; },
      moved: function (t) {
        moving = Math.max(0, moving - 1);
        if (!live() || moving) return;
        reloaded = mark;
        act(st().playing, t);
      },
      version: function (file) {
        if (!canControl() || file === r.data.file) return;
        r.data.file = file;
        send('path', { path: r.data.path, file: file, item: r.data.item }).catch(function (e) { note(e.message); });
      },
      // Épisode suivant ou choisi : faux si je n'ai pas la main.
      episode: function (path, file, item) {
        if (path !== r.data.path) {
          if (!canControl()) { note('L’hôte choisit l’épisode'); return false; }
          r.data.path = path; r.data.file = file || ''; r.data.item = item; r.data.startAt = 0;
          r.data.state = Object.assign({}, st(), { playing: true, t: 0, at: serverNow(), waiting: [], cid: r.cid });
          send('path', { path: path, file: file || '', item: item }).catch(function (e) { V.toast(e.message); });
        }
        leaving = true;
        return true;
      },
      blocked: function () { if (dead || blocked) return; blocked = true; report(false); block.hidden = false; },
      destroy: destroy
    };
  }

  /* ---------- La salle d'attente ---------- */

  function lobby(page, code) {
    code = String(code || '').toUpperCase();
    document.title = 'Salon ' + code + ' · Bostream';
    // Sans profil choisi, la page sera reconstruite après le choix (app.js).
    if (!V.store.active() || !$('#gate').hidden) return;
    const box = h('<div class="lb"><div class="lb__bg" aria-hidden="true"></div><div class="lb__shade" aria-hidden="true"></div>' +
      '<div class="lb__wait" role="status"><span class="spinner"></span><p>On rejoint le salon…</p></div></div>');
    page.append(box);
    let off = null, dead = false;
    page._destroy = function () { dead = true; if (off) off(); };

    const gone = function (title, text) {
      box.innerHTML = '<div class="lb__bg" aria-hidden="true"></div><div class="lb__gone"><h1>' + esc(title) + '</h1><p>' + esc(text) + '</p>' +
        '<a class="btn btn--primary" href="/salon">' + I.users + '<span>Entrer un autre code</span></a></div>';
    };

    if (!ok()) { gone('Pas dans cette version', 'Mets l’application à jour, ou ouvre Bostream dans le navigateur, pour rejoindre un salon.'); return; }

    connect(code).then(function () { if (!dead) build(); }, function (e) { if (!dead) gone(e.status === 403 ? 'Pas sur ce profil' : 'Salon introuvable', e.message); });

    function build() {
      const r = room;
      $('.lb__wait', box).remove();
      box.append(h('<div class="lb__in">' +
        '<section class="lb__main">' +
          '<p class="lb__kick">Watch Party</p>' +
          '<h1 class="lb__title"></h1>' +
          '<p class="lb__sub"></p>' +
          '<div class="lb__invite"><button type="button" class="lb__code" data-lb="copy" aria-label="Copier le code ' + r.code.split('').join(' ') + '" title="Copier le code">' +
              r.code.split('').map(function (c, i) { return '<b style="--i:' + i + '">' + c + '</b>'; }).join('') + '</button>' +
            '<button type="button" class="btn btn--glass glass" data-lb="share">' + I.link + '<span>Inviter</span></button></div>' +
          '<ul class="lb__who" aria-label="Dans le salon"></ul>' +
          '<div class="lb__cta"></div>' +
          '<p class="lb__hint" role="status"></p>' +
        '</section>' +
        '<section class="lb__talk" aria-label="Discussion"><h2>En attendant</h2><div class="pt__talk"></div></section>' +
      '</div>'));
      const floats = h('<div class="pt-floats" aria-hidden="true"></div>');
      box.append(floats);
      const chat = talk($('.pt__talk', box));
      const shown = new Set();
      let drawn = '';

      const enter = function () { if (room === r) V.go(r.data.path + '?salon=' + r.code); };

      function head() {
        const it = r.data.item, key = (r.data.path + '|' + (it ? it.id : ''));
        if (key === drawn) return;
        drawn = key;
        const set = function (title, backdrop, sub) {
          $('.lb__title', box).textContent = title;
          $('.lb__sub', box).textContent = sub;
          $('.lb__bg', box).style.backgroundImage = backdrop ? 'url("' + V.api.img(backdrop, 'w1280') + '")' : '';
        };
        const ep = /\/S(\d+)E(\d+)$/i.exec(r.data.path);
        const sub = ep ? 'Saison ' + +ep[1] + ', épisode ' + +ep[2] : 'Film';
        if (it) { set(it.title, it.backdrop || it.poster, sub); return; }
        set('Séance', null, sub);
        const slug = decodeURIComponent(r.data.path.split('/')[2] || '');
        ui.resolveSlug(slug).then(function (k) {
          const m = k && k.match(/^(movie|tv)-(\d+)$/);
          return m && V.api.details(m[1], m[2]).then(function (d) { if (!dead) set(d.title || d.name, d.backdrop_path, sub); });
        }).catch(function () {});
      }

      function paint() {
        const d = r.data, mine = me(), host = isHost(), lobbyPhase = d.phase === 'lobby';
        head();
        $('.lb__who', box).innerHTML = d.members.map(function (m) {
          const fresh = !shown.has(m.cid);
          shown.add(m.cid);
          return '<li class="' + [m.ready && !m.host ? 'is-ready' : '', m.host ? 'is-host' : '', fresh ? 'is-new' : ''].join(' ') + '">' + V.avatar(m, 'lb__face') +
            '<span>' + esc(m.cid === r.cid ? 'Toi' : m.name) + '</span>' +
            '<small>' + (m.host ? 'Hôte' : m.ready ? I.check + 'Prêt' : lobbyPhase ? 'Pas encore prêt' : 'Présent') + '</small></li>';
        }).join('') + (d.members.length < 12 ? '<li class="lb__add"><button type="button" data-lb="share" aria-label="Inviter quelqu’un">' + I.plus + '</button><span>Inviter</span></li>' : '');

        const others = d.members.filter(function (m) { return !m.host; });
        const ready = others.filter(function (m) { return m.ready; }).length;
        let cta, hint;
        if (!lobbyPhase) {
          cta = '<button type="button" class="btn btn--primary lb__go" data-lb="join">' + I.play + '<span>Rejoindre la séance</span></button>';
          hint = 'La séance a déjà commencé.';
        } else if (host) {
          cta = '<button type="button" class="btn btn--primary lb__go" data-lb="start">' + I.play + '<span>Lancer la séance</span></button>';
          hint = !others.length ? 'Invite du monde, ou lance quand tu veux.' : ready === others.length ? 'Tout le monde est prêt.' : ready + ' prêt' + (ready > 1 ? 's' : '') + ' sur ' + others.length + '.';
        } else {
          const on_ = !!(mine && mine.ready);
          cta = '<button type="button" class="btn lb__go ' + (on_ ? 'btn--glass glass is-on' : 'btn--primary') + '" data-lb="ready" aria-pressed="' + on_ + '">' + (on_ ? I.check : I.users) + '<span>' + (on_ ? 'Tu es prêt' : 'Je suis prêt') + '</span></button>';
          hint = 'L’hôte lance la séance quand tout le monde est là.';
        }
        const slot = $('.lb__cta', box);
        if (slot.dataset.cta !== cta) { slot.dataset.cta = cta; slot.innerHTML = cta; }
        $('.lb__hint', box).textContent = hint;
      }

      box.addEventListener('click', function (e) {
        const b = e.target.closest('[data-lb]');
        if (!b || room !== r) return;
        const act = b.dataset.lb;
        if (act === 'copy') copy(r.code).then(function () { V.toast('Code ' + r.code + ' copié'); }, function () { V.toast('Code : ' + r.code); });
        else if (act === 'share') share(V.toast);
        else if (act === 'ready') send('ready', { ready: !(me() || {}).ready }).catch(function (x) { V.toast(x.message); });
        else if (act === 'start') { b.disabled = true; send('start').catch(function (x) { b.disabled = false; V.toast(x.message); }); }
        else if (act === 'join') enter();
      });

      off = on(function (type, d) {
        if (type === 'closed') { gone('Le salon a fermé', d.error || 'L’hôte en a ouvert un autre, ou il n’y avait plus personne.'); return; }
        if (type === 'left') { if (!page.hidden) gone('Tu as quitté le salon', 'Tu peux revenir avec le même code.'); return; }
        if (room !== r) return;
        if (type === 'members' || type === 'hello' || type === 'path' || type === 'settings') paint();
        if (type === 'hello' || type === 'chat') chat.paint();
        if (type === 'reaction') float(floats, d);
        if (type === 'phase' && d.phase === 'live') { paint(); if (!page.hidden) enter(); }
      });
      paint();
      chat.paint();
    }
  }

  /* ---------- Entrées ---------- */

  const itemOf = function (it, season, episode) {
    return { type: it.type, id: it.id, title: it.title, poster: it.poster, backdrop: it.backdrop, season: season, episode: episode };
  };

  // Depuis une fiche ou la page Watch Party : une salle d'attente pour ce titre (href : son adresse de lecture).
  function start(it, href, button) {
    const m = /\/S(\d+)E(\d+)$/i.exec(href);
    const season = m ? +m[1] : null, episode = m ? +m[2] : null;
    if (button) button.setAttribute('aria-busy', 'true');
    return V.library.find(ui.keyOf(it)).then(function (entry) {
      const f = V.library.pick(entry, season, episode);
      if (!f) throw new Error('Pas encore sur la seedbox : on ne peut pas le regarder ensemble.');
      return server('party', 'POST', { path: href.split('?')[0], file: f.file, lobby: true, item: itemOf(it, season, episode) });
    }).then(function (d) { V.go('/salon/' + d.code); })
      .catch(function (e) { V.toast(e.message); })
      .then(function () { if (button) button.removeAttribute('aria-busy'); });
  }

  // Un code tapé : on vérifie qu'il existe avant de changer de page.
  function enter(code) {
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return Promise.reject(new Error('Un code fait 5 caractères'));
    return server('party/' + code).then(function (d) { V.go('/salon/' + d.code); });
  }

  V.party = {
    ok: ok, here: here, connect: connect, attach: attach, lobby: lobby, route: route, leave: leave, enter: enter, start: start, item: itemOf,
    create: function (body) { return server('party', 'POST', body); },
    code: function () { return room ? room.code : ''; },
    info: function () { return room ? room.data : null; }
  };
})();
