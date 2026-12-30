<p align="center"><img src="docs/logo.svg" alt="bostream" width="320"></p>

<p align="center">Le cinéma à la maison : un site de streaming personnel, auto-hébergé.<br>
Application Android : <a href="https://github.com/Web70-glitch/bostream-app">bostream-app</a></p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24">
  <img src="https://img.shields.io/badge/JavaScript-ES2022-B8860B?style=flat-square&logo=javascript&logoColor=white" alt="JavaScript ES2022">
  <img src="https://img.shields.io/badge/Rust-1.99-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust 1.99">
  <img src="https://img.shields.io/badge/librqbit-9.1-B7410E?style=flat-square" alt="librqbit 9.1">
  <img src="https://img.shields.io/badge/axum-0.8-B7410E?style=flat-square" alt="axum 0.8">
  <img src="https://img.shields.io/badge/hls.js-1.6-555555?style=flat-square" alt="hls.js 1.6">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose">
  <img src="https://img.shields.io/badge/licence-AGPL--3.0-663399?style=flat-square" alt="licence AGPL-3.0">
</p>

> **In short (English).** Self-hosted personal streaming site with profiles, on-the-fly conversion, watch parties, offline
> downloads and an Android app. You bring your own sources; no content, catalogue or tracker is included or recommended.
> Interface and documentation are in French. AGPL-3.0.

Bostream ne fournit **aucun contenu, aucun catalogue, aucun tracker et aucun index**, et n'en recommande aucun. Tu y
branches tes propres sources. Tu es responsable de ce que tu y branches et de ce que tu regardes : respecte le droit
d'auteur et les règles de ton pays.

![La fiche d’un film](docs/fiche.jpg)

![L’assistant de première configuration](docs/assistant.jpg)

<sub>Captures faites avec *Sintel*, © Blender Foundation, CC BY 3.0.</sub>

## Ce que ça fait

**Regarder**
- Lecture dans le navigateur : qualité, pistes audio, sous-titres, reprise où tu t'étais arrêté.
- Conversion à la volée (HLS) par un conteneur à part, avec la puce vidéo si la machine en a une.
- Lecture pendant que le fichier se télécharge encore.
- Passer l'intro, le récap et le générique quand le fichier a des chapitres ; aperçus sur la barre de lecture.
- Hors ligne dans le navigateur (en HTTPS) et dans l'application.

**Ensemble**
- Comptes, profils, profils enfant et profils à code.
- « Regarder ensemble » : un salon à code, lecture partagée et discussion.
- Suivre une série, demandes entre proches, Wrapped de fin d'année.

