// Service worker de /hors-ligne (servi sous /hors-ligne-sw.js) : garde cette page et ce qu’elle charge,
// pour qu’elle s’ouvre sans réseau. Le reste du site n’est pas concerné.
'use strict';

const CACHE = 'bostream-hors-ligne-1';
const ASSETS = ['/hors-ligne', '/css/style.css', '/css/offline.css', '/js/icons.js', '/js/offline-store.js', '/js/offline.js'];
const FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

// Une page de connexion ou une erreur ne remplace jamais la copie gardée.
const fresh = (path) => fetch(path, { cache: 'no-cache' }).then((r) => {
  if (!r.ok || r.redirected) throw new Error(path + ' ' + r.status);
  return r;
});

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(ASSETS.map((p) => fresh(p).then((r) => c.put(p, r)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bostream-hors-ligne') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const font = FONTS.test(url.href);
  if (!font && (url.origin !== location.origin || !ASSETS.includes(url.pathname))) return;
  const key = font ? url.href : url.pathname;
  // La copie gardée répond tout de suite ; la nouvelle version est cherchée derrière pour la fois suivante.
  e.respondWith(caches.open(CACHE).then((c) => c.match(key).then((hit) => {
    if (font) return hit || fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') c.put(key, r.clone()); return r; });
    const next = fresh(url.pathname).then((r) => c.put(key, r.clone()).then(() => r));
    if (!hit) return next.catch(() => fetch(e.request));
    e.waitUntil(next.catch(() => {}));
    return hit;
  })));
});
