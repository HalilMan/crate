# Music Manager

A lightweight **Noctis-compatible Music Library Manager & Smart Soulseek Downloader** built with **Tauri v2 (Rust)**, **Axum**, **SQLite (WAL + FTS5)**, **`lofty`**, **`symphonia` + `rustfft`**, **React + TypeScript + Tailwind v4**, and a managed **`slskd`** sidecar.

## Launching the App

- **Desktop (with System Tray):** Double-click [`Launch Music Manager.bat`](./Launch%20Music%20Manager.bat) or run `app\music-manager.exe`.
  - Closing the window minimizes to the Windows System Tray so `slskd` and the Caddy mobile UI keep running.
- **Headless Server Mode:** Run `app\music-manager.exe --headless` to run the local API/UI + `slskd` + watchers without a desktop window.

## First-Time Setup

1. Open **Settings** in the app, enter your Soulseek username & password, and click **Save & Apply** (credentials are stored locally in `%APPDATA%\music-manager\config.toml`, never in source control).
2. Close Nicotine+ while `slskd` is active (Soulseek allows one session per account). Use **Pause for Nicotine+** in Settings or the System Tray whenever you want to switch back temporarily.
3. Optional but recommended for 2× faster Soulseek speeds: forward TCP port `50300` on your router (or leave UPnP enabled).

## Caddy Reverse Proxy (Mobile Access)

The embedded Axum server listens strictly on `127.0.0.1:48120` (WebSockets enabled). Add to your `Caddyfile`:

```caddyfile
music-mgr.your-domain.example {
    reverse_proxy 127.0.0.1:48120
}
```

## Development & Rebuild

```powershell
pnpm install
pnpm typecheck
pnpm build

$env:Path = "$env:USERPROFILE\.cargo\bin;C:\Users\roblo\scoop\apps\gcc\current\bin;$env:Path"
Set-Location .\src-tauri
cargo test
cargo build --release
```

Copy `C:\Users\roblo\AppData\Local\music-manager-target\release\music-manager.exe` into `app\music-manager.exe` (alongside `app\WebView2Loader.dll`).
