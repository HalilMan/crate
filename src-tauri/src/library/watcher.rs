use crate::config::AppConfig;
use crate::db::Database;
use crate::library::scanner::scan_library;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc};

pub fn spawn_library_watcher(
    db: Database,
    cfg: Arc<RwLock<AppConfig>>,
    events: broadcast::Sender<serde_json::Value>,
) {
    let lib_path = {
        let g = cfg.read().unwrap();
        PathBuf::from(&g.library_path)
    };
    if !lib_path.exists() {
        return;
    }

    let (tx, mut rx) = mpsc::channel::<()>(32);

    std::thread::spawn(move || {
        let tx_inner = tx.clone();
        let watcher_res: notify::Result<RecommendedWatcher> =
            notify::recommended_watcher(move |res: notify::Result<Event>| {
                if let Ok(event) = res {
                    let is_relevant = event.paths.iter().any(|p| {
                        let s = p.to_string_lossy();
                        !s.contains(".incoming") && !s.contains(".trash")
                    });
                    if is_relevant && !event.kind.is_access() {
                        let _ = tx_inner.try_send(());
                    }
                }
            });

        if let Ok(mut watcher) = watcher_res {
            if watcher.watch(&lib_path, RecursiveMode::Recursive).is_ok() {
                loop {
                    std::thread::sleep(Duration::from_secs(60));
                }
            }
        }
    });

    tokio::spawn(async move {
        let mut pending = false;
        let mut last_event = Instant::now();
        loop {
            tokio::select! {
                Some(()) = rx.recv() => {
                    pending = true;
                    last_event = Instant::now();
                }
                _ = tokio::time::sleep(Duration::from_millis(800)), if pending => {
                    if last_event.elapsed() >= Duration::from_secs(3) {
                        pending = false;
                        let snap = cfg.read().unwrap().clone();
                        let _ = scan_library(db.clone(), snap, events.clone()).await;
                    }
                }
            }
        }
    });
}
