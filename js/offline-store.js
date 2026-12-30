// Téléchargements dans le navigateur : la base (IndexedDB) et le moteur qui remplit les fichiers.
// Partagé par le site et par la page /hors-ligne ; ne dépend d’aucun autre script.
(function () {
  'use strict';

  const CHUNK = 4 * 1024 * 1024;
  const RETRY = [1000, 2000, 4000, 8000, 15000];
  const ok = !!(window.isSecureContext && window.indexedDB);

  /* ---------- Base ---------- */

  let opening = null;
  function db() {
    if (!opening) {
      opening = new Promise(function (resolve, reject) {
        const r = indexedDB.open('bostream-hors-ligne', 1);
        r.onupgradeneeded = function () {
          r.result.createObjectStore('items', { keyPath: 'id' });
          r.result.createObjectStore('chunks', { keyPath: ['id', 'n'] });
          r.result.createObjectStore('spots'); // où la lecture s’est arrêtée
        };
        r.onsuccess = function () { r.result.onversionchange = function () { r.result.close(); opening = null; }; resolve(r.result); };
        r.onerror = function () { opening = null; reject(r.error); };
      });
    }
    return opening;
  }
  function tx(stores, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        const t = d.transaction(stores, mode);
        const r = fn(t);
        let out;
        if (r) r.onsuccess = function () { out = r.result; };
        t.oncomplete = function () { resolve(out); };
        t.onabort = function () { reject(t.error || new DOMException('Interrompu', 'AbortError')); };
      });
    });
  }
  const range = function (id) { return IDBKeyRange.bound([id, 0], [id, Infinity]); };
  const get = function (id) { return tx('items', 'readonly', function (t) { return t.objectStore('items').get(id); }); };
  const all = function () { return tx('items', 'readonly', function (t) { return t.objectStore('items').getAll(); }); };
  // Modifie une fiche dans une seule transaction ; rien si elle a été supprimée entre-temps.
  function patch(id, change) {
    return tx('items', 'readwrite', function (t) {
      const s = t.objectStore('items'), r = s.get(id);
      r.onsuccess = function () {
        const it = r.result;
        if (!it) return;
        Object.assign(it, change);
        s.put(it);
      };
    });
  }
  const wipe = function (id) {
    return tx(['items', 'chunks'], 'readwrite', function (t) {
      t.objectStore('chunks').delete(range(id));
      const s = t.objectStore('items'), r = s.get(id);
      r.onsuccess = function () { if (r.result) s.put(Object.assign(r.result, { done: 0, n: 0, tag: '' })); };
    });
  };
  // Le morceau et le compteur sont écrits ensemble : la reprise repart toujours juste.
  function append(id, blob, stopping) {
    return tx(['items', 'chunks'], 'readwrite', function (t) {
      const s = t.objectStore('items'), r = s.get(id);
      r.onsuccess = function () {
        const it = r.result;
        // Mis en pause pendant la réception : ce qui est arrivé est gardé. Sinon, on n’écrit que si ça télécharge.
        if (!it || (!stopping && it.state !== 'downloading')) { t.abort(); return; }
        t.objectStore('chunks').put({ id: id, n: it.n, blob: blob });
        it.n += 1;
        it.done += blob.size;
        s.put(it);
      };
    });
  }
  function file(id) {
    return tx('chunks', 'readonly', function (t) { return t.objectStore('chunks').getAll(range(id)); }).then(function (rows) {
      // Un Blob fait de Blobs : rien n’est recopié en mémoire.
      return new Blob(rows.map(function (x) { return x.blob; }), { type: 'video/mp4' });
    });
  }
  const spot = function (id) { return tx('spots', 'readonly', function (t) { return t.objectStore('spots').get(id); }); };
  const setSpot = function (id, value) { return tx('spots', 'readwrite', function (t) { t.objectStore('spots').put(value, id); }); };

  /* ---------- Nouvelles : cet onglet et les autres ---------- */

  const listeners = [];
  const live = {}; // avancement pas encore écrit dans la base
  const channel = window.BroadcastChannel ? new BroadcastChannel('bostream-hors-ligne') : null;
  const tell = function (id) { listeners.forEach(function (fn) { fn(id); }); };
  function changed(id, message) {
    tell(id);
    if (channel) channel.postMessage({ type: message || 'change', id: id });
  }
  let lastTick = 0;
  function progress(id, values) {
    live[id] = Object.assign(live[id] || {}, values);
    if (Date.now() - lastTick > 350) { lastTick = Date.now(); changed(id); }
  }
  const list = function () {
    return all().then(function (items) {
      return items.map(function (x) {
        const l = live[x.id];
        if (l && x.state !== 'ready') {
          if (l.done > x.done) x.done = l.done;
          if (l.percent != null) x.percent = l.percent;
        }
        return x;
      }).sort(function (a, b) { return b.added - a.added; });
    });
  };

  /* ---------- Serveur ---------- */

  function api(path, body, signal) {
    return fetch('/api/dl/' + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal: signal,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        const e = new Error(d.error || 'Le serveur ne répond pas (' + r.status + ')');
        e.status = r.status;
        throw e;
      });
    });
  }
  const release = function (job) { if (job) api('done', { job: job }).catch(function () {}); };

  /* ---------- Moteur : un téléchargement à la fois, quel que soit le nombre d’onglets ---------- */

  let current = null, pumping = false, later = 0;
  const failed = function (status, message) { const e = new Error(message); e.status = status; return e; };
  const sleep = function (ms, signal) {
    return new Promise(function (resolve, reject) {
      const stop = function () { clearTimeout(timer); reject(new DOMException('Interrompu', 'AbortError')); };
      const timer = setTimeout(function () { signal.removeEventListener('abort', stop); resolve(); }, ms);
      signal.addEventListener('abort', stop, { once: true });
    });
  };

  // Demande au serveur de préparer le MP4, puis attend qu’il soit prêt.
  async function prepare(item, signal) {
    let job = item.job, st = null;
    signal.throwIfAborted();
    if (job) {
      st = await api('status?job=' + encodeURIComponent(job), null, signal).catch(function (e) { if (e.status === 404 || e.status === 410) return null; throw e; });
    }
    if (!st || st.state === 'error') {
      // Pas d’abandon sur cette demande : sans son numéro, la conversion lancée ne pourrait plus être annulée.
      job = (await api('prepare', { f: item.file, q: item.q })).job;
      st = null;
      if (signal.aborted && !(await get(item.id))) release(job);
    }
    // Une autre préparation donne un autre fichier : on ne recolle jamais deux encodages.
    if (job !== item.job) {
      await wipe(item.id);
      await patch(item.id, { job: job });
      Object.assign(item, { job: job, done: 0, n: 0, tag: '' });
    }
    for (;;) {
      // Préparation oubliée en cours de route (redémarrage du serveur) : on la redemandera, ce n’est pas un échec.
      if (!st) st = await api('status?job=' + encodeURIComponent(job), null, signal).catch(function (e) { if (e.status === 404 || e.status === 410) e.status = 0; throw e; });
      if (st.state === 'ready') break;
      if (st.state === 'error') throw failed(422, st.error || 'La préparation a échoué');
      signal.throwIfAborted();
      if (item.state !== 'preparing') { item.state = 'preparing'; await patch(item.id, { state: 'preparing', error: '' }); changed(item.id); }
      progress(item.id, { percent: Math.round(st.percent || 0) });
      st = null;
      await sleep(1500, signal);
    }
    // La taille annoncée a changé : ce n’est plus le même fichier.
    if (item.done && item.expected !== st.size) { await wipe(item.id); item.done = 0; item.tag = ''; }
    signal.throwIfAborted();
    Object.assign(item, { expected: st.size, size: item.done ? item.size : st.size || 0, state: 'downloading' });
    await patch(item.id, { expected: item.expected, size: item.size, state: 'downloading', error: '' });
    changed(item.id);
  }

  // Une demande « à partir de l’octet N » ; rangée par morceaux au fil de l’arrivée.
  async function pull(item, signal) {
    const res = await fetch('/api/dl/file?job=' + encodeURIComponent(item.job), { headers: { Range: 'bytes=' + item.done + '-' }, cache: 'no-store', signal: signal });
    // Fichier expiré : la prochaine tentative repasse par la préparation.
    if (res.status === 404 || res.status === 410) throw failed(0, 'Fichier expiré sur le serveur');
    if (res.status !== 200 && res.status !== 206) {
      if (res.status === 416) { await wipe(item.id); item.done = 0; }
      throw failed(res.status === 416 ? 0 : res.status, 'Le serveur a refusé le fichier (' + res.status + ')');
    }
    const span = /bytes (\d+)-\d+\/(\d+)/.exec(res.headers.get('Content-Range') || '');
    const total = span ? +span[2] : res.status === 200 ? +res.headers.get('Content-Length') || item.size : item.size;
    const tag = res.headers.get('ETag') || res.headers.get('Last-Modified') || '';
    const moved = span && +span[1] !== item.done;
    if (item.done && (moved || (total && total !== item.size) || (item.tag && tag && tag !== item.tag))) {
      await wipe(item.id);
      Object.assign(item, { done: 0, tag: '' });
      res.body.cancel();
      throw failed(0, 'Le fichier a changé');
    }
    if (moved) { res.body.cancel(); throw failed(0, 'Réponse inattendue du serveur'); }
    // Reprise ignorée par le serveur (fichier renvoyé depuis le début) : on repart de zéro.
    if (res.status === 200 && item.done) { await wipe(item.id); item.done = 0; }
    if (total) item.size = total;
    item.tag = tag;
    await patch(item.id, { tag: tag, size: item.size });

    const reader = res.body.getReader();
    let parts = [], size = 0;
    const flush = async function () {
      if (!size) return;
      const blob = new Blob(parts);
      parts = []; size = 0;
      await append(item.id, blob, signal.aborted);
      item.done += blob.size;
      changed(item.id);
    };
    try {
      for (;;) {
        const step = await reader.read();
        if (step.done) break;
        parts.push(step.value);
        size += step.value.length;
        if (item.size && item.done + size > item.size) { parts = []; size = 0; throw failed(422, 'Fichier plus gros que prévu'); }
        progress(item.id, { done: item.done + size });
        if (size >= CHUNK) await flush();
      }
    } catch (e) {
      // Coupure du réseau : ce qui est arrivé reste acquis.
      if (e.name !== 'QuotaExceededError') await flush();
      throw e;
    }
    await flush();
  }

  async function run(item, signal) {
    let tries = 0;
    delete live[item.id];
    for (;;) {
      const before = item.done;
      try {
        if (item.state !== 'downloading' || !item.job) await prepare(item, signal);
        while (!item.size || item.done < item.size) {
          const had = item.done;
          await pull(item, signal);
          if (item.done <= had) throw failed(0, 'Connexion interrompue');
          tries = 0;
        }
        signal.throwIfAborted();
        await patch(item.id, { state: 'ready', error: '', why: '' });
        release(item.job);
        delete live[item.id];
        changed(item.id);
        return;
      } catch (e) {
        if (signal.aborted || e.name === 'AbortError') return;
        const stop = function (state, why, message) {
          delete live[item.id];
          return patch(item.id, { state: state, why: why, error: message }).then(function () { changed(item.id); });
        };
        if (e.name === 'QuotaExceededError') return stop('paused', 'space', 'Plus assez de place sur cet appareil.');
        if (e.status === 401) return stop('paused', 'auth', 'Reconnecte-toi au site pour continuer.');
        if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) return stop('error', '', e.message);
        if (item.done > before) tries = 0;
        // Le serveur a dit pourquoi (deux préparations déjà en cours, relais éteint) : on le montre ; on retentera seul.
        if (tries >= RETRY.length) return stop('paused', 'net', e.status ? e.message : 'Connexion interrompue.');
        await sleep(RETRY[tries++], signal).catch(function () {});
        if (signal.aborted) return;
        const fresh = await get(item.id);
        if (!fresh || fresh.state === 'paused') return;
        Object.assign(item, fresh);
        // Après une coupure, on revérifie la préparation avant de reprendre.
        item.state = 'queued';
      }
    }
  }

  // Ce qui attend : la file, et ce qu’un onglet fermé ou une coupure a laissé en route.
  const runnable = function (x) {
    return x.state === 'queued' || x.state === 'preparing' || x.state === 'downloading' ||
      (x.state === 'paused' && (x.why === 'net' || x.why === 'auth') && navigator.onLine);
  };

  async function drain() {
    const tried = new Set();
    for (;;) {
      const items = (await all()).filter(function (x) { return runnable(x) && !tried.has(x.id); })
        .sort(function (a, b) { return (b.state === 'downloading') - (a.state === 'downloading') || a.added - b.added; });
      if (!items.length || !navigator.onLine) return;
      const item = items[0];
      tried.add(item.id);
      // Repris après une coupure : la préparation est revérifiée avant de télécharger.
      if (item.state !== 'queued') { item.state = 'queued'; }
      await patch(item.id, { state: 'queued', why: '', error: '' });
      const ctl = new AbortController();
      current = { id: item.id, ctl: ctl };
      try { await run(item, ctl.signal); } finally { current = null; }
    }
  }

  function pump() {
    if (!ok || pumping) return;
    pumping = true;
    const work = function () { return drain().catch(function (e) { console.warn('Téléchargements :', e && e.message); }); };
    const end = function () {
      pumping = false;
      clearTimeout(later);
      all().then(function (items) {
        if (items.some(function (x) { return x.state === 'queued'; }) && navigator.onLine) pump();
        // Serveur injoignable alors que le réseau est là : on retente de temps en temps.
        else if (items.some(function (x) { return x.why === 'net' && x.state === 'paused'; })) later = setTimeout(pump, 60000);
      }).catch(function () {});
    };
    (navigator.locks ? navigator.locks.request('bostream-hors-ligne', work) : work()).then(end, end);
  }

  const halt = function (id) { if (current && current.id === id) current.ctl.abort(); };

  if (channel) channel.onmessage = function (m) {
    const d = m.data || {};
    if (d.type === 'stop') halt(d.id);
    if (d.type === 'wake') pump();
    tell(d.id);
  };
  window.addEventListener('online', pump);

  /* ---------- Ce que les pages demandent ---------- */

  function offlinePage() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/hors-ligne-sw.js', { scope: '/hors-ligne' }).catch(function () {});
  }
  const wake = function (id) { changed(id, 'wake'); pump(); };

  // Un titre pris par un profil à code ne se montre qu'à lui, et à ceux qui l'ont demandé aussi.
  const openTo = function (x, who) { return !x.lock || x.owner === who || (x.shared || []).indexOf(who) >= 0; };

  function add(meta) {
    const item = Object.assign({ state: 'queued', why: '', error: '', job: '', tag: '', size: 0, done: 0, n: 0, added: Date.now() }, meta);
    offlinePage();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    return get(item.id).then(function (old) {
      // Déjà là sous le code d'un autre profil : il passe à celui qui le demande, l'ancien le garde aussi.
      if (old && meta.owner && !openTo(old, meta.owner)) {
        return patch(old.id, { owner: meta.owner, lock: !!meta.lock, shared: (old.shared || []).concat(old.owner) });
      }
      return tx('items', 'readwrite', function (t) { t.objectStore('items').add(item); });
    }).then(function () { wake(item.id); });
  }
  function pause(id) {
    halt(id);
    delete live[id];
    return patch(id, { state: 'paused', why: 'user', error: '' }).then(function () { changed(id, 'stop'); });
  }
  function resume(id) {
    return patch(id, { state: 'queued', why: '', error: '' }).then(function () { wake(id); });
  }
  function remove(id) {
    return get(id).then(function (item) {
      halt(id);
      delete live[id];
      return tx(['items', 'chunks', 'spots'], 'readwrite', function (t) {
        t.objectStore('items').delete(id);
        t.objectStore('chunks').delete(range(id));
        t.objectStore('spots').delete(id);
      }).then(function () {
        changed(id, 'stop');
        if (item && item.state !== 'ready') release(item.job);
      });
    });
  }
  function start() {
    if (!ok) return;
    all().then(function (items) {
      if (!items.length) return;
      offlinePage();
      pump();
    }).catch(function () {});
  }

  const size = function (n) {
    if (!n && n !== 0) return '—';
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace('.', ',') + ' Go';
    return Math.round(n / 1e6) + ' Mo';
  };
  // La phrase d’état d’un téléchargement, et son avancement (0 à 100).
  function describe(x) {
    const pct = x.size ? Math.min(100, Math.floor(x.done / x.size * 100)) : 0;
    if (x.state === 'ready') return { pct: 100, text: 'Prêt à regarder sans réseau' };
    if (!navigator.onLine && (x.state === 'queued' || x.state === 'preparing' || x.state === 'downloading')) return { pct: pct, text: 'En attente du réseau…' };
    if (x.state === 'queued') return { pct: pct, text: 'En attente…' };
    if (x.state === 'preparing') return { pct: x.percent || 0, text: 'Préparation sur le serveur… ' + (x.percent || 0) + ' %' };
    if (x.state === 'downloading') return { pct: pct, text: 'Téléchargement… ' + pct + ' % · ' + size(x.done) + ' sur ' + size(x.size) };
    if (x.state === 'error') return { pct: pct, text: x.error || 'Le téléchargement a échoué.' };
    return { pct: pct, text: (x.error || 'En pause.') + (pct ? ' ' + pct + ' % déjà là.' : '') };
  }
  const space = function () {
    if (!navigator.storage || !navigator.storage.estimate) return Promise.resolve(null);
    return navigator.storage.estimate().then(function (e) { return { used: e.usage || 0, free: Math.max(0, (e.quota || 0) - (e.usage || 0)) }; }, function () { return null; });
  };

  window.BostreamDL = {
    ok: ok, list: list, get: get, file: file, spot: spot, setSpot: setSpot, api: api,
    openTo: openTo, add: add, pause: pause, resume: resume, remove: remove, start: start,
    on: function (fn) { listeners.push(fn); }, size: size, describe: describe, space: space,
    publicUrl: function () { const host = (window.BOSTREAM_CONFIG || {}).publicHost; return (host ? 'https://' + host : location.origin) + location.pathname + location.search; }
  };
})();
