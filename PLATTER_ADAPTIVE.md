# PLATTER 1 ADAPTIVE (P1A) — Crate 2.1 Android Design System & Architecture Spec

> Version: 1.0 (Crate `v2.1.0` Mobile Companion)
> Scope: Android 14–16 (`Capacitor 7` WebView + native `MainActivity`)
> Parent Spec: [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) (**Platter 1 Dynamic / P1D**)
> Status: Authoritative source of truth for all Android mobile shell, layout, touch, sheet, and component work in `src/mobile/` and `android/`.

---

## 1. Relationship to Platter 1 Dynamic (P1D)

**Platter 1 Adaptive (P1A)** is the mobile-native companion language to **Platter 1 Dynamic (P1D)**. It inherits P1D's entire visual DNA — typography (`Cabinet Grotesk` + `Rethink Sans` with `tabular-nums`, zero monospace in UI), `Material Symbols Rounded` variable icon morphing (`FILL 0 -> 1`), Dark Obsidian & Light Stone surface ramps, OKLCH-clamped Dynamic Color, protected semantic colors (`--pd-ok`, `--pd-warn`, `--pd-err`, `--pd-hires`), and Soft & Sculpted radii — and adapts shell geometry, touch ergonomics, elevation, and interaction patterns for one-handed Android 15/16 hardware.

### Core Mobile Principles
1. **Native Android 15/16 citizen:** Full edge-to-edge rendering under transparent status and gesture navigation bars, M3 Expressive navigation geometry, and hardware back-gesture integration.
2. **Thumb-first ergonomics:** Every interactive control meets a strict `>= 44px` touch floor, primary actions stay within natural thumb reach, and crowded multi-button rows collapse into a single primary action + `more_vert` bottom sheet.
3. **Opaque content & sheets, frosted floating chrome:** Main content and bottom sheets (`MobileSheet`) stay 100% opaque tonal surfaces (`--pd-surface-0`..`--pd-surface-2`) for 60fps Android WebView scrolling and instant legibility over artwork. `.pd-glass` frosted chrome is strictly reserved for the Bottom Navigation Bar and floating Mobile Mini Player.
4. **Strict platform split:** Mobile shell mounts exclusively via `Capacitor.isNativePlatform()`. Desktop never collapses into P1A at narrow widths.

---

## 2. Native Android 15/16 Edge-to-Edge & Layout Tokens

### 2.1 Native `MainActivity.java` Setup
`android/app/src/main/java/com/roblo/crate/MainActivity.java` MUST enable edge-to-edge before `super.onCreate(savedInstanceState)` so Android 15/16 draws the WebView cleanly behind both system bars with transparent scrims:

```java
package com.roblo.crate;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
    }
}
```

- System status bar and gesture nav bar icon appearance (light vs. dark icons) syncs automatically with `data-pd-theme` (`dark` -> light icons, `light` -> dark icons).
- Viewport meta MUST include `viewport-fit=cover` so `env(safe-area-inset-*)` resolves to real hardware cutout/gesture heights.

### 2.2 Locked P1A CSS Custom Properties
Defined on `:root` (or `.p1a-shell`) alongside P1D tokens:

```css
:root {
  --p1a-safe-top: env(safe-area-inset-top, 0px);
  --p1a-safe-bottom: env(safe-area-inset-bottom, 0px);
  --p1a-gutter: 16px;
  --p1a-topbar-h: 56px;
  --p1a-nav-h: 68px;
  --p1a-mini-h: 60px;
  --p1a-mini-gap: 8px;
}
```

### 2.3 Locked Viewport Frame & Dynamic `<main>` Bottom Clearance
- Root mobile shell MUST be `h-[100dvh] w-full overflow-hidden flex flex-col relative` — never scroll `html` or `body`.
- All horizontal page padding uses `var(--p1a-gutter)` (`16px`).
- Only `<main>` scrolls (`flex-1 min-h-0 overflow-y-auto overflow-x-hidden pd-scrollbar-none`), hiding native WebView scrollbars so they never appear or steal right-side margin on `360px` phones. Its bottom padding dynamically clears floating chrome so the last row is never obscured:
  - **Mini Player inactive:**
    `padding-bottom: calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + 16px);`
  - **Mini Player active:**
    `padding-bottom: calc(var(--p1a-nav-h) + var(--p1a-mini-h) + var(--p1a-mini-gap) + var(--p1a-safe-bottom) + 16px);`

---

## 3. Touch Target Floor & Spacing Ergonomics

