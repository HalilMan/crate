# CRATE - Master Roadmap & Execution Plan

> Repository: `C:\Users\roblo\Documents\PROJEKT CODE\Crate` (`https://github.com/HalilMan/crate`)
> Design System Spec: `DESIGN_SYSTEM.md` (**Platter 1 Dynamic / P1D**)
> Shipped Baseline: **`v2.1.1`** (v2.0.0 P1D redesign + v2.0.1 Windows ICO & tooltip polish + v2.0.2 narrow-width UI, Artist Follow & calm Downloads polish + v2.0.3 unified Artist discographies, Artwork Lightbox & persistent catalog cache + v2.1.0 Platter 1 Adaptive Android overhaul, live adaptive icons, cover-extracted Highlights & catalog reliability fixes + v2.1.1 Android splash/actionbar & adaptive icon safe-zone fix)

---

## Phase 0 - Pre-2.0 Audit & Sandbox (Do First Before Rebuilding Pages)
- [ ] Rename local repo folder from `music-manager` to `Crate`, re-attach in Antigravity, and run `graphify update .`.
- [ ] Save `DESIGN_SYSTEM.md` (`Platter 1 Dynamic`) in repo root; update `GEMINI.md` (1-line pointer to `DESIGN_SYSTEM.md` so pure Rust chats stay lean) and update `.agents/skills/crate-ui-check/SKILL.md` to reference P1D.
- [ ] **Live Perfectionist Visual & DOM Audit (1 dedicated AG chat):**
  - Enable `Chrome DevTools` plugin temporarily + `impeccable` skill on `Gemini 4 Neon Medium/High`.
  - Inspect running app at `900px`, `1280px`, `1920px` (Desktop) and `390px` (Android Mobile).
  - Run automated DOM geometry check (rendered button heights, border radii, font families, spacing drift between grouped/ungrouped children, z-index behind titlebar, Tape Deck collapse, broken images, mobile haptics & legacy logos).
  - Save findings under `## Live Audit Log` below, then disable `Chrome DevTools`.
- [ ] **Live `/design-system` Sandbox Route (Dev Only):**
  - Build a lightweight preview page inside Vite to visually verify `Cabinet Grotesk` + `Rethink Sans` (plus quick preview toggles for `Clash Grotesk` and `Aspekta`), `Material Symbols Rounded` variable `FILL` morphing, `.pd-glass` frosted recipe, Dynamic Color clamping, Soft & Sculpted radii, and Highlights cards directly in WebView2 before touching real pages.

---

## Milestone `v2.0.0` - Platter 1 Dynamic (Complete Ground-Up Redesign + Core UX) ✅ SHIPPED

### 1. Unbreakable Desktop Shell & Platform Split
- [x] Lock root viewport to `h-screen w-screen overflow-hidden flex` (never scroll `html`/`body` -> scrollbar can NEVER slide behind the titlebar).
- [x] Strict platform split via `Capacitor.isNativePlatform()` ONLY (desktop NEVER morphs into the phone app on resize).
- [x] Build full-height animated collapsible **Left Sidebar** (flush top-left to bottom-left, zero triangular gaps; `232px` expanded / `68px` slim icon rail; auto-collapses below `960px`, drag-resizable, `Ctrl+B`, Expand on Hover).
- [x] Add Noctis-style **Sidebar Customization** in Settings (toggle visibility & reorder sidebar items).
- [x] Build locked non-scrolling `48px` right-side top strip (`Back / Forward` with full `ViewState[]` + sub-tab + scroll history + Mouse buttons 3/4, `Search Ctrl K`, drag region, warning-only Soulseek chip, update pill, and toggleable `Custom Titlebar` `– / ▢ / ×` window controls).

### 2. Platter 1 Dynamic Tokens, Icons & Locked Primitives (`src/ui/`)
- [x] Bundle & wire `Cabinet Grotesk` (Display) + `Rethink Sans` (UI + `tabular-nums`, zero monospace in standard UI).
- [x] Replace all `lucide-react` / `@phosphor-icons/react` / legacy v1 `CrateIcons.tsx` SVGs with **Material Symbols Rounded** (variable `FILL 0 -> 1` morphing). Delete unused legacy icon files.
- [x] Implement perfected Dark + Light roots, protected semantic colors (`ok`, `warn`, `err`, `hires`), `.pd-glass` frosted chrome recipe, and **Dynamic Color** (both **Accent-Only** and **Full-Window Subtle Tint** options with OKLCH WCAG AA contrast clamping + 6 curated Accent Swatches).
- [x] Implement tactile spring motion curves + mandatory **Reduce Motion** toggle.
- [x] Build locked `src/ui/` primitive library (`Button`, `IconButton`, `Select`, `Segmented`, `Toggle`, `ToggleRow`, `Input`, `SearchInput`, `Card`, `HighlightCard`, `Badge`, `Modal`, `Sheet`, `CoverImage`, `EmptyState`, `Skeleton`). Zero raw `<select>` or native checkboxes anywhere.
- [x] Build **First-Class Dynamic Context Menu** (`src/ui/ContextMenu.tsx`) across Albums, Artists, Tracks, Downloads, Sidebar items, and Inputs (frosted glass, Material Symbols Rounded, keyboard nav, zero native Chromium leaks).

