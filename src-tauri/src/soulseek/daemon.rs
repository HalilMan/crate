use crate::config::{
    slskd_bin_path, slskd_config_dir, slskd_staging_complete_dir, slskd_staging_incomplete_dir,
    AppConfig,
};
use anyhow::{Context, Result};
use igd_next::{search_gateway, Gateway, PortMappingProtocol, SearchOptions};
use serde::Serialize;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(target_os = "linux")]
use std::os::unix::process::CommandExt as UnixCommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    #[repr(C)]
    #[derive(Default)]
    pub struct JobObjectBasicLimitInformation {
        pub per_process_user_time_limit: i64,
        pub per_job_user_time_limit: i64,
        pub limit_flags: u32,
        pub minimum_working_set_size: usize,
        pub maximum_working_set_size: usize,
        pub active_process_limit: u32,
        pub affinity: usize,
        pub priority_class: u32,
        pub scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct IoCounters {
        pub read_operation_count: u64,
        pub write_operation_count: u64,
        pub other_operation_count: u64,
        pub read_transfer_count: u64,
        pub write_transfer_count: u64,
        pub other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct JobObjectExtendedLimitInformation {
        pub basic_limit_information: JobObjectBasicLimitInformation,
        pub io_info: IoCounters,
        pub process_memory_limit: usize,
        pub job_memory_limit: usize,
        pub peak_process_memory_used: usize,
        pub peak_job_memory_used: usize,
    }

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(
            lp_job_attributes: *const c_void,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn SetInformationJobObject(
            h_job: *mut c_void,
            job_object_information_class: i32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    pub struct KillOnCloseJob(isize);

    unsafe impl Send for KillOnCloseJob {}
    unsafe impl Sync for KillOnCloseJob {}

    impl KillOnCloseJob {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let mut info = JobObjectExtendedLimitInformation::default();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                    &info as *const _ as *const c_void,
                    size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if ok == 0 {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self(handle as isize))
            }
        }

        pub fn assign_child(&self, child: &Child) {
            unsafe {
                let proc_handle = child.as_raw_handle() as *mut c_void;
                let _ = AssignProcessToJobObject(self.0 as *mut c_void, proc_handle);
            }
        }
    }

    impl Drop for KillOnCloseJob {
        fn drop(&mut self) {
            if self.0 != 0 {
                unsafe {
                    CloseHandle(self.0 as *mut c_void);
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeOutcome {
    Healthy,
    PortBusyWrongAuthOrUnhealthy,
    NotListening,
}

pub fn probe_slskd_http(port: u16, api_key: &str) -> ProbeOutcome {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(1200)) else {
        return ProbeOutcome::NotListening;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(1200)));

    let req = format!(
        "GET /api/v0/application HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-API-Key: {}\r\nConnection: close\r\n\r\n",
        port, api_key
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return ProbeOutcome::PortBusyWrongAuthOrUnhealthy;
    }
    let mut buf = [0u8; 256];
    let n = stream.read(&mut buf).unwrap_or(0);
    if n == 0 {
        return ProbeOutcome::PortBusyWrongAuthOrUnhealthy;
    }
    let head = String::from_utf8_lossy(&buf[..n]);
    if head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200") {
        ProbeOutcome::Healthy
    } else {
        ProbeOutcome::PortBusyWrongAuthOrUnhealthy
    }
}

fn slskd_release_asset_suffix() -> Result<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok("win-x64.zip"),
        ("windows", "aarch64") => Ok("win-arm64.zip"),
        ("linux", "x86_64") => Ok("linux-x64.zip"),
        ("linux", "aarch64") => Ok("linux-arm64.zip"),
        ("macos", "x86_64") => Ok("osx-x64.zip"),
        ("macos", "aarch64") => Ok("osx-arm64.zip"),
        (os, arch) => anyhow::bail!("Unsupported platform for slskd auto-download: {}-{}", os, arch),
    }
}

pub async fn download_slskd_binary() -> Result<PathBuf> {
    let bin_path = slskd_bin_path();
    let wwwroot_exists = bin_path
        .parent()
        .map(|p| p.join("wwwroot").is_dir())
        .unwrap_or(true);
    if bin_path.exists() && wwwroot_exists {
        #[cfg(unix)]
        {
            let _ = std::fs::set_permissions(&bin_path, std::fs::Permissions::from_mode(0o755));
        }
        return Ok(bin_path);
    }

    let suffix = slskd_release_asset_suffix()?;
    let client = reqwest::Client::builder()
        .user_agent("Crate-Music-Manager")
        .timeout(Duration::from_secs(120))
        .build()
        .context("build HTTP client for slskd download")?;

    let release: serde_json::Value = client
        .get("https://api.github.com/repos/slskd/slskd/releases/latest")
        .send()
        .await
        .context("fetch latest slskd GitHub release")?
        .error_for_status()
        .context("slskd GitHub release API returned error")?
        .json()
        .await
        .context("parse slskd GitHub release JSON")?;

    let download_url = release["assets"]
        .as_array()
        .and_then(|assets| {
            assets.iter().find_map(|a| {
                let name = a["name"].as_str()?;
                if name.ends_with(suffix) {
                    a["browser_download_url"].as_str().map(String::from)
                } else {
                    None
                }
            })
        })
        .with_context(|| format!("No slskd release asset matching *{}", suffix))?;

    tracing::info!("Downloading slskd from {}", download_url);
    let bytes = client
        .get(&download_url)
        .send()
        .await
        .context("download slskd release archive")?
        .error_for_status()
        .context("slskd archive download failed")?
        .bytes()
        .await
        .context("read slskd archive bytes")?;

    let target_name = bin_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("slskd")
        .to_string();
    let bin_path_clone = bin_path.clone();

    tokio::task::spawn_blocking(move || -> Result<()> {
        if let Some(parent) = bin_path_clone.parent() {
            std::fs::create_dir_all(parent).context("create slskd bin dir")?;
        }
        let cursor = std::io::Cursor::new(bytes);
        let mut archive = zip::ZipArchive::new(cursor).context("open slskd zip archive")?;
        let mut extracted = false;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).context("read zip entry")?;
            let entry_name = entry.name().to_string();
            let file_name = Path::new(&entry_name)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            if !extracted && file_name.eq_ignore_ascii_case(&target_name) && entry.is_file() {
                let tmp_path = bin_path_clone.with_extension("tmp");
                {
                    let mut out = std::fs::File::create(&tmp_path).context("create temp slskd binary")?;
                    std::io::copy(&mut entry, &mut out).context("extract slskd binary")?;
                    out.sync_all().ok();
                }
                #[cfg(unix)]
                std::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o755))
                    .context("chmod +x slskd binary")?;
                std::fs::rename(&tmp_path, &bin_path_clone).context("install slskd binary")?;
                extracted = true;
                continue;
            }
            // Extract wwwroot/ alongside the slskd binary (slskd 0.26.2 crashes if ContentPath .../bin/wwwroot is missing)
            if let Some(rel_path) = entry.enclosed_name() {
                let components: Vec<_> = rel_path.components().collect();
                if let Some(pos) = components
                    .iter()
                    .position(|c| c.as_os_str().eq_ignore_ascii_case("wwwroot"))
                {
                    let wwwroot_rel: PathBuf = components[pos..].iter().collect();
                    if let Some(parent) = bin_path_clone.parent() {
                        let dest = parent.join(&wwwroot_rel);
                        if entry.is_dir() {
                            std::fs::create_dir_all(&dest)
                                .context("create slskd wwwroot dir")?;
                        } else if entry.is_file() {
                            if let Some(dest_parent) = dest.parent() {
                                std::fs::create_dir_all(dest_parent)
                                    .context("create slskd wwwroot parent dir")?;
                            }
                            let mut out = std::fs::File::create(&dest)
                                .context("create slskd wwwroot file")?;
                            std::io::copy(&mut entry, &mut out)
                                .context("extract slskd wwwroot file")?;
                        }
                    }
                }
            }
        }
        if let Some(parent) = bin_path_clone.parent() {
            std::fs::create_dir_all(parent.join("wwwroot"))
                .context("ensure slskd wwwroot dir")?;
        }
        if !extracted {
            anyhow::bail!("Binary '{}' not found inside slskd zip archive", target_name);
        }
        Ok(())
    })
    .await
    .context("slskd extraction task panicked")??;

    tracing::info!("Installed slskd binary at {}", bin_path.display());
    Ok(bin_path)
}