- **Hard Minimum Floor:** Every tappable mobile control — buttons, icon buttons, tab destinations, filter pills, toggle rows, album cards, track rows, download rows, and sheet action rows — MUST have a rendered hit area of **`>= 44px`** (`min-h-[44px]`, and `min-w-[44px]` for icon-only buttons).
- **Preferred Row Heights:**
  - Standard track / download / list rows: `48px`–`56px` (`min-h-[48px]`).
  - Bottom sheet action items: `48px` (`min-h-[48px]`).
  - Inline action buttons inside rows: `44×44px` hit box (visual icon `20px`–`22px`).
- **Adjacent Target Separation:** Maintain at least `8px` (`gap-2`) between adjacent tappable controls so thumb taps never misfire.
- **Container-Free Mobile Grids & Rows (P1A Canvas-First Layout):**
  - Album grids, Artist grids, Track rows, Wanted/Mastering rows, and Download rows render **directly on `--pd-surface-0`** without heavy outer `Card` boxes or borders, freeing up horizontal breathing room on `360px` phones.
  - Grid items pair borderless `CoverImage` (`radius="md"` for albums, `radius="pill"` for circular artists) with crisp typography directly beneath.
  - List rows use subtle horizontal hairline dividers (`divide-y divide-[var(--pd-hairline)]`) and calm tonal secondary/icon-only row actions (reserving solid `--pd-accent` strictly for primary CTAs).
  - Reserve `Card` (`radius="xl"`, `surface="surface-1"`) for grouped Settings sections, alert/status banners, and elevated hero surfaces (Highlights cards).

---

## 4. Page-Title Top App Bar (`56px`)

- **Geometry:** Height `var(--p1a-topbar-h)` (`56px`), top inset `padding-top: var(--p1a-safe-top)`, horizontal padding `var(--p1a-gutter)` (`16px`), `shrink-0`.
- **Surface:** Opaque `var(--pd-surface-0)` at rest; adds subtle `1px solid var(--pd-hairline)` bottom border when `<main>` is scrolled (`scrollTop > 4`).
- **Zero Redundant Branding:** **Never** render a `"Crate"` logo icon or `"Crate"` wordmark in the top app bar. App branding lives on the Pairing screen, About sheet, and launcher icon — never wasting header width on primary tabs.
- **Left Slot:**
  - **Root Tabs (`Home`, `Search`, `Library`, `Downloads`):** Active page title in `Cabinet Grotesk` `24px` (`700`, `-0.025em` tracking — `.pd-display-md`).
  - **Pushed Detail Views (Album / Artist):** `44×44px` Back `IconButton` (`arrow_back`) + truncated title in `Cabinet Grotesk` `20px`–`22px` (`700`).
- **Right Slot:**
  - **Warning-Only PC Status Pill:** **Hidden** when the paired PC is healthy and online. Appears **only** when `pcStatus !== 'online'` (e.g., `PC Offline` in `--pd-warn` / `--pd-err` 12% tinted pill with optional queued count) and taps through to connection status / retry.
  - **Single Settings Button:** One `44×44px` `IconButton` (`settings`, `22px` icon, `variant="ghost"`) pushing a real **full-page Settings view** (`< Back` + `"Settings"` top bar inside `MobileShell`, with generous scrolling and clean sections — never a cramped modal sheet). Hidden while already on Settings, and never duplicated inside the bottom bar.

---

## 5. Android 16 / M3E Bottom Navigation Bar

- **Container:** Full-width fixed/docked bottom bar (`height: calc(var(--p1a-nav-h) + var(--p1a-safe-bottom))`, `padding-bottom: var(--p1a-safe-bottom)`), styled with `.p1a-bottom-nav` frosted chrome featuring a **top hairline ONLY** (`border: none; border-top: 1px solid var(--pd-hairline); box-shadow: none`) — zero side/bottom box borders.
- **4 Locked Destinations:**
  1. `Home` (`home`)
  2. `Search` (`search`)
  3. `Library` (`library_music`)
  4. `Downloads` (`download`)
- **M3E Pill Indicator Geometry:**
  - Each tab fills equal width (`flex-1`), `min-h-[56px]`, centered vertically inside the `68px` content band.
  - **Active Icon Pill:** `64×32px` (`w-16 h-8`), `--r-pill` (`9999px`), background `var(--pd-accent-soft)`, smooth scale-x entrance (`220ms var(--pd-ease-spring)`). Inactive state uses `background: transparent` with identical `64×32px` footprint so layout never shifts.
  - **Icon Morph:** `24px` `Material Symbols Rounded` centered inside the `64×32px` pill; smoothly morphs `'FILL' 0, 'wght' 400` -> `'FILL' 1, 'wght' 500` (`180ms`) and transitions color from `var(--pd-ink-2)` to `var(--pd-accent)`.
  - **Label:** `12px` (`Rethink Sans`, `500` inactive / `600` active, Sentence Case) seated `4px` below the `64×32px` pill.
