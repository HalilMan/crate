#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod catalog;
mod config;
mod db;
mod forensics;
mod importer;
mod library;
mod missing;
mod server;
mod soulseek;

use catalog::CatalogService;
use config::{db_path, load_or_create_config, AppConfig};
use db::Database;
use library::scanner::scan_library;
use library::watcher::spawn_library_watcher;
use server::build_router;
use server::state::AppState;
use soulseek::client::{new_search_limiter, SharedSearchLimiter};
use soulseek::daemon::SlskdManager;
use soulseek::orchestrator::spawn_download_orchestrator;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tokio::sync::broadcast;

fn start_backend_services(
    rt: &tokio::runtime::Runtime,
    state: &AppState,
    cfg: &AppConfig,
    cfg_arc: Arc<RwLock<AppConfig>>,
    db: Database,
    slskd: Arc<SlskdManager>,
    slskd_limiter: SharedSearchLimiter,
    events_tx: broadcast::Sender<serde_json::Value>,
) {
    let _guard = rt.enter();
    let _ = slskd.start_if_ready(cfg);

    let port = cfg.server_port;
    let router = build_router(state.clone());
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = rt
        .block_on(tokio::net::TcpListener::bind(addr))
        .expect("bind local Axum server on 127.0.0.1");
    tracing::info!("Crate API & Web UI listening at http://{}", addr);
    rt.spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .ok();
    });

    rt.spawn({
        let db = db.clone();
        let cfg = cfg.clone();
        let events = events_tx.clone();
        async move {
            let _ = scan_library(db, cfg, events).await;
        }
    });
    spawn_library_watcher(db.clone(), cfg_arc.clone(), events_tx.clone());
    spawn_download_orchestrator(db, cfg_arc, slskd, slskd_limiter, events_tx.clone());

    let radar_catalog = state.catalog.clone();
    let radar_events = events_tx;
    rt.spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(90)).await;
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(6 * 3600));
        loop {
            interval.tick().await;
            if let Ok(res) = crate::missing::radar::compute_new_drops(&radar_catalog, true).await {
                if !res.releases.is_empty() {
                    let _ = radar_events.send(serde_json::json!({
                        "type": "radar_new_drops",
                        "data": { "count": res.releases.len() }
                    }));
                }
            }
        }
    });
}

pub(crate) const MAIN_TRAY_ID: &str = "main-tray";

fn app_icon_window_bytes(variant: &str) -> &'static [u8] {
    match config::normalize_app_icon(variant) {
        "icon2" => include_bytes!("../icons/variants/icon2.png"),
        "icon3" => include_bytes!("../icons/variants/icon3.png"),
        "icon4" => include_bytes!("../icons/variants/icon4.png"),
        _ => include_bytes!("../icons/variants/icon1.png"),
    }
}

fn app_icon_tray_bytes(variant: &str) -> &'static [u8] {
    match config::normalize_app_icon(variant) {
        "icon2" => include_bytes!("../icons/variants/icon2-32.png"),
        "icon3" => include_bytes!("../icons/variants/icon3-32.png"),
        "icon4" => include_bytes!("../icons/variants/icon4-32.png"),
        _ => include_bytes!("../icons/variants/icon1-32.png"),
    }
}