### 3. Desktop Page Rebuilds & Core Features
- [x] **Home ("Useful Visual Candy"):** Build Cinematic **Crate Highlights Rail** (adapts to Dark & Light modes), real **Recommended For You** rail, airy Recently Added grid, and horizontal **Finish These Records** rail (`Incomplete | Discographies` switcher, frosted edge-fade arrows).
- [x] **Search (Dig):** Clean Catalog Search + Playlist Importer (Spotify/Apple/Deezer) + **Raw Manual Soulseek Search with Pro Filters** (codec, bit depth, free slots, speed, folder match) cleanly integrated without overwhelming beginners.
- [x] **Library, Wanted & Mastering:** Promote `Wanted` and `Mastering` to 1-click sidebar pages; implement **3-Layer Progressive Disclosure** (Layer 1 calm by default "only problems speak", Layer 2 1-click Inspect Mastering Certificate anywhere, Layer 3 `Studio Telemetry` toggle + `Shift+I` for inline specs).
- [x] **Downloads Page (replaces broken bottom Tape Deck):** Full airy Steam-Downloads-style page (never squishes vertically) + quiet sidebar live progress ring/count (transfer speed shown only in Studio Telemetry mode).
- [x] **Floating Frosted Mini Player Capsule:** Bottom-center wider Spotify-style floating pill with cover, Title/Artist, Play/Pause, scrub bar, Mute, and wheel-scrollable persisted Volume slider.
- [x] **Full-Page Settings:** Left sub-rail (`Appearance`, `Sidebar & Navigation`, `Library & Folders`, `Downloads & Soulseek`, `Phone & Remote`, `Audio & Studio`, `About & Updates`), instant auto-save on toggles/dropdowns, dirty-only inline Save/Discard bar on text/path edits, 4-icon live Windows picker (`icon-1`–`icon-4`).

### 4. Android Companion Full Parity (`Capacitor 7`)
- [x] Migrate entire `src/mobile/` onto `Platter 1 Dynamic` tokens, `Cabinet Grotesk` + `Rethink Sans`, `Material Symbols Rounded`, Dynamic Color, Studio Telemetry, and new vinyl branding (remove all legacy v1 Crate logos).
- [x] Rebuild native 4-tab frosted bottom navigation (**Home** with top-right Settings gear, **Search**, **Library**, **Downloads**) + fixed root scroll + compact mobile Mini Player.
- [x] Enforce **Sane Haptics Policy**: trigger light/medium haptics ONLY on queued download confirm, pull-to-refresh threshold, and destructive confirm. Remove vibration on all regular taps.

### 5. Verification & Release (`v2.0.0`)
- [x] Verify `pnpm typecheck`, `pnpm build`, and `cargo test` in `src-tauri`.
- [x] Bump version to `2.0.0` across `package.json`, `Cargo.toml`, `tauri.conf.json`, and `android/app/build.gradle`, and update `src/data/changelog.ts`.

---

## Milestone `v2.1.0` - Platter 1 Adaptive (`P1A`) & Core Reliability ✅ SHIPPED
- [x] **Platter 1 Adaptive (`P1A`) Android Companion Overhaul:** Android 15/16 Edge-to-Edge, native 4-tab bottom bar with 56×32 active pill, container-free Album/Artist/Search views, full-page Settings, transparent detail headers, `MarqueeText` smooth overflow scroll, elastic horizontal rails, sleek 32px filter pills + tune trigger, circular artist avatars, centered download badge, long-press track & download actions, custom 5-bar/5-dot playing equalizer, and full-screen Now Playing sheet.
- [x] **Android Live Icon Switching:** Option B Adaptive & One UI monochrome launcher icons (`icon-1`–`icon-4`) with safe `activity-alias` live switching (`AppIconPlugin`).
- [x] **Home Highlights & Recommendations Polish:** Cover-extracted dynamic gradients on Home Highlights cards (Desktop & Mobile, borderless, 16px radius) + rotating Home Highlights & Recommendations.
- [x] **Catalog Reliability & Fallbacks:** Fixed catalog metadata concurrency/timeouts/cache locking (`69/69` backend tests passing), Radar cache fix, and 1:1 square missing-cover fallback.