fn kill_stale_slskd_processes() {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let _ = Command::new("taskkill")
            .args(["/F", "/IM", "slskd.exe"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(unix)]
    {
        let bin_str = slskd_bin_path().to_string_lossy().to_string();
        let status = Command::new("pkill")
            .args(["-TERM", "-f", &bin_str])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if status.map(|s| !s.success()).unwrap_or(true) {
            let _ = Command::new("pkill")
                .args(["-TERM", "-x", "slskd"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SlskdStatus {
    pub installed: bool,
    pub running: bool,
    pub paused_by_user: bool,
    pub connected: bool,
    pub logged_in: bool,
    pub username_configured: bool,
    pub listen_port: u16,
    pub upnp_enabled: bool,
    pub upnp_mapped: bool,
    pub upnp_error: Option<String>,
    pub shared_directories: Vec<String>,
    pub error: Option<String>,
}

#[derive(Default)]
struct UpnpState {
    mapped: bool,
    mapped_port: Option<u16>,
    gateway: Option<Gateway>,
    error: Option<String>,
    active_gen: u64,
}

fn detect_local_ip_for(gateway_addr: SocketAddr) -> Result<IpAddr> {
    let sock = UdpSocket::bind("0.0.0.0:0").context("bind local UDP socket")?;
    sock.connect(gateway_addr)
        .context("route probe to UPnP gateway")?;
    Ok(sock.local_addr()?.ip())
}

fn try_map_upnp_port(port: u16) -> Result<Gateway> {
    let opts = SearchOptions {
        timeout: Some(Duration::from_secs(3)),
        ..Default::default()
    };
    let gateway = search_gateway(opts).map_err(|e| anyhow::anyhow!("UPnP gateway not found: {}", e))?;
    let local_ip = detect_local_ip_for(gateway.addr)?;
    let local_addr = SocketAddr::new(local_ip, port);

    if let Err(first_err) = gateway.add_port(PortMappingProtocol::TCP, port, local_addr, 3600, "Crate Soulseek") {
        // Fallback to permanent lease (0) for routers that reject finite lease durations
        gateway
            .add_port(PortMappingProtocol::TCP, port, local_addr, 0, "Crate Soulseek")
            .map_err(|e| anyhow::anyhow!("{} (retry lease=0: {})", first_err, e))?;
    }
    Ok(gateway)
}

pub struct SlskdManager {
    child: Mutex<Option<Child>>,
    paused_by_user: Arc<Mutex<bool>>,
    adopted_external: Mutex<bool>,
    downloading: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
    upnp_state: Arc<Mutex<UpnpState>>,
    #[cfg(windows)]
    job_object: Option<win_job::KillOnCloseJob>,
}

impl SlskdManager {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            child: Mutex::new(None),
            paused_by_user: Arc::new(Mutex::new(false)),
            adopted_external: Mutex::new(false),
            downloading: Arc::new(AtomicBool::new(false)),
            last_error: Arc::new(Mutex::new(None)),
            upnp_state: Arc::new(Mutex::new(UpnpState::default())),
            #[cfg(windows)]
            job_object: win_job::KillOnCloseJob::new(),
        })
    }

    pub fn upnp_status(&self) -> (bool, Option<String>) {
        let g = self.upnp_state.lock().unwrap();
        (g.mapped, g.error.clone())
    }

    fn clear_upnp_mapping(&self) {
        let (gw, port) = {
            let mut st = self.upnp_state.lock().unwrap();
            st.active_gen = st.active_gen.wrapping_add(1);
            st.mapped = false;
            st.error = None;
            (st.gateway.take(), st.mapped_port.take())
        };
        if let (Some(gateway), Some(p)) = (gw, port) {
            std::thread::spawn(move || {
                if let Err(e) = gateway.remove_port(PortMappingProtocol::TCP, p) {
                    tracing::warn!("UPnP remove_port failed for port {}: {}", p, e);
                }
            });
        }
    }

    fn ensure_upnp_mapping(&self, cfg: &AppConfig) {
        if !cfg.upnp_enabled {
            self.clear_upnp_mapping();
            return;
        }
        let port = cfg.listen_port;
        let state_arc = self.upnp_state.clone();
        let my_gen = {
            let mut st = state_arc.lock().unwrap();
            if st.mapped && st.mapped_port == Some(port) {
                return;
            }
            let prev = st.gateway.take().zip(st.mapped_port.take());
            st.active_gen = st.active_gen.wrapping_add(1);
            let gen = st.active_gen;
            st.mapped = false;
            st.error = None;
            drop(st);
            if let Some((gw, p)) = prev {
                std::thread::spawn(move || {
                    if let Err(e) = gw.remove_port(PortMappingProtocol::TCP, p) {
                        tracing::warn!("UPnP remove_port failed for port {}: {}", p, e);
                    }
                });
            }
            gen
        };

        std::thread::spawn(move || {
            match try_map_upnp_port(port) {
                Ok(gw) => {
                    tracing::info!("UPnP mapped TCP port {} on gateway {}", port, gw.addr);
                    {
                        let mut st = state_arc.lock().unwrap();
                        if st.active_gen != my_gen {
                            let _ = gw.remove_port(PortMappingProtocol::TCP, port);
                            return;
                        }
                        st.mapped = true;
                        st.mapped_port = Some(port);
                        st.gateway = Some(gw);
                        st.error = None;
                    }
                    // Renew UPnP lease every 25 minutes while this mapping remains active
                    loop {
                        std::thread::sleep(Duration::from_secs(25 * 60));
                        let still_mine = {
                            let st = state_arc.lock().unwrap();
                            st.active_gen == my_gen
                        };
                        if !still_mine {
                            break;
                        }
                        if let Ok(renewed_gw) = try_map_upnp_port(port) {
                            let mut st = state_arc.lock().unwrap();
                            if st.active_gen != my_gen {
                                let _ = renewed_gw.remove_port(PortMappingProtocol::TCP, port);
                                break;
                            }
                            st.mapped = true;
                            st.gateway = Some(renewed_gw);
                            st.error = None;
                        }
                    }
                }
                Err(e) => {
                    tracing::warn!("UPnP mapping failed for port {}: {}", port, e);
                    let mut st = state_arc.lock().unwrap();
                    if st.active_gen == my_gen {
                        st.mapped = false;
                        st.error = Some(e.to_string());
                    }
                }
            }
        });
    }

    pub fn is_paused(&self) -> bool {
        *self.paused_by_user.lock().unwrap()
    }

    pub fn write_slskd_yml(&self, cfg: &AppConfig) -> Result<PathBuf> {
        let cfg_dir = slskd_config_dir();
        std::fs::create_dir_all(&cfg_dir)?;
        let dl_dir = slskd_staging_complete_dir();
        let inc_dir = slskd_staging_incomplete_dir();
        std::fs::create_dir_all(&dl_dir)?;
        std::fs::create_dir_all(&inc_dir)?;

        let lib = cfg.library_path.replace('\\', "\\\\").replace('"', "\\\"");
        let mut share_lines = vec![format!("    - \"{}\"", lib)];
        for ex in &cfg.excluded_share_dirs {
            let clean = ex.trim_start_matches(['\\', '/']);
            let full = Path::new(&cfg.library_path)
                .join(clean)
                .to_string_lossy()
                .replace('\\', "\\\\")
                .replace('"', "\\\"");
            share_lines.push(format!("    - \"!{}\"", full));
        }

        let yaml = format!(
            r#"remote_configuration: false
directories:
  downloads: "{dl}"
  incomplete: "{inc}"
shares:
  directories:
{shares}
  filters:
    - \.ini$
    - \.db$
web:
  port: {web_port}
  ip_address: 127.0.0.1
  authentication:
    disabled: false
    api_keys:
      music_manager:
        key: "{api_key}"
        cidr: 127.0.0.1/32,::1/128
        role: administrator
soulseek:
  username: "{slsk_user}"
  password: "{slsk_pass}"
  listen_port: {listen_port}
  connection:
    upnp: false
filters:
  search:
    request:
      - "^.{{1,2}}$"
retention:
  search: 30
  transfers:
    download:
      succeeded: 60
      errored: 1440
      cancelled: 15
"#,
            dl = dl_dir.to_string_lossy().replace('\\', "\\\\"),
            inc = inc_dir.to_string_lossy().replace('\\', "\\\\"),
            shares = share_lines.join("\n"),
            web_port = cfg.slskd_port,
            api_key = cfg.slskd_api_key,
            slsk_user = cfg.soulseek_username.replace('"', "\\\""),
            slsk_pass = cfg.soulseek_password.replace('"', "\\\""),
            listen_port = cfg.listen_port,
        );

        let yml_path = cfg_dir.join("slskd.yml");
        std::fs::write(&yml_path, yaml).context("write slskd.yml")?;
        Ok(yml_path)
    }

    pub fn start_if_ready(self: &Arc<Self>, cfg: &AppConfig) -> Result<()> {
        if self.is_paused() {
            return Ok(());
        }
        let bin = slskd_bin_path();
        let wwwroot_exists = bin
            .parent()
            .map(|p| p.join("wwwroot").is_dir())
            .unwrap_or(true);
        if !bin.exists() || !wwwroot_exists {
            if self
                .downloading
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                *self.last_error.lock().unwrap() =
                    Some("Downloading Soulseek engine (slskd)...".to_string());
                let mgr = Arc::clone(self);
                let cfg_clone = cfg.clone();
                if let Ok(handle) = tokio::runtime::Handle::try_current() {
                    handle.spawn(async move {
                        let res = download_slskd_binary().await;
                        mgr.downloading.store(false, Ordering::SeqCst);
                        match res {
                            Ok(_) => {
                                *mgr.last_error.lock().unwrap() = None;
                                let _ = mgr.start_if_ready(&cfg_clone);
                            }
                            Err(e) => {
                                tracing::warn!("Failed to download slskd: {}", e);
                                *mgr.last_error.lock().unwrap() =
                                    Some(format!("Failed to download slskd: {}", e));
                            }
                        }
                    });
                } else {
                    self.downloading.store(false, Ordering::SeqCst);
                    *self.last_error.lock().unwrap() = Some(format!(
                        "slskd binary not found at {}",
                        bin.to_string_lossy()
                    ));
                }
            }
            return Ok(());
        }
        #[cfg(unix)]
        {
            let _ = std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755));
        }
        if cfg.soulseek_username.trim().is_empty() || cfg.soulseek_password.is_empty() {
            *self.last_error.lock().unwrap() =
                Some("Add Soulseek username & password in Settings to go online".to_string());
            return Ok(());
        }

        let mut guard = self.child.lock().unwrap();
        if let Some(ch) = guard.as_mut() {
            if ch.try_wait().ok().flatten().is_none() {
                self.ensure_upnp_mapping(cfg);
                return Ok(());
            }
        }

        // Verify whether an orphaned slskd is bound on cfg.slskd_port with up-to-date staging config
        let expected_dl = slskd_staging_complete_dir().to_string_lossy().to_string();
        let existing_yml_matches_staging = std::fs::read_to_string(slskd_config_dir().join("slskd.yml"))
            .map(|s| s.contains(&expected_dl.replace('\\', "\\\\")) || s.contains(&expected_dl))
            .unwrap_or(false);

        match probe_slskd_http(cfg.slskd_port, &cfg.slskd_api_key) {
            ProbeOutcome::Healthy if existing_yml_matches_staging => {
                *self.adopted_external.lock().unwrap() = true;
                *self.last_error.lock().unwrap() = None;
                self.ensure_upnp_mapping(cfg);
                tracing::info!("Adopted existing healthy slskd instance on port {}", cfg.slskd_port);
                return Ok(());
            }
            ProbeOutcome::Healthy => {
                tracing::info!("Existing slskd instance uses legacy .incoming staging; restarting onto app data staging");
                kill_stale_slskd_processes();
                std::thread::sleep(Duration::from_millis(400));
            }
            ProbeOutcome::PortBusyWrongAuthOrUnhealthy => {
                tracing::warn!("Stale/unhealthy process on slskd port {}; terminating stale slskd", cfg.slskd_port);
                kill_stale_slskd_processes();
                std::thread::sleep(Duration::from_millis(400));
            }
            ProbeOutcome::NotListening => {}
        }

        let yml = self.write_slskd_yml(cfg)?;
        self.ensure_upnp_mapping(cfg);
        let app_dir = slskd_config_dir();
        if let Some(parent) = bin.parent() {
            let _ = std::fs::create_dir_all(parent.join("wwwroot"));
        }

        let mut cmd = Command::new(&bin);
        cmd.arg("--app-dir")
            .arg(&app_dir)
            .arg("--config")
            .arg(&yml)
            .arg("--no-logo")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        #[cfg(target_os = "linux")]
        {
            cmd.env("DOTNET_SYSTEM_GLOBALIZATION_INVARIANT", "1");
            unsafe {
                // Ensure slskd receives SIGTERM if the parent Crate process dies unexpectedly
                cmd.pre_exec(|| {
                    const PR_SET_PDEATHSIG: i32 = 1;
                    const SIGTERM: usize = 15;
                    extern "C" {
                        fn prctl(option: i32, arg2: usize, arg3: usize, arg4: usize, arg5: usize) -> i32;
                    }
                    prctl(PR_SET_PDEATHSIG, SIGTERM, 0, 0, 0);
                    Ok(())
                });
            }
        }

        match cmd.spawn() {
            Ok(mut child) => {
                #[cfg(windows)]
                if let Some(ref job) = self.job_object {
                    job.assign_child(&child);
                }
                if let Some(stderr) = child.stderr.take() {
                    let last_error = Arc::clone(&self.last_error);
                    let paused = Arc::clone(&self.paused_by_user);
                    std::thread::spawn(move || {
                        use std::io::BufRead;
                        let reader = std::io::BufReader::new(stderr);
                        let mut tail = Vec::new();
                        for line in reader.lines().map_while(Result::ok) {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                tracing::warn!("[slskd stderr] {}", trimmed);
                                if tail.len() >= 5 {
                                    tail.remove(0);
                                }
                                tail.push(trimmed.to_string());
                            }
                        }
                        if !tail.is_empty() && !*paused.lock().unwrap() {
                            *last_error.lock().unwrap() =
                                Some(format!("slskd stderr: {}", tail.join(" | ")));
                        }
                    });
                }
                *guard = Some(child);
                *self.adopted_external.lock().unwrap() = false;
                *self.last_error.lock().unwrap() = None;
            }
            Err(e) => {
                *self.last_error.lock().unwrap() = Some(format!("Failed to start slskd: {}", e));
            }
        }
        Ok(())
    }

    pub fn stop(&self) {
        self.clear_upnp_mapping();
        let mut guard = self.child.lock().unwrap();
        if let Some(mut ch) = guard.take() {
            let _ = ch.kill();
            let _ = ch.wait();
        }
        let mut adopted = self.adopted_external.lock().unwrap();
        if *adopted {
            kill_stale_slskd_processes();
            *adopted = false;
        }
    }

    pub fn pause(&self) {
        *self.paused_by_user.lock().unwrap() = true;
        self.stop();
    }

    pub fn resume(self: &Arc<Self>, cfg: &AppConfig) -> Result<()> {
        *self.paused_by_user.lock().unwrap() = false;
        self.start_if_ready(cfg)
    }

    pub fn restart(self: &Arc<Self>, cfg: &AppConfig) -> Result<()> {
        self.stop();
        self.start_if_ready(cfg)
    }

    pub fn is_process_running(&self) -> bool {
        let mut guard = self.child.lock().unwrap();
        if let Some(ch) = guard.as_mut() {
            ch.try_wait().ok().flatten().is_none()
        } else {
            *self.adopted_external.lock().unwrap()
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().unwrap().clone()
    }
}

impl Drop for SlskdManager {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn windows_job_object_struct_size_and_creation_valid() {
        assert_eq!(
            std::mem::size_of::<win_job::JobObjectExtendedLimitInformation>(),
            144
        );
        assert!(win_job::KillOnCloseJob::new().is_some());
    }

    #[test]
    fn slskd_release_asset_suffix_resolves_for_current_platform() {
        let suffix = slskd_release_asset_suffix().unwrap();
        assert!(suffix.ends_with(".zip"));
    }

    #[test]
    fn probe_reports_not_listening_on_unbound_port() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert_eq!(probe_slskd_http(port, "test"), ProbeOutcome::NotListening);
    }
}
