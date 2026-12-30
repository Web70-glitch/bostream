// Les quatre écrans de compte. Le texte est ici, le comportement dans js/auth.js.
'use strict';

// « hint » : la consigne sous le champ, lue avec lui.
const field = (name, label, type, auto, extra, hint) =>
  '<div class="f"><input id="' + name + '" name="' + name + '" type="' + type + '" autocomplete="' + auto + '" aria-describedby="' + (hint ? hint + ' ' : '') + name + '-error" placeholder=" " required ' + (extra || '') + '>' +
  '<label for="' + name + '">' + label + '</label>' + (type === 'password' ? '<button type="button" class="f__eye" aria-controls="' + name + '" aria-pressed="false">Voir</button>' : '') +
  '<p class="f__error" id="' + name + '-error" role="alert"></p></div>';

const SCREENS = {
  login: {
    title: 'Se connecter', button: 'Se connecter',
    body: field('email', 'Adresse e-mail', 'email', 'username') + field('password', 'Mot de passe', 'password', 'current-password'),
    after: '<div class="row"><label class="check"><input type="checkbox" name="remember" checked><span>Se souvenir de moi</span></label><a href="/mot-de-passe-oublie">Mot de passe oublié ?</a></div>',
    foot: '<p data-signup hidden>Première fois ici ? <a href="/inscription">Créer un compte</a></p>'
  },
  signup: {
    title: 'Créer un compte', button: 'Créer mon compte',
    body: field('email', 'Adresse e-mail', 'email', 'email') + field('password', 'Mot de passe', 'password', 'new-password', 'minlength="10"', 'password-hint') + '<div class="strength" aria-hidden="true"><i></i></div><p class="hint" id="password-hint">10 caractères minimum</p>',
    foot: '<p>Déjà un compte ? <a href="/connexion">Se connecter</a></p>', closed: 'Les inscriptions sont fermées pour le moment.'
  },
  forgot: {
    title: 'Mot de passe oublié', button: 'Recevoir le lien', intro: 'Indique ton adresse : tu recevras un lien pour choisir un nouveau mot de passe.',
    body: field('email', 'Adresse e-mail', 'email', 'username'),
    done: 'Si un compte existe avec cette adresse, le lien vient d’être envoyé. Pense à regarder les indésirables.',
    foot: '<p><a href="/connexion">Retour à la connexion</a></p>'
  },
  reset: {
    title: 'Nouveau mot de passe', button: 'Enregistrer',
    body: field('password', 'Nouveau mot de passe', 'password', 'new-password', 'minlength="10"', 'password-hint') + '<div class="strength" aria-hidden="true"><i></i></div><p class="hint" id="password-hint">10 caractères minimum</p>',
    foot: '<p><a href="/connexion">Retour à la connexion</a></p>'
  }
};

module.exports = (name) => {
  const s = SCREENS[name];
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#0b0c14"><meta name="robots" content="noindex">' +
    '<title>' + s.title + ' · Bostream</title>' +
    '<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Manrope:wght@400;500;700;800&display=swap" rel="stylesheet">' +
    '<link rel="stylesheet" href="/css/auth.css"></head><body data-screen="' + name + '">' +
    '<div class="wall" aria-hidden="true"></div>' +
    '<header class="brand"><a href="/connexion">bostream<b>.</b></a></header>' +
    '<main><section class="card"><h1>' + s.title + '</h1>' + (s.intro ? '<p class="intro">' + s.intro + '</p>' : '') +
    (s.closed ? '<p class="note" data-closed hidden>' + s.closed + '</p>' : '') +
    (s.done ? '<p class="note" data-done hidden>' + s.done + '</p>' : '') +
    '<form novalidate><p class="alert" role="alert" hidden></p>' + s.body + '<button class="go" type="submit"><span>' + s.button + '</span><i aria-hidden="true"></i></button>' + (s.after || '') + '</form>' +
    '<div class="foot">' + s.foot + '</div></section></main><script src="/js/auth.js"></script></body></html>';
};
