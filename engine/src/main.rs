//! Moteur torrent de Bostream : télécharge « dans l'ordre », sert les fichiers pendant qu'ils arrivent,
//! puis les copie vers la seedbox. Même contrat HTTP que l'ancien relais de Bostream (/list, /add, /prefer,
//! /delete, /file) : le serveur du site n'a rien à changer.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use anyhow::{Context, anyhow};
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path as UrlPath, State},
    http::{HeaderMap, HeaderValue, Request, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::Engine as _;
use librqbit::{
    Api, AddTorrent, AddTorrentOptions, AddTorrentResponse, ManagedTorrent, Session, SessionOptions,
    SessionPersistenceConfig, TorrentStatsState, api::TorrentIdOrHash,
};
use librqbit_core::Id20;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

type Handle = Arc<ManagedTorrent>;

const MIB: f64 = 1024.0 * 1024.0;

#[derive(Clone)]
struct App {
    session: Arc<Session>,
    api: Arc<Api>,
    token: Arc<String>,
    save: PathBuf,
    keep_free: u64,
    dest: Arc<String>,
    bwlimit: Arc<String>,
    copied: Arc<Mutex<HashMap<String, u64>>>,
    copied_file: PathBuf,
    copying: Arc<Mutex<Option<(String, u32)>>>,
    /// Fichier demandé par /prefer, par torrent (le reste des vidéos attend qu'il soit arrivé).
    wanted: Arc<Mutex<HashMap<String, usize>>>,
}

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

fn hash_of(text: &str) -> anyhow::Result<Id20> {
    if text.len() != 40 || !text.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(anyhow!("Torrent inconnu"));
    }
    text.parse::<Id20>().map_err(|_| anyhow!("Torrent inconnu"))
}

fn find(app: &App, hash: &str) -> anyhow::Result<Handle> {
    app.session
        .get(TorrentIdOrHash::Hash(hash_of(hash)?))
        .ok_or_else(|| anyhow!("Torrent inconnu"))
}


/// Chemins des fichiers tels que les voit le site : relatifs au dossier de téléchargement, avec le
/// dossier du torrent devant quand il en a plusieurs (comme qBittorrent, et comme rTorrent sur la seedbox).
fn paths_of(handle: &Handle) -> Vec<(String, u64)> {
    handle
        .with_metadata(|m| {
            let prefix = if m.file_infos.len() >= 2 { handle.name().filter(|n| !n.is_empty()) } else { None };
            m.file_infos
                .iter()
                .map(|f| {
                    let rel = f.relative_filename.to_string_lossy().replace('\\', "/");
                    (prefix.as_ref().map_or(rel.clone(), |p| format!("{p}/{rel}")), f.len)
                })
                .collect()
        })
        .unwrap_or_default()
}

fn is_video(path: &str) -> bool {
    let l = path.to_lowercase();
    ["mkv", "mp4", "m4v", "avi", "webm", "ts", "mov", "iso"].iter().any(|e| l.ends_with(&format!(".{e}")))
}

/// Tous les octets sont là (et pas seulement les fichiers choisis).
fn complete(handle: &Handle) -> bool {
    let s = handle.stats();
    s.total_bytes > 0 && s.progress_bytes >= s.total_bytes
}

fn fail(code: StatusCode, message: impl ToString) -> Response {
    (code, Json(json!({ "error": message.to_string() }))).into_response()
}

/* ---------- Jeton ---------- */

