---
name: crate-icons
description: Where desktop (src-tauri/icons), Android adaptive (android/app/src/main/res), and web (public/) icons live in Crate and how to regenerate them.
---

# Crate Icon Locations & Regeneration

Use this skill when updating or regenerating Crate's app icons across Windows/Desktop, Android, and Web.

## 1. Icon Locations
- **Desktop & System Tray (`src-tauri/icons/`):**
  - `icon.ico`, `icon.icns`, `icon.png`, `128x128.png`, `128x128@2x.png`, `32x32.png`, and Windows Store logos.
  - Note: Check `src-tauri/src/main.rs` for how the Windows System Tray icon is loaded (uses `32x32.png` / dedicated tray asset).
- **Android Adaptive & Legacy Icons (`android/app/src/main/res/`):**
  - Adaptive XMLs: `mipmap-anydpi-v26/ic_launcher.xml` and `ic_launcher_round.xml` (referencing `ic_launcher_background`, `ic_launcher_foreground`, `ic_launcher_monochrome`).
  - Density mipmaps: `mipmap-mdpi/` through `mipmap-xxxhdpi/`.
- **Web / PWA (`public/`):**
  - Favicon and touch/app icon assets referenced by `index.html`.

## 2. Regeneration Commands
1. **Desktop (`src-tauri/icons/`):**
   From repo root, pass the `1024×1024` master PNG (e.g. `Icon-Windows-Linux.png`):
   ```powershell
   pnpm tauri icon path\to\Icon-Windows-Linux.png
   ```
   Then replace `src-tauri/icons/32x32.png` (or the tray asset) with the dedicated high-contrast `Icon-Tray-32.png` if needed so the 16×16 Windows System Tray stays crisp.
2. **Android (`android/app/src/main/res/`):**
   - Place `ic_launcher_background` (full-bleed `1024×1024` square, no squircle mask), `ic_launcher_foreground` (artwork strictly inside center `66%` / `676×676` safe zone), and `ic_launcher_monochrome` (pure white `#FFFFFF` single-layer vector inside `66%` safe zone).
   - Ensure `mipmap-anydpi-v26/ic_launcher.xml` and `ic_launcher_round.xml` wire `<background>`, `<foreground>`, and `<monochrome>`.
3. **Web (`public/`):**
   - Copy updated favicon / PNG/SVG assets into `public/` and verify `<link rel="icon">` in `index.html`.

## 3. Verification
Run `pnpm typecheck`, `pnpm build`, and `cargo test` in `src-tauri` after updating icons.
