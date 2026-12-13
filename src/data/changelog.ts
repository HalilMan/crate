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
    version: '1.3.0',
    date: 'December 2026',
    headline: 'Theme Engine, Typography Relief & Pro Settings',
    summary:
      'Independent surface & accent customization on PC and Android, cleaner Instrument Sans typography, onboarding walkthrough, non-intrusive updates, and full transfer & naming controls.',
    sections: [
      {
        category: 'Design',
        items: [
          '4 Surface Themes — Warm Charcoal, Pure OLED Black, Slate Graphite, and Studio Paper Light with WCAG AA contrast across PC and S23 FE',
          '6 Accent Swatches + custom hex picker with automatic button text contrast',
          'Typography relief — bundled IBM Plex Mono (Soft Tech), Clean Sans, or Classic Mono reserved strictly for specs, codecs, speeds, counts, and paths',
          'UI Density modes (Comfortable / Compact) and toggleable sleeve-art Ambient Cover Glow',
        ],
      },
      {
        category: 'New',
        items: [
          'Left-Rail Pro Settings with 6 organized sections, native Windows folder picker, filename template presets, concurrent transfer limits, minimum peer speed filter, and Blocked/Cooled-Down Peers unblocking',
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
    headline: 'Parallel Engine, New Releases Radar & S23 FE Native UX',
    summary:
      'Multi-worker downloads, cached 320px sleeve thumbnails, editorial Desk hub, New Drops radar, and tactile Android gestures.',
    sections: [
      {
        category: 'Speed & Engine',
        items: [
          'Up to 3 concurrent transfers with atomic job claiming and instant incremental single-file library indexing',
          'Cached 320px JPEG cover thumbnails under %APPDATA% thumb_cache for faster scrolling on desktop and phone',
        ],
      },
      {
        category: 'New',
        items: [
          'New Releases Radar checking Followed artists for drops within the last 60 days (desktop Desk + S23 FE local notifications)',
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
