// Verre liquide : sur Chromium, l'arrière-plan est réellement réfracté près des bords
// (carte de déplacement calculée à la taille de chaque élément). Ailleurs : verre dépoli.
(function () {
  'use strict';

  const V = window.Bostream;
  // userAgentData n'existe pas en HTTP hors de la machine : on lit aussi la chaîne du navigateur.
  const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
  // Au doigt (téléphone, appli) le filtre coûte trop cher à chaque défilement : verre dépoli simple.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const refracts = !touch && (brands.some(function (b) { return /Chromium/.test(b.brand); }) || /Chrome\/\d+/.test(navigator.userAgent));
  if (!refracts) document.documentElement.classList.add('no-refract');

  const NS = 'http://www.w3.org/2000/svg';
  let defs = null, serial = 0;
  const known = new WeakMap();

  function svgRoot() {
    if (defs) return defs;
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('width', '0');
    s.setAttribute('height', '0');
    s.setAttribute('aria-hidden', 'true');
    s.style.position = 'absolute';
    document.body.append(s);
    defs = s;
    return s;
  }

  function map(w, h, radius, bezel) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x2d = c.getContext('2d');
    const img = x2d.createImageData(w, h);
    const d = img.data;
    const r = Math.min(radius, w / 2, h / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // distance signée au bord d'un rectangle arrondi, et direction vers l'extérieur
        const px = x + .5 - w / 2, py = y + .5 - h / 2;
        const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
        let nx = 0, ny = 0, inside;
        if (qx > 0 && qy > 0) {
          const l = Math.hypot(qx, qy);
          inside = r - l;
          nx = qx / l; ny = qy / l;
        } else if (qx > qy) { inside = r - qx; nx = 1; } else { inside = r - qy; ny = 1; }
        const k = Math.max(0, 1 - Math.max(inside, 0) / bezel);
        const f = k * k;
        const i = (y * w + x) * 4;
        d[i] = 128 - nx * Math.sign(px) * f * 127;
        d[i + 1] = 128 - ny * Math.sign(py) * f * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    x2d.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  function make(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    parent.append(n);
    return n;
  }

  function build(el) {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (!w || !h) return;
    let g = known.get(el);
    if (g && g.w === w && g.h === h) return;
    if (!g) { g = { id: 'glass-' + (++serial) }; known.set(el, g); }
    g.w = w;
    g.h = h;
    const old = document.getElementById(g.id);
    if (old) old.remove();

    const bezel = Math.min(24, h / 2);
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || h / 2;
    const f = make('filter', { id: g.id, x: '0', y: '0', width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, svgRoot());
    make('feImage', { href: map(w, h, radius, bezel), x: '0', y: '0', width: w, height: h, result: 'map', preserveAspectRatio: 'none' }, f);
    // trois déplacements légèrement différents : la frange colorée d'un vrai verre
    [['r', 52, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['g', 46, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['b', 40, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']].forEach(function (c) {
      make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: c[1], xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' + c[0] }, f);
      make('feColorMatrix', { in: 'd' + c[0], type: 'matrix', values: c[2], result: c[0] }, f);
    });
    make('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }, f);
    make('feBlend', { in: 'rg', in2: 'b', mode: 'screen' }, f);
    el.style.backdropFilter = 'blur(1.5px) url(#' + g.id + ') saturate(1.7) brightness(1.06)';
  }

  const ro = window.ResizeObserver ? new ResizeObserver(function (es) {
    es.forEach(function (e) { build(e.target); });
  }) : null;

  V.glass = function (root) {
    if (!refracts || !ro) return;
    (root || document).querySelectorAll('.glass').forEach(function (el) { ro.observe(el); });
  };
})();
