// L'écran « Qui regarde ? » : les avatars arrivent du fond, s'inclinent sous la souris,
// et le profil choisi s'envole jusqu'à la barre du haut pendant que la page s'ouvre.
(function () {
  'use strict';

  const V = window.Bostream;
  const store = V.store, ui = V.ui, I = V.icons;
  const $ = ui.$, $$ = ui.$$, esc = ui.esc, h = ui.h;
  const gate = $('#gate');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SPRING = 'cubic-bezier(.2, 1.25, .3, 1)';
  const GLIDE = 'cubic-bezier(.7, 0, .15, 1)';

  const src = function (file) { return '/avatars/' + file.split('/').map(encodeURIComponent).join('/'); };

  V.avatar = function (p, cls) {
    return '<span class="avatar ' + (cls || '') + '">' + (p.avatar
      ? '<img src="' + esc(src(p.avatar)) + '" alt="" draggable="false">'
      : '<b>' + esc((p.name || '?').trim().charAt(0).toUpperCase()) + '</b>') + '</span>';
  };

  /* ---------- Couleur dominante d'un avatar ---------- */

  const tints = new Map();
  function tintOf(img) {
    if (!img || !img.complete || !img.naturalWidth) return '245, 185, 66';
    if (tints.has(img.src)) return tints.get(img.src);
    const c = document.createElement('canvas');
    c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
      // les pixels vifs et ni trop sombres ni trop clairs comptent le plus
      const w = d[i + 3] / 255 * (Math.pow((max - min) / 255, 2) + .02) * (max > 60 && min < 235 ? 1 : .1);
      r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; sum += w;
    }
    const out = sum ? [r / sum, g / sum, b / sum] : [245, 185, 66];
    const top = Math.max.apply(null, out) || 1;
    const value = out.map(function (v) { return Math.round(v * Math.min(2, 235 / top)); }).join(', ');
    tints.set(img.src, value);
    return value;
  }

  /* ---------- Poussière lumineuse ---------- */

  let canvas = null, parts = [], loop = 0, tint = [245, 185, 66], aim = [245, 185, 66], last = 0;

  function dust(x, y, speed) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (.25 + Math.random());
    return {
      x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: .8 + Math.random() * (speed ? 3.4 : 2),
      life: speed ? 1 : Infinity, a: speed ? 1 : .12 + Math.random() * .34
    };
  }

  function frame(now) {
    loop = requestAnimationFrame(frame);
    const dt = Math.min(40, now - last) / 16.7;
    last = now;
    const w = canvas.width = canvas.clientWidth, hh = canvas.height = canvas.clientHeight;
    const x = canvas.getContext('2d');
    tint = tint.map(function (v, i) { return v + (aim[i] - v) * Math.min(1, .06 * dt); });
    const col = tint.map(Math.round).join(',');
    x.globalCompositeOperation = 'lighter';
    parts = parts.filter(function (p) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life === Infinity) {
        p.y -= .18 * dt;
        if (p.y < -5) { p.y = hh + 5; p.x = Math.random() * w; }
      } else {
        p.vx *= Math.pow(.94, dt); p.vy *= Math.pow(.94, dt);
        p.life -= .018 * dt;
      }
      const a = p.a * (p.life === Infinity ? 1 : Math.max(0, p.life));
      x.fillStyle = 'rgba(' + col + ',' + a + ')';
      x.beginPath();
      x.arc(p.x, p.y, p.r, 0, 6.2832);
      x.fill();
      return p.life > 0;
    });
  }

  function startDust() {
    stopDust();
    if (calm.matches) return;
    canvas = $('.gate__dust', gate);
    parts = [];
    for (let i = 0; i < 70; i++) parts.push(dust(Math.random() * innerWidth, Math.random() * innerHeight, 0));
    last = performance.now();
    loop = requestAnimationFrame(frame);
  }
  function stopDust() { cancelAnimationFrame(loop); loop = 0; }

  function setTint(value) {
    aim = value.split(',').map(Number);
    gate.style.setProperty('--tint', value);
  }

  /* ---------- Animations ---------- */

  let running = [];
  let rushing = false;
  function play(el, frames, opt) {
    const o = Object.assign({ fill: 'both', easing: SPRING }, opt);
    if (calm.matches) { o.duration = 1; o.delay = 0; }
    const a = el.animate(frames, o);
    if (rushing) a.playbackRate = 5;
    running.push(a);
    return a;
  }
  // Toucher l'écran pendant l'envol accélère tout.
  function rush() {
    rushing = true;
    running.forEach(function (a) { a.playbackRate = 5; });
  }
  const done = function (a) { return a.finished.catch(function () {}); };

  /* ---------- Écrans ---------- */

  let options = {}, managing = false, busy = false;

  function shell(inner) {
    gate.innerHTML =
      '<canvas class="gate__dust" aria-hidden="true"></canvas><span class="gate__aura" aria-hidden="true"></span>' +
      '<p class="wordmark gate__mark">bostream<b>.</b></p>' +
      '<div class="gate__in" role="dialog" aria-modal="true" aria-labelledby="gate-title">' + inner + '</div>';
    startDust();
  }

  const words = function (text) {
    return text.split(' ').map(function (w, i) { return '<span class="gate__word"><i style="--n:' + i + '">' + esc(w) + '</i></span>'; }).join(' ');
  };

  function list(entrance) {
    const ps = store.profiles();
    const me = store.active();
    shell(
      '<h1 id="gate-title">' + words(managing ? 'Gérer les profils' : 'Qui regarde ?') + '</h1>' +
      '<ul class="gate__list">' +
        ps.map(function (p, i) {
          return '<li style="--i:' + i + '"><button class="who" type="button" data-gate="pick" data-id="' + p.id + '">' +
            '<span class="who__tilt"><span class="who__ring"></span>' + V.avatar(p, 'avatar--xl') + '<span class="who__shine"></span>' +
            (managing ? '<span class="who__edit">' + I.edit + '</span>' : '') + '</span>' +
            '<span class="who__name">' + esc(p.name) + (p.locked ? I.lock : '') + '</span>' +
            (p.kid ? '<span class="who__tag">Enfant</span>' : '') + '</button></li>';
        }).join('') +
        (ps.length < 8 && (!ps.length || (me && !me.kid) || store.isAdmin())
          ? '<li style="--i:' + ps.length + '"><button class="who who--add" type="button" data-gate="add"><span class="who__tilt"><span class="avatar avatar--xl">' + I.plus + '</span></span><span class="who__name">Ajouter</span></button></li>' : '') +
      '</ul>' +
      '<div class="gate__foot">' +
        (ps.length ? '<button class="pill" type="button" data-gate="manage">' + (managing ? 'Terminé' : 'Gérer les profils') + '</button>' : '') +
        '<button class="pill" type="button" data-gate="admin">Administration</button>' +
      '</div>');
    if (entrance) {
      $$('.gate__list li', gate).forEach(function (li, i) {
        const off = (i - (ps.length) / 2) * 90;
        play(li, [
          { transform: 'perspective(900px) translate3d(' + off + 'px, 90px, -900px) rotateY(' + (off > 0 ? -55 : 55) + 'deg)', opacity: 0, filter: 'blur(14px)' },
          { opacity: 1, filter: 'blur(0px)', offset: .55 },
          { transform: 'perspective(900px) translate3d(0, 0, 0) rotateY(0deg)', opacity: 1, filter: 'blur(0px)' }
        ], { duration: 920, delay: 120 + i * 85, fill: 'backwards' });
      });
    }
    const first = $('.who', gate);
    if (first) first.focus({ preventScroll: true });
  }

  /* ---------- Le code à quatre chiffres ---------- */

  function pinScreen(p) {
    let code = '';
    shell(
      '<div class="pin">' + V.avatar(p, 'avatar--xl pin__face') +
        '<h1 id="gate-title">' + words('Code de ' + p.name) + '</h1>' +
        '<div class="pin__dots" aria-live="polite"><i></i><i></i><i></i><i></i></div>' +
        '<div class="pin__pad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button type="button" data-gate="digit" data-n="' + n + '">' + n + '</button>'; }).join('') +
          '<button type="button" data-gate="leave" aria-label="Retour">' + I.back + '</button><button type="button" data-gate="digit" data-n="0">0</button>' +
          '<button type="button" data-gate="erase" aria-label="Effacer">' + I.close + '</button></div>' +
        '<p class="gate__error" role="alert"></p>' +
      '</div>');
    const face = $('.pin__face', gate);
    const img = $('img', face);
    const tintNow = function () { setTint(tintOf(img)); };
    if (img) { if (img.complete) tintNow(); else img.onload = tintNow; }
    play(face, [{ transform: 'scale(.4) rotate(-20deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 640, fill: 'backwards' });
    $$('.pin__pad button', gate).forEach(function (b, i) {
      play(b, [{ transform: 'translateY(30px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: 120 + i * 26, fill: 'backwards' });
    });

    const dots = function () { $$('.pin__dots i', gate).forEach(function (d, i) { d.classList.toggle('is-on', i < code.length); }); };
    pinType = function (n) {
      if (busy || code.length >= 4) return;
      code = n === null ? code.slice(0, -1) : code + n;
      dots();
      if (code.length < 4) return;
      busy = true;
      store.select(p.id, code).then(function () {
        $('.pin__dots', gate).classList.add('is-ok');
        setTimeout(function () { busy = false; fly(p, face); }, 180);
      }).catch(function (e) {
        busy = false;
        code = '';
        $('.gate__error', gate).textContent = e.message;
        play($('.pin__dots', gate), [{ transform: 'translateX(0)' }, { transform: 'translateX(-18px)' }, { transform: 'translateX(15px)' }, { transform: 'translateX(-9px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 440, fill: 'none', easing: 'ease-out' });
        dots();
      });
    };
    $('.pin__pad button', gate).focus({ preventScroll: true });
  }
  let pinType = null;

  /* ---------- L'envol vers la barre du haut ---------- */

  function fly(p, face) {
    busy = true;
    rushing = false;
    running = [];
    const from = face.getBoundingClientRect();
    const clone = h('<span class="flyer">' + V.avatar(p, 'avatar--xl') + '</span>');
    Object.assign(clone.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px' });
    document.body.append(clone);
    // toute la bulle disparaît : son anneau et son reflet partiraient sinon sans elle
    (face.closest('.who__tilt') || face).style.visibility = 'hidden';
    const img = $('img', clone) || $('img', face);
    setTint(tintOf($('img', face) || img));
    clone.style.setProperty('--tint', gate.style.getPropertyValue('--tint'));

    const cx = innerWidth / 2 - (from.left + from.width / 2);
    const cy = innerHeight / 2 - (from.top + from.height / 2) - 26;
    const big = Math.min(2.1, Math.min(innerWidth, innerHeight) * .42 / from.width);
    const mid = 'translate(' + cx + 'px, ' + cy + 'px) scale(' + big + ')';

    // 1. les autres sont soufflés vers l'extérieur
    $$('.gate__list li', gate).forEach(function (li) {
      if (li.contains(face)) { play($('.who__name', li), [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }); return; }
      const r = li.getBoundingClientRect();
      const dx = r.left + r.width / 2 - (from.left + from.width / 2), dy = r.top + r.height / 2 - (from.top + from.height / 2);
      const len = Math.hypot(dx, dy) || 1;
      play(li, [{ transform: 'none', opacity: 1, filter: 'blur(0px)' }, { transform: 'translate(' + dx / len * 420 + 'px,' + dy / len * 300 + 'px) scale(.5) rotate(' + (dx > 0 ? 28 : -28) + 'deg)', opacity: 0, filter: 'blur(10px)' }], { duration: 560, easing: 'cubic-bezier(.5, 0, .8, .4)' });
    });
    $$('#gate-title, .gate__foot, .gate__mark, .pin__dots, .pin__pad, .gate__error', gate).forEach(function (el) {
      play(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(30px) scale(.92)' }], { duration: 300, easing: 'ease-in' });
    });

    // 2. il vient au centre, s'écrase un peu, rebondit
    play(clone, [
      { transform: 'translate(0,0) scale(1) rotate(0deg)' },
      { transform: 'translate(' + cx * .1 + 'px,' + (cy * .1 + 16) + 'px) scale(.86) rotate(-6deg)', offset: .14 },
      { transform: 'translate(' + cx + 'px,' + cy + 'px) scale(' + big * 1.12 + ', ' + big * .9 + ') rotate(3deg)', offset: .68 },
      { transform: mid + ' rotate(0deg)' }
    ], { duration: 720, easing: 'cubic-bezier(.35, .1, .2, 1)' });

    const name = h('<p class="flyer__name">' + esc(p.name) + '</p>');
    document.body.append(name);
    name.style.top = (innerHeight / 2 - 26 + from.height * big / 2 + 18) + 'px';
    const letters = esc(p.name);
    name.innerHTML = Array.from(p.name).map(function (c, i) { return '<i style="--n:' + i + '">' + (c === ' ' ? '&nbsp;' : esc(c)) + '</i>'; }).join('') || letters;

    // 3. onde de choc et gerbe de poussière à l'arrivée
    const boom = setTimeout(function () {
      const x = innerWidth / 2, y = innerHeight / 2 - 26;
      for (let i = 0; i < 110 && loop; i++) parts.push(dust(x, y, 17));
      for (let k = 0; k < 3; k++) {
        const ring = h('<span class="shock"></span>');
        ring.style.left = x + 'px';
        ring.style.top = y + 'px';
        ring.style.setProperty('--tint', clone.style.getPropertyValue('--tint'));
        document.body.append(ring);
        play(ring, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: .95 }, { transform: 'translate(-50%,-50%) scale(' + (3.2 + k) + ')', opacity: 0 }],
          { duration: 800 + k * 160, delay: k * 90, easing: 'cubic-bezier(.1, .7, .3, 1)' }).onfinish = function () { ring.remove(); };
      }
    }, calm.matches ? 0 : 470);

    // 4. la page est prête derrière ; le rideau se referme sur la barre du haut et l'avatar s'y pose
    const hold = new Promise(function (ok) { setTimeout(ok, calm.matches ? 60 : 1150); gate.addEventListener('pointerdown', ok, { once: true }); });
    const ready = Promise.resolve(options.enter && options.enter());
    Promise.all([hold, ready]).then(function () {
      const btn = $('.menu__btn .avatar') || $('.menu__btn');
      let to = btn && btn.getBoundingClientRect();
      if (!to || !to.width) to = { left: innerWidth - 66, top: 20, width: 36, height: 36 };
      const tx = to.left + to.width / 2, ty = to.top + to.height / 2;
      const end = 'translate(' + (tx - from.left - from.width / 2) + 'px,' + (ty - from.top - from.height / 2) + 'px) scale(' + to.width / from.width + ')';
      name.classList.add('is-gone');
      const curtain = play(gate, [{ clipPath: 'circle(150% at ' + tx + 'px ' + ty + 'px)' }, { clipPath: 'circle(' + to.width / 2 + 'px at ' + tx + 'px ' + ty + 'px)' }], { duration: 760, easing: GLIDE });
      const land = play(clone, [
        { transform: mid },
        { transform: 'translate(' + (cx + (tx - innerWidth / 2) * .25) + 'px,' + (cy + 70) + 'px) scale(' + big * .78 + ') rotate(12deg)', offset: .3 },
        { transform: end + ' rotate(0deg)' }
      ], { duration: 760, easing: GLIDE });
      const view = $('#view');
      play(view, window.matchMedia('(pointer: coarse)').matches ? [{ transform: 'scale(1.06)', opacity: .4 }, { transform: 'scale(1)', opacity: 1 }]
        : [{ transform: 'scale(1.12)', filter: 'blur(12px)' }, { transform: 'scale(1)', filter: 'blur(0px)' }], { duration: 900, delay: 80, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      Promise.all([done(curtain), done(land)]).then(function () {
        clearTimeout(boom);
        close();
        clone.remove();
        name.remove();
        const target = $('.menu__btn');
        if (target) play(target, [{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 460, fill: 'none' });
      });
    });
  }

  /* ---------- Créer ou modifier un profil ---------- */

  let groups = null;
  const pretty = function (g) {
    return g.split('/').pop().replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  };

  function editor(p) {
    const isNew = !p;
    const draft = p ? Object.assign({}, p) : { name: '', avatar: '', kid: false, locked: false };
    let pin;
    shell(
      '<form class="edit" autocomplete="off">' +
        '<h1 id="gate-title">' + words(isNew ? 'Nouveau profil' : 'Modifier le profil') + '</h1>' +
        '<div class="edit__top"><div class="edit__face">' + V.avatar(draft, 'avatar--xl') + '</div>' +
          '<div class="edit__fields">' +
            '<label>Nom<input name="name" maxlength="18" required value="' + esc(draft.name) + '"></label>' +
            '<label>Code à 4 chiffres <small>' + (draft.locked ? 'déjà protégé, vide pour le garder' : 'facultatif') + '</small><input name="pin" inputmode="numeric" maxlength="4" pattern="\\d{4}" type="password"></label>' +
            '<label class="switch"><input type="checkbox" name="kid"' + (draft.kid ? ' checked' : '') + '><i></i>Profil enfant</label>' +
            (draft.locked ? '<label class="switch"><input type="checkbox" name="unlock"><i></i>Retirer le code</label>' : '') +
          '</div></div>' +
        '<div class="picker"><div class="picker__bar"><input type="search" class="picker__search" placeholder="Chercher : chats, ours, robots…" aria-label="Chercher une catégorie d’avatars"><div class="picker__chips"></div></div><div class="picker__body"><span class="spinner"></span></div></div>' +
        '<p class="gate__error" role="alert"></p>' +
        '<div class="gate__foot"><button class="btn btn--primary" type="submit">Enregistrer</button><button class="btn btn--glass" type="button" data-gate="leave">Annuler</button>' +
          (!isNew && store.isAdmin() ? '<button class="btn btn--glass btn--danger" type="button" data-gate="delete" data-id="' + draft.id + '">Supprimer</button>' : '') + '</div>' +
      '</form>');

    const body = $('.picker__body', gate), chips = $('.picker__chips', gate), form = $('.edit', gate);
    const lazy = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        lazy.unobserve(e.target);
        fillGroup(e.target);
      });
    }, { root: body, rootMargin: '300px' });

    function fillGroup(box) {
      const g = groups[+box.dataset.g];
      $('.picker__grid', box).innerHTML = g.files.map(function (f) {
        return '<button type="button" data-file="' + esc(f) + '"' + (f === draft.avatar ? ' class="is-on"' : '') + ' aria-label="' + esc(pretty(g.group)) + '"><img src="' + esc(src(f)) + '" alt="" loading="lazy"></button>';
      }).join('');
    }
    function show(filter) {
      const f = filter.trim().toLowerCase().replace(/\s+/g, ' ');
      const hits = groups.map(function (g, i) { return { g: g, i: i }; }).filter(function (x) { return !f || x.g.group.replace(/[_/]/g, ' ').toLowerCase().indexOf(f) !== -1; });
      body.innerHTML = hits.length ? hits.map(function (x) {
        return '<section data-g="' + x.i + '"><h2>' + esc(pretty(x.g.group)) + '</h2><div class="picker__grid" style="min-height:' + Math.ceil(x.g.files.length / 6) * 70 + 'px"></div></section>';
      }).join('') : '<p class="empty">Aucune catégorie ne correspond.</p>';
      $$('section', body).forEach(function (s) { lazy.observe(s); });
      body.scrollTop = 0;
    }
    function choose(file) {
      draft.avatar = file;
      const face = $('.edit__face', gate);
      play(face, [{ transform: 'perspective(600px) rotateY(0deg) scale(1)' }, { transform: 'perspective(600px) rotateY(90deg) scale(1.15)' }], { duration: 160, easing: 'ease-in' }).onfinish = function () {
        face.innerHTML = V.avatar(draft, 'avatar--xl');
        const img = $('img', face);
        img.onload = function () { setTint(tintOf(img)); };
        play(face, [{ transform: 'perspective(600px) rotateY(-90deg) scale(1.15)' }, { transform: 'perspective(600px) rotateY(0deg) scale(1)' }], { duration: 420 });
      };
      $$('[data-file]', body).forEach(function (b) { b.classList.toggle('is-on', b.dataset.file === file); });
    }

    (groups ? Promise.resolve(groups) : store.server('avatars')).then(function (g) {
      groups = g;
      if (!body.isConnected) return;
      chips.innerHTML = ['chats', 'monstres', 'ours', 'robots'].map(function (c) {
        return '<button type="button" class="pill" data-chip="' + c + '">' + pretty(c.replace(' ', '_')) + '</button>';
      }).join('');
      show('');
      if (isNew && !draft.avatar && g.length) {
        const all = [].concat.apply([], g.map(function (x) { return x.files; }));
        choose(all[Math.floor(Math.random() * all.length)]);
      }
    }).catch(function (e) { body.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });

    $('.picker__search', gate).addEventListener('input', ui.debounce(function () { if (groups) show($('.picker__search', gate).value); }, 180));
    chips.addEventListener('click', function (e) {
      const c = e.target.closest('[data-chip]');
      if (!c) return;
      $('.picker__search', gate).value = c.dataset.chip;
      show(c.dataset.chip);
    });
    body.addEventListener('click', function (e) {
      const b = e.target.closest('[data-file]');
      if (b) choose(b.dataset.file);
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      pin = form.elements.pin.value;
      const data = { name: form.elements.name.value, avatar: draft.avatar, kid: form.elements.kid.checked };
      if (pin) data.pin = pin;
      else if (form.elements.unlock && form.elements.unlock.checked) data.pin = '';
      store.server(isNew ? 'profiles' : 'profiles/' + draft.id, isNew ? 'POST' : 'PUT', data)
        // Le tout premier profil est connecté tout de suite : on peut alors en ajouter d'autres.
        .then(function (saved) { return isNew && !store.active() ? store.select(saved.id, data.pin) : null; })
        .then(function () { return store.refresh(); })
        .then(function () { managing = false; list(true); })
        .catch(function (x) { $('.gate__error', gate).textContent = x.message; });
    });
    form.elements.name.focus({ preventScroll: true });
    if (draft.avatar) {
      const img = $('.edit__face img', gate);
      img.onload = function () { setTint(tintOf(img)); };
    }
  }

  /* ---------- Événements ---------- */

  gate.addEventListener('click', function (e) {
    const b = e.target.closest('[data-gate]');
    if (!b) { if (busy) rush(); return; }
    e.preventDefault();
    const act = b.dataset.gate;
    if (busy) { rush(); return; }
    const p = store.profiles().find(function (x) { return x.id === b.dataset.id; });
    if (act === 'pick' && p) {
      if (managing) {
        const me = store.active();
        if (store.isAdmin() || (me && me.id === p.id)) editor(p);
        else V.toast('Connecte-toi à ce profil (ou en administrateur) pour le modifier');
        return;
      }
      if (p.locked) { pinScreen(p); return; }
      const face = $('.avatar', b);
      busy = true;
      store.select(p.id).then(function () { busy = false; fly(p, face); }).catch(function (x) { busy = false; V.toast(x.message); });
    } else if (act === 'add') editor(null);
    else if (act === 'manage') { managing = !managing; list(true); }
    else if (act === 'leave') list(true);
    else if (act === 'digit') pinType(b.dataset.n);
    else if (act === 'erase') pinType(null);
    else if (act === 'admin') {
      // Un profil protégé ne reste pas ouvert derrière l'écran d'administration.
      const me = store.active();
      (me && me.locked ? store.server('session/close', 'POST', {}).then(function () { return store.refresh(); }) : Promise.resolve())
        .then(function () { close(); V.go('/admin'); });
    }
    else if (act === 'delete' && p && window.confirm('Supprimer le profil « ' + p.name + ' », sa liste et sa reprise ?')) {
      store.server('profiles/' + p.id, 'DELETE', {}).then(function () { return store.refresh(); }).then(function () { list(true); }).catch(function (x) { V.toast(x.message); });
    }
  });

  document.addEventListener('keydown', function (e) {
    if (gate.hidden || !$('.pin', gate)) return;
    if (/^\d$/.test(e.key)) pinType(e.key);
    else if (e.key === 'Backspace') pinType(null);
    else if (e.key === 'Escape') list(true);
  });

  // L'avatar s'incline vers la souris ; le fond prend sa couleur.
  gate.addEventListener('pointermove', function (e) {
    if (busy || e.pointerType !== 'mouse' || calm.matches) return;
    const w = e.target.closest('.who');
    if (!w) return;
    const t = $('.who__tilt', w), r = t.getBoundingClientRect();
    const x = ui.clamp((e.clientX - r.left) / r.width, 0, 1) - .5, y = ui.clamp((e.clientY - r.top) / r.height, 0, 1) - .5;
    t.style.setProperty('--rx', (-y * 22) + 'deg');
    t.style.setProperty('--ry', (x * 26) + 'deg');
    t.style.setProperty('--mx', (x + .5) * 100 + '%');
    t.style.setProperty('--my', (y + .5) * 100 + '%');
  });
  const lightUp = function (e) {
    const w = e.target.closest && e.target.closest('.who');
    if (!w || busy) return;
    const img = $('img', w);
    if (img) setTint(tintOf(img));
    w.addEventListener(e.type === 'focusin' ? 'blur' : 'pointerleave', function () {
      const t = $('.who__tilt', w);
      t.style.removeProperty('--rx');
      t.style.removeProperty('--ry');
    }, { once: true });
  };
  gate.addEventListener('pointerover', lightUp);
  gate.addEventListener('focusin', lightUp);

  function open(opt) {
    options = opt || {};
    managing = !!options.manage;
    busy = false;
    running = [];
    rushing = false;
    gate.getAnimations().forEach(function (a) { a.cancel(); });
    gate.hidden = false;
    setTint('245, 185, 66');
    options.lock(true);
    if (!store.profiles().length) editor(null); else list(true);
  }
  function close() {
    stopDust();
    gate.getAnimations().forEach(function (a) { a.cancel(); });
    gate.hidden = true;
    gate.innerHTML = '';
    busy = false;
    if (options.lock) options.lock(false);
  }

  V.profiles = { open: open, close: close };
})();