---

## Milestone `v2.1.1` - Android Splash, Top-Bar & Adaptive Icon Safe-Zone Fix ✅ READY
- [x] Removed `android:background="@drawable/splash"` from `AppTheme.NoActionBarLaunch`, enforced `windowActionBar=false` / `windowNoTitle=true` across all themes, added `values-v31/styles.xml`, and wired `SplashScreen.installSplashScreen(this)` in `MainActivity.java`.
- [x] Configured Capacitor `SplashScreen` with `androidScaleType: 'CENTER_INSIDE'` and `#0e0d0c` background matching `@color/crateBackground`.
- [x] Regenerated all 4 `ic_launcher_icon{1..4}` adaptive/monochrome/legacy sets and all 11 splash screens (including `land-xxhdpi` and `land-xxxhdpi`) from the `500×500px` safe-zone exports.

---

## Queued - Customization Depth & Pro Soulseek Phase 1
- [ ] **Curated Typography Presets** in Settings -> Appearance:
  - Display presets: `Cabinet Grotesk`, `Bricolage Grotesque`
  - UI presets (Tier 1): `Rethink Sans` (default), `Clash Grotesk`, `Aspekta`
  - UI presets (Tier 2 candidates to evaluate): `Uncut Sans`, `BDO Grotesk`, `Overused Grotesk`, `Mona Sans`, `Gantari`, `Readex Pro`, `Archivo`
- [ ] **Mini Player Customization:** Compact vs. expanded capsule styles, artwork glow intensity, auto-hide/position preferences.
- [ ] **Browse Peer Shared Folders:** Right-click any peer or search result to browse their shared directory tree cleanly and queue entire albums/discographies.
- [ ] **Uploads & Share Health Tab (inside Downloads):** Monitor active uploads, peer queues, upload speed caps, and shared folder health.
- [ ] **Settings UX Check:** Re-evaluate full-page Settings after real v2.1 daily use (keep full-page or add optional modal preference).

---

## Milestone `v2.2.0` - Full Soulseek Client Replacement & Library Mastery
- [ ] **Persistent Auto-Hunt Wishlist:** Background watches for rare/unreleased tracks that automatically grab as soon as a verified lossless peer comes online.
- [ ] **Optional Soulseek Chat Rooms & Direct Messages:** Opt-in sidebar module (hidden by default so casual users never see chat clutter).
- [ ] **Full-Library Integrity Scanner (Batch FLAC CRC/MD5 + Corruption Sweep):** 1-click scan across the entire local library to flag corrupted/truncated/fake-lossless files and auto-queue clean replacements (moving bad files safely to `.trash/`).
- [ ] **Metadata & Cover Polishing Tools:** Safe tag inspection/cleanup, manual compilation grouping overrides, and bulk synced-lyrics (`.lrc`) upgrade workflow.

---

## Milestone `v2.3.0+` - Packaging, Website & Ecosystem
- [ ] **Windows Package Managers:** Publish & automate official manifests for **`winget`**, **`scoop`**, and **`chocolatey`** (1-command install and upgrade).
- [ ] **Official Crate Website:** Build & self-host for 0 euros on existing Freebox + Dynu wildcard + Caddy setup (latest downloads, P1D visual showcase, feature walkthrough, Discord invite).
- [ ] **Discord Community Polish:** Permanent Discord invite link in `README.md`, website, and Crate's `About & Updates` page; GitHub webhook feeding `#github` and `#releases`.
- [ ] **Deeper Noctis Synergy:** Improved read-only Noctis paired-album sync, shared cover/lyrics naming standards, and optional local companion hooks.
- [ ] **Noctis Plugin (`Noctis.Plugins.Crate`):** Native missing-track, wishlist, and upgrade integration directly inside Noctis.
- [ ] **Long-Term Exploration:** Signed macOS desktop build (`.dmg` / universal binary) when needed.

## Milestone `v2.6.0` / `v2.7.0` - Discovery & Personal Listening Stats
- [ ] **Spotify-style Library-Based Home Recommendations:** Surface personalized album & artist recommendations on Home derived from your owned library, followed artists, and taste profile (similar artists, deep-cut eras, label mates, and lossless discovery rails).
- [ ] **Persistent Stats Tracking & Stats Page ("Crate Wrapped"):** Track listening, digging, mastering upgrades, and collection growth persistently in SQLite, paired with a dedicated Stats page and seasonal/yearly Crate Wrapped recap.

