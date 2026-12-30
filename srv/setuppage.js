// La page de première configuration. Le comportement est dans js/setup.js, le style dans css/setup.css.
'use strict';

module.exports = () => '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
  '<meta name="theme-color" content="#0b0c14"><meta name="robots" content="noindex"><title>Installation · Bostream</title>' +
  '<link rel="stylesheet" href="/css/setup.css"></head><body>' +
  '<main class="wiz"><header class="wiz__top"><span class="wiz__logo">bostream<b>.</b></span><ol class="wiz__steps" aria-label="Étapes"></ol></header>' +
  '<form class="wiz__card" novalidate><div class="wiz__view" aria-live="polite"></div>' +
  '<p class="wiz__alert" role="alert" hidden></p>' +
  '<footer class="wiz__nav"><button type="button" class="btn btn--ghost" data-back>Retour</button><button type="submit" class="btn btn--main" data-next>Continuer</button></footer></form>' +
  '</main><script src="/js/setup.js"></script></body></html>';