async fn guard(State(app): State<App>, req: Request<Body>, next: Next) -> Response {
    let sent = req.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
    let want = format!("Bearer {}", app.token);
    // Comparaison en temps constant.
    let same = sent.len() == want.len() && sent.bytes().zip(want.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0;
    if !same {
        return fail(StatusCode::UNAUTHORIZED, "Jeton refusé");
    }
    next.run(req).await
}

/* ---------- Liste ---------- */

fn free_space(path: &Path) -> u64 {
    fs4::available_space(path).unwrap_or(0)
}

/// Octets lisibles d'une traite depuis le début du fichier.
fn contiguous(api: &Api, handle: &Handle, file: usize) -> u64 {
    handle
        .with_metadata(|m| {
            let info = &m.file_infos[file];
            let piece_len = m.info.info().piece_length as u64;
            let have = api.api_dump_haves(TorrentIdOrHash::Hash(handle.info_hash())).map(|(bits, _)| {
                let mut p = info.piece_range.start as usize;
                let end = info.piece_range.end as usize;
                while p < end && bits.get(p).map(|b| *b).unwrap_or(false) {
                    p += 1;
                }
                p
            });
            match have {
                Ok(p) if p >= info.piece_range.end as usize => info.len,
                Ok(p) => (p as u64 * piece_len).saturating_sub(info.offset_in_torrent).min(info.len),
                Err(_) => 0,
            }
        })
        .unwrap_or(0)
}

fn describe(app: &App, handle: &Handle) -> Value {
    let hash = handle.info_hash().as_string();
    let stats = handle.stats();
    let (down, up) = stats
        .live
        .as_ref()
        .map(|l| ((l.download_speed.mbps * MIB) as u64, (l.upload_speed.mbps * MIB) as u64))
        .unwrap_or((0, 0));
    let state = match &stats.state {
        TorrentStatsState::Initializing { .. } => "checkingDL",
        TorrentStatsState::Paused => "pausedDL",
        TorrentStatsState::Error => "error",
        TorrentStatsState::Live if stats.finished && complete(handle) => "uploading",
        TorrentStatsState::Live => "downloading",
    };
    let total = stats.total_bytes.max(1);
    let paths = paths_of(handle);
    let files: Vec<Value> = paths
        .iter()
        .enumerate()
        .map(|(i, (path, len))| {
            let done = stats.file_progress.get(i).copied().unwrap_or(0);
            let finished = *len > 0 && done >= *len;
            let have = if finished { *len } else { contiguous(&app.api, handle, i) };
            json!({
                "index": i,
                "path": path,
                "size": len,
                "progress": if *len == 0 { 1.0 } else { (done as f64 / *len as f64).min(1.0) },
                "have": have,
                "priority": 1,
            })
        })
        .collect();
    let copying = app.copying.lock().unwrap().clone();
    json!({
        "hash": hash.to_uppercase(),
        "name": handle.name().unwrap_or_default(),
        "size": stats.total_bytes,
        "progress": stats.progress_bytes as f64 / total as f64,
        "down": down,
        "up": up,
        "state": state,
        "copied": app.copied.lock().unwrap().contains_key(&hash),
        "copying": copying.filter(|(h, _)| *h == hash).map(|(_, p)| p),
        "files": files,
    })
}

async fn list(State(app): State<App>) -> Response {
    let handles: Vec<Handle> = app.session.with_torrents(|all| all.map(|(_, h)| h.clone()).collect());
    let torrents: Vec<Value> = handles.iter().map(|h| describe(&app, h)).collect();
    Json(json!({ "free": free_space(&app.save), "keep": app.keep_free, "torrents": torrents })).into_response()
}

/* ---------- Ajout, priorité, suppression ---------- */

#[derive(Deserialize)]
struct AddBody {
    torrent: Option<String>,
    magnet: Option<String>,
    size: Option<u64>,
    /// Adresses de sources connues d'avance (essais, réseau privé).
    peers: Option<Vec<std::net::SocketAddr>>,
}

async fn add(State(app): State<App>, Json(b): Json<AddBody>) -> Response {
    let run = async {
        if free_space(&app.save).saturating_sub(b.size.unwrap_or(0)) < app.keep_free {
            return Err(anyhow!("Plus assez de place sur le disque"));
        }
        let source = match (&b.torrent, &b.magnet) {
            (Some(t), _) => AddTorrent::TorrentFileBytes(
                base64::engine::general_purpose::STANDARD.decode(t).context("Fichier .torrent illisible")?.into(),
            ),
            (None, Some(m)) => AddTorrent::Url(m.clone().into()),
            _ => return Err(anyhow!("Rien à ajouter")),
        };
        let opts = AddTorrentOptions { overwrite: true, initial_peers: b.peers.clone(), ..Default::default() };
        // Un aimant doit d'abord trouver ses métadonnées (parfois longtemps) : on répond tout de suite, comme qBittorrent.
        if let AddTorrent::Url(_) = &source {
            let session = app.session.clone();
            tokio::spawn(async move {
                if let Err(e) = session.add_torrent(source, Some(opts)).await {
                    println!("Ajout (aimant) : {e}");
                }
            });
            return Ok(());
        }
        match app.session.add_torrent(source, Some(opts)).await? {
            AddTorrentResponse::Added(..) | AddTorrentResponse::AlreadyManaged(..) => Ok(()),
            AddTorrentResponse::ListOnly(_) => Err(anyhow!("Torrent refusé")),
        }
    };
    match run.await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => fail(StatusCode::BAD_GATEWAY, e),
    }
}