---

## Live Audit Log

### Phase 0 Pre-2.0 Live + Static Audit (`http://localhost:5173` — `900x720`, `1280x800`, `1920x1080`, `390x844`)

#### P0 — Structural Shell, Breakpoint & Tape Deck Failures
- **Scrollbar slides behind sticky titlebar (`src/App.tsx:662-668`, `src/index.css:129-174`)**: Root wrapper uses `min-h-screen` and `<header className="sticky top-0 z-30 h-11">`, so `document.scrollingElement` (`html`/`body`) scrolls the full viewport. The `6px` `::-webkit-scrollbar` runs beside the `44px` titlebar (`clientWidth` drops by `6px` on scrollable routes vs non-scrolling Dig), and `1280x800` Desk measured `1282px` (`+2px` width anomaly). **Fix in v2.0:** Lock root to `h-screen w-screen overflow-hidden flex` and scroll only the inner content pane.
- **Desktop morphs into `MobileShell` at `< 768px` (`src/App.tsx:1021-1030, 1040`)**: `useShouldUseMobileShell()` returns `isNativeMobile() || window.innerWidth < 768` (`matchMedia('(max-width: 767px)')`). Verified live: `768x720` renders Desktop `<Shell />`; `767x720` rips out Desktop and mounts `<MobileShell />` (`57px` mobile header, `max-w-lg` `512px` body, `58.25px` fixed bottom `<nav>`). `<Shell />` also hides top nav below `640px` (`src/App.tsx:708, 969`). **Fix in v2.0:** Gate `MobileShell` strictly on `Capacitor.isNativePlatform()`.
- **Tape Deck collapses to `77px` strip & Expand is a no-op (`src/components/TransferDrawer.tsx:746-759, 958`)**: Drawer only sets `max-h-[42vh]` / `max-h-[70vh]` with `flex-auto` body and no explicit height or `min-h`. With 1 job, rendered height is **`77px`** (`40px` header + `37px` row); clicking Expand toggles class to `max-h-[70vh]` while rendered height stays **`77px`**. **Fix in v2.0:** Replace bottom drawer with dedicated full-page `Downloads`.
- **Duplicate / mismatched Tape Deck icons**: Topbar uses Phosphor `<CassetteTape>` (`src/App.tsx:761`), while Tape Deck header (`src/components/TransferDrawer.tsx:771`), Command Palette (`src/components/CommandPalette.tsx:241`), and Mobile nav (`src/mobile/MobileShell.tsx:456`) use legacy custom SVG `<TransferTapeIcon>`; Desk "Active Hunts" adds a second text-only `Tape Deck (0)` trigger.

#### P1 — DOM Geometry, Height/Radius Drift & Viewport Wrapping
- **Desktop Top Header (`h=44px`) mixes 3 heights & 3 radii**: Back/Forward `26px` (`rounded-[5px]`), center segmented buttons `24px` (`rounded-[4px]` inside `30px` track), `Search Ctrl K` / `Tape Deck` / `Settings` `28px` (`rounded-[6px]`).
- **Settings Modal (`src/components/SettingsModal.tsx:460, 1181, 1493`)**: `894x692.75px` panel lacks `role="dialog"` / `aria-modal="true"`, mixes **5 radius scales** (`4px`, `6px`, `8px`, `rounded-lg`, `rounded-xl` `12px`) and **9 control heights** (`24px`–`40px`), and renders tiny **`12x12px`** folder-chip remove buttons (`<X className="h-3 w-3" />`).
- **Mastering Lab row misalignment (`src/pages/ShelfPage.tsx:990-1005`)**: `Suspect · FLAC 16/44.1` badge (`h=24px`) sits inline with `Certificate` / `Source` / `Replace` (`h=28px`, `4px` height mismatch) with uneven horizontal gaps (`12px` vs `12px` vs `6px`).
- **Card radius & grid issues**: Desk/Shelf cards use `rounded-[8px]`, while Dig Artists & Artist Detail cards use `rounded-xl` (`12px`). Desk "Recently Added" stays locked at 8 narrow columns (`140px` at `1280px`, `143.75px` at `1920px`), truncating almost every title. Dig/Artist 5-col grids leave lonely 1–2 card orphan rows.
- **`900x720` orphan wraps**: Desk hero telemetry splits into 3 rows (`Wanted` orphaned on row 2, `Dig New Releases` orphaned on row 3); Shelf Collection toolbar wraps `Rescan Disk` (`120x34px`) alone onto a second row.
- **Broken artwork & metadata edge cases**: `GET /api/v1/artwork/album/196112?size=320` returns HTTP `404` (`Madvillainy 2`); `My Speakers` Album Detail renders `UNKNOWN` eyebrow; artist casing inconsistent (`Nine Vicious` vs `nine vicious`).

