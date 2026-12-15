# Crate

**The Crate-Digger's Desk & Mastering Bench.**  
A fast, local-first Hi-Fi music library manager, DSP spectral mastering auditor, missing-track finder, and smart Soulseek downloader for **Windows 11**, **Ubuntu / Linux**, and **Android** — designed for lossless collections (including Noctis / Caddy setups).

Download the latest installers from **[GitHub Releases](https://github.com/HalilMan/crate/releases/latest)**.

---

## Key Features

- **DSP Mastering Bench & Interactive Spectrogram**
  - Decodes FLAC, WAV, ALAC (`.m4a`), AIFF, and Ogg/Vorbis locally with `symphonia` and inspects frequency spectra with `rustfft`.
  - Detects zero-padded 24-bit containers (`FAKE_24BIT_ZEROPADDED`), upsampled Hi-Res containers (`FAKE_HIRES_UPSAMPLE`), dead-floor 128k MP3 transcodes (`FAKE_LOSSLESS_TRANSCODE`), and verifies FLAC MD5 signatures.
  - **Smart vs. Strict Forensics Policy:** Smart mode auto-accepts verified 16-bit/44.1 kHz masters with a ~19.8 kHz roll-off when MD5-valid or confirmed across multiple peers, while Strict pauses them for 1-click inspection.
  - Interactive **Mastering Certificate Modal** with frequency/dBFS hover crosshair and cutoff-band zoom (`12–24 kHz` / `16–48 kHz`).
- **Quality-Qualified Fastest-Speed Soulseek Hunting**
  - Progressive AND-query relaxation (`{artist} {track}` → `{distinctive_artist} {track}` → `{track}` → `{artist} {album}`), automatic Latin diacritic/character transliteration (`Ø → O`, `Ł → L`, `Æ → AE`, `ß → SS`), and strict tier-sorted failover across healthy free-slot peers.
  - **Whole-Album Complete Pack:** Matches multi-track album downloads to a single fast peer directory for consistent mastering and bit depth.
  - **Post-Download Identity Gate:** Verifies embedded tags before importing so mislabeled peer files never overwrite your library.
  - **Real UPnP Port Mapping:** Automatically maps your Soulseek TCP listen port via IGD UPnP when enabled.
- **Shelf, Wanted Queue & Noctis Paired Albums**
  - Indexes your collection in SQLite (WAL + FTS5) without touching or moving existing folders.
  - Cross-references missing tracks across **Noctis Paired Albums** (deluxe / bonus tracks / continuation / EP-to-album links), edition overlap scoring, and 1-click **Missing Diagnostics** export.
  - **Lossy Upgrade Hunt** in Mastering Lab upgrades legacy lossy files (`MP3`, `AAC`, lossy `M4A`, `OGG`, `OPUS`, `WMA`) to DSP-verified lossless while moving the old copy to `.trash/` and preserving `.lrc`/`.elrc`.
  - **1-Click Explorer & Cover Fix:** Jump straight to any album folder on desktop (`Reveal in Explorer`) or fetch/save missing `cover.jpg` artwork cleanly without altering audio or lyrics.
- **Playlist Importer, New Drops Radar & Auto-Lyrics**
  - **Parallel Engine & Instant Single-File Indexing:** Hunts up to 3 concurrent tracks across distinct peers and indexes imports incrementally in milliseconds, paired with cached 320px artwork thumbnails.
  - **New Drops Radar:** Tracks official Albums/EPs/Singles released in the last 60 days by followed artists, surfacing them on Desktop & Android Desk with native new-drop alerts.
  - Paste a public **Spotify**, **Apple Music**, or **Deezer** playlist URL in **Dig** to diff against your shelf and queue missing tracks in one click.
  - Automatically fetches synced `.lrc` lyrics from **LRCLIB** after import (never overwriting existing `.lrc`/`.elrc` files).
- **Independent Theme Engine & Typography Relief**
  - Choose between **Warm Charcoal**, **Pure OLED**, **Slate Graphite**, and **Studio Paper Light**, pick from 6 accent swatches or any custom hex, switch spec fonts (**IBM Plex Mono**, **Instrument Sans**, or **JetBrains Mono**), adjust UI density (`Comfortable` / `Compact`), and toggle sleeve-art ambient glow independently on PC and Android.
- **Windows 11 & Ubuntu / Linux Desktop + Android Companion**
  - Native Windows NSIS installer and Linux `.deb` / `.AppImage` packages with System Tray mode, single-instance wake-up, optional silent startup (`--minimized`), minimize-to-tray close behavior, desktop import notifications, Left-Rail Pro Settings (`Browse Folder…`, filename templates, peer cooldown unblocking), interactive Quick Tour & What's New, keyboard shortcuts (`/`, `Ctrl+K`, `Space`, `T`, `Esc`), and non-intrusive signed in-app auto-updates (`latest.json`).
  - **Linux Polish:** Automatic `slskd` binary download (`linux-x64` / `linux-arm64`), `PR_SET_PDEATHSIG` lifecycle cleanup, XDG config/cache paths, `dbus-send` / `xdg-open` file manager reveal, `.desktop` dock grouping (`StartupWMClass=Crate`), and WebKitGTK 4.1 NVIDIA/Wayland DMABUF fallback.
  - Signed Android companion APK (`com.roblo.crate`) featuring QR pairing over Caddy, drag-to-dismiss bottom sheets, horizontal Deck swipe actions, offline Shelf browsing cache, offline catalog queue when your PC is asleep, live Tape Deck controls, haptics, and update notifications.

---

## Architecture

- **Core / Desktop:** Rust (`Tauri v2`), `Axum` + WebSockets, `SQLite` (`rusqlite` WAL + FTS5), `lofty`, `symphonia` + `rustfft`, managed `slskd` sidecar (`igd-next` UPnP + Windows Job Object / Linux `PR_SET_PDEATHSIG` lifecycle).
- **Frontend & Mobile:** React 19, TypeScript, Tailwind CSS v4, TanStack Query, Zustand, Capacitor 7 (Android).

---

## Installation

### Windows 11 Desktop
1. Download `Crate_<version>_x64-setup.exe` from the [Latest Release](https://github.com/HalilMan/crate/releases/latest).
2. Run the installer and follow the **First-Run Setup** wizard to choose your music folder and enter your Soulseek account credentials.
3. Subsequent releases appear automatically inside Crate with 1-click **Install & Restart**.

> Note: Soulseek permits one active session per account. Use **Pause for Nicotine+** in Settings or the System Tray whenever switching back to Nicotine+.

### Ubuntu / Linux Desktop
1. Download `Crate_<version>_amd64.deb` or `Crate_<version>_amd64.AppImage` from the [Latest Release](https://github.com/HalilMan/crate/releases/latest).
2. Install the `.deb` package:
   ```bash
   sudo apt install ./Crate_<version>_amd64.deb
   ```
   Or make the AppImage executable and run it:
   ```bash
   chmod +x Crate_<version>_amd64.AppImage
   ./Crate_<version>_amd64.AppImage
   ```
3. On first launch, Crate automatically downloads the matching `slskd` Linux binary (`x86_64` or `aarch64`) into `~/.config/music-manager/bin/`.

### Android Companion (via Caddy Reverse Proxy)
1. Download `Crate-<version>-android.apk` from the [Latest Release](https://github.com/HalilMan/crate/releases/latest) onto your phone.
2. Expose Crate's local server (`127.0.0.1:48120`) over HTTPS with Caddy:
   ```caddyfile
   crate.your-domain.example {
       reverse_proxy 127.0.0.1:48120
   }
   ```
   Loopback requests from localhost bypass auth; any proxied remote request requires Crate's bearer token.
3. On desktop Crate, open **Settings → Phone & Remote**, enter your Caddy URL, and scan the QR code from the Android app.

---

## Local Development

```powershell
# Frontend typecheck & production bundle
pnpm install
pnpm typecheck
pnpm build

# Backend Rust tests & Tauri release build
cd src-tauri
cargo test
cargo build --release
```

To build installers locally:
```powershell
# Windows
pnpm tauri build --bundles nsis

# Linux (.deb & .AppImage)
pnpm tauri build --bundles deb,appimage
```
