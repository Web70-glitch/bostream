# Moteur Bostream

Petit serveur de torrents (Rust, [librqbit](https://github.com/ikatson/rqbit)) qui parle le même langage HTTP que le relais historique de Bostream.

Variables : `TOKEN` (20 caractères minimum, obligatoire), `SAVE_DIR`, `STATE_DIR`, `PORT` (4300), `HOST`, `KEEP_FREE` (octets à toujours laisser libres), `DEST` (cible `rclone`, vide = pas de copie), `BWLIMIT` (40M).

Routes (jeton en `Authorization: Bearer`) : `GET /list`, `POST /add`, `POST /prefer`, `POST /delete`, `GET /file/<hash>/<index>` (plages d'octets prises en charge ; attend les morceaux manquants).

Compiler : `cargo build --release`. Vérification de santé : `bostream-engine --health`.
