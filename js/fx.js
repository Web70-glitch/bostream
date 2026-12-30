// Les deux grandes transitions, dessinées en WebGL sur un calque au-dessus de la page.
//  dive / surface : une affiche se détache, ondule et devient le fond de la fiche (et l'inverse).
//  warp / unwarp  : l'image s'engouffre dans le bouton Lire puis s'ouvre en iris sur le lecteur.
(function () {
  'use strict';

  const V = window.Bostream;
  const canvas = document.getElementById('fx');
  const titleBox = document.getElementById('fx-title');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Sur téléphone, flouter toute la page pendant la transition la fait saccader : fondu et recul seulement.
  const touch = window.matchMedia('(pointer: coarse)');

  const VERT = [
    'attribute vec2 aUv;',
    'uniform vec4 uFrom, uTo;',       // rectangles x, y, l, h en pixels
    'uniform vec2 uRes, uClick;',     // uClick : point touché, en coordonnées 0..1 de la carte
    'uniform float uP, uBend;',
    'varying vec2 vUv; varying vec2 vSize; varying float vP; varying float vLift;',
    'float ease(float t){ return t < .5 ? 8.*t*t*t*t : 1. - pow(-2.*t + 2., 4.) / 2.; }',
    'void main(){',
    // chaque point part avec un retard : celui sous le doigt ouvre la marche
    '  float d = distance(aUv, uClick) / 1.42;',
    '  float local = clamp((uP - d * uBend) / (1. - uBend), 0., 1.);',
    '  float e = ease(local);',
    '  vec4 r = mix(uFrom, uTo, e);',
    '  vec2 pos = r.xy + aUv * r.zw;',
    '  float wave = sin(local * 3.14159);',
    '  pos.y -= wave * sin(aUv.x * 3.14159) * uRes.y * .07 * uBend * 2.;',
    '  pos.x += wave * sin(aUv.y * 6.2831) * uRes.x * .012 * uBend * 2.;',
    '  float z = 1. + wave * .10 * (1. - d);',
    '  pos = (pos - uRes * .5) * z + uRes * .5;',
    '  vUv = aUv; vSize = r.zw; vP = e; vLift = wave;',
    '  vec2 c = pos / uRes * 2. - 1.;',
    '  gl_Position = vec4(c.x, -c.y, 0., 1.);',
    '}'
  ].join('\n');

  const COMMON = [
    'precision highp float;',
    'uniform sampler2D uA, uB;',
    'uniform vec2 uRes, uAsize, uBsize;',
    'vec2 cover(vec2 uv, vec2 box, vec2 tex, float fy){',
    '  float s = max(box.x / tex.x, box.y / tex.y);',
    '  vec2 shown = box / (tex * s);',
    '  return uv * shown + (1. - shown) * vec2(.5, fy);',
    '}',
    'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
    'float noise(vec2 p){',
    '  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);',
    '}'
  ].join('\n');

  const FRAG_DIVE = [
    COMMON,
    'uniform float uRadius, uShade, uNarrow;',
    'varying vec2 vUv; varying vec2 vSize; varying float vP; varying float vLift;',
    'void main(){',
    '  float n = noise(vUv * vec2(5., 7.));',
    '  float m = smoothstep(0., 1., clamp((vP - .18) * 1.9 - n * .55, 0., 1.));',   // l'affiche fond vers le grand visuel
    '  vec2 flow = (vec2(noise(vUv * 4. + vP * 3.), noise(vUv * 4. - vP * 3.)) - .5) * .09 * vLift;',
    '  vec2 split = (vUv - .5) * .028 * vLift;',
    '  vec2 a = cover(vUv + flow, vSize, uAsize, .5);',
    '  vec2 b = cover(vUv + flow, vSize, uBsize, .2);',
    '  vec3 ca = vec3(texture2D(uA, a + split).r, texture2D(uA, a).g, texture2D(uA, a - split).b);',
    '  vec3 cb = vec3(texture2D(uB, b + split).r, texture2D(uB, b).g, texture2D(uB, b - split).b);',
    '  vec3 col = mix(ca, cb, m);',
    '  float edge = m * (1. - m) * 4.;',
    '  col += vec3(1., .76, .34) * pow(edge, 3.) * .55 * vLift;',                    // liseré de fusion, seulement en vol
    // reflet de verre qui balaie la carte
    '  float sweep = exp(-pow((vUv.x + vUv.y * .45 - vP * 2.1 + .35) * 6., 2.));',
    '  col += sweep * vLift * .28;',
    // à l'arrivée : le même voile que la fiche, pour que le raccord soit invisible
    '  vec3 ink = vec3(.043, .047, .078);',
    '  float left = 1. - smoothstep(0., .68, vUv.x); left = mix(left * left * .55 + left * .39, 0., uNarrow);',
    '  float low = (1. - smoothstep(0., mix(.46, .8, uNarrow), 1. - vUv.y)) * .94;',
    '  col = mix(col, ink, clamp(left + low - left * low, 0., 1.) * uShade * vP);',
    // coins arrondis et bord lumineux
    '  vec2 p = vUv * vSize; float r = uRadius * (1. - vP);',
    '  vec2 q = abs(p - vSize * .5) - (vSize * .5 - r);',
    '  float sd = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;',
    '  float alpha = 1. - smoothstep(-1., 1., sd);',
    '  col += smoothstep(-7., 0., sd) * vLift * .5;',
    '  gl_FragColor = vec4(col * alpha, alpha);',
    '}'
  ].join('\n');

  // Calque plein écran : onde de verre sous la carte pendant la plongée.
  const VERT_FULL = 'attribute vec2 aUv; varying vec2 vUv; void main(){ vUv = aUv; gl_Position = vec4(aUv.x * 2. - 1., 1. - aUv.y * 2., 0., 1.); }';

  const FRAG_RING = [
    COMMON,
    'uniform float uP, uDim; uniform vec2 uAt; varying vec2 vUv;',
    'void main(){',
    '  vec2 p = (vUv * uRes - uAt) / max(uRes.x, uRes.y);',
    '  float d = length(p);',
    '  float t = clamp(uP * 1.25, 0., 1.);',
    '  float rad = 1. - pow(1. - t, 3.);',
    '  float ring = exp(-pow((d - rad * 1.1) * 26., 2.)) * (1. - t);',
    '  float ring2 = exp(-pow((d - rad * .72) * 40., 2.)) * (1. - t) * .6;',
    '  float ang = atan(p.y, p.x);',
    '  vec3 spec = mix(vec3(1., .72, .28), vec3(.55, .6, 1.), .5 + .5 * sin(ang * 2. + d * 30.));',
    '  vec3 col = (ring + ring2) * mix(vec3(1., .9, .72), spec, .28);',
    '  float a = clamp((ring + ring2) * .8 + uDim, 0., 1.);',
    '  gl_FragColor = vec4(col * .55, a * .75);',
    '}'
  ].join('\n');

  const FRAG_WARP = [
    COMMON,
    'uniform float uP, uOpen; uniform vec2 uAt; varying vec2 vUv;',
    'void main(){',
    '  vec2 px = vUv * uRes;',
    '  vec2 dir = px - uAt;',
    '  float far = length(max(uAt, uRes - uAt));',
    '  float d = length(dir) / far;',
    '  float pull = uP * uP;',
    // torsion et aspiration vers le bouton
    '  float twist = pull * 2.4 * pow(max(1. - d, 0.), 2.);',
    '  float c = cos(twist), s = sin(twist);',
    '  vec2 rot = mat2(c, s, -s, c) * dir;',
    '  vec3 col = vec3(0.);',
    '  for (int i = 0; i < 14; i++) {',
    '    float k = float(i) / 13.;',
    '    float zoom = 1. - pull * (.62 + k * .34);',
    '    vec2 at = uAt + rot * zoom;',
    '    vec2 split = dir * pull * .012;',
    '    col.r += texture2D(uB, cover((at + split) / uRes, uRes, uBsize, .2)).r;',
    '    col.g += texture2D(uB, cover(at / uRes, uRes, uBsize, .2)).g;',
    '    col.b += texture2D(uB, cover((at - split) / uRes, uRes, uBsize, .2)).b;',
    '  }',
    '  col /= 14.;',
    '  vec3 ink = vec3(.02, .022, .042);',
    '  col = mix(col, ink, smoothstep(.72, 1., uP));',
    // traits de lumière en hyperespace
    '  float ang = atan(dir.y, dir.x);',
    '  float lane = floor((ang + 3.14159) * 70.);',
    '  float h = hash(vec2(lane, 3.));',
    '  float run = fract(d * (1.2 + h) - uP * (2.6 + h * 3.) - uOpen * 2. + h);',
    '  float streak = step(.7, h) * smoothstep(0., .5, run) * (1. - smoothstep(.5, .56, run)) * smoothstep(.05, .5, d);',
    '  float live = smoothstep(.38, .85, uP) * (1. - uOpen);',
    '  col += streak * live * mix(vec3(1., .72, .28), vec3(.55, .6, 1.), hash(vec2(lane, 9.))) * .72;',
    '  col += vec3(1., .78, .4) * exp(-d * d * 90.) * sin(clamp(uP, 0., 1.) * 3.14159) * .9;',
    // iris de verre qui découvre la page suivante
    '  float centre = length(px - uRes * .5) / (length(uRes) * .5);',
    '  float turn = atan(px.y - uRes.y * .5, px.x - uRes.x * .5);',
    '  float wob = (noise(vec2(cos(turn), sin(turn)) * 3. + uOpen * 4.) - .5) * .06 * (1. - uOpen);',
    '  float r = uOpen * 1.16;',
    '  float hole = smoothstep(r - .012, r + .012, centre + wob);',
    '  float rim = exp(-pow((centre + wob - r) * 24., 2.)) * step(.001, uOpen) * (1. - uOpen * .7);',
    '  vec3 spec = mix(vec3(1., .72, .28), vec3(.55, .6, 1.), .5 + .5 * sin(centre * 22. - uOpen * 9.));',
    '  float alpha = clamp(hole + rim, 0., 1.) * smoothstep(0., .14, uP);',
    '  col = col * hole + mix(vec3(1.), spec, .7) * rim;',
    '  gl_FragColor = vec4(col * smoothstep(0., .14, uP), alpha);',
    '}'
  ].join('\n');

  let gl = null, progs = null, gridBuf = null, gridIdx = null, gridCount = 0, quadBuf = null;

  function compile(vs, fs) {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (x) {
      const s = gl.createShader(x[0]);
      gl.shaderSource(s, x[1]);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.bindAttribLocation(p, 0, 'aUv');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    ['uFrom', 'uTo', 'uRes', 'uClick', 'uP', 'uBend', 'uA', 'uB', 'uAsize', 'uBsize', 'uRadius', 'uShade', 'uNarrow', 'uAt', 'uDim', 'uOpen']
      .forEach(function (n) { u[n] = gl.getUniformLocation(p, n); });
    return { p: p, u: u };
  }

  function init() {
    if (progs) return true;
    try {
      gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true });
      if (!gl) return false;
      progs = { dive: compile(VERT, FRAG_DIVE), ring: compile(VERT_FULL, FRAG_RING), warp: compile(VERT_FULL, FRAG_WARP) };
      const N = 48, pts = [], idx = [];
      for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) pts.push(x / N, y / N);
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const a = y * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      gridBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
      gridIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      gridCount = idx.length;
      quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      return true;
    } catch (e) {
      console.warn('Transitions WebGL indisponibles :', e.message);
      progs = null;
      return false;
    }
  }

  // Images chargées à part, avec l'autorisation inter-domaines que WebGL exige.
  const images = new Map();
  function image(url) {
    if (!url) return Promise.resolve(null);
    if (!images.has(url)) {
      images.set(url, new Promise(function (ok) {
        const i = new Image();
        i.crossOrigin = 'anonymous';
        i.onload = function () { ok(i); };
        i.onerror = function () { images.delete(url); ok(null); };
        i.src = url + '?gl';
      }));
    }
    return images.get(url);
  }
  function within(promise, ms) {
    return Promise.race([promise, new Promise(function (ok) { setTimeout(function () { ok(null); }, ms); })]);
  }

  function texture(unit, img) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function sizeCanvas() {
    const w = document.documentElement.clientWidth, h = window.innerHeight;
    const r = Math.min(window.devicePixelRatio || 1, 1.6);
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    gl.viewport(0, 0, canvas.width, canvas.height);
    return { w: w, h: h };
  }

  /* ---------- Horloge interruptible ---------- */

  let rush = false;
  function skip() { rush = true; }
  canvas.addEventListener('pointerdown', skip);
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !canvas.hidden) skip(); }, true);

  // Fait avancer t de 0 à 1 ; un clic ou Échap saute à la fin.
  function run(ms, draw) {
    return new Promise(function (done) {
      let t = 0, last = 0;
      function step(now) {
        const dt = last ? Math.min(now - last, 40) : 16;
        last = now;
        t = Math.min(1, t + dt * (rush ? 7 : 1) / ms);
        draw(t);
        if (t < 1) requestAnimationFrame(step); else done();
      }
      requestAnimationFrame(step);
    });
  }

  function use(prog, buf) {
    gl.useProgram(prog.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  function open() {
    rush = false;
    canvas.hidden = false;
    canvas.style.opacity = '1';
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  function close(fadeMs) {
    return canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: rush ? 60 : fadeMs, easing: 'ease-out', fill: 'forwards' })
      .finished.then(function () {
        canvas.hidden = true;
        canvas.getAnimations().forEach(function (a) { a.cancel(); });
        gl.clear(gl.COLOR_BUFFER_BIT);
      });
  }

  // La page de derrière part en profondeur pendant que la carte avance.
  function recede(el, ms) {
    if (!el) return null;
    el.style.transformOrigin = '50% ' + (window.scrollY + window.innerHeight / 2) + 'px';
    return el.animate(
      touch.matches ? [{ transform: 'none', opacity: 1 }, { transform: 'scale(.9)', opacity: .3 }]
        : [{ transform: 'none', filter: 'blur(0px) brightness(1)' }, { transform: 'scale(.9)', filter: 'blur(10px) brightness(.35)' }],
      { duration: ms, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' });
  }
  function release(anim, el) {
    if (anim) anim.cancel();
    if (el) el.style.transformOrigin = '';
  }

  function letters(text) {
    titleBox.innerHTML = '';
    let n = 0;
    String(text || '').split(' ').forEach(function (word) {
      const w = document.createElement('span');
      Array.from(word).forEach(function (ch) {
        const i = document.createElement('i');
        i.textContent = ch;
        i.style.setProperty('--n', n++);
        w.append(i);
      });
      titleBox.append(w);
    });
    titleBox.style.setProperty('--step', Math.min(18, 180 / Math.max(n, 1)) + 'ms');
    titleBox.classList.remove('is-on');
    void titleBox.offsetWidth;
    titleBox.classList.add('is-on');
  }

  // Repli sans WebGL ou mouvement réduit : un fondu bref.
  function crossfade(swap) {
    const view = document.getElementById('view');
    return view.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).finished.then(function (a) {
      swap();
      a.cancel();
      return view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 }).finished;
    });
  }

  /* ---------- Accueil -> fiche, et retour ---------- */

  function draw(o, p, textures, size, shade) {
    gl.clear(gl.COLOR_BUFFER_BIT);
    const res = [size.w, size.h];
    const at = [o.rect.left + o.rect.width * o.click[0], o.rect.top + o.rect.height * o.click[1]];

    use(progs.ring, quadBuf);
    gl.uniform2fv(progs.ring.u.uRes, res);
    gl.uniform2fv(progs.ring.u.uAt, at);
    gl.uniform1f(progs.ring.u.uP, o.back ? 1 - p : p);
    gl.uniform1f(progs.ring.u.uDim, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const pr = progs.dive, u = pr.u;
    use(pr, gridBuf);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIdx);
    gl.uniform1i(u.uA, 0);
    gl.uniform1i(u.uB, 1);
    gl.uniform2fv(u.uRes, res);
    gl.uniform2fv(u.uClick, o.click);
    gl.uniform4f(u.uFrom, o.rect.left, o.rect.top, o.rect.width, o.rect.height);
    gl.uniform4f(u.uTo, 0, 0, size.w, size.h);
    gl.uniform2f(u.uAsize, textures[0].w, textures[0].h);
    gl.uniform2f(u.uBsize, textures[1].w, textures[1].h);
    gl.uniform1f(u.uRadius, o.radius || 12);
    gl.uniform1f(u.uShade, shade);
    gl.uniform1f(u.uNarrow, size.w <= 860 ? 1 : 0);
    gl.uniform1f(u.uP, p);
    gl.uniform1f(u.uBend, o.back ? .16 : .34);
    gl.drawElements(gl.TRIANGLES, gridCount, gl.UNSIGNED_SHORT, 0);
  }

  // o : { from, to (urls), rect, click:[x,y], radius, title, swap() }
  function dive(o) {
    if (calm.matches || !init()) return crossfade(o.swap);
    const late = image(o.to);
    return within(image(o.from), 600).then(function (a) {
      if (!a) return crossfade(o.swap);
      const size = sizeCanvas();
      open();
      const tex = [texture(0, a), texture(1, a)];
      const dims = [{ w: a.width, h: a.height }, { w: a.width, h: a.height }];
      let alive = true;
      late.then(function (b) {
        if (!b || !alive) return;
        gl.deleteTexture(tex[1]);
        tex[1] = texture(1, b);
        dims[1] = { w: b.width, h: b.height };
      });
      const view = document.getElementById('view');
      const behind = recede(view.querySelector('.page:not([hidden])'), 620);
      if (o.source) o.source.style.visibility = 'hidden';
      draw(o, 0, dims, size, 1);
      let lettered = false;
      return run(940, function (t) {
        draw(o, t, dims, size, 1);
        if (!lettered && t > .22 && !rush) { lettered = true; letters(o.title); }
        if (behind && rush) behind.finish();
      }).then(function () {
        release(behind, view.querySelector('.page:not([hidden])'));
        if (o.source) o.source.style.visibility = '';
        o.swap();
        // on ne découvre la fiche que lorsque son fond est prêt (600 ms au plus)
        const bg = new Image();
        bg.src = o.to;
        return within(bg.decode().catch(function () {}), rush ? 100 : 600);
      }).then(function () {
        titleBox.classList.remove('is-on');
        return close(380);
      }).then(function () {
        alive = false;
        tex.forEach(function (t) { gl.deleteTexture(t); });
      });
    });
  }

  // Retour : la fiche se replie dans sa carte. o.swap() remet la page et rend le rectangle de la carte.
  function surface(o) {
    if (calm.matches || !init()) return crossfade(o.swap);
    return within(Promise.all([image(o.from), image(o.to)]), 250).then(function (got) {
      if (!got || !got[0]) return crossfade(o.swap);
      const a = got[0], b = got[1] || got[0];
      const size = sizeCanvas();
      open();
      const tex = [texture(0, a), texture(1, b)];
      const dims = [{ w: a.width, h: a.height }, { w: b.width, h: b.height }];
      const state = { rect: { left: 0, top: 0, width: size.w, height: size.h }, click: [.5, .5], radius: 12, back: true };
      draw(state, 1, dims, size, 1);
      const found = o.swap();
      if (!found || !found.rect) return close(320);
      state.rect = found.rect;
      draw(state, 1, dims, size, 1);
      const view = document.getElementById('view');
      const page = view.querySelector('.page:not([hidden])');
      if (page) {
        page.style.transformOrigin = '50% ' + (window.scrollY + window.innerHeight / 2) + 'px';
        page.animate(touch.matches ? [{ transform: 'scale(1.06)', opacity: .35 }, { transform: 'none', opacity: 1 }]
          : [{ transform: 'scale(1.1)', filter: 'blur(9px) brightness(.45)' }, { transform: 'none', filter: 'blur(0px) brightness(1)' }],
          { duration: 620, easing: 'cubic-bezier(.2,.7,.2,1)' }).finished.then(function () { page.style.transformOrigin = ''; });
      }
      if (found.source) found.source.style.visibility = 'hidden';
      return run(640, function (t) { draw(state, 1 - t, dims, size, 1); }).then(function () {
        if (found.source) found.source.style.visibility = '';
        return close(140);
      }).then(function () {
        tex.forEach(function (t) { gl.deleteTexture(t); });
      });
    });
  }

  /* ---------- Fiche <-> lecture ---------- */

  function drawWarp(size, img, at, p, openness) {
    gl.clear(gl.COLOR_BUFFER_BIT);
    const u = progs.warp.u;
    use(progs.warp, quadBuf);
    gl.uniform1i(u.uB, 1);
    gl.uniform2f(u.uRes, size.w, size.h);
    gl.uniform2f(u.uBsize, img.width, img.height);
    gl.uniform2fv(u.uAt, at);
    gl.uniform1f(u.uP, p);
    gl.uniform1f(u.uOpen, openness);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  const easeIn = function (t) { return t * t * (3 - 2 * t); };

  // o : { image, at:[x,y], title, swap(), back }
  function warp(o) {
    if (calm.matches || !init()) return crossfade(o.swap);
    return within(image(o.image), 350).then(function (img) {
      if (!img) return crossfade(o.swap);
      const size = sizeCanvas();
      const at = o.at || [size.w / 2, size.h / 2];
      open();
      const tex = texture(1, img);
      const inMs = o.back ? 300 : 620, outMs = o.back ? 420 : 560;
      const from = o.back ? .5 : 0;
      drawWarp(size, img, at, from, 0);
      return run(inMs, function (t) {
        drawWarp(size, img, at, from + (1 - from) * easeIn(t), 0);
      }).then(function () {
        o.swap();
        if (!o.back && !rush) letters(o.title);
        return run(o.back ? 1 : 440, function () {});
      }).then(function () {
        titleBox.classList.remove('is-on');
        return run(outMs, function (t) { drawWarp(size, img, at, 1, easeIn(t)); });
      }).then(function () {
        canvas.hidden = true;
        gl.deleteTexture(tex);
      });
    });
  }

  // Les programmes graphiques sont préparés au repos, pas au premier clic.
  (window.requestIdleCallback || setTimeout)(function () { if (!calm.matches) init(); });

  V.fx = {
    dive: dive,
    surface: surface,
    warp: warp,
    skip: skip,
    preload: function (url) { if (url) image(url); }
  };
})();
