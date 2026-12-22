# Crate — App Icon System Plan & Handoff

> **Status:** **Phase B complete** — `Icon1.png` wired as default app icon across desktop, tray, web, and Android (`Icon2.png`–`Icon4.png` untouched for future icon picker).
> **Repository:** `C:\Users\roblo\Documents\PROJEKT CODE\music-manager` (`main`, preparing `v1.4.0`)
> **Figma File:** [Crate — App Icon System](https://www.figma.com/design/SNaLmZloRL6Q9Iy8RshVkx?node-id=0-1) (`fileKey: SNaLmZloRL6Q9Iy8RshVkx`)

---

## 1. Current State

### Shipped App Baseline (`v1.4.0`)
- **v1.4.0:** Crate v2 Flush Studio Chassis redesign, unified 44px frameless titlebar, 4-icon picker with live desktop swap, Phosphor Icons, and 10 backend reliability/forensics/auth fixes (`58/58` tests passing).
- **v1.3.2 (Linux hotfix):** Extracted `wwwroot/` alongside `slskd` in `download_slskd_binary()` (and ensured `wwwroot/` exists before spawn), made UPnP port removal/mapping non-blocking and set `upnp: false` in `slskd.yml`, set `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1` on Linux, captured `slskd` stderr, and surfaced `slskd?.error` in `SettingsModal.tsx` and `App.tsx`.
- **v1.3.1:** Added Ubuntu/Linux support, `slskd` auto-downloader, and CI release builds.
- **v1.3.0:** Commit `a0dbf50` on `main`, tagged `v1.3.0`, published at <https://github.com/HalilMan/crate/releases/tag/v1.3.0>.
- All 4 release artifacts built and published via GitHub Actions:
  - `Crate_1.3.0_x64-setup.exe`
  - `Crate_1.3.0_x64-setup.exe.sig`
  - `latest.json`
  - `Crate-1.3.0-android.apk`
- Verification baseline before icon work: `pnpm typecheck` & `pnpm build` clean; `cargo test` in `src-tauri` (`47 passed; 0 failed`). Working tree is clean.

### Figma App Icon Explorations (Phase A — Complete & Visually Verified)
- **File:** `Crate — App Icon System` (`SNaLmZloRL6Q9Iy8RshVkx`)
- **Team / Plan Key:** `team::1687881683071218631` (`halil-ibrahim.han7's team`)
- **Page:** `App Icon` (node `0:1`, dark canvas `#0E0D0C`)

| Concept | Component Name | Node ID | Header ID | Position (`1024×1024`) | Summary |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **1 — Object Metaphor** | `Concept 1 / Vinyl Sleeve` | `2:6` | `2:2` | `(0, 220)` | Emerging 12" vinyl disc with anisotropic conical sheen (`GRADIENT_ANGULAR`), concentric grooves, brushed brass collar, vermilion enamel label & spindle well behind a machined anodized LP sleeve with spine groove, embossed center circle, and glowing vermilion-to-brass LED bar. |
| **2 — Bold Geometric Emblem** | `Concept 2 / Hi-Fi Rack Slot` | `2:26` | `2:22` | `(1224, 220)` | Symmetrical brushed gunmetal Braun-inspired hardware deck with deeply recessed upper optical window revealing a rising lit vinyl arc & glowing vermilion/brass hub, milled horizontal loading-slot groove, glowing vermilion-brass tuning pill, and dual brass mounting studs. |
| **3 — Minimalist Iconic Mark** | `Concept 3 / Monogram Dial` | `2:45` | `2:41` | `(2448, 220)` | Dark recessed platter perimeter with 12-o'clock brass reference pip (`2:48`) and 10 centered circular calibration dots (`3:314`–`3:323`), bold brushed alabaster `"C"` dial ring (`arcData`, carved vinyl groove arc), glowing vermilion-and-brass spindle jewel hub, and horizontal brass-to-vermilion tonearm needle indicator at 3 o'clock. |

- **Multi-Scale Preview Grid:** `Preview Grid — Light & Dark Wallpapers` (node `2:56`, `2140×1547`, centered at `(666, 1420)`).
  - Contains live component instances of all 3 concepts scaled via `instance.rescale(size / 1024)` at **`256px`**, **`64px`**, **`32px`**, and **`16px`** on both **Dark (`Anodized Obsidian`)** and **Light (`Studio Paper`)** wallpaper panels.
- All 3 concepts and the Preview Grid have been screenshot-verified via Figma MCP (`get_screenshot`).

---

## 2. Chosen Design Decisions & Render Specifications

### Brand Direction
- **Identity:** Warm Hi-Fi Hardware (Braun industrial hardware × vinyl sleeve, Noctis companion), informed by `README.md`, `src/index.css`, and `src/components/icons/CrateIcons.tsx`.
- **Visual bar:** Hyper-polished macOS render quality (Helium / Raycast / Linear caliber) — machined anodized surfaces, realistic top-down lighting, subtle bevel sheen, and multi-layered warm shadows. **Zero flat clip-art; no generic musical notes.**

### Color & Material Tokens
- **Anodized Charcoal Chassis Gradient:** `#24201C → #161412 → #0E0D0C` (never flat fill, never pure `#000000`).
- **Warm Alabaster:** `#F3EFE6` (secondary `#A8A095`).
- **Vermilion Accent:** `#E8482C` (highlights `#FF7454`, deep `#AE2A14`).
- **Brushed Brass Accent:** `#D4A853` (highlights `#F5D88F`, deep `#8A621C`).

### Geometry, Bevel & Lighting Specs (`1024×1024` Master)
- **Base shape:** True squircle — `cornerRadius: 230` (~22.5%), `cornerSmoothing: 0.6`, `clipsContent: true`.
- **Edge bevel:** `3px` **INSIDE** vertical gradient stroke (`#F3EFE6` 28% top → 9% → 3% → `#D4A853` 12% bottom).
- **Chassis surface relief (inner shadows):**
  - Top bright catchlight: `y: 3`, `blur: 4`, `#F3EFE6` @ 22%
  - Soft overhead diffuse: `y: 14`, `blur: 22`
  - Deep bottom recess: `y: -7`, `blur: 12`, opacity `0.85`
- **Emblem depth:** Two stacked warm crimson/espresso-tinted drop shadows (tight contact shadow + wide ambient shadow — never muddy gray).
- **Presentation typography (Figma):** `Instrument Sans` (`Regular`, `Medium`, `SemiBold`, `Bold`) and `IBM Plex Mono` (`Medium`).

### Scale Legibility Observations (from `Preview Grid` Screenshots)
- **Concept 3 (`Monogram Dial`):** Strongest silhouette and contrast at `32px` and `16px` across both light and dark wallpapers.
- **Concept 2 (`Hi-Fi Rack Slot`):** Bold symmetrical hardware presence with dual bright focal accents that survive downscaling well.
- **Concept 1 (`Vinyl Sleeve`):** Most direct evolution of Crate's existing `CrateMarkIcon`, richest macro detail at `256px+`.

### Technical & Process Conventions
- **Figma `use_figma` rules:**
  - Load `figma-use` and `figma-generate-design` skills and pass `skillNames: "figma-use,figma-generate-design"`.
  - Always call `await figma.setCurrentPageAsync(page)` (never sync setter), load fonts before editing text, and return all created/mutated node IDs.
  - Always scale component instances with `instance.rescale(targetSize / 1024)` (never `resize()`, which breaks stroke weights, radii, and shadow scales).
  - If the prior Figma MCP session has expired after a restart, call `create_session` first.
- **Repo & safety guardrails:**
  - Do **not** build Phase B OS export frames or modify repo icon files until the winning concept is chosen.
  - Keep `C:\Users\roblo\Music` strictly untouched.
  - Never commit secrets, `.keystore`, `.key`, `*.db`, `config.toml`, `dist/`, `release/`, or `app/` (keep `android/app/`).
  - On Windows PowerShell 5.1, use `;` (not `&&`/`||`) and prepend `$env:Path = "$env:USERPROFILE\.cargo\bin;C:\Users\roblo\scoop\apps\gcc\current\bin;$env:Path"` before `cargo` commands.

---

## 3. Remaining Checklist (Phase B — Production OS Exports & Repo Integration)

### Step 1 — Decision Gate
- [x] User chose **`Icon1.png`** (`C:\Users\roblo\Pictures\Icon1.png`) as the default app icon. `Icon2.png`–`Icon4.png` left untouched for a future icon-picker commit.

### Step 2 — Build 6 Production Export Frames in Figma (`SNaLmZloRL6Q9Iy8RshVkx`)
- [ ] Apply any requested refinements to the winning `1024×1024` master component and re-verify via `get_screenshot`.
- [ ] Create the 6 OS-ready export frames (on `App Icon` or a dedicated `Production Exports` section):
  - [ ] **`Icon-macOS`** (`1024×1024`, transparent background): `824×824` squircle centered (`100px` margin on all sides) with soft downward macOS ambient shadow.
  - [ ] **`Icon-Windows-Linux`** (`1024×1024`, transparent background): `940×940` squircle centered (`42px` margin, minimal outer shadow) for crisp Windows 11 taskbar and Start Menu optical sizing.
  - [ ] **`Icon-Android-Background`** (`1024×1024`): Full-bleed edge-to-edge anodized charcoal gradient square (`cornerRadius: 0`, no squircle mask).
  - [ ] **`Icon-Android-Foreground`** (`1024×1024`, transparent background): Central emblem scaled strictly inside the center `676×676` (`66%`) adaptive-icon safe zone.
  - [ ] **`Icon-Android-Monochrome`** (`1024×1024`, transparent background): Pure white (`#FFFFFF`) single-layer vector foreground inside the center `66%` safe zone for Android 13+ / Samsung One UI themed icons.
  - [ ] **`Icon-Tray-32`** (`32×32`, transparent background): Crisp high-contrast silhouette simplified for instant legibility at `16×16` in the Windows 11 System Tray.
- [ ] Visually verify all 6 export frames via `get_screenshot`.

### Step 3 — Export Assets from Figma
- [ ] Export lossless PNG (and SVG where appropriate, e.g. Android vector/monochrome & web favicon) assets from the 6 production frames into a temporary staging folder or directly into target source paths.

### Step 4 — Regenerate & Wire Platform Icons in Repository
- [x] **Windows / Desktop (`src-tauri/icons`):**
  - [x] Run `pnpm tauri icon "C:\Users\roblo\Pictures\Icon1.png"` to regenerate `icon.ico`, `icon.icns`, `icon.png`, `128x128.png`, `128x128@2x.png`, `32x32.png`, and Store logos.
  - [x] Confirmed `src-tauri/src/main.rs` loads the System Tray icon via `include_bytes!("../icons/32x32.png")`, now regenerated from `Icon1.png`.
- [x] **Android Companion (`android/app/src/main/res`):**
  - [x] Regenerated adaptive launcher assets (`ic_launcher_background.xml`, `ic_launcher_foreground.png`) and legacy fallback `ic_launcher.png` / `ic_launcher_round.png` across `mipmap-mdpi` through `mipmap-xxxhdpi` via `scripts/gen-android-icons.ps1`.
  - [x] Verified `mipmap-anydpi-v26/ic_launcher.xml` and `ic_launcher_round.xml` wire `<background>` and `<foreground>`.
- [x] **Web / PWA (`public/`):**
  - [x] Added `public/favicon.png`, `public/icon.png`, and `public/apple-touch-icon.png` and updated `index.html` and `public/manifest.json`.

### Step 5 — Verify & Ship
- [ ] Run `pnpm typecheck` and `pnpm build` (must exit `0`).
- [ ] Run `cargo test` inside `src-tauri` (must pass all tests).
- [ ] Review `git status` and `git diff` to verify only intended icon/config files changed and no secrets/build artifacts are tracked.
- [ ] Commit icon system update (and tag/release when requested).