#### P2 — Icons, Fonts, Native Inputs & Legacy Leaks (`src/` + `src/mobile/`)
- **Icon library migration pending**: **0** `lucide-react` imports, **33 files** on `@phosphor-icons/react`, and **13 files** still importing legacy v1 SVGs from `src/components/icons/CrateIcons.tsx` (`CrateMarkIcon`, `DeskIcon`, `DigIcon`, `ShelfIcon`, `MasteringOscIcon`, `MasterStampIcon`, `TransferTapeIcon`, `RotaryDialIcon`). All must migrate to **Material Symbols Rounded** (keeping only `Icon1`-`Icon4` vinyl assets).
- **Native `<select>` & `<input type="checkbox">` leaks**: **0** raw `<select>` elements. **4 real native checkbox leaks**: `src/pages/ShelfPage.tsx:797` (`45` native `16x16px` checkboxes in Wanted Queue paired with custom `18x18px` album-header buttons), `src/components/FirstRunWizardModal.tsx:189`, and `src/mobile/MobileSheets.tsx:455, 499` (`Reduce Motion`, `Auto-check updates`).
- **Fonts & monospace overuse**: App still loads `Instrument Sans` + `IBM Plex Mono` (`src/index.css:73-74`) instead of PD1 `Cabinet Grotesk` + `Clash Grotesk` (`tabular-nums`). `.font-mono-spec` appears in **30 source files** (784 live DOM nodes on Shelf Collection, 110 on Mobile Lab, 85 on Desktop Lab, 54 on Dig, 46 on Album Detail, 27 on Desk) alongside ALL CAPS eyebrows/badges (`NO JOBS IN THIS VIEW`, `CERT`, `ARCHIVE`, `WANTED`).

#### P1/P2 — Android Mobile Audit (`src/mobile/` + `390x844` Live)
- **Excessive Haptics (103 call sites across 9 files)**: `hapticTap()`/`hapticMedium()` fire on almost every regular tap — bottom tab switches (`MobileShell.tsx:210`), back button (`294`), settings gear (`316, 327`), filter pills, album/artist taps, and sheet dismissals (`MobileDeckTab.tsx` 23 calls, `MobileDeskTab.tsx` 19, `MobileSheets.tsx` 12, `PairingScreen.tsx` 12, `MobileDetailViews.tsx` 11, `MobileShell.tsx` 9, `MobileDigTab.tsx` 8, `MobileShelfTab.tsx` 8, `MobileSheet.tsx` 1). **Fix in v2.0:** Strip all regular-tap haptics; keep light/medium haptics ONLY on download queued confirm, pull-to-refresh threshold, and destructive confirm.
- **Legacy v1 logo & icons in Mobile**: `CrateMarkIcon` in `MobileShell.tsx:304` & `PairingScreen.tsx:267`; legacy `DeskIcon`, `DigIcon`, `ShelfIcon`, `TransferTapeIcon`, `RotaryDialIcon`, `MasterStampIcon` across `MobileShell.tsx`, `MobileDeskTab.tsx`, `MobileSheets.tsx`.
- **Live `390x844` geometry & state bugs**:
  - `MobileDeckTab.tsx:601`: Active filter pill `Active · 0` is `h=28.5px` (`y=74`) vs inactive `30.5px` (`y=73`) due to missing `1px` border; second toolbar mixes `36px` input, `34px` group button, and `24px` `1L`/`2L` toggle.
  - `MobileDigTab.tsx` & `MobileShelfTab.tsx`: `24px` segmented tabs sit next to `30.5px` (`Playlist`) and `36px` icon buttons (`12px` height mismatch).
  - `MobileSheets.tsx:324`: Settings modal header shows `"UNPAIRED"` while the card directly below shows green `"PC CONNECTED"`.
- **Gaps vs. PD1 4-Tab Mobile Spec (`DESIGN_SYSTEM.md` §10)**: Tabs still use legacy labels/icons (`Desk`/`Dig`/`Shelf`/`Deck`) instead of `Home`/`Search`/`Library`/`Downloads`; no `.pd-glass` frosted bottom bar; no Dynamic Color; still on `Instrument Sans` + `IBM Plex Mono` + Phosphor/v1 SVGs instead of `Cabinet Grotesk` + `Clash Grotesk` + `Material Symbols Rounded` + `Icon1`.