**Parcourir**
- Accueil, films, séries, sagas, recherche, fiches et bandes-annonces (données [TMDB](https://www.themoviedb.org/)).
- Télé en direct et grille des programmes, à partir de **ta** liste M3U.

## Les trois conteneurs

| Dossier | Rôle |
|---|---|
| racine (`server.js`, `srv/`, `js/`, `css/`) | le site et son API, en Node sans aucune dépendance |
| `relais/` | la conversion vidéo (ffmpeg), et le passage vers le moteur |
| `engine/` | le moteur de téléchargement, en Rust ([librqbit](https://github.com/ikatson/rqbit)) |

## Installer

Il faut Docker avec Compose, sur une machine Linux de préférence.

```sh
git clone https://github.com/Web70-glitch/bostream
cd bostream
cp .env.exemple .env          # puis mets un long jeton dans TOKEN (openssl rand -hex 32)
docker compose up -d --build  # la première fois, compter plusieurs minutes (le moteur se compile)
docker compose logs bostream  # affiche le code d'installation
```

Ouvre ensuite `http://<adresse du serveur>:4173`. L'assistant demande le **code d'installation**, puis crée ton compte,
ton profil et le mot de passe d'administration, et propose de brancher tes sources.

**Termine l'assistant avant d'ouvrir quoi que ce soit vers Internet.**

Ce que l'assistant demande (tout est facultatif sauf le compte) :

| Source | À quoi elle sert |
|---|---|
| Clé TMDB v3 (gratuite, sur themoviedb.org) | titres, affiches, résumés. Sans elle, le catalogue reste vide |
| Prowlarr (adresse et clé API) | chercher des versions dans les indexeurs que **tu** y as mis |
| Seedbox ruTorrent | **expérimental** : prévue pour une organisation de fichiers précise (voir `srv/seedbox.js`), elle ne marchera pas telle quelle avec une seedbox quelconque |

Le relais et le moteur fournis dans le `docker-compose.yml` sont déjà reliés au site.

## Réglages (`.env`)

| Variable | Rôle | Défaut |
|---|---|---|
| `TOKEN` | jeton partagé entre les trois conteneurs | obligatoire |
| `BOSTREAM_PORT` | port du site | 4173 |
| `BOSTREAM_BIND` | adresse d'écoute ; `127.0.0.1` derrière un frontal local | 0.0.0.0 |
| `KEEP_FREE` | octets à toujours laisser libres sur le disque | 20 Go |
| `BOSTREAM_SITE_HOST` | nom de domaine pour l'accès depuis Internet | aucun |
| `BOSTREAM_MEDIA_HOST` | second nom pour les vidéos (CDN), facultatif | aucun |
| `BOSTREAM_SEEDBOX_URL` | adresse d'une seedbox ruTorrent | aucune |
| `BOSTREAM_EPG_URL` | programme télé (XMLTV zippé) | aucun |

L'envoi d'e-mails (mot de passe oublié) se règle dans `data/secrets.json` :
`"smtp": { "host": "…", "port": 465, "user": "…", "pass": "…" }`.

## Accès depuis Internet

1. Mets un frontal HTTPS devant le site (exemple dans [`docs/Caddyfile.exemple`](docs/Caddyfile.exemple)).
2. Renseigne `BOSTREAM_SITE_HOST` avec ton nom de domaine : sous ce nom, un compte est exigé.
3. Le frontal doit **transmettre le nom demandé** (`Host`) tel quel : Caddy le fait ; avec nginx, ajoute
   `proxy_set_header Host $host;`, sinon tous les visiteurs passeraient pour des gens de chez toi.
4. N'ouvre **jamais** le port 4173 lui-même sur Internet. Si le frontal est sur la même machine, mets
   `BOSTREAM_BIND=127.0.0.1` dans le `.env`. C'est **obligatoire sur un serveur loué (VPS)** et avec Docker Desktop,
   où Docker peut cacher la vraie adresse du visiteur.

## Sécurité

- **Sur le réseau local, aucun compte n'est demandé** : quiconque est sur ton Wi-Fi peut regarder. L'administration
  garde son mot de passe. Les profils à code protègent un profil, pas le serveur.
- Depuis Internet (par ton nom de domaine), il faut un compte. Les inscriptions sont fermées après l'assistant.
- Un membre ne lit que les fichiers que la bibliothèque propose.
- Les clés et mots de passe restent dans le volume de données et ne sont jamais réaffichés. La clé TMDB, elle, est
  donnée au navigateur des personnes connectées : c'est lui qui interroge TMDB.
- **Listes de chaînes : n'ajoute qu'une liste de confiance.** Une liste malveillante pourrait, par redirection, faire
  appeler à ton serveur des adresses de ton réseau (par une redirection, ou un nom qui pointe chez toi).

Un problème de sécurité ? Ouvre un signalement privé (onglet *Security* du dépôt).

## Limites connues

- La première version publique : installée et essayée avec le moteur fourni. La seedbox, Prowlarr, la diffusion vers
  une télé (DLNA, `BOSTREAM_CAST=1`, demande le réseau de l'hôte) et la puce vidéo n'ont pas été réessayés dans ce
  dépôt.
- Interface en français uniquement.
- Les membres voient l'historique des téléchargements des autres, avec le nom du profil.
- YouTube peut refuser les bandes-annonces (elles passent par `yt-dlp`, téléchargé à la construction de l'image).

## Licence et crédits

[GNU AGPL v3](LICENSE) : tu peux utiliser, étudier et modifier ce logiciel ; si tu le fais tourner pour d'autres
personnes à travers un réseau, tu dois leur donner accès à ton code modifié.

Composants tiers : voir [`NOTICE.md`](NOTICE.md). Les avatars et le logo de ce dépôt ont été dessinés pour lui.

Ce produit utilise l'API de TMDB mais n'est ni approuvé ni certifié par TMDB.