- **Clean Top-Right Badge:**
  - Anchored to the top-right corner of the `64×32px` icon pill (`top: 2px; right: 10px`) — e.g., active download count or offline queued count.
  - Uses `min-w-[18px] h-[18px] px-1`, `--r-pill`, `11px` `Rethink Sans` `600` `tabular-nums`, solid `var(--pd-accent)` with `var(--pd-accent-ink)` (or `var(--pd-warn)` for offline queue / needs-action). Never shifts the icon or collides with the label.

---

## 6. Compact Mobile Mini Player & Toast/Banner Stacking

### 6.1 Compact Mobile Mini Player (`60px`)
- **Position & Frame:** Floating `8px` (`--p1a-mini-gap`) above the bottom navigation bar (`bottom: calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + var(--p1a-mini-gap))`), inset horizontally by `var(--p1a-gutter)` (`16px` left & right).
- **Surface & Shape:** Height `var(--p1a-mini-h)` (`60px`), border radius `--r-lg` (`16px`), `.pd-glass` frosted chrome, `overflow-hidden`.
- **Internal Layout (`padding: 8px`, concentric `8px + 8px = 16px`):**
  - **Cover Art:** `44×44px`, `--r-sm` (`8px`) radius, subtle artwork glow shadow.
  - **Track Meta:** `flex-1 min-w-0` — Track Title (`14px` `Rethink Sans` `600`, `truncate`) + Artist (`12px` `var(--pd-ink-2)`, `truncate`).
  - **Transport Controls (2 max, `44×44px` each):**
    1. **Play / Pause** (`44×44px` hit box, `36×36px` visual accent pill or tonal circle, `22px` `play_arrow` / `pause` with `FILL 1` morph).
    2. **Next Track** (`44×44px` hit box, `22px` `skip_next`, `FILL 1`).
  - **Progress Hairline:** `2px`-tall accent progress bar flush along the bottom edge, clipped cleanly by the `16px` outer radius.
- **Swipe Gestures:**
  - **Swipe Left (`dx < -48px`):** Skip to next track.
  - **Swipe Right (`dx > 48px`):** Skip to previous track.
  - **Swipe Down (`dy > 44px`):** Stop preview & dismiss Mini Player.

### 6.2 Toast & Update Banner Stacking
- Toasts (`ToastHost`) and Update Banners (`UpdateToastBanner`) MUST sit in a shared bottom-anchored stack strictly **above** the Mini Player (never overlapping it or the bottom nav):
  - **Mini Player inactive:** `bottom: calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + 12px)`
  - **Mini Player active:** `bottom: calc(var(--p1a-nav-h) + var(--p1a-mini-h) + var(--p1a-mini-gap) + var(--p1a-safe-bottom) + 12px)`
- Horizontal inset matches `var(--p1a-gutter)` (`16px`).

---

## 7. Opaque Bottom Sheets (`MobileSheet`) & `more_vert` Action Overflow

### 7.1 `MobileSheet` Surface & Geometry
- **Viewport Portal:** `MobileSheet` portals to `document.body` via `createPortal` so ancestor view-transition transforms (`.pd-view-enter`) or `<main overflow-x-hidden>` never clip or trap bottom sheets.
- **Opaque Surface:** `MobileSheet` MUST use **opaque `var(--pd-surface-2)`** — NOT `.pd-glass` translucency — so scrolling lists, playlist imports, and mastering certificates stay razor-sharp at 60fps on Android WebView.
- **Shape:** `border-top-left-radius: 28px; border-top-right-radius: 28px;` with `border-top: 1px solid var(--pd-hairline-strong)` and a dimmed backdrop (`rgba(0, 0, 0, 0.62)` + `backdrop-blur-xs`).
- **Header:** Centered `36×4px` rounded drag handle (`var(--pd-ink-3)` at 40% opacity), title in `Cabinet Grotesk` `18px` (`600`), optional subtitle, and `44×44px` Close `IconButton`.
- **Safe Bottom & Hidden Scrollbars:** Inner scroll container applies `.pd-scrollbar-none`, `overscroll-contain`, and `padding-bottom: calc(var(--p1a-safe-bottom) + 20px)`.
- **Max Height:** `max-h-[88dvh]` so the top scrim always remains visible as a visual dismiss affordance.