#[derive(Deserialize)]
struct HashBody {
    hash: String,
    index: Option<usize>,
}

/// Comme l'ancien relais : si un épisode plus loin que des vidéos pas finies est demandé, les autres vidéos
/// pas finies attendent (fichiers décochés) ; le reste reprend dès qu'il est arrivé (voir `nudge_loop`).
async fn prefer(State(app): State<App>, Json(b): Json<HashBody>) -> Response {
    let run = async {
        let handle = find(&app, &b.hash)?;
        let index = b.index.ok_or_else(|| anyhow!("Fichier inconnu"))?;
        let paths = paths_of(&handle);
        if index >= paths.len() {
            return Err(anyhow!("Fichier inconnu"));
        }
        let progress = handle.stats().file_progress;
        let pending = |i: usize| i != index && is_video(&paths[i].0) && progress.get(i).copied().unwrap_or(0) < paths[i].1;
        let jump = (0..index).any(pending);
        let only: HashSet<usize> = (0..paths.len()).filter(|i| !jump || !pending(*i)).collect();
        app.wanted.lock().unwrap().insert(handle.info_hash().as_string(), index);
        let current: Option<HashSet<usize>> = handle.only_files().map(|v| v.into_iter().collect());
        if current.as_ref().map_or(only.len() != paths.len(), |c| *c != only) {
            // Torrent encore en vérification au démarrage : on attend qu'il soit prêt (jusqu'à 30 s).
            let mut tries = 0;
            while let Err(e) = app.session.update_only_files(&handle, &only).await {
                tries += 1;
                if tries > 120 || !e.to_string().contains("initializing") {
                    return Err(e);
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
        }
        Ok::<_, anyhow::Error>(())
    };
    match run.await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) => fail(StatusCode::BAD_GATEWAY, e),
    }
}

