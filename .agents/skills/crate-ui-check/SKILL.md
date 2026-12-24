---
name: crate-ui-check
description: Enforces Crate 2.0 Platter Dynamic 1 (PD1) design system rules whenever adding or editing React components in src/ or src/mobile/.
---

# Crate 2.0 UI Consistency Rules — Platter Dynamic 1 (PD1)

Authoritative spec: **`DESIGN_SYSTEM.md`** (read before any major UI work).

- **Typography (`2 voices, zero monospace in UI`):**
  - Display headings: `Cabinet Grotesk`; UI chrome, buttons, inputs, rows, and numeric specs: `Rethink Sans` with `font-variant-numeric: tabular-nums`.
  - **Ban monospace** from standard UI badges, counts, durations, and telemetry (reserve system monospace strictly for raw copyable filesystem paths and expandable diagnostic logs).
  - Always use Sentence Case or Title Case on buttons and tabs — never `ALL CAPS` buttons.
- **Single Icon Library (`Material Symbols Rounded`):**
  - Use **Material Symbols Rounded** variable font exclusively (`FILL 0 -> 1` morphing on active nav/Play/Pause/Heart).
  - Zero `lucide-react`, `@phosphor-icons/react`, or legacy v1 `CrateIcons.tsx` SVGs (keep only official vinyl app icon assets `Icon1`-`Icon4`). Never duplicate icons for the same feature.
  - Sizes: `18px` (`sm`), `20px` (`md` & sidebar), `22px–24px` (`lg` & mobile bottom nav).
- **Locked Primitives (`src/ui/`):**
  - Compose pages exclusively from `src/ui/` (`Button`, `IconButton`, `Select`, `Segmented`, `Toggle`, `ToggleRow`, `Input`, `SearchInput`, `Card`, `HighlightCard`, `Badge`, `ContextMenu`, `Modal`, `Sheet`, `CoverImage`, `EmptyState`, `Skeleton`).
  - Zero raw `<select>` elements and zero native `<input type="checkbox">` leaks anywhere in `src/` or `src/mobile/`.
- **Shape, Control Heights & Alignment:**
  - Radii (Soft & Sculpted): `--r-sm` (`8px`), `--r-md` (`12px`), `--r-lg` (`16px`), `--r-xl` (`20px`), `--r-pill` (`9999px`), enforcing concentric nesting (`outer = inner + padding`).
  - Control heights: `sm` (`32px`), `md` (`38px`), `lg` (`44px`). Every sibling control on the same horizontal toolbar or row must share the exact same height token, vertical center alignment, and uniform `gap-2` (`8px`) or `gap-3` (`12px`).
  - Reserve solid `--pd-accent` fill strictly for **one** primary CTA per view/section; keep repeated row actions secondary/ghost.
- **Surfaces, Dynamic Color & Restrained Frosted Glass:**
  - Main scrolling content stays 100% opaque tonal surfaces (`--pd-surface-0`..`3`). Apply `.pd-glass` strictly to floating chrome (Floating Mini Player capsule, Context Menus, Dropdown Popovers, Modals/Sheets, Mobile Bottom Bar).
  - Never override protected semantic tokens (`--pd-ok`, `--pd-warn`, `--pd-err`, `--pd-hires`) with accent/Dynamic Color.
- **Unbreakable Shell & Platform Split:**
  - Root frame must be `h-screen w-screen overflow-hidden flex` — never scroll `html`/`body` (scrollbar must never slide behind the `48px` top strip).
  - Switch between Desktop and Mobile strictly via `Capacitor.isNativePlatform()` — never via viewport width or CSS media queries.
  - Suppress native browser context menus outside editable inputs/selectable text; honor global `user-select: none` on UI chrome (`.selectable` only for copyable text/paths/errors) and `Reduce Motion`.
- **Android Mobile (`src/mobile/`):**
  - Match PD1 tokens, 4-tab `.pd-glass` bottom bar (`Home`, `Search`, `Library`, `Downloads`), and `Icon1` branding.
  - **Sane Haptics Policy:** Trigger light/medium haptics ONLY on queued download confirm, pull-to-refresh threshold, and destructive confirm — zero vibration on regular taps/navigation.
- **Verify:** Run `pnpm typecheck` and `pnpm build` after UI edits.
