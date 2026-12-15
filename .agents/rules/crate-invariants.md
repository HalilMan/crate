---
description: Core architecture invariants, reverse proxy setup, and Noctis library safety rules for Crate.
---

# Crate — Core Invariants & Safety Rules

## 1. Core Stack & Architecture
- **Desktop:** Tauri v2 (`src-tauri/`) + Rust + Axum local HTTP server (`127.0.0.1:48120`) + SQLite (`sqlx` / `rusqlite`) + React + TypeScript + Vite (`src/`).
- **Android Companion:** Capacitor Android (`android/`) connecting to the desktop Axum server.
- **Soulseek Engine:** Managed `slskd` daemon (`src-tauri/src/soulseek/`) with Rust UPnP (`igd-next`), query sanitization, 3-worker parallel download orchestrator, and FFT/Symphonia forensics verification.
- **Windows Dev Environment:** PowerShell 5.1 (use `;`, never `&&` or `||`). Prepend `$env:Path = "$env:USERPROFILE\.cargo\bin;C:\Users\roblo\scoop\apps\gcc\current\bin;$env:Path"` before `cargo` commands if `cargo` or `gcc` is not on PATH.

## 2. Reverse Proxy (Caddy)
- **Public Companion Endpoint:** `crate.noctis.mywire.org` → `127.0.0.1:48120` via Caddy.
- The Android companion app and remote web clients reach the desktop Axum backend through this reverse proxy.

## 3. Noctis Library Safety Rules (Strict)
- **Never permanently delete music files.** Any removal/cleanup MUST move files to `.trash/` rather than unlinking them.
- **Never overwrite `.lrc` or `.elrc` lyrics files.** Existing synced lyrics alongside audio files must always be preserved.
- **Keep `C:\Users\roblo\Music` strictly untouched** during development, testing, and automated runs.

## 4. Repo & Security Hygiene
- **Never commit** secrets, `.keystore`, `.key`, `*.db`, `config.toml`, `dist/`, `release/`, or `app/` (keep `android/app/`).
- **UI & Theme:** Warm Hi-Fi Hardware identity (anodized charcoal `#0E0D0C`/`#151412`, warm alabaster `#F3EFE6`, Vermilion `#E8482C`, Brass `#D4A853`; `Instrument Sans` for UI copy, `IBM Plex Mono` / `JetBrains Mono` for technical readouts).
