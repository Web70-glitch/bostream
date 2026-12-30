//! Outil d'essai : publie un fichier en local (sans tracker) pour tester le moteur.
//! Variables : LIMITE (octets/s, bride l'envoi), TRACKER (URL d'annonce à mettre dans le .torrent, pour les essais).
//! Usage : cargo run --release --example seed -- <fichier> <dossier .torrent> <port>
use std::{net::SocketAddr, path::PathBuf};

use librqbit::{
    AddTorrent, AddTorrentOptions, CreateTorrentOptions, ListenerMode, ListenerOptions, Session, SessionOptions, create_torrent,
    spawn_utils::BlockingSpawner,
};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let file = PathBuf::from(&args[1]);
    let out = PathBuf::from(&args[2]);
    let port: u16 = args[3].parse()?;
    let made = create_torrent(&file, CreateTorrentOptions { piece_length: Some(256 * 1024), trackers: std::env::var("TRACKER").ok().into_iter().collect(), ..Default::default() }, &BlockingSpawner::new(4)).await?;
    let bytes = made.as_bytes()?;
    std::fs::write(out.join("essai.torrent"), &bytes)?;
    let session = Session::new_with_opts(
        out.clone(),
        SessionOptions {
            dht: None,
            disable_trackers: true,
            persistence: None,
            ratelimits: librqbit::limits::LimitsConfig { upload_bps: std::env::var("LIMITE").ok().and_then(|v| v.parse().ok()), download_bps: None },
            listen: Some(ListenerOptions {
                mode: ListenerMode::TcpOnly,
                listen_addr: SocketAddr::from(([127, 0, 0, 1], port)),
                ..Default::default()
            }),
            ..Default::default()
        },
    )
    .await?;
    let folder = made.output_folder.to_string_lossy().into_owned();
    session
        .add_torrent(AddTorrent::TorrentFileBytes(bytes), Some(AddTorrentOptions { overwrite: true, output_folder: Some(folder), ..Default::default() }))
        .await?;
    println!("Semeur prêt sur 127.0.0.1:{port}");
    tokio::signal::ctrl_c().await?;
    Ok(())
}