/// Rend les fichiers mis en attente dès que le fichier demandé est arrivé (ou après un redémarrage).
async fn nudge_loop(app: App) {
    loop {
        let handles: Vec<Handle> = app.session.with_torrents(|all| all.map(|(_, h)| h.clone()).collect());
        for h in handles {
            let hash = h.info_hash().as_string();
            let Some(only) = h.only_files() else { continue };
            let paths = paths_of(&h);
            if paths.is_empty() || only.len() >= paths.len() {
                continue;
            }
            let progress = h.stats().file_progress;
            let wanted = app.wanted.lock().unwrap().get(&hash).copied();
            let over = wanted.is_none_or(|w| w >= paths.len() || progress.get(w).copied().unwrap_or(0) >= paths[w].1);
            if over {
                let all: HashSet<usize> = (0..paths.len()).collect();
                if let Err(e) = app.session.update_only_files(&h, &all).await {
                    println!("Reprise des fichiers en attente : {e}");
                } else {
                    app.wanted.lock().unwrap().remove(&hash);
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

async fn delete(State(app): State<App>, Json(b): Json<HashBody>) -> Response {
    let run = async {
        let handle = find(&app, &b.hash)?;
        app.session.delete(TorrentIdOrHash::Hash(handle.info_hash()), true).await?;
        app.copied.lock().unwrap().remove(&b.hash.to_lowercase());
        app.wanted.lock().unwrap().remove(&b.hash.to_lowercase());
        save_copied(&app);
        Ok::<_, anyhow::Error>(())
    };
    match run.await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(e) if e.to_string().contains("inconnu") => fail(StatusCode::NOT_FOUND, "Torrent inconnu"),
        Err(e) => fail(StatusCode::BAD_GATEWAY, e),
    }
}

/* ---------- Lecture avec plages d'octets ---------- */

fn parse_range(header: Option<&HeaderValue>, size: u64) -> Option<(u64, u64, bool)> {
    let text = header.and_then(|v| v.to_str().ok()).unwrap_or("");
    let Some(spec) = text.strip_prefix("bytes=") else { return Some((0, size.saturating_sub(1), false)) };
    // Comme l'ancien relais : une plage illisible (ou à plusieurs morceaux) est ignorée, on sert tout le fichier.
    let Some((a, b)) = spec.split_once('-') else { return Some((0, size.saturating_sub(1), false)) };
    if a.is_empty() && b.is_empty() || !a.chars().chain(b.chars()).all(|c| c.is_ascii_digit()) {
        return Some((0, size.saturating_sub(1), false));
    }
    let last = size.saturating_sub(1);
    let (start, end) = match (a.parse::<u64>().ok(), b.parse::<u64>().ok()) {
        (Some(s), Some(e)) => (s, e.min(last)),
        (Some(s), None) => (s, last),
        (None, Some(n)) => (size.saturating_sub(n), last),
        _ => return None,
    };
    Some((start, end, true))
}

async fn file(State(app): State<App>, UrlPath((hash, index)): UrlPath<(String, usize)>, headers: HeaderMap) -> Response {
    let handle = match find(&app, &hash) {
        Ok(h) => h,
        Err(e) => return fail(StatusCode::NOT_FOUND, e),
    };
    let Some(size) = handle.with_metadata(|m| m.file_infos.get(index).map(|f| f.len)).ok().flatten() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some((start, end, ranged)) = parse_range(headers.get(header::RANGE), size) else {
        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
    };
    if size == 0 || start > end {
        return (StatusCode::RANGE_NOT_SATISFIABLE, [(header::CONTENT_RANGE, format!("bytes */{size}"))]).into_response();
    }
    // Le flux attend lui-même les morceaux qui manquent et les demande en priorité : jamais de zéros.
    let mut stream = match handle.clone().stream(index).await {
        Ok(s) => s,
        Err(e) => return fail(StatusCode::BAD_GATEWAY, e),
    };
    if start > 0 && stream.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    let length = end - start + 1;
    let body = Body::from_stream(ReaderStream::with_capacity(stream.take(length), 256 * 1024));
    let mut res = Response::new(body);
    *res.status_mut() = if ranged { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK };
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
    if ranged {
        h.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {start}-{end}/{size}")).unwrap());
    }
    res
}

/* ---------- Copie vers la seedbox ---------- */

fn save_copied(app: &App) {
    let data = serde_json::to_vec(&*app.copied.lock().unwrap()).unwrap_or_default();
    let _ = std::fs::write(&app.copied_file, data);
}

async fn copy_to_seedbox(app: &App, handle: &Handle) -> anyhow::Result<()> {
    let hash = handle.info_hash().as_string();
    let files = paths_of(handle);
    let total: u64 = files.iter().map(|f| f.1).sum::<u64>().max(1);
    let mut done = 0u64;
    *app.copying.lock().unwrap() = Some((hash.clone(), 0));
    for (name, len) in &files {
        let source = app.save.join(name);
        let target = format!("{}/{}", app.dest.trim_end_matches('/'), name);
        let mut child = match tokio::process::Command::new("rclone")
            .args(["copyto", &source.to_string_lossy(), &target, "--bwlimit", &app.bwlimit, "--stats", "5s", "--stats-one-line", "-v"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                *app.copying.lock().unwrap() = None;
                return Err(anyhow!("rclone introuvable ({e})"));
            }
        };
        let mut err = child.stderr.take().unwrap();
        let (copying, base) = (app.copying.clone(), (done, *len, total, hash.clone()));
        let reader = tokio::spawn(async move {
            let mut buf = vec![0u8; 4096];
            let mut tail = String::new();
            while let Ok(n) = err.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                tail = format!("{tail}{chunk}");
                if tail.len() > 1500 {
                    let mut cut = tail.len() - 1500;
                    while !tail.is_char_boundary(cut) {
                        cut += 1;
                    }
                    tail = tail[cut..].to_string();
                }
                // Dernier pourcentage du morceau lu : « Transferred: 1 MiB / 3 MiB, 42%, ... ».
                if let Some(p) = chunk.rsplit_once('%').and_then(|(l, _)| l.rsplit(|c: char| !c.is_ascii_digit()).next().map(str::to_string)).and_then(|s| s.parse::<u64>().ok()) {
                    let percent = ((base.0 as f64 + base.1 as f64 * p.min(100) as f64 / 100.0) / base.2 as f64 * 100.0) as u32;
                    *copying.lock().unwrap() = Some((base.3.clone(), percent.min(100)));
                }
            }
            tail
        });
        // Torrent supprimé pendant la copie : on arrête rclone.
        let status = loop {
            tokio::select! {
                s = child.wait() => break s?,
                _ = tokio::time::sleep(Duration::from_secs(1)) => {
                    if app.session.get(TorrentIdOrHash::Hash(handle.info_hash())).is_none() {
                        let _ = child.kill().await;
                        reader.abort();
                        *app.copying.lock().unwrap() = None;
                        return Err(anyhow!("torrent supprimé pendant la copie"));
                    }
                }
            }
        };
        let tail = reader.await.unwrap_or_default();
        if !status.success() {
            *app.copying.lock().unwrap() = None;
            return Err(anyhow!("rclone : {}", tail.trim().lines().last().unwrap_or("échec")));
        }
        done += len;
    }
    *app.copying.lock().unwrap() = None;
    if app.session.get(TorrentIdOrHash::Hash(handle.info_hash())).is_none() {
        return Err(anyhow!("torrent supprimé pendant la copie"));
    }
    app.copied.lock().unwrap().insert(hash, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as u64);
    save_copied(app);
    Ok(())
}

async fn copy_loop(app: App) {
    loop {
        let next: Option<Handle> = app.session.with_torrents(|all| {
            all.map(|(_, h)| h.clone())
                .find(|h| complete(h) && !app.copied.lock().unwrap().contains_key(&h.info_hash().as_string()))
        });
        let pause = match next {
            Some(h) if !app.dest.is_empty() => {
                println!("Copie : {}", h.name().unwrap_or_default());
                match copy_to_seedbox(&app, &h).await {
                    Ok(()) => {
                        println!("Copié : {}", h.name().unwrap_or_default());
                        10
                    }
                    Err(e) => {
                        println!("Copie : {e}");
                        60
                    }
                }
            }
            _ => 10,
        };
        tokio::time::sleep(Duration::from_secs(pause)).await;
    }
}

/* ---------- Démarrage ---------- */

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Vérification de santé pour Docker : le port répond-il ?
    if std::env::args().any(|a| a == "--health") {
        let port = env("PORT", "4300");
        let ok = tokio::net::TcpStream::connect(format!("127.0.0.1:{port}")).await.is_ok();
        std::process::exit(if ok { 0 } else { 1 });
    }
    let token = env("TOKEN", "");
    if token.len() < 20 {
        return Err(anyhow!("TOKEN manquant ou trop court (20 caractères minimum)"));
    }
    let save = PathBuf::from(env("SAVE_DIR", "./telechargements"));
    let state = PathBuf::from(env("STATE_DIR", "./etat"));
    std::fs::create_dir_all(&save)?;
    std::fs::create_dir_all(&state)?;
    let offline = env("OFFLINE", "") == "1";
    let session = Session::new_with_opts(
        save.clone(),
        SessionOptions {
            persistence: Some(SessionPersistenceConfig::Json { folder: Some(state.join("session")) }),
            fastresume: true,
            // OFFLINE=1 (essais) : ni DHT, ni découverte locale (les trackers restent : les .torrent d'essai n'en ont que de locaux) ; écoute sur 127.0.0.1 seulement.
            dht: if offline { None } else { SessionOptions::default().dht },
            disable_local_service_discovery: offline,
            listen: if offline {
                Some(librqbit::ListenerOptions { listen_addr: ([127, 0, 0, 1], 0).into(), ..Default::default() })
            } else {
                SessionOptions::default().listen
            },
            ..Default::default()
        },
    )
    .await?;
    let copied_file = state.join("copied.json");
    let copied: HashMap<String, u64> =
        std::fs::read(&copied_file).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default();
    let api = Arc::new(Api::new(session.clone(), None));
    let app = App {
        session,
        api,
        token: Arc::new(token),
        save,
        keep_free: env("KEEP_FREE", "30000000000").parse().unwrap_or(30_000_000_000),
        dest: Arc::new(env("DEST", "")),
        bwlimit: Arc::new(env("BWLIMIT", "40M")),
        copied: Arc::new(Mutex::new(copied)),
        copied_file,
        copying: Arc::new(Mutex::new(None)),
        wanted: Arc::new(Mutex::new(HashMap::new())),
    };
    tokio::spawn(copy_loop(app.clone()));
    tokio::spawn(nudge_loop(app.clone()));
    let router = Router::new()
        .route("/list", get(list))
        .route("/file/{hash}/{index}", get(file))
        .route("/add", post(add))
        .route("/prefer", post(prefer))
        .route("/delete", post(delete))
        .layer(DefaultBodyLimit::max(20_000_000))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app);
    let port = env("PORT", "4300");
    let listener = tokio::net::TcpListener::bind(format!("{}:{}", env("HOST", "0.0.0.0"), port)).await?;
    println!("Moteur prêt sur le port {port}");
    axum::serve(listener, router).await?;
    Ok(())
}
