<p align="center"><img src="docs/logo.svg" alt="bostream" width="320"></p>

<p align="center">Le cinéma à la maison : un site de streaming personnel, auto-hébergé.<br>
Application Android : <a href="https://github.com/Web70-glitch/bostream-app">bostream-app</a></p>

<p align="center">
  <a href="https://github.com/Web70-glitch/bostream/actions/workflows/verif.yml"><img src="https://github.com/Web70-glitch/bostream/actions/workflows/verif.yml/badge.svg" alt="vérifications"></a>
  <img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24">
  <img src="https://img.shields.io/badge/JavaScript-ES2022-B8860B?style=flat-square&logo=javascript&logoColor=white" alt="JavaScript ES2022">
  <img src="https://img.shields.io/badge/Rust-1.99-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust 1.99">
  <img src="https://img.shields.io/badge/librqbit-9.1-B7410E?style=flat-square" alt="librqbit 9.1">
  <img src="https://img.shields.io/badge/axum-0.8-B7410E?style=flat-square" alt="axum 0.8">
  <img src="https://img.shields.io/badge/hls.js-1.6-555555?style=flat-square" alt="hls.js 1.6">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose">
  <img src="https://img.shields.io/badge/licence-AGPL--3.0-663399?style=flat-square" alt="licence AGPL-3.0">
</p>

> **In short (English).** Self-hosted personal streaming site: profiles, on-the-fly conversion, watch parties, offline
> downloads, live TV and an Android app, with a download engine written in Rust. You bring your own sources; no content,
> catalogue or tracker is included or recommended. Interface and documentation are in French. AGPL-3.0.

<p align="center"><img src="docs/lecture.gif" alt="De la fiche à la lecture, puis les réglages du lecteur" width="720"></p>

<p align="center">
  <a href="#ce-que-ça-fait">Fonctions</a> ·
  <a href="#comment-ça-marche">Comment ça marche</a> ·
  <a href="#installer">Installer</a> ·
  <a href="#réglages">Réglages</a> ·
  <a href="#accès-depuis-internet">Internet</a> ·
  <a href="#dépannage">Dépannage</a> ·
  <a href="#limites-connues">Limites</a>
</p>

---

**Bostream**, c'est ton cinéma à la maison : une interface façon service de streaming, qui tourne sur ta propre machine.
Tu choisis un profil, tu ouvres une fiche, tu appuies sur *Lire*. Derrière, trois petits conteneurs font le travail :
le site, la conversion vidéo et un moteur de téléchargement écrit en Rust.

> [!IMPORTANT]
> Bostream ne fournit **aucun contenu, aucun catalogue, aucun tracker et aucun index**, et n'en recommande aucun. Il
> n'importe pas non plus un dossier de vidéos existant : la bibliothèque est faite de ce que **son moteur** télécharge
> depuis les sources que tu y branches. Tu es responsable de ce que tu y branches : respecte le droit d'auteur et les
> règles de ton pays.

