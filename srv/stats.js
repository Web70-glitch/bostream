// Un relevé par minute des débits, pour les graphiques du tableau de bord (24 heures gardées).
'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const seedbox = require('./seedbox');

const FILE = path.join(store.DIR, 'stats.json');
let points = [];
try { points = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { points = []; }
let n = 0;

async function sample() {
  try {
    const t = await seedbox.torrents();
    points.push({ at: Date.now(), down: t.reduce((a, x) => a + x.down, 0), up: t.reduce((a, x) => a + x.up, 0) });
    points = points.filter((p) => p.at > Date.now() - 864e5);
    if (++n % 5 === 0) fs.writeFileSync(FILE, JSON.stringify(points));
  } catch (e) { /* la seedbox ne répond pas : un trou dans la courbe */ }
}

setInterval(sample, 60000).unref();
setTimeout(sample, 3000).unref();

module.exports = { points: () => points };
