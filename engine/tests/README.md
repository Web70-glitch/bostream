# Essais du moteur
Depuis `engine/` :
```
cargo build --release && cargo build --release --example seed
rustc -O tests/fake-rclone.rs -o <dossier>/rclone.exe     # seulement si rclone n'est pas installé
node tests/engine-test.mjs <dossier de travail> <dossier du faux rclone> [1,2,...]
```
Scénarios : 1 contrat/plages/401/doublons/chemins · 2 lecture pendant le téléchargement · 3 copie · 4 /delete pendant la copie ·
5 arrêt brutal + reprise (crée un fichier de 48 Mo dans le dossier de travail) · 6 arrêt brutal pendant la copie · 7 rclone absent · 8 effet de /prefer.
Tout est en 127.0.0.1 (moteur lancé avec OFFLINE=1, mini tracker local, semeurs locaux).
