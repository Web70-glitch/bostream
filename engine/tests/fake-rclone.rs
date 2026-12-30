// Faux « rclone » pour les essais (rclone n'est pas installé sur ce PC).
// Imite : rclone copyto <source> <cible> [options...]  -> copie par morceaux, écrit sous un nom provisoire puis renomme,
// et affiche sur stderr des lignes de progression comme `--stats-one-line -v` : "... 1.2 MiB / 3 MiB, 42%, 1 MiB/s, ETA 2s".
// Variables : FAKE_RCLONE_MS = pause en ms entre deux morceaux de 256 Kio (défaut 400), FAKE_RCLONE_LOG = fichier où noter les arguments.
use std::{env, fs, io::{Read, Write}, thread, time::Duration};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if let Ok(log) = env::var("FAKE_RCLONE_LOG") {
        let mut f = fs::OpenOptions::new().create(true).append(true).open(log).unwrap();
        writeln!(f, "{} pid={}", args.join(" "), std::process::id()).unwrap();
    }
    if args.first().map(String::as_str) != Some("copyto") || args.len() < 3 {
        eprintln!("faux rclone : seul copyto est géré");
        std::process::exit(2);
    }
    let (src, dst) = (&args[1], &args[2]);
    let pause: u64 = env::var("FAKE_RCLONE_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(400);
    let mut input = match fs::File::open(src) {
        Ok(f) => f,
        Err(e) => { eprintln!("Failed to copyto: {e}"); std::process::exit(1); }
    };
    let total = input.metadata().unwrap().len().max(1);
    let dst_path = std::path::Path::new(dst);
    fs::create_dir_all(dst_path.parent().unwrap()).unwrap();
    let tmp = format!("{dst}.partial");
    let mut out = fs::File::create(&tmp).unwrap();
    let mut buf = vec![0u8; 256 * 1024];
    let mut done = 0u64;
    loop {
        let n = input.read(&mut buf).unwrap();
        if n == 0 { break; }
        out.write_all(&buf[..n]).unwrap();
        done += n as u64;
        eprintln!("2026/12/26 10:00:00 INFO  : {:.3} MiB / {:.3} MiB, {}%, 1 MiB/s, ETA 1s", done as f64 / 1048576.0, total as f64 / 1048576.0, done * 100 / total);
        thread::sleep(Duration::from_millis(pause));
    }
    drop(out);
    fs::rename(&tmp, dst).unwrap();
    eprintln!("2026/12/26 10:00:00 INFO  : Copied (new)");
}
