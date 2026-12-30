// Les demandes entre proches : « j'aimerais voir ça », l'administrateur répond.
'use strict';

const store = require('./store');
const { db, save, log } = store;

const all = () => db.requests || (db.requests = []);
const STATUS = ['pending', 'accepted', 'done', 'declined'];

const view = (r) => ({ id: r.id, item: r.item, by: r.by, at: r.at, status: r.status, note: r.note || '', profile: r.profile });

function create(profile, name, item) {
  const dup = all().find((r) => r.item.id === item.id && r.item.type === item.type && (r.status === 'pending' || r.status === 'accepted'));
  if (dup) { if (!dup.also) dup.also = []; if (!dup.also.includes(name) && dup.by !== name) { dup.also.push(name); save(); } return view(dup); }
  const r = { id: store.id(5), item: { id: item.id, type: item.type, title: item.title, poster: item.poster, year: item.year }, by: name, profile, at: Date.now(), status: 'pending' };
  all().unshift(r);
  all().length = Math.min(all().length, 400);
  log(name, 'Demande : ' + item.title);
  save();
  return view(r);
}

// Tout le monde voit les demandes en cours (pour ne pas demander deux fois) ; seul l'auteur voit ses refus.
const list = (profile, admin) => all().filter((r) => admin || r.profile === profile || r.status === 'pending' || r.status === 'accepted').map(view);

function withdraw(profile, id) {
  const i = all().findIndex((r) => r.id === id && r.profile === profile && r.status === 'pending');
  if (i < 0) return { ok: true };
  all().splice(i, 1);
  save();
  return { ok: true };
}

function answer(id, status, note) {
  const r = all().find((x) => x.id === id);
  if (!r) return null;
  if (!STATUS.includes(status)) throw Object.assign(new Error('Réponse inconnue'), { status: 400 });
  r.status = status;
  r.note = String(note || '').slice(0, 200);
  log('admin', 'Demande « ' + r.item.title + ' » : ' + status);
  save();
  return view(r);
}

module.exports = { create, list, withdraw, answer };