pub(crate) fn apply_app_icon(app: &tauri::AppHandle, variant: &str) {
    if let Some(win) = app.get_webview_window("main") {
        if let Ok(img) = tauri::image::Image::from_bytes(app_icon_window_bytes(variant)) {
            if let Err(err) = win.set_icon(img) {
                tracing::warn!("Failed to update window icon: {}", err);
            }
        }
    }
    if let Some(tray) = app.tray_by_id(MAIN_TRAY_ID) {
        if let Ok(img) = tauri::image::Image::from_bytes(app_icon_tray_bytes(variant)) {
            if let Err(err) = tray.set_icon(Some(img)) {
                tracing::warn!("Failed to update tray icon: {}", err);
            }
        }
    }
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Work around WebKitGTK 4.1 blank/flickering DMABUF renderer bugs on NVIDIA and Wayland
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            let has_nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists();
            let is_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
            if has_nvidia || is_wayland {
                std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
            }
        }
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "Crate=info,music_manager=info".into()),
        )
        .init();

    let is_headless = std::env::args().any(|a| a == "--headless");
    let start_minimized = std::env::args().any(|a| a == "--minimized");

    let cfg = load_or_create_config().expect("load config");
    let db = Database::open(&db_path()).expect("open sqlite database");
    let catalog = CatalogService::new(db.clone());
    let slskd = SlskdManager::new();
    let slskd_limiter = new_search_limiter(cfg.search_interval_ms);
    let (events_tx, _) = broadcast::channel(256);

    let cfg_arc = Arc::new(RwLock::new(cfg.clone()));
    let app_handle_slot: Arc<RwLock<Option<tauri::AppHandle>>> = Arc::new(RwLock::new(None));

    let state = AppState {
        db: db.clone(),
        cfg: cfg_arc.clone(),
        catalog,
        slskd: slskd.clone(),
        slskd_limiter: slskd_limiter.clone(),
        events: events_tx.clone(),
        app_handle: app_handle_slot.clone(),
    };

    if is_headless {
        let rt = tokio::runtime::Runtime::new().expect("create tokio runtime");
        start_backend_services(
            &rt,
            &state,
            &cfg,
            cfg_arc,
            db,
            slskd.clone(),
            slskd_limiter,
            events_tx,
        );
        tracing::info!("Running in --headless mode (press Ctrl+C to stop)");
        rt.block_on(async {
            let _ = tokio::signal::ctrl_c().await;
        });
        slskd.stop();
        return;
    }

    let slskd_tray = slskd.clone();
    let cfg_tray = cfg_arc.clone();
    let slskd_exit = slskd.clone();
    let cfg_close = cfg_arc.clone();
    let slskd_close = slskd.clone();
    let events_window = events_tx.clone();
    let last_maximized = Arc::new(AtomicBool::new(false));

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            *app_handle_slot.write().unwrap() = Some(app.handle().clone());

            // Sync Windows startup registration with config
            let autolaunch = app.autolaunch();
            if cfg.launch_at_startup {
                if let Err(err) = autolaunch.enable() {
                    tracing::warn!("Failed to enable autostart: {}", err);
                }
            } else {
                let _ = autolaunch.disable();
            }

            // Start slskd + Axum + background jobs only after single-instance check passes
            let rt = tokio::runtime::Runtime::new().expect("create tokio runtime");
            start_backend_services(
                &rt,
                &state,
                &cfg,
                cfg_arc.clone(),
                db.clone(),
                slskd.clone(),
                slskd_limiter.clone(),
                events_tx.clone(),
            );
            app.manage(rt);

            let show_item = MenuItem::with_id(app, "show", "Show Crate", true, None::<&str>)?;
            let pause_item = MenuItem::with_id(
                app,
                "toggle_slskd",
                "Pause / Resume Soulseek Engine",
                true,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &pause_item, &quit_item])?;

            let icon = tauri::image::Image::from_bytes(app_icon_tray_bytes(&cfg.app_icon))
                .expect("load tray icon");

            TrayIconBuilder::with_id(MAIN_TRAY_ID)
                .icon(icon)
                .tooltip("Crate (Running)")
                .menu(&menu)
                .on_menu_event(move |app_handle, event| match event.id.as_ref() {
                    "show" => focus_main_window(app_handle),
                    "toggle_slskd" => {
                        if slskd_tray.is_paused() {
                            let snap = cfg_tray.read().unwrap().clone();
                            let _ = slskd_tray.resume(&snap);
                        } else {
                            slskd_tray.pause();
                        }
                    }
                    "quit" => {
                        slskd_exit.stop();
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        focus_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            #[cfg(not(debug_assertions))]
            let port = cfg.server_port;
            // Create main WebView directly at target URL so there is no blank tauri://localhost history entry
            #[cfg(not(debug_assertions))]
            let initial_url = WebviewUrl::External(
                format!("http://127.0.0.1:{}", port)
                    .parse()
                    .expect("valid local server URL"),
            );
            #[cfg(debug_assertions)]
            let initial_url = WebviewUrl::App("index.html".into());

            let mut win_builder = WebviewWindowBuilder::new(app, "main", initial_url)
                .title("Crate")
                .inner_size(1360.0, 880.0)
                .min_inner_size(900.0, 640.0)
                .resizable(true)
                .decorations(!cfg.custom_titlebar)
                .visible(!start_minimized)
                .center()
                .initialization_script(format!(
                    "window.__CRATE_TAURI__ = true; window.__CRATE_CUSTOM_TITLEBAR__ = {};",
                    cfg.custom_titlebar
                ))
                .background_color(tauri::window::Color(14, 13, 12, 255));

            if let Ok(win_icon) =
                tauri::image::Image::from_bytes(app_icon_window_bytes(&cfg.app_icon))
            {
                win_builder = win_builder.icon(win_icon)?;
            } else if let Some(win_icon) = app.default_window_icon() {
                win_builder = win_builder.icon(win_icon.clone())?;
            }

            win_builder.build()?;

            Ok(())
        })
        .on_window_event(move |window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let minimize = cfg_close.read().unwrap().minimize_to_tray_on_close;
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    slskd_close.stop();
                }
            }
            WindowEvent::Resized(_) => {
                if let Ok(is_max) = window.is_maximized() {
                    let prev = last_maximized.swap(is_max, Ordering::Relaxed);
                    if prev != is_max {
                        let _ = events_window.send(serde_json::json!({
                            "type": "window_state",
                            "data": { "maximized": is_max }
                        }));
                    }
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error running tauri application");
}