### 7.2 Full-Sheet Pull-to-Dismiss
- Touch listeners attach to the **entire sheet** (both header and body), not just the drag handle:
  - Dragging downward on the header always drags the sheet.
  - Dragging downward on the scrollable body drags the sheet whenever `scrollContainer.scrollTop <= 0` and vertical movement is downward (`dy > 0`).
  - Upward overscroll applies `0.2×` rubber-band damping.
  - Release dismisses when `dragY > 110px` OR (`dragY > 36px` AND `velocity > 0.55 px/ms`); otherwise springs back (`220ms var(--pd-ease-decel)`).
  - Backdrop alpha interpolates smoothly with `dragY`.

### 7.3 `more_vert` Action Overflow Pattern
- **Ban Cramped 3–4 Button Rows:** Track rows, download rows, and library rows MUST NOT crowd 3–4 tiny inline buttons onto a `390px` row.
- **Locked Row Action Budget:**
  - Maximum **1 primary inline action** (`44×44px`, e.g., Play Preview, Grab, or Retry) **+ 1 `more_vert` overflow button** (`44×44px`).
  - Tapping `more_vert` opens a `MobileSheet` action menu displaying the item's artwork/title header and full-width `48px`-tall action rows (`Material Symbols Rounded` `22px` icon + Sentence Case label, destructive actions in `var(--pd-err)` separated by a subtle hairline).

---

## 8. P1A Screen Parity (`v2.1.0`)

1. **Home (`MobileDeskTab` -> Home):**
   - Full P1D parity with exact `16px` left alignment across `Home`, Highlights, Recommended For You, and Finish These Records (`-mx-4 px-4 scroll-pl-4 scroll-pr-4 pd-scrollbar-none` on horizontal rails).
   - **Crate Highlights** snap rail (`--r-lg: 16px` borderless hero cards with `16px` padding and ambient gradient extracted from each card's own displayed album cover): large cover artwork (`160×160px`, concentric `8px`–`10px` radius) intentionally bled/cropped off the bottom-right corner behind a smooth directional gradient scrim so text never collides with art.
   - **Recommended For You** & **New Drops** peeking horizontal rails: borderless `144px`-wide album cards so a 3rd card clearly peeks from the right edge on `360px` phones, paired with a compact floating icon-only grab action (`36px`–`40px` visual pill inside a `44×44px` tap zone).
   - **Recently Added** borderless 2-column album grid & **Finish These Records** hairline-divided rows.
   - Zero legacy "Desk" naming or dense monospace telemetry headers.
2. **Unified Artist Detail (`v2.0.3` Parity):**
   - Matches desktop `v2.0.3` unified artist discographies: merges local + catalog releases under `Albums`, `Singles & EPs`, and `Appears On` tabs, with Follow/Unfollow (`favorite` `FILL` morph), tappable cover `ArtworkLightbox`, and 1-tap `Grab Missing` / `Complete`.
3. **3-Layer Progressive Disclosure & `studioTelemetry`:**
   - `studioTelemetry` from `useUiPrefsStore` is wired cleanly across all mobile tabs and detail views.
   - **Layer 1 (Default):** Calm — only actionable states (`Upgrade`, `Suspect`, `Missing`) speak.
   - **Layer 2 (1-Tap Inspect):** Tapping a status badge or choosing `Mastering Details` from `more_vert` opens `MobileCertSheet`.
   - **Layer 3 (`studioTelemetry: true`):** Reveals inline `tabular-nums` audio specs (`24/96`, `16/44.1`, `320k`) and live peer transfer speeds in `Downloads`.
4. **Sane Haptics Policy (Zero Regression):**
   - Trigger light/medium haptics **ONLY** on:
     1. Download queued confirmation
     2. Pull-to-refresh threshold reached
     3. Destructive action confirmation
   - **ZERO vibration** on tab switches, list/card taps, back navigation, or opening/closing sheets.

---

## 9. Verification & Sandbox Reference

- The live dev sandbox (`src/dev/DesignSystemSandbox.tsx`) includes a **`Desktop | Phone (390×844)`** switcher rendering an interactive `390×844` S23 FE preview of every locked P1A primitive (`56px` page-title top bar, `16px` gutters, concentric `Card` grid, `44px+` rows with `1` primary action + `more_vert`, `60px` `.pd-glass` Mini Player, Android 16 `64×32px` pill-indicator bottom nav, and opaque `28px`-top `MobileSheet`).
- Every P1A change must pass `pnpm typecheck` and `pnpm build` before release.