<sub>Toutes les images montrent des films libres de la Blender Foundation (*Sintel* et d'autres, CC BY).</sub>

## Ce que ça fait

### 🎬 Le lecteur

<img src="docs/mobile-lecteur.jpg" alt="Le lecteur sur téléphone" width="220" align="right">

- **Qualité au choix** : originale, 1080p, 720p ou 480p. Le fichier est lu tel quel quand le navigateur sait le faire,
  converti à la volée sinon.
- **Pistes audio et sous-titres**, avec réglage de la taille, du fond et du décalage. Recherche de sous-titres en ligne
  si tu donnes une clé OpenSubtitles.
- **Passer l'intro, le récap, le générique**, quand le fichier contient des chapitres nommés.
- **Reprise** où tu t'étais arrêté, épisode suivant avec décompte, écran de pause avec résumé.
- **Lecture pendant le téléchargement** : pas besoin d'attendre la fin du fichier.
- Vitesse de 0,5× à 2×, image dans l'image, gestes au doigt sur mobile.

<details>
<summary><b>Raccourcis clavier</b></summary>

| Touche | Effet |
|---|---|
| `Espace` ou `K` | lecture / pause |
| `←` `→` | 10 secondes en arrière / en avant |
| `↑` `↓` | volume |
| `F` | plein écran |
| `M` | couper le son |
| `N` | épisode suivant |
| `C` | sous-titres |
| `Échap` | fermer le panneau |
| `Ctrl`+`K` ou `/` | rechercher (partout sur le site) |

</details>

<br clear="right">

### 🍿 Regarder ensemble

<p align="center"><img src="docs/salon.gif" alt="Création d'un salon, message, puis lancement de la séance" width="720"></p>

Depuis une fiche, *Regarder ensemble* ouvre un salon avec un code à 5 caractères. Les autres le rejoignent (12 au
plus), on discute, on réagit, et la séance démarre chez tout le monde après un décompte. La lecture reste
synchronisée ; l'hôte peut garder le contrôle pour lui seul. Les salons ne survivent pas à un redémarrage du serveur.

### 👨‍👩‍👧 Profils

- Jusqu'à **8 profils**, avec 32 avatars dessinés pour le projet et un code à 4 chiffres en option.
- **Profil enfant** : il ne voit que les genres animation, famille et jeunesse, sans télé, sans ajout de contenu et sans
  discussion. C'est un filtre par genre, **pas** un contrôle par classification d'âge.
- Chacun a sa liste, son historique, ses goûts, ses langues et sa qualité préférée.

<p align="center">
  <img src="docs/mobile-fiche.jpg" alt="Une fiche sur téléphone" width="230">
  <img src="docs/mobile-recherche.jpg" alt="La recherche sur téléphone" width="230">
</p>

### 🔎 Parcourir

- Accueil avec bannière, *Continuer à regarder*, recommandations calculées sur ton serveur et tendances.
- Films, séries, anime, nouveautés, genres, plateformes (ce sont des catalogues d'affichage, pas un accès à ces
  services), grandes sagas avec ta progression, recherche.
- Les fiches (affiches, résumés, casting, bandes-annonces) viennent de [TMDB](https://www.themoviedb.org/).
- **Suivre une série** : les nouveaux épisodes sont cherchés toutes les 6 heures (il faut Prowlarr).
- **Demandes** : un proche demande un titre, tu réponds depuis l'administration.
- **Wrapped** : ton année en diapositives, en décembre et janvier.

### 📥 Choisir une version

Avec [Prowlarr](https://prowlarr.com/) branché sur **tes** indexeurs, *Choisir sa qualité* liste les versions d'un film,
d'un épisode, d'une saison ou d'une intégrale, avec des filtres (résolution, langue, codec, HDR, audio, taille) et
plusieurs tris. Les profils enfant n'y ont pas accès.

### 📺 Télé en direct

À partir de **ta** liste M3U (adresse ou fichier), avec un programme facultatif (XMLTV zippé). Seules les **24 chaînes
de la TNT française** sont reconnues, par leur `tvg-id` ; les autres entrées sont ignorées.

### ✈️ Hors ligne

Dans le navigateur, **en HTTPS** : originale, 1080p, 720p ou 480p, avec pause et reprise. La version hors ligne du
navigateur n'a pas de sous-titres. L'[application Android](https://github.com/Web70-glitch/bostream-app) en garde un.

### ⚙️ Réglages et administration

<p align="center">
  <img src="docs/reglages.jpg" alt="Les réglages d'un profil" width="420">
  <img src="docs/admin.jpg" alt="L'administration" width="420">
</p>

L'administration a son propre mot de passe : état du serveur, bibliothèque, téléchargements, télé, comptes, profils,
trackers, limites (taille maximale, conversion, mots interdits), journal, sauvegarde et publication de l'application.

## Comment ça marche

```mermaid
flowchart LR
    N["Navigateur ou appli Android"] -- "HTTP / HTTPS" --> S["bostream<br/>site et API (Node)"]
    S --> R["relais<br/>conversion (ffmpeg)"]
    R --> E["engine<br/>téléchargement (Rust, librqbit)"]
    E --> D[("vidéos")]
    R --> D
    S -. "fiches" .-> T["TMDB"]
    S -. "recherche de versions" .-> P["Prowlarr (le tien)"]
```

| Dossier | Conteneur | Rôle |
|---|---|---|
| `server.js`, `srv/`, `js/`, `css/` | `bostream` | le site et son API, en Node **sans aucune dépendance** |
| `relais/` | `relais` | conversion HLS et préparation des fichiers hors ligne |
| `engine/` | `engine` | moteur de téléchargement en Rust ([librqbit](https://github.com/ikatson/rqbit)) |

Seul le port du site est publié. Le moteur continue de partager les fichiers tant qu'ils sont là : il n'a pas de limite
d'envoi ni de nettoyage automatique.

## Installer

**Il faut :** une machine Linux (mini PC, vieux portable, NAS…) avec Docker et Compose, de la place pour les vidéos,
et une [clé TMDB v3](https://www.themoviedb.org/settings/api) gratuite. La conversion vidéo utilise le processeur ;
une puce graphique Intel l'allège beaucoup.

```sh
git clone https://github.com/Web70-glitch/bostream
cd bostream
cp .env.exemple .env
openssl rand -hex 32          # colle le résultat après TOKEN= dans .env
docker compose up -d --build  # la première fois : plusieurs minutes, le moteur se compile
docker compose logs bostream  # affiche le code d'installation
```

Ouvre `http://<adresse du serveur>:4173` : l'assistant fait le reste.

<p align="center"><img src="docs/assistant.gif" alt="L'assistant de première configuration, du code d'installation au choix du profil" width="720"></p>

1. **Compte** : le code d'installation, ton e-mail, un mot de passe.
2. **Profil** : un nom et un avatar.
3. **Administration** : un second mot de passe, différent.
4. **Sources** : la clé TMDB, et Prowlarr si tu en as un. **Avec Docker, laisse « Moteur » vide** : le moteur fourni est
   déjà relié (y mettre son adresse casserait la conversion).

> [!WARNING]
> Termine l'assistant **avant** d'ouvrir quoi que ce soit vers Internet.

## Réglages

Dans le fichier `.env` :

| Variable | Rôle | Défaut |
|---|---|---|
| `TOKEN` | jeton partagé entre les conteneurs | obligatoire |
| `BOSTREAM_PORT` | port du site | 4173 |
| `BOSTREAM_BIND` | adresse d'écoute ; `127.0.0.1` derrière un frontal local | 0.0.0.0 |
| `KEEP_FREE` | octets à toujours laisser libres sur le disque | 20 Go |
| `BOSTREAM_SITE_HOST` | nom de domaine pour l'accès depuis Internet | aucun |
| `BOSTREAM_MEDIA_HOST` | second nom pour les vidéos (CDN) | aucun |
| `BOSTREAM_SEEDBOX_URL` | adresse d'une seedbox ruTorrent (**expérimental**) | aucune |
| `BOSTREAM_EPG_URL` | programme télé (XMLTV zippé) | aucun |
| `BOSTREAM_CAST` | `1` : diffusion vers une télé en DLNA (demande aussi le réseau de l'hôte, **non testé**) | désactivé |

<details>
<summary><b>Puce graphique, e-mails, clés à changer après coup</b></summary>

- **Puce graphique Intel** : décommente les lignes `devices` et `group_add` du service `relais` dans
  `docker-compose.yml`. Sans elle, la conversion se fait sur le processeur.
- **E-mails** (mot de passe oublié) : ajoute dans `data/secrets.json`
  `"smtp": { "host": "…", "port": 465, "user": "…", "pass": "…" }`. Il faut aussi `BOSTREAM_SITE_HOST`.
- **Clés TMDB et Prowlarr** : il n'y a pas encore d'écran pour les changer. Elles sont dans `data/secrets.json`, dans le
  volume `donnees` ; redémarre le conteneur `bostream` après modification.

</details>

## Accès depuis Internet

1. Mets un frontal HTTPS devant le site (exemple dans [`docs/Caddyfile.exemple`](docs/Caddyfile.exemple)).
2. Renseigne `BOSTREAM_SITE_HOST` avec ton nom de domaine : sous ce nom, un compte est exigé.
3. Le frontal doit **transmettre le nom demandé** (`Host`) tel quel : Caddy le fait ; avec nginx, ajoute
   `proxy_set_header Host $host;`, sinon tous les visiteurs passeraient pour des gens de chez toi.
4. N'ouvre **jamais** le port 4173 lui-même sur Internet. Si le frontal est sur la même machine, mets
   `BOSTREAM_BIND=127.0.0.1`. C'est **obligatoire sur un serveur loué (VPS)** et avec Docker Desktop, où Docker peut
   cacher la vraie adresse du visiteur.

## Entretenir

**Mettre à jour**

```sh
git pull && docker compose up -d --build
```

**Sauvegarder.** La sauvegarde de l'administration contient les profils, l'historique et les réglages, mais **pas** les
comptes, les demandes, les séries suivies, les clés ni les vidéos. Pour tout garder (sauf les vidéos), copie le volume
de données :

```sh
docker compose stop bostream
docker compose cp bostream:/data ./sauvegarde
docker compose start bostream
```

Ce dossier contient tes clés en clair : garde-le à l'abri.

> [!CAUTION]
> *Retirer* un torrent du moteur efface aussi ses fichiers. `docker compose down -v` efface **tout**, vidéos comprises.

## Dépannage

| Problème | À regarder |
|---|---|
| Je n'ai pas le code d'installation | `docker compose logs bostream`, ou le fichier `data/code-installation.txt` du volume |
| Le catalogue est vide | la clé TMDB manque ou est fausse |
| Impossible de chercher des versions | Prowlarr n'est pas branché, ou ses indexeurs ne répondent pas |
| La vidéo ne démarre pas ou saccade | choisis 720p ; vérifie `docker compose logs relais` |
| Pas de bouton hors ligne | le navigateur l'exige en HTTPS |
| La télé est vide | il faut ta liste M3U, avec les `tvg-id` des chaînes TNT |
| « Interdit » depuis l'extérieur | `BOSTREAM_SITE_HOST` doit être le nom que tu tapes |

## Sécurité

- **Sur le réseau local, aucun compte n'est demandé** : quiconque est sur ton Wi-Fi peut regarder. L'administration
  garde son mot de passe.
- Depuis Internet, il faut un compte. Les inscriptions sont fermées après l'assistant.
- Un membre ne lit que les fichiers que la bibliothèque propose. Il voit les téléchargements des autres.
- Les clés et mots de passe sont stockés sur le serveur et ne sont pas réaffichés, sauf la clé TMDB, donnée au
  navigateur des personnes connectées (c'est lui qui interroge TMDB).
- N'ajoute qu'une **liste de chaînes de confiance** : une liste malveillante pourrait faire appeler à ton serveur des
  adresses de ton réseau.

Une faille ? Voir [`SECURITY.md`](SECURITY.md).

## Limites connues

- Première version publique : essayée avec le moteur fourni. La seedbox, Prowlarr, le DLNA, la puce graphique et les
  machines ARM n'ont pas été réessayés dans ce dépôt.
- La seedbox attend une organisation de fichiers précise (voir `srv/seedbox.js`).
- Pas d'aperçus sur la barre de lecture pour les fichiers du moteur (seulement ceux d'une seedbox).
- Télé limitée à la TNT française. Interface en français uniquement.
- Pas d'import d'un dossier de vidéos existant.

## Participer

Les retours sont bienvenus : [signaler un bug ou proposer une idée](../../issues), ou lire
[`CONTRIBUTING.md`](CONTRIBUTING.md). Les changements sont notés dans [`CHANGELOG.md`](CHANGELOG.md).

## Licence et crédits

[GNU AGPL v3](LICENSE) : tu peux utiliser, étudier et modifier ce logiciel ; si tu le fais tourner pour d'autres
personnes à travers un réseau, tu dois leur donner accès à ton code modifié.

Composants tiers : voir [`NOTICE.md`](NOTICE.md). Les avatars et le logo ont été dessinés pour ce projet.

Ce produit utilise l'API de TMDB mais n'est ni approuvé ni certifié par TMDB.
