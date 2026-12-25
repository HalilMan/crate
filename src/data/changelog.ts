export interface ChangelogSection {
  category: 'New' | 'Design' | 'Speed & Engine' | 'Fixes';
  items: string[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  headline: string;
  summary: string;
  sections: ChangelogSection[];
}

export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '2.1.1',
    date: 'December 2026',
    headline: 'Android Splash, Top-Bar & Adaptive Icon Safe-Zone Fix',
    summary:
      'Removes the native Android launch-theme artifact on Android 12–16 devices, prevents splash image stretching, and updates all 4 adaptive launcher icon sets with the newly padded 500×500px safe-zone vinyl exports.',
    sections: [
      {
        category: 'Fixes',
        items: [
          'Removed android:background="@drawable/splash" from AppTheme.NoActionBarLaunch and enforced windowActionBar=false / windowNoTitle=true across all Android themes (plus values-v31/styles.xml) so the native ActionBar and stretched splash strip never appear above Home',
          'Installed AndroidX SplashScreen before super.onCreate() in MainActivity and configured Capacitor SplashScreen with CENTER_INSIDE scaling and matching #0e0d0c background',
          'Regenerated all 4 ic_launcher_icon{1..4} adaptive, monochrome, legacy, and dark splash screen sets (including land-xxhdpi and land-xxxhdpi) from the 500×500px safe-zone exports',
        ],
      },
    ],
  },
  {
    version: '2.1.0',
    date: 'December 2026',
    headline: 'Platter 1 Adaptive (P1A) Mobile Overhaul, Adaptive Icons & Cover-Extracted Gradients',
    summary:
      'Delivers the complete Platter 1 Adaptive (P1A) Android companion redesign with Edge-to-Edge polish, live adaptive/monochrome launcher icon switching, cover-extracted dynamic gradients on Home Highlights, and major catalog reliability fixes.',
    sections: [
      {
        category: 'Design',
        items: [
          'Platter 1 Adaptive (P1A) complete Android companion overhaul: Android 15/16 Edge-to-Edge, native 4-tab bottom bar with 56×32 active pill, container-free Album/Artist/Search views, full-page Settings, and transparent detail headers',
          'MarqueeText smooth overflow scroll, elastic horizontal rails, sleek 32px filter pills with tune trigger, custom 5-bar/5-dot playing equalizer, and full-screen Now Playing sheet',
          'Cover-extracted dynamic gradients on Home Highlights cards (Desktop & Mobile, borderless, 16px radius) with rotating Home Highlights & Recommendations',
        ],
      },
      {
        category: 'New',
        items: [
          'Option B Android Adaptive & One UI monochrome launcher icons (icon-1 to icon-4) with live launcher icon switching via activity-alias',
          'Long-press track & download action menus across Android views',
        ],
      },
      {
        category: 'Fixes',
        items: [
          'Fixed catalog metadata concurrency, timeouts, and cache locking (69/69 backend tests passing)',
          'Fixed New Releases Radar caching and added 1:1 square missing-cover fallback',
        ],
      },
    ],
  },
  {
    version: '2.0.3',
    date: 'December 2026',
    headline: 'Unified Artist Discographies, Artwork Lightbox & Persistent Catalog Cache',
    summary:
      'Brings full catalog discographies into local Artist Detail pages, adds a full-res portaled Artwork & Avatar Lightbox on desktop and mobile, and introduces persistent SQLite + React Query caching for instant repeat visits.',
    sections: [
      {
        category: 'New',
        items: [
          'Unified Artist Detail pages: opening an artist from Library now automatically resolves and merges their full catalog discography (including Not in Library)',
          'Full-res portaled Artwork & Avatar Lightbox across desktop and mobile (click any hero album cover or artist photo to view full size)',
        ],
      },
      {
        category: 'Speed & Engine',
        items: [
          'Persistent SQLite catalog caching + React Query caching for instant repeat visits on unowned albums and artists (64/64 backend tests passing)',
        ],
      },
    ],
  },
  {
    version: '2.0.2',
    date: 'December 2026',
    headline: 'Narrow-Width Polish, Readable Artist Follow & Calmer Downloads',
    summary:
      'Refines narrow-window toolbars across Library, Wanted, Mastering, and Settings, improves Artist Following readability, and replaces noisy transfer errors with calm, plain-English messages.',
    sections: [
      {
        category: 'Design',
        items: [
          'Narrow-width polish across Library (1:1 Rescan icon), Wanted (single clean action row and Collapse icon), Mastering (aligned KPI baseline with formatted counts), and Settings (faded scrollable narrow tab bar with chevrons)',
          'Moved the Artist Following indicator next to the artist name for better readability on bright artwork',
        ],
      },
      {
        category: 'Fixes',
        items: [
          'Calm, plain-English error and suspect messages in Downloads (amber for suspect, muted summary with collapsible raw Details, compact 2-row toolbar, and unified Approve wording)',
        ],
      },
    ],
  },
  {
    version: '2.0.1',
    date: 'December 2026',
    headline: 'Windows Icon Variants Fix & Tooltip Timing Polish',
    summary:
      'Fixes corrupted Windows shortcut .ico variants for clean live App Icon switching and adds Notion/Radix-style warm-up and skip-delay cooldown timing to frosted tooltips.',
    sections: [
      {
        category: 'Fixes',
        items: [
          'Fixed corrupted Windows shortcut .ico variants so live App Icon switching updates Taskbar, Start Menu, Desktop, Window, and Tray cleanly',
        ],
      },
      {
        category: 'Design',
        items: [
          'Added warm-up (500ms) and instant back-to-back cooldown (400ms) timing to frosted tooltips',
        ],
      },
    ],
  },
  {
    version: '2.0.0',
    date: 'December 2026',
    headline: 'Platter Dynamic 1 — Complete Crate 2.0 Redesign',
    summary:
      'A ground-up visual and architectural overhaul on Desktop and Android: expressive typography, adaptive Dynamic Color, real Home recommendations, unified detail views, frosted chrome, and brand-new vinyl app icons.',
    sections: [
      {
        category: 'Design',
        items: [
          'Platter Dynamic 1 (PD1) design system: Cabinet Grotesk display headings + Rethink Sans UI with tabular-nums, Material Symbols Rounded variable fill morphing, calibrated Obsidian Dark & Paper Light themes, Dynamic Color (Accent Only / Full Tint) + 6 curated Accent Swatches, frosted .pd-glass chrome, smooth PD1 motion curves, and Reduce Motion toggle',
          'Unbreakable Desktop Shell: full-height drag-resizable collapsible Sidebar (Ctrl+B & Expand on Hover), locked 48px draggable top strip, and strict Capacitor.isNativePlatform() platform split',
          'Brand-new icon-1 to icon-4 vinyl app icons with live Windows taskbar, Start Menu, tray, and window switching, plus Linux system tray fix',
        ],
      },
      {
        category: 'New',
        items: [
          'Renewed Home screen: Highlights cards adapting cleanly to Dark & Light modes, real Recommended For You rail powered by catalog discovery, Finish These Records with Incomplete | Discographies switcher, and frosted edge-fade horizontal rails',
          'Unified Artist Detail tabs (zero duplicates), Grid/List views, 3-layer Mastering Progressive Disclosure (Shift+I Studio Telemetry), dedicated Downloads page, wider Spotify-style floating Mini Player with wheel-scrollable volume, and global frosted tooltips & context menus',
          'First-Run Wizard native Browse button and Soulseek Pro Filters in Search',
        ],
      },
      {
        category: 'Speed & Engine',
        items: [
          'Parallelized catalog search, artist metadata, and Home recommendations with tight per-request timeouts and stale-while-cached queries',
          'Android Mobile full PD1 parity: fixed root scrolling, compact mobile Mini Player, 4-tab frosted bottom bar, sane haptics policy, and Dynamic Color & Studio Telemetry toggles',
        ],
      },
    ],
  },
  {
    version: '1.4.1',
    date: 'December 2026',
    headline: 'Live Windows Taskbar & Start Menu Icon Switching',
    summary:
      'Changing the app icon in Settings now updates Windows taskbar, Start Menu, and Desktop shortcuts live with multi-resolution .ico assets.',
    sections: [
      {
        category: 'New',
        items: [
          'Live Windows taskbar button, pinned taskbar, Start Menu, and Desktop shortcut icon updates when switching variants in Settings',
          'Bundled multi-size Windows .ico variants (16–256px) synced to a persistent per-user folder with immediate Explorer refresh',
        ],
      },
    ],
  },
  {
    version: '1.4.0',
    date: 'December 2026',
    headline: 'Crate v2 Studio Chassis, Unified Titlebar & 4-Icon Picker',
    summary:
      'Complete Flush Studio Chassis redesign with 3 calibrated themes, unified frameless titlebar, Phosphor Icons, live desktop icon picker, and 10 backend reliability fixes.',
    sections: [
      {
        category: 'Design',
        items: [
          'Crate v2 Flush Studio Chassis redesign — 3 calibrated themes, Instrument Sans + IBM Plex Mono typography, uniform geometry, global user-select: none, docked Mini Player with volume slider, and docked Tape Deck',
          'Single unified 44px draggable frameless titlebar (toggleable in Settings)',
          'Switched icon pack to Phosphor Icons, removed raw <select> elements, added custom right-click context menu, and calmed visual hierarchy',
        ],
      },
      {
        category: 'New',
        items: [
          'New default app icon (Icon1.png) with in-app 4-icon picker and live window/tray icon swap',
          'Standardized artist-only Follow action with Heart icon',
        ],
      },
      {
        category: 'Fixes',
        items: [
          'Fixed disappearing cover cache race, Mouse Back/Forward history with sub-tab and scroll restoration, Album/Artist detail cover alignment, and compilation grouping (JACKBOYS 2 etc.)',
          '10 backend reliability, forensics, data-safety, and auth fixes (58/58 tests passing)',
        ],
      },
    ],
  },
  {
    version: '1.3.0',
    date: 'December 2026',
    headline: 'Theme Engine, Typography Relief & Pro Settings',
    summary:
      'Independent surface & accent customization on PC and Android, cleaner Instrument Sans typography, onboarding walkthrough, non-intrusive updates, and full transfer & naming controls.',
    sections: [
      {
        category: 'Design',
        items: [
          '4 Surface Themes — Warm Charcoal, Pure OLED Black, Slate Graphite, and Studio Paper Light with WCAG AA contrast across desktop and mobile',
          '6 Accent Swatches + custom hex picker with automatic button text contrast',
          'Typography relief — bundled IBM Plex Mono (Soft Tech), Clean Sans, or Classic Mono reserved strictly for specs, codecs, speeds, counts, and paths',
          'UI Density modes (Comfortable / Compact) and toggleable sleeve-art Ambient Cover Glow',
        ],
      },
      {
        category: 'New',
        items: [
          'Left-Rail Pro Settings with 6 organized sections, native folder picker, filename template presets, concurrent transfer limits, minimum peer speed filter, and Blocked/Cooled-Down Peers unblocking',
          'Interactive 4-step Quick Tour and What’s New changelog sheet',
          'Non-intrusive post-launch update toast with View & Install, Later, and Skip This Version',
          'Minimize-to-tray close behavior and optional desktop notifications on verified import',
        ],
      },
    ],
  },
  {
    version: '1.2.0',
    date: 'December 2026',
    headline: 'Parallel Engine, New Releases Radar & Android Native UX',
    summary:
      'Multi-worker downloads, cached 320px sleeve thumbnails, editorial Desk hub, New Drops radar, and tactile Android gestures.',
    sections: [
      {
        category: 'Speed & Engine',
        items: [
          'Up to 3 concurrent transfers with atomic job claiming and instant incremental single-file library indexing',
          'Cached 320px JPEG cover thumbnails in app data cache for faster scrolling on desktop and phone',
        ],
      },
      {
        category: 'New',
        items: [
          'New Releases Radar checking Followed artists for drops within the last 60 days (desktop Desk + Android local notifications)',
          'Quick Attention strip, live throughput sparkline, Reveal in Explorer, and 1-click Fix Cover Art',
          'Android swipe-to-retry/remove Deck rows, drag-to-dismiss sheets, and cached offline Shelf browsing',
        ],
      },
    ],
  },
  {
    version: '1.1.0',
    date: 'December 2026',
    headline: 'Smart 19.8 kHz Policy, LRCLIB Lyrics & Playlist Import',
    summary:
      'Calibrated spectral forensics, 1-click suspect approval, automatic synced lyrics, Spotify/Apple playlist diffing, and interactive spectrograms.',
    sections: [
      {
        category: 'Fixes',
        items: [
          'Fixed dark bass-heavy FLAC false positives (-54 dBFS) by requiring a true dead digital floor (<= -72 dBFS) for 128k MP3 rejection',
          'Smart 19.8 kHz Master Policy auto-imports genuine 16/44.1 FLAC masters with MD5 or multi-peer agreement',
          'Transliterated non-decomposing Latin characters (Ø, Ł, Đ, Æ, Œ, ß) and live missing-cache pruning on import',
        ],
      },
      {
        category: 'New',
        items: [
          'Auto-fetch synced/plain .lrc lyrics via LRCLIB without touching existing Noctis .elrc/.lrc files',
          'Lossy Upgrade Hunt in Shelf Lab and public Spotify/Apple Music playlist importer in Dig',
          'Album-level Tape Deck grouping and interactive hover crosshair + cutoff zoom in Mastering Certificate',
        ],
      },
    ],
  },
  {
    version: '1.0.1',
    date: 'December 2026',
    headline: 'Desktop 1.0 + Android Companion & FFT Timeout Guards',
    summary:
      'Initial Crate 1.0 NSIS installer, Caddy remote auth with QR pairing, offline Android queue, and Symphonia decoding resilience.',
    sections: [
      {
        category: 'New',
        items: [
          'Windows 11 NSIS installer with single-instance wake-up, System Tray mode, and GitHub Releases in-app updater',
          'Signed Android companion APK with QR pairing via Caddy HTTPS, haptics, local notifications, and offline PC queue',
          '20s hard DSP timeout, Symphonia ALAC/AIFF/Vorbis decoders, and orphaned job recovery on startup',
        ],
      },
    ],
  },
];
