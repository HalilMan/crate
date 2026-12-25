import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/pd1.css';
import './sandboxFonts.css';
import { Card } from '../ui/Card';
import {
  buildPd1DynamicPalette,
  type PdDynamicColorMode,
  type PdThemeMode,
} from '../styles/pd1DynamicColor';

/* --------------------------------------------------------------------------
   Types & Sample Data
   -------------------------------------------------------------------------- */

type PreviewViewportMode = 'desktop' | 'phone';
type PhoneTabId = 'home' | 'search' | 'library' | 'downloads';
type UiFontKey = 'rethink' | 'clash' | 'aspekta';
type ControlSize = 'sm' | 'md' | 'lg';

interface SampleAlbum {
  id: string;
  title: string;
  artist: string;
  year: number;
  seedHex: string;
  gradient: string;
  vinylAccent: string;
  tag: string;
}

const SAMPLE_ALBUMS: SampleAlbum[] = [
  {
    id: 'cobalt',
    title: 'Midnight Telemetry',
    artist: 'Kiasmos & Rival Consoles',
    year: 2026,
    seedHex: '#3B82F6',
    gradient: 'linear-gradient(135deg, #0F172A 0%, #1D4ED8 52%, #38BDF8 100%)',
    vinylAccent: '#60A5FA',
    tag: 'Cobalt',
  },
  {
    id: 'amber',
    title: 'Solaris Dub Plates',
    artist: 'Nala Sinephro',
    year: 2025,
    seedHex: '#F59E0B',
    gradient: 'linear-gradient(135deg, #271506 0%, #B45309 50%, #FBBF24 100%)',
    vinylAccent: '#F59E0B',
    tag: 'Solar',
  },
  {
    id: 'orchid',
    title: 'Velvet Horizon',
    artist: 'Floating Points',
    year: 2026,
    seedHex: '#C026D3',
    gradient: 'linear-gradient(135deg, #1E0B2E 0%, #86198F 52%, #E879F9 100%)',
    vinylAccent: '#E879F9',
    tag: 'Orchid',
  },
];

const UI_FONTS: Record<UiFontKey, { label: string; stack: string; note: string }> = {
  rethink: {
    label: 'Rethink Sans',
    stack: '"Rethink Sans Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    note: 'Locked PD1 Default · Friendly humanist clarity',
  },
  clash: {
    label: 'Clash Grotesk',
    stack: '"Clash Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    note: 'Tier 1 Preset · Geometric warmth',
  },
  aspekta: {
    label: 'Aspekta',
    stack: '"Aspekta", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    note: 'Tier 1 Preset · Crisp neo-grotesque',
  },
};

interface SampleTrack {
  num: number;
  title: string;
  artist: string;
  duration: string;
  codec: 'FLAC' | 'MP3';
  bitSpec: string;
  bitrate: string;
  isHiRes?: boolean;
  status: 'verified' | 'upgrade' | 'suspect';
  path: string;
}

const SAMPLE_TRACKS: SampleTrack[] = [
  {
    num: 1,
    title: 'Opening Platter (Intro)',
    artist: 'Floating Points',
    duration: '03:42',
    codec: 'FLAC',
    bitSpec: '24/96',
    bitrate: '2,814 kbps',
    isHiRes: true,
    status: 'verified',
    path: 'D:\\Music\\Floating Points\\Velvet Horizon\\01 Opening Platter.flac',
  },
  {
    num: 2,
    title: 'Midnight Telemetry',
    artist: 'Floating Points',
    duration: '06:18',
    codec: 'FLAC',
    bitSpec: '24/96',
    bitrate: '2,940 kbps',
    isHiRes: true,
    status: 'verified',
    path: 'D:\\Music\\Floating Points\\Velvet Horizon\\02 Midnight Telemetry.flac',
  },
  {
    num: 3,
    title: 'Soft Glass Resonance',
    artist: 'Floating Points & Caribou',
    duration: '04:55',
    codec: 'MP3',
    bitSpec: '320k',
    bitrate: '320 kbps',
    status: 'upgrade',
    path: 'D:\\Music\\Floating Points\\Velvet Horizon\\03 Soft Glass Resonance.mp3',
  },
  {
    num: 4,
    title: 'Nocturne in Obsidian',
    artist: 'Floating Points',
    duration: '05:09',
    codec: 'FLAC',
    bitSpec: '16/44.1',
    bitrate: '912 kbps',
    status: 'suspect',
    path: 'D:\\Music\\Floating Points\\Velvet Horizon\\04 Nocturne in Obsidian.flac',
  },
  {
    num: 5,
    title: 'Warm Tape Outro',
    artist: 'Floating Points',
    duration: '02:51',
    codec: 'FLAC',
    bitSpec: '16/44.1',
    bitrate: '874 kbps',
    status: 'verified',
    path: 'D:\\Music\\Floating Points\\Velvet Horizon\\05 Warm Tape Outro.flac',
  },
];

const DEMO_ICONS: { name: string; label: string }[] = [
  { name: 'home', label: 'Home' },
  { name: 'search', label: 'Search' },
  { name: 'library_music', label: 'Library' },
  { name: 'favorite', label: 'Follow' },
  { name: 'play_arrow', label: 'Play' },
  { name: 'pause', label: 'Pause' },
  { name: 'download', label: 'Downloads' },
  { name: 'graphic_eq', label: 'Mastering' },
  { name: 'album', label: 'Album' },
  { name: 'auto_awesome', label: 'Highlights' },
  { name: 'verified', label: 'Verified' },
  { name: 'settings', label: 'Settings' },
];

const HIGHLIGHT_CARDS = [
  {
    id: 'new-drop',
    eyebrow: 'New Drop',
    title: 'Midnight Telemetry',
    subtitle: 'Kiasmos · Released today · 11 tracks',
    cta: 'Grab Album',
    ctaIcon: 'download',
    gradient: 'linear-gradient(155deg, #1E3A8A 0%, #1D4ED8 42%, #09090B 100%)',
    accentDot: '#60A5FA',
    covers: [
      'linear-gradient(135deg, #0EA5E9 0%, #1D4ED8 55%, #0F172A 100%)',
      'linear-gradient(135deg, #38BDF8 0%, #312E81 100%)',
    ],
  },
  {
    id: 'almost-complete',
    eyebrow: 'Almost Complete',
    title: 'Velvet Horizon',
    subtitle: 'Floating Points · 3 tracks left',
    cta: 'Complete (3)',
    ctaIcon: 'playlist_add_check',
    gradient: 'linear-gradient(155deg, #701A75 0%, #A21CAF 42%, #09090B 100%)',
    accentDot: '#E879F9',
    covers: [
      'linear-gradient(135deg, #F0ABFC 0%, #A21CAF 52%, #2E1065 100%)',
      'linear-gradient(135deg, #C084FC 0%, #581C87 100%)',
    ],
  },
  {
    id: 'lossless-upgrade',
    eyebrow: 'Lossless Upgrade',
    title: 'Analog Dreams',
    subtitle: 'MP3 320k -> FLAC 24/96 available',
    cta: 'Upgrade',
    ctaIcon: 'upgrade',
    gradient: 'linear-gradient(155deg, #78350F 0%, #D97706 42%, #09090B 100%)',
    accentDot: '#FBBF24',
    covers: [
      'linear-gradient(135deg, #FDE68A 0%, #D97706 52%, #451A03 100%)',
      'linear-gradient(135deg, #FB923C 0%, #7C2D12 100%)',
    ],
  },
  {
    id: 'vault-pick',
    eyebrow: 'Vault Pick',
    title: 'Nocturne Sessions',
    subtitle: 'Nala Sinephro · Verified Master',
    cta: 'Play Preview',
    ctaIcon: 'play_arrow',
    gradient: 'linear-gradient(155deg, #064E3B 0%, #059669 42%, #09090B 100%)',
    accentDot: '#34D399',
    covers: [
      'linear-gradient(135deg, #6EE7B7 0%, #047857 52%, #022C22 100%)',
      'linear-gradient(135deg, #2DD4BF 0%, #115E59 100%)',
    ],
  },
];

/* --------------------------------------------------------------------------
   PD1 First Locked Primitives Preview (Scoped to Sandbox for Phase 0)
   -------------------------------------------------------------------------- */

function PdIcon({
  name,
  size = 20,
  filled = false,
  className = '',
}: {
  name: string;
  size?: number;
  filled?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-filled={filled ? 'true' : 'false'}
      className={`pd-icon ${className}`}
      style={{ fontSize: `${size}px`, width: `${size}px`, height: `${size}px` }}
    >
      {name}
    </span>
  );
}

const SIZE_SPECS: Record<
  ControlSize,
  { height: string; px: string; fontSize: string; icon: number; radius: string }
> = {
  sm: { height: 'var(--pd-h-sm)', px: '12px', fontSize: '12px', icon: 18, radius: 'var(--r-sm)' },
  md: { height: 'var(--pd-h-md)', px: '16px', fontSize: '13px', icon: 20, radius: 'var(--r-md)' },
  lg: { height: 'var(--pd-h-lg)', px: '20px', fontSize: '14px', icon: 22, radius: 'var(--r-md)' },
};

function PdButton({
  variant = 'secondary',
  size = 'md',
  icon,
  iconFilled = false,
  children,
  onClick,
  className = '',
}: {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: ControlSize;
  icon?: string;
  iconFilled?: boolean;
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const spec = SIZE_SPECS[size];
  const baseStyle: React.CSSProperties = {
    height: spec.height,
    paddingLeft: spec.px,
    paddingRight: spec.px,
    fontSize: spec.fontSize,
    borderRadius: variant === 'primary' ? 'var(--r-pill)' : spec.radius,
  };

  if (variant === 'primary') {
    baseStyle.backgroundColor = 'var(--pd-accent)';
    baseStyle.color = 'var(--pd-accent-ink)';
  } else if (variant === 'secondary') {
    baseStyle.backgroundColor = 'var(--pd-surface-3)';
    baseStyle.color = 'var(--pd-ink-1)';
  } else if (variant === 'ghost') {
    baseStyle.backgroundColor = 'transparent';
    baseStyle.color = 'var(--pd-ink-2)';
  } else if (variant === 'danger') {
    baseStyle.backgroundColor = 'color-mix(in srgb, var(--pd-err) 14%, transparent)';
    baseStyle.color = 'var(--pd-err)';
  }

  return (
    <button
      type="button"
      onClick={onClick}
      style={baseStyle}
      className={`pd-press inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap cursor-pointer border border-transparent hover:brightness-110 ${className}`}
    >
      {icon && <PdIcon name={icon} size={spec.icon} filled={iconFilled} />}
      <span>{children}</span>
    </button>
  );
}

function PdIconButton({
  icon,
  label,
  size = 'md',
  pill = false,
  active = false,
  onClick,
}: {
  icon: string;
  label: string;
  size?: ControlSize;
  pill?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const spec = SIZE_SPECS[size];
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{
        height: spec.height,
        width: spec.height,
        borderRadius: pill ? 'var(--r-pill)' : spec.radius,
        backgroundColor: active ? 'var(--pd-accent-soft)' : 'var(--pd-surface-3)',
        color: active ? 'var(--pd-accent)' : 'var(--pd-ink-1)',
      }}
      className="pd-press pd-icon-hover-fill inline-flex items-center justify-center shrink-0 cursor-pointer hover:brightness-110"
    >
      <PdIcon name={icon} size={spec.icon} filled={active} />
    </button>
  );
}

function PdInput({
  size = 'md',
  placeholder,
  value,
  onChange,
  icon = 'search',
}: {
  size?: ControlSize;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  icon?: string;
}) {
  const spec = SIZE_SPECS[size];
  return (
    <label
      style={{
        height: spec.height,
        borderRadius: spec.radius,
        backgroundColor: 'var(--pd-surface-2)',
        border: '1px solid var(--pd-hairline-strong)',
        paddingLeft: '10px',
        paddingRight: '12px',
      }}
      className="pd-input-shell inline-flex items-center gap-2 min-w-[168px] cursor-text"
    >
      <PdIcon name={icon} size={spec.icon - 2} className="text-[var(--pd-ink-3)]" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ fontSize: spec.fontSize, color: 'var(--pd-ink-1)' }}
        className="pd-input-field w-full bg-transparent outline-none placeholder:text-[var(--pd-ink-3)]"
      />
    </label>
  );
}

function PdSelect({
  size = 'md',
  value,
  options,
  onChange,
}: {
  size?: ControlSize;
  value: string;
  options: { value: string; label: string; icon?: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const spec = SIZE_SPECS[size];
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{
          height: spec.height,
          paddingLeft: '12px',
          paddingRight: '10px',
          fontSize: spec.fontSize,
          borderRadius: spec.radius,
          backgroundColor: 'var(--pd-surface-2)',
          border: '1px solid var(--pd-hairline-strong)',
          color: 'var(--pd-ink-1)',
        }}
        className="pd-press inline-flex items-center gap-2 min-w-[144px] justify-between font-medium cursor-pointer"
      >
        <span className="truncate">{current.label}</span>
        <PdIcon
          name="expand_more"
          size={spec.icon - 2}
          className={`text-[var(--pd-ink-2)] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          style={{ borderRadius: 'var(--r-lg)', padding: '8px' }}
          className="pd-glass pd-pop-in absolute left-0 top-[calc(100%+6px)] z-40 min-w-[180px] flex flex-col gap-0.5"
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                role="option"
                aria-selected={selected}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={{
                  borderRadius: 'var(--r-sm)',
                  backgroundColor: selected ? 'var(--pd-accent-soft)' : undefined,
                  color: selected ? 'var(--pd-accent)' : 'var(--pd-ink-1)',
                }}
                className={`${selected ? '' : 'pd-glass-row'} flex items-center justify-between gap-2 px-2.5 h-8 text-[13px] font-medium cursor-pointer transition-colors text-left`}
              >
                <span className="inline-flex items-center gap-2">
                  {opt.icon && <PdIcon name={opt.icon} size={17} filled={selected} />}
                  <span>{opt.label}</span>
                </span>
                {selected && <PdIcon name="check" size={16} filled />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PdSegmented<T extends string>({
  size = 'md',
  value,
  options,
  onChange,
}: {
  size?: ControlSize;
  value: T;
  options: { value: T; label: string; icon?: string }[];
  onChange: (v: T) => void;
}) {
  const spec = SIZE_SPECS[size];
  return (
    <div
      role="tablist"
      style={{
        height: spec.height,
        borderRadius: 'var(--r-pill)',
        backgroundColor: 'var(--pd-surface-2)',
        border: '1px solid var(--pd-hairline)',
        padding: '4px',
      }}
      className="inline-flex items-center gap-0.5 shrink-0"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => onChange(opt.value)}
            style={{
              height: '100%',
              borderRadius: 'var(--r-pill)',
              fontSize: spec.fontSize,
              backgroundColor: active ? 'var(--pd-surface-3)' : 'transparent',
              color: active ? 'var(--pd-ink-1)' : 'var(--pd-ink-2)',
              boxShadow: active ? '0 1px 3px rgba(0,0,0,0.18)' : 'none',
            }}
            className="pd-press inline-flex items-center justify-center gap-1.5 px-3 font-medium whitespace-nowrap cursor-pointer transition-all"
          >
            {opt.icon && <PdIcon name={opt.icon} size={spec.icon - 2} filled={active} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function PdToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 cursor-pointer group shrink-0 rounded-full"
    >
      <span
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          display: 'inline-block',
          width: '44px',
          minWidth: '44px',
          maxWidth: '44px',
          height: '24px',
          minHeight: '24px',
          maxHeight: '24px',
          borderRadius: '9999px',
          backgroundColor: checked ? 'var(--pd-accent)' : 'var(--pd-surface-3)',
          border: checked ? '1px solid transparent' : '1px solid var(--pd-hairline-strong)',
        }}
        className="transition-colors shrink-0"
      >
        <span
          style={{
            position: 'absolute',
            top: '2px',
            left: '2px',
            width: '18px',
            height: '18px',
            borderRadius: '9999px',
            backgroundColor: checked ? 'var(--pd-accent-ink)' : 'var(--pd-ink-2)',
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
            transition: 'transform 220ms var(--pd-ease-spring), background-color 160ms ease',
          }}
        />
      </span>
      {label && <span className="pd-body-sm font-medium text-[var(--pd-ink-1)] whitespace-nowrap">{label}</span>}
    </button>
  );
}

function PdBadge({
  tone,
  children,
  icon,
}: {
  tone: 'ok' | 'warn' | 'err' | 'hires' | 'neutral';
  children: React.ReactNode;
  icon?: string;
}) {
  const colorVar =
    tone === 'ok'
      ? 'var(--pd-ok)'
      : tone === 'warn'
        ? 'var(--pd-warn)'
        : tone === 'err'
          ? 'var(--pd-err)'
          : tone === 'hires'
            ? 'var(--pd-hires)'
            : 'var(--pd-ink-2)';

  return (
    <span
      style={{
        borderRadius: 'var(--r-pill)',
        backgroundColor:
          tone === 'neutral'
            ? 'var(--pd-surface-3)'
            : `color-mix(in srgb, ${colorVar} 12%, transparent)`,
        color: colorVar,
      }}
      className="pd-micro pd-tabular inline-flex items-center gap-1 h-6 px-2.5 whitespace-nowrap"
    >
      {icon && <PdIcon name={icon} size={14} filled />}
      <span>{children}</span>
    </span>
  );
}

/* --------------------------------------------------------------------------
   Frosted Dynamic Context Menu (PD1 Spec §9)
   -------------------------------------------------------------------------- */

interface ContextMenuState {
  x: number;
  y: number;
  subject: string;
  kind: 'track' | 'highlight' | 'canvas';
}

interface ContextMenuItem {
  id: string;
  label: string;
  icon: string;
  shortcut?: string;
  danger?: boolean;
  dividerBefore?: boolean;
}

function getContextItems(kind: ContextMenuState['kind']): ContextMenuItem[] {
  if (kind === 'highlight') {
    return [
      { id: 'open', label: 'Open Album', icon: 'album', shortcut: 'Enter' },
      { id: 'play', label: 'Play Preview', icon: 'play_arrow', shortcut: 'Space' },
      { id: 'grab', label: 'Grab Missing / Upgrade', icon: 'download', shortcut: 'G' },
      { id: 'cover', label: 'Fix Cover Art', icon: 'image', dividerBefore: true },
      { id: 'explorer', label: 'Reveal in Explorer', icon: 'folder_open', shortcut: 'Ctrl+R' },
      { id: 'copy', label: 'Copy Title', icon: 'content_copy', shortcut: 'Ctrl+C' },
    ];
  }
  return [
    { id: 'play', label: 'Play Preview', icon: 'play_arrow', shortcut: 'Space' },
    { id: 'inspect', label: 'Mastering Details (Spectrogram)', icon: 'graphic_eq', shortcut: 'I' },
    { id: 'upgrade', label: 'Upgrade / Repick Source', icon: 'swap_horiz' },
    { id: 'explorer', label: 'Reveal in Explorer', icon: 'folder_open', dividerBefore: true },
    { id: 'copy-path', label: 'Copy File Path', icon: 'content_copy', shortcut: 'Ctrl+C' },
    { id: 'remove', label: 'Move to Trash', icon: 'delete', danger: true, dividerBefore: true },
  ];
}

/* --------------------------------------------------------------------------
   Platter 1 Adaptive (P1A) — Phone (390×844 S23 FE) Interactive Preview
   -------------------------------------------------------------------------- */

interface PhoneSheetState {
  title: string;
  subtitle: string;
  kind: 'track' | 'download' | 'settings';
}

const PHONE_TABS: { id: PhoneTabId; label: string; icon: string; badge?: number }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'library', label: 'Library', icon: 'library_music' },
  { id: 'downloads', label: 'Downloads', icon: 'download', badge: 2 },
];

const PHONE_DOWNLOADS = [
  {
    id: 'dl-1',
    title: 'Midnight Telemetry',
    artist: 'Kiasmos · FLAC 24/96',
    status: 'downloading' as const,
    progress: 68,
    speed: '4.2 MB/s · peer_nordic',
  },
  {
    id: 'dl-2',
    title: 'Nocturne in Obsidian',
    artist: 'Floating Points · Needs source pick',
    status: 'warn' as const,
    progress: 0,
    speed: '3 candidates ready',
  },
];

function PhoneAdaptivePreview({
  selectedAlbum,
  isPlaying,
  scrubSec,
  studioTelemetry,
  onTogglePlay,
  onNextAlbum,
  onSelectAlbum,
  onToggleTelemetry,
  onToast,
}: {
  selectedAlbum: SampleAlbum;
  isPlaying: boolean;
  scrubSec: number;
  studioTelemetry: boolean;
  onTogglePlay: () => void;
  onNextAlbum: () => void;
  onSelectAlbum: (id: string) => void;
  onToggleTelemetry: (v: boolean) => void;
  onToast: (msg: string) => void;
}) {
  const [phoneTab, setPhoneTab] = useState<PhoneTabId>('home');
  const [showMiniPlayer, setShowMiniPlayer] = useState(true);
  const [pcOffline, setPcOffline] = useState(false);
  const [playingRow, setPlayingRow] = useState<number>(2);
  const [sheet, setSheet] = useState<PhoneSheetState | null>(null);

  const activeTabMeta = PHONE_TABS.find((t) => t.id === phoneTab) ?? PHONE_TABS[0];
  const progressPct = Math.min(100, Math.max(0, (scrubSec / 378) * 100));

  const phoneVars: React.CSSProperties = {
    ['--p1a-safe-top' as string]: '32px',
    ['--p1a-safe-bottom' as string]: '18px',
    ['--p1a-gutter' as string]: '16px',
    ['--p1a-topbar-h' as string]: '56px',
    ['--p1a-nav-h' as string]: '68px',
    ['--p1a-mini-h' as string]: '60px',
    ['--p1a-mini-gap' as string]: '8px',
  };

  const mainBottomPad = showMiniPlayer
    ? 'calc(var(--p1a-nav-h) + var(--p1a-mini-h) + var(--p1a-mini-gap) + var(--p1a-safe-bottom) + 16px)'
    : 'calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + 16px)';

  return (
    <div className="max-w-[1120px] mx-auto px-6 py-8 pb-16 flex flex-col lg:flex-row items-center lg:items-start justify-center gap-8">
      {/* Realistic 390×844 S23 FE Hardware Frame */}
      <div className="shrink-0 flex flex-col items-center gap-3">
        <div
          style={{
            padding: '10px',
            borderRadius: '44px',
            backgroundColor: '#16161B',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 28px 64px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)',
          }}
        >
          {/* Exact 390×844 Viewport */}
          <div
            style={{
              ...phoneVars,
              width: '390px',
              height: '844px',
              borderRadius: '34px',
              backgroundColor: 'var(--pd-surface-0)',
              color: 'var(--pd-ink-1)',
            }}
            className="relative overflow-hidden flex flex-col select-none"
          >
            {/* Simulated Android 15/16 Edge-to-Edge Status Bar (32px --p1a-safe-top) */}
            <div
              style={{ height: 'var(--p1a-safe-top)' }}
              className="shrink-0 px-6 flex items-center justify-between text-[12px] font-semibold pd-tabular text-[var(--pd-ink-1)] relative z-20"
            >
              <span>06:47</span>
              {/* S23 FE punch-hole camera */}
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-full bg-black/90 ring-1 ring-white/10"
              />
              <span className="inline-flex items-center gap-1 text-[var(--pd-ink-1)]">
                <PdIcon name="signal_cellular_4_bar" size={14} filled />
                <PdIcon name="wifi" size={14} filled />
                <PdIcon name="battery_5_bar" size={15} filled />
              </span>
            </div>

            {/* 56px Page-Title Top App Bar (Zero "Crate" logo/wordmark) */}
            <header
              style={{
                height: 'var(--p1a-topbar-h)',
                paddingLeft: 'var(--p1a-gutter)',
                paddingRight: '8px',
                borderBottom: '1px solid var(--pd-hairline)',
              }}
              className="shrink-0 flex items-center justify-between gap-2 bg-[var(--pd-surface-0)] z-20"
            >
              <h1 className="pd-display-md text-[var(--pd-ink-1)] truncate">
                {activeTabMeta.label}
              </h1>

              <div className="flex items-center gap-1 shrink-0">
                {/* Warning-only PC status pill */}
                {pcOffline && (
                  <button
                    type="button"
                    onClick={() => {
                      setPcOffline(false);
                      onToast('Reconnected to PC');
                    }}
                    style={{
                      minHeight: '32px',
                      borderRadius: 'var(--r-pill)',
                      backgroundColor: 'color-mix(in srgb, var(--pd-warn) 14%, transparent)',
                      color: 'var(--pd-warn)',
                    }}
                    className="pd-press pd-micro px-2.5 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <PdIcon name="cloud_off" size={15} filled />
                    <span>PC Offline</span>
                  </button>
                )}

                {/* Single 44×44px Settings button */}
                <button
                  type="button"
                  aria-label="Mobile Settings"
                  onClick={() =>
                    setSheet({
                      title: 'Settings',
                      subtitle: 'Platter 1 Adaptive · Android 16',
                      kind: 'settings',
                    })
                  }
                  className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--pd-ink-1)] hover:bg-[var(--pd-surface-2)] cursor-pointer"
                >
                  <PdIcon name="settings" size={22} />
                </button>
              </div>
            </header>

            {/* Scrolling Phone Content (<main> with 16px gutters & dynamic bottom clearance) */}
            <div
              style={{
                paddingLeft: 'var(--p1a-gutter)',
                paddingRight: 'var(--p1a-gutter)',
                paddingTop: '14px',
                paddingBottom: mainBottomPad,
              }}
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col gap-5"
            >
              {phoneTab === 'downloads' ? (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="pd-heading-sm text-[var(--pd-ink-1)]">Active Queue</span>
                    <PdBadge tone="neutral">2 jobs</PdBadge>
                  </div>

                  {PHONE_DOWNLOADS.map((dl) => (
                    <Card
                      key={dl.id}
                      padding="none"
                      radius="lg"
                      className="px-3 py-2.5 flex flex-col gap-2"
                    >
                      <div className="flex items-center gap-2 min-h-[44px]">
                        <div className="min-w-0 flex-1">
                          <div className="pd-body-md font-semibold text-[var(--pd-ink-1)] truncate">
                            {dl.title}
                          </div>
                          <div className="pd-caption text-[var(--pd-ink-2)] truncate">
                            {studioTelemetry ? dl.speed : dl.artist}
                          </div>
                        </div>

                        {/* 1 primary action (44×44) + more_vert (44×44) */}
                        <button
                          type="button"
                          aria-label={dl.status === 'warn' ? 'Pick source' : 'Pause download'}
                          onClick={() => onToast(`${dl.title} — primary action`)}
                          className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center bg-[var(--pd-surface-3)] text-[var(--pd-ink-1)] shrink-0 cursor-pointer"
                        >
                          <PdIcon
                            name={dl.status === 'warn' ? 'tune' : 'pause'}
                            size={20}
                            filled
                          />
                        </button>
                        <button
                          type="button"
                          aria-label={`More actions for ${dl.title}`}
                          onClick={() =>
                            setSheet({
                              title: dl.title,
                              subtitle: dl.artist,
                              kind: 'download',
                            })
                          }
                          className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--pd-ink-2)] hover:bg-[var(--pd-surface-3)] shrink-0 cursor-pointer"
                        >
                          <PdIcon name="more_vert" size={22} />
                        </button>
                      </div>

                      {dl.progress > 0 && (
                        <div className="h-1.5 w-full rounded-full bg-[var(--pd-surface-3)] overflow-hidden">
                          <div
                            style={{
                              width: `${dl.progress}%`,
                              backgroundColor: 'var(--pd-accent)',
                            }}
                            className="h-full rounded-full"
                          />
                        </div>
                      )}
                    </Card>
                  ))}
                </section>
              ) : (
                <>
                  {/* Concentric Album Cards Grid (Live src/ui/Card padding="none" + p-2 fix!) */}
                  <section className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <span className="pd-heading-sm text-[var(--pd-ink-1)]">
                        {phoneTab === 'home'
                          ? 'Recommended For You'
                          : phoneTab === 'search'
                            ? 'Top Catalog Matches'
                            : 'Recently Added'}
                      </span>
                      <span className="pd-micro text-[var(--pd-ink-3)]">8px + 8px = 16px</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      {SAMPLE_ALBUMS.slice(0, 2).map((alb) => {
                        const isSelected = alb.id === selectedAlbum.id;
                        return (
                          <Card
                            key={alb.id}
                            padding="none"
                            radius="lg"
                            interactive
                            onClick={() => {
                              onSelectAlbum(alb.id);
                              onToast(`Selected ${alb.title}`);
                            }}
                            style={{
                              boxShadow: isSelected
                                ? 'inset 0 0 0 1.5px var(--pd-accent)'
                                : undefined,
                            }}
                            className="p-2 flex flex-col gap-2"
                          >
                            {/* 8px inner radius + 8px Card p-2 = 16px concentric outer radius */}
                            <div
                              style={{
                                borderRadius: 'var(--r-sm)',
                                background: alb.gradient,
                              }}
                              className="aspect-square w-full relative overflow-hidden flex items-center justify-center"
                            >
                              <div
                                style={{
                                  width: '34px',
                                  height: '34px',
                                  borderRadius: '9999px',
                                  backgroundColor: 'rgba(9, 9, 11, 0.36)',
                                  border: '2px solid rgba(255, 255, 255, 0.25)',
                                }}
                              />
                            </div>
                            <div className="px-0.5 pb-0.5 min-w-0">
                              <div className="pd-body-sm font-semibold text-[var(--pd-ink-1)] truncate">
                                {alb.title}
                              </div>
                              <div className="pd-caption text-[var(--pd-ink-2)] truncate">
                                {alb.artist}
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </section>

                  {/* 44px+ Track Rows (1 Primary Action + more_vert Overflow Sheet) */}
                  <section className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <span className="pd-heading-sm text-[var(--pd-ink-1)]">Quick Tracks</span>
                      <span className="pd-micro text-[var(--pd-ink-3)]">
                        {studioTelemetry ? 'Telemetry ON' : '1 action + more_vert'}
                      </span>
                    </div>

                    <Card padding="none" radius="xl" className="p-2 flex flex-col gap-1">
                      {SAMPLE_TRACKS.slice(0, 4).map((track) => {
                        const rowPlaying = isPlaying && playingRow === track.num;
                        return (
                          <div
                            key={track.num}
                            style={{ borderRadius: 'var(--r-sm)' }}
                            className="min-h-[52px] pl-2.5 pr-1 py-1 flex items-center gap-2 hover:bg-[var(--pd-surface-3)] transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`pd-body-md font-medium truncate ${
                                    rowPlaying
                                      ? 'text-[var(--pd-accent)]'
                                      : 'text-[var(--pd-ink-1)]'
                                  }`}
                                >
                                  {track.title}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                <span className="pd-caption text-[var(--pd-ink-2)] truncate">
                                  {track.artist}
                                </span>
                                {studioTelemetry && (
                                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)] shrink-0">
                                    · {track.codec} {track.bitSpec}
                                  </span>
                                )}
                                {track.status === 'upgrade' && (
                                  <span
                                    style={{ color: 'var(--pd-warn)' }}
                                    className="pd-micro shrink-0"
                                  >
                                    · Upgrade
                                  </span>
                                )}
                                {track.status === 'suspect' && (
                                  <span
                                    style={{ color: 'var(--pd-err)' }}
                                    className="pd-micro shrink-0"
                                  >
                                    · Suspect
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Primary Action (44×44px touch floor) */}
                            <button
                              type="button"
                              aria-label={rowPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                              onClick={() => {
                                if (playingRow === track.num) {
                                  onTogglePlay();
                                } else {
                                  setPlayingRow(track.num);
                                  if (!isPlaying) onTogglePlay();
                                }
                              }}
                              style={{
                                backgroundColor: rowPlaying
                                  ? 'var(--pd-accent-soft)'
                                  : 'transparent',
                                color: rowPlaying ? 'var(--pd-accent)' : 'var(--pd-ink-1)',
                              }}
                              className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center shrink-0 cursor-pointer hover:bg-[var(--pd-surface-3)]"
                            >
                              <PdIcon
                                name={rowPlaying ? 'pause' : 'play_arrow'}
                                size={22}
                                filled={rowPlaying}
                              />
                            </button>

                            {/* more_vert Overflow Sheet Trigger (44×44px touch floor) */}
                            <button
                              type="button"
                              aria-label={`More actions for ${track.title}`}
                              onClick={() =>
                                setSheet({
                                  title: track.title,
                                  subtitle: `${track.artist} · ${track.codec} ${track.bitSpec}`,
                                  kind: 'track',
                                })
                              }
                              className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--pd-ink-2)] shrink-0 cursor-pointer hover:bg-[var(--pd-surface-3)]"
                            >
                              <PdIcon name="more_vert" size={22} />
                            </button>
                          </div>
                        );
                      })}
                    </Card>
                  </section>
                </>
              )}
            </div>

            {/* Compact 60px Rounded-16px .pd-glass Mobile Mini Player (8px above bottom nav) */}
            {showMiniPlayer && (
              <div
                style={{
                  position: 'absolute',
                  left: 'var(--p1a-gutter)',
                  right: 'var(--p1a-gutter)',
                  bottom: 'calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + var(--p1a-mini-gap))',
                  height: 'var(--p1a-mini-h)',
                  borderRadius: 'var(--r-lg)',
                  padding: '8px',
                }}
                className="pd-glass pd-pop-in z-20 flex items-center gap-2.5 overflow-hidden"
              >
                {/* 44×44 Cover Art (8px radius + 8px padding = 16px concentric) */}
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: 'var(--r-sm)',
                    background: selectedAlbum.gradient,
                    boxShadow: '0 2px 10px var(--pd-accent-glow)',
                  }}
                  className="shrink-0 flex items-center justify-center"
                >
                  <div
                    style={{
                      width: '12px',
                      height: '12px',
                      borderRadius: '9999px',
                      backgroundColor: 'rgba(9, 9, 11, 0.45)',
                    }}
                  />
                </div>

                {/* Track Title + Artist */}
                <div className="min-w-0 flex-1">
                  <div className="pd-body-sm font-semibold text-[var(--pd-ink-1)] truncate leading-tight">
                    {selectedAlbum.title}
                  </div>
                  <div className="pd-caption text-[var(--pd-ink-2)] truncate leading-tight mt-0.5">
                    {selectedAlbum.artist}
                  </div>
                </div>

                {/* 44×44 Play/Pause + 44×44 Next */}
                <div className="flex items-center shrink-0 -mr-1">
                  <button
                    type="button"
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    onClick={onTogglePlay}
                    className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center cursor-pointer"
                  >
                    <span
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'var(--pd-accent)',
                        color: 'var(--pd-accent-ink)',
                      }}
                      className="inline-flex items-center justify-center"
                    >
                      <PdIcon name={isPlaying ? 'pause' : 'play_arrow'} size={22} filled />
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Next track"
                    onClick={onNextAlbum}
                    className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--pd-ink-1)] cursor-pointer"
                  >
                    <PdIcon name="skip_next" size={24} filled />
                  </button>
                </div>

                {/* Subtle 2px Progress Hairline clipped inside 16px radius */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[var(--pd-hairline)]">
                  <div
                    style={{
                      width: `${progressPct.toFixed(1)}%`,
                      backgroundColor: 'var(--pd-accent)',
                    }}
                    className="h-full transition-all duration-200"
                  />
                </div>
              </div>
            )}

            {/* Android 16 / M3E Full-Width Bottom Navigation Bar (68px + 18px gesture inset) */}
            <nav
              aria-label="Mobile Navigation"
              style={{
                height: 'calc(var(--p1a-nav-h) + var(--p1a-safe-bottom))',
                paddingBottom: 'var(--p1a-safe-bottom)',
                borderLeft: 'none',
                borderRight: 'none',
                borderBottom: 'none',
              }}
              className="pd-glass absolute inset-x-0 bottom-0 z-20 flex items-center"
            >
              {PHONE_TABS.map((tab) => {
                const active = phoneTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPhoneTab(tab.id)}
                    className="flex-1 h-full min-h-[56px] flex flex-col items-center justify-center gap-1 cursor-pointer"
                  >
                    {/* 64×32px --r-pill M3E active indicator + top-right badge */}
                    <span
                      style={{
                        width: '64px',
                        height: '32px',
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: active ? 'var(--pd-accent-soft)' : 'transparent',
                        transition: 'background-color 200ms var(--pd-ease-decel)',
                      }}
                      className="relative inline-flex items-center justify-center"
                    >
                      <PdIcon
                        name={tab.icon}
                        size={24}
                        filled={active}
                        className={active ? 'text-[var(--pd-accent)]' : 'text-[var(--pd-ink-2)]'}
                      />
                      {tab.badge && tab.badge > 0 && (
                        <span
                          style={{
                            borderRadius: 'var(--r-pill)',
                            backgroundColor: 'var(--pd-accent)',
                            color: 'var(--pd-accent-ink)',
                          }}
                          className="pd-micro pd-tabular absolute top-0.5 right-2.5 min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center leading-none"
                        >
                          {tab.badge}
                        </span>
                      )}
                    </span>
                    <span
                      className={`text-[12px] leading-none ${
                        active
                          ? 'font-semibold text-[var(--pd-ink-1)]'
                          : 'font-medium text-[var(--pd-ink-2)]'
                      }`}
                    >
                      {tab.label}
                    </span>
                  </button>
                );
              })}

              {/* Simulated Android 15/16 Gesture Pill */}
              <div
                aria-hidden="true"
                style={{ height: 'var(--p1a-safe-bottom)' }}
                className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center"
              >
                <span className="w-[108px] h-1 rounded-full bg-[var(--pd-ink-1)]/35" />
              </div>
            </nav>

            {/* Interactive Opaque MobileSheet Preview (var(--pd-surface-2), 28px top radius) */}
            {sheet && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={sheet.title}
                onClick={() => setSheet(null)}
                style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
                className="pd-backdrop-in absolute inset-0 z-40 flex items-end"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    backgroundColor: 'var(--pd-surface-2)',
                    borderTopLeftRadius: '28px',
                    borderTopRightRadius: '28px',
                    borderTop: '1px solid var(--pd-hairline-strong)',
                    paddingBottom: 'calc(var(--p1a-safe-bottom) + 12px)',
                    boxShadow: '0 -16px 40px rgba(0, 0, 0, 0.42)',
                  }}
                  className="pd-sheet-in-bottom w-full flex flex-col overflow-hidden"
                >
                  {/* Drag Handle */}
                  <div className="flex justify-center pt-3 pb-1">
                    <span className="w-9 h-1 rounded-full bg-[var(--pd-ink-3)]/45" />
                  </div>

                  {/* Sheet Header */}
                  <div
                    style={{ borderBottom: '1px solid var(--pd-hairline)' }}
                    className="flex items-center justify-between gap-2 pl-5 pr-3 pb-3 pt-1"
                  >
                    <div className="min-w-0">
                      <h3 className="pd-heading-sm text-[var(--pd-ink-1)] truncate">
                        {sheet.title}
                      </h3>
                      <p className="pd-caption text-[var(--pd-ink-2)] truncate">
                        {sheet.subtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Close sheet"
                      onClick={() => setSheet(null)}
                      className="pd-press w-11 h-11 rounded-full inline-flex items-center justify-center text-[var(--pd-ink-2)] hover:bg-[var(--pd-surface-3)] shrink-0 cursor-pointer"
                    >
                      <PdIcon name="close" size={20} />
                    </button>
                  </div>

                  {/* Sheet Body (48px+ touch-target rows) */}
                  <div className="px-3 py-2 flex flex-col gap-0.5">
                    {sheet.kind === 'settings' ? (
                      <>
                        <div className="min-h-[48px] px-3 flex items-center justify-between gap-3">
                          <span className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                            Studio Telemetry
                          </span>
                          <PdToggle checked={studioTelemetry} onChange={onToggleTelemetry} />
                        </div>
                        <div className="min-h-[48px] px-3 flex items-center justify-between gap-3">
                          <span className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                            Simulate PC Offline Pill
                          </span>
                          <PdToggle checked={pcOffline} onChange={setPcOffline} />
                        </div>
                        <div className="min-h-[48px] px-3 flex items-center justify-between gap-3">
                          <span className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                            Compact Mini Player
                          </span>
                          <PdToggle checked={showMiniPlayer} onChange={setShowMiniPlayer} />
                        </div>
                      </>
                    ) : (
                      [
                        { id: 'play', label: 'Play Preview', icon: 'play_arrow', danger: false },
                        {
                          id: 'inspect',
                          label: 'Mastering Details (Spectrogram)',
                          icon: 'graphic_eq',
                          danger: false,
                        },
                        {
                          id: 'repick',
                          label: 'Upgrade / Repick Source',
                          icon: 'swap_horiz',
                          danger: false,
                        },
                        {
                          id: 'copy',
                          label: 'Copy Track Info',
                          icon: 'content_copy',
                          danger: false,
                        },
                        {
                          id: 'remove',
                          label: 'Remove from Queue',
                          icon: 'delete',
                          danger: true,
                        },
                      ].map((action) => (
                        <button
                          key={action.id}
                          type="button"
                          onClick={() => {
                            onToast(`${action.label} — ${sheet.title}`);
                            setSheet(null);
                          }}
                          style={{
                            borderRadius: 'var(--r-md)',
                            color: action.danger ? 'var(--pd-err)' : 'var(--pd-ink-1)',
                          }}
                          className="pd-press min-h-[48px] px-3 flex items-center gap-3 text-left hover:bg-[var(--pd-surface-3)] transition-colors cursor-pointer"
                        >
                          <PdIcon
                            name={action.icon}
                            size={22}
                            className={
                              action.danger ? 'text-[var(--pd-err)]' : 'text-[var(--pd-ink-2)]'
                            }
                          />
                          <span className="pd-body-md font-medium">{action.label}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
        <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
          Galaxy S23 FE · 390×844 CSS px · Edge-to-Edge Android 16
        </span>
      </div>

      {/* Interactive P1A Spec Inspector */}
      <Card radius="xl" padding="lg" surface="surface-1" className="w-full max-w-[340px] flex flex-col gap-4">
        <div>
          <div className="pd-caption text-[var(--pd-accent)] mb-1">
            Platter 1 Adaptive (P1A) · v2.1.0
          </div>
          <h2 className="pd-display-md text-[var(--pd-ink-1)]">Phone Sandbox</h2>
          <p className="pd-body-sm text-[var(--pd-ink-2)] mt-1">
            Interactive preview of P1A shell geometry, concentric{' '}
            <code className="pd-mono-escape text-[var(--pd-ink-1)]">Card</code> padding, 44px touch
            targets, and opaque bottom sheets.
          </p>
        </div>

        <Card radius="lg" padding="md" surface="surface-2" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">Mini Player (60px)</span>
            <PdToggle checked={showMiniPlayer} onChange={setShowMiniPlayer} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">PC Offline Warning</span>
            <PdToggle checked={pcOffline} onChange={setPcOffline} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">Studio Telemetry</span>
            <PdToggle checked={studioTelemetry} onChange={onToggleTelemetry} />
          </div>
          <div className="pt-1">
            <PdButton
              variant="primary"
              size="md"
              icon="bottom_sheets"
              className="w-full"
              onClick={() =>
                setSheet({
                  title: 'Midnight Telemetry',
                  subtitle: 'Floating Points · FLAC 24/96',
                  kind: 'track',
                })
              }
            >
              Preview MobileSheet
            </PdButton>
          </div>
        </Card>

        <Card radius="lg" padding="md" surface="surface-2" className="flex flex-col gap-2">
          <div className="pd-caption text-[var(--pd-ink-2)]">Locked P1A Tokens</div>
          {[
            ['--p1a-topbar-h', '56px (Page Title)'],
            ['--p1a-gutter', '16px'],
            ['--p1a-nav-h', '68px (64×32 pill)'],
            ['--p1a-mini-h', '60px (+8px gap)'],
            ['Touch floor', '>= 44px'],
            ['MobileSheet', 'Opaque s-2 · 28px top'],
          ].map(([k, v]) => (
            <div
              key={k}
              className="flex items-center justify-between gap-2 pd-caption pd-tabular border-b border-[var(--pd-hairline)] last:border-0 pb-1.5 last:pb-0"
            >
              <span className="text-[var(--pd-ink-2)]">{k}</span>
              <span className="text-[var(--pd-ink-1)] font-semibold">{v}</span>
            </div>
          ))}
        </Card>
      </Card>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Main Sandbox Page
   -------------------------------------------------------------------------- */

export default function DesignSystemSandbox() {
  const [previewMode, setPreviewMode] = useState<PreviewViewportMode>('desktop');
  const [theme, setTheme] = useState<PdThemeMode>('dark');
  const [dynamicMode, setDynamicMode] = useState<PdDynamicColorMode>('accent');
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>(SAMPLE_ALBUMS[0].id);
  const [uiFont, setUiFont] = useState<UiFontKey>('rethink');
  const [reduceMotion, setReduceMotion] = useState<boolean>(false);

  // Interactive demo states
  const [filledIcons, setFilledIcons] = useState<Record<string, boolean>>({
    home: true,
    favorite: true,
    play_arrow: true,
    verified: true,
  });
  const [searchDraft, setSearchDraft] = useState('');
  const [qualityFilter, setQualityFilter] = useState('flac24');
  const [scopeTab, setScopeTab] = useState<'all' | 'active' | 'done'>('all');
  const [toggleStates, setToggleStates] = useState<Record<ControlSize, boolean>>({
    sm: true,
    md: true,
    lg: false,
  });
  const [studioTelemetry, setStudioTelemetry] = useState(false);

  // Mini Player state
  const [isPlaying, setIsPlaying] = useState(true);
  const [scrubSec, setScrubSec] = useState(142);
  const [volume, setVolume] = useState(78);
  const [muted, setMuted] = useState(false);
  const volumeZoneRef = useRef<HTMLDivElement>(null);

  // Wheel-scrollable volume zone (±5% steps, non-passive so page does not scroll)
  useEffect(() => {
    const el = volumeZoneRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 5 : -5;
      setMuted(false);
      setVolume((v) => Math.max(0, Math.min(100, v + delta)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Context Menu state + toast feedback
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [activeMenuIdx, setActiveMenuIdx] = useState(-1);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const selectedAlbum = useMemo(
    () => SAMPLE_ALBUMS.find((a) => a.id === selectedAlbumId) ?? SAMPLE_ALBUMS[0],
    [selectedAlbumId],
  );

  const dynamicPalette = useMemo(
    () => buildPd1DynamicPalette(selectedAlbum.seedHex, theme, dynamicMode),
    [selectedAlbum.seedHex, theme, dynamicMode],
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 2400);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  // Shift+I toggles Studio Telemetry (PD1 Spec §8)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key.toLowerCase() === 'i') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        setStudioTelemetry((s) => !s);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Context menu keyboard & outside click handling
  useEffect(() => {
    if (!contextMenu) return;
    const items = getContextItems(contextMenu.kind);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveMenuIdx((i) => (i < 0 ? 0 : (i + 1) % items.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveMenuIdx((i) => (i <= 0 ? items.length - 1 : i - 1));
      } else if (e.key === 'Enter' && activeMenuIdx >= 0) {
        e.preventDefault();
        const picked = items[activeMenuIdx];
        if (picked) {
          showToast(`${picked.label} — ${contextMenu.subject}`);
        }
        setContextMenu(null);
      }
    };
    const onDown = () => setContextMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [contextMenu, activeMenuIdx, showToast]);

  const openContextMenu = (
    e: React.MouseEvent,
    subject: string,
    kind: ContextMenuState['kind'],
  ) => {
    e.preventDefault();
    const menuWidth = 244;
    const menuHeight = 250;
    const clampedX = Math.min(e.clientX, window.innerWidth - menuWidth - 12);
    const clampedY = Math.min(e.clientY, window.innerHeight - menuHeight - 12);
    setActiveMenuIdx(-1);
    setContextMenu({
      x: Math.max(12, clampedX),
      y: Math.max(12, clampedY),
      subject,
      kind,
    });
  };

  const stepSampleAlbum = (dir: -1 | 1) => {
    const idx = SAMPLE_ALBUMS.findIndex((a) => a.id === selectedAlbumId);
    const next = SAMPLE_ALBUMS[(idx + dir + SAMPLE_ALBUMS.length) % SAMPLE_ALBUMS.length];
    setSelectedAlbumId(next.id);
    setScrubSec(0);
    setIsPlaying(true);
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const rootStyle: React.CSSProperties = {
    ...dynamicPalette.cssVars,
    ['--pd-font-ui' as string]: UI_FONTS[uiFont].stack,
  };

  return (
    <div
      className="pd1-root h-screen w-screen overflow-hidden flex flex-col relative"
      data-pd-theme={theme}
      data-pd-reduce-motion={reduceMotion ? 'true' : 'false'}
      style={rootStyle}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('input, textarea, .selectable')) return;
        if (!e.defaultPrevented) {
          openContextMenu(e, 'PD1 Sandbox Canvas', 'canvas');
        }
      }}
    >
      {/* ------------------------------------------------------------------
          Locked Top Switcher Bar (Never Scrolls; Scrollbar Stays Below)
          ------------------------------------------------------------------ */}
      <header
        style={{
          backgroundColor: 'var(--pd-surface-1)',
          borderBottom: '1px solid var(--pd-hairline)',
        }}
        className="shrink-0 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 z-20"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-accent)',
              color: 'var(--pd-accent-ink)',
            }}
            className="inline-flex items-center justify-center shrink-0"
          >
            <PdIcon name="album" size={20} filled />
          </div>
          <div className="min-w-0">
            <div className="pd-heading-sm leading-tight truncate">
              Platter Dynamic 1 <span className="text-[var(--pd-ink-3)] font-normal">/ Sandbox</span>
            </div>
            <div className="pd-micro text-[var(--pd-ink-3)] pd-tabular">
              Accent {dynamicPalette.accentHex} · WCAG {dynamicPalette.contrastRatio.toFixed(2)}:1 AA ·
              OKLCH({dynamicPalette.oklch.l.toFixed(2)}, {dynamicPalette.oklch.c.toFixed(2)},{' '}
              {Math.round(dynamicPalette.oklch.h)}°)
            </div>
          </div>
        </div>

        {/* Switcher Controls — all locked sm (32px) row height */}
        <div className="flex flex-wrap items-center gap-2">
          <PdSegmented
            size="sm"
            value={previewMode}
            onChange={setPreviewMode}
            options={[
              { value: 'desktop', label: 'Desktop', icon: 'desktop_windows' },
              { value: 'phone', label: 'Phone (390×844)', icon: 'smartphone' },
            ]}
          />

          <PdSegmented
            size="sm"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'dark', label: 'Dark', icon: 'dark_mode' },
              { value: 'light', label: 'Light', icon: 'light_mode' },
            ]}
          />

          <PdSegmented
            size="sm"
            value={dynamicMode}
            onChange={setDynamicMode}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'accent', label: 'Accent' },
              { value: 'full-tint', label: 'Full Tint' },
            ]}
          />

          {/* 3 Sample Album Cover Swatches */}
          <div
            style={{
              height: 'var(--pd-h-sm)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-surface-2)',
              border: '1px solid var(--pd-hairline)',
              padding: '0 8px',
            }}
            className="inline-flex items-center gap-1.5"
            title="Pick sample album cover for Dynamic Color"
          >
            {SAMPLE_ALBUMS.map((alb) => {
              const active = alb.id === selectedAlbumId;
              return (
                <button
                  key={alb.id}
                  type="button"
                  onClick={() => {
                    setSelectedAlbumId(alb.id);
                    if (dynamicMode === 'off') setDynamicMode('accent');
                  }}
                  title={`${alb.title} (${alb.tag})`}
                  style={{
                    width: '20px',
                    height: '20px',
                    borderRadius: 'var(--r-pill)',
                    background: alb.gradient,
                    boxShadow: active
                      ? '0 0 0 2px var(--pd-surface-2), 0 0 0 3.5px var(--pd-accent)'
                      : 'none',
                  }}
                  className="pd-press cursor-pointer shrink-0"
                />
              );
            })}
          </div>

          <PdSegmented
            size="sm"
            value={uiFont}
            onChange={setUiFont}
            options={[
              { value: 'rethink', label: 'Rethink Sans' },
              { value: 'clash', label: 'Clash Grotesk' },
              { value: 'aspekta', label: 'Aspekta' },
            ]}
          />

          <div
            style={{
              height: 'var(--pd-h-sm)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-surface-2)',
              border: '1px solid var(--pd-hairline)',
              padding: '0 10px 0 6px',
            }}
            className="inline-flex items-center"
          >
            <PdToggle checked={reduceMotion} onChange={setReduceMotion} label="Reduce Motion" />
          </div>

          <PdButton
            size="sm"
            variant="ghost"
            icon="arrow_back"
            onClick={() => {
              window.location.hash = '';
            }}
          >
            Exit Sandbox
          </PdButton>
        </div>
      </header>

      {/* ------------------------------------------------------------------
          Scrolling Content Pane (Desktop Spec vs. Phone 390×844 P1A Preview)
          ------------------------------------------------------------------ */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden relative">
        {previewMode === 'phone' ? (
          <PhoneAdaptivePreview
            selectedAlbum={selectedAlbum}
            isPlaying={isPlaying}
            scrubSec={scrubSec}
            studioTelemetry={studioTelemetry}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onNextAlbum={() => stepSampleAlbum(1)}
            onSelectAlbum={(id) => {
              setSelectedAlbumId(id);
              if (dynamicMode === 'off') setDynamicMode('accent');
            }}
            onToggleTelemetry={setStudioTelemetry}
            onToast={showToast}
          />
        ) : (
        <div className="max-w-[1220px] mx-auto px-6 py-8 pb-32 flex flex-col gap-10">
          {/* ==============================================================
              SECTION 1: Typography Scale & Live UI Font Comparison
              Concentric math: inner 8px + pad 8px = 16px card; 16px + pad 12px = 28px outer
              ============================================================== */}
          <section
            style={{
              backgroundColor: 'var(--pd-surface-1)',
              borderRadius: '28px',
              padding: '12px',
            }}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-end justify-between gap-4 px-2 pt-1.5">
              <div>
                <div className="pd-caption text-[var(--pd-accent)] mb-1">
                  01 · Typography (2 Voices, Zero Monospace in UI)
                </div>
                <h1 className="pd-display-md">
                  Cabinet Grotesk + {UI_FONTS[uiFont].label}
                </h1>
              </div>
              <PdBadge tone="neutral" icon="font_download">
                {UI_FONTS[uiFont].note}
              </PdBadge>
            </div>

            {/* Type Scale Specimen (16px radius inside 12px-padded 28px outer) */}
            <div
              style={{
                backgroundColor: 'var(--pd-surface-2)',
                borderRadius: '16px',
                padding: '16px',
              }}
              className="grid grid-cols-1 lg:grid-cols-2 gap-6"
            >
              <div className="flex flex-col gap-3.5">
                <div className="flex items-baseline justify-between gap-4 border-b border-[var(--pd-hairline)] pb-2.5">
                  <span className="pd-display-lg">Velvet Horizon</span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)]">display-lg · 32/700</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-[var(--pd-hairline)] pb-2.5">
                  <span className="pd-display-md">Crate Highlights</span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)]">display-md · 24/700</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-b border-[var(--pd-hairline)] pb-2.5">
                  <span className="pd-heading-sm">Recently Added to Your Library</span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)]">heading-sm · 17/600</span>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="pd-body-md">
                    Primary body copy, track titles, and Settings labels stay effortless to scan.
                  </span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)] shrink-0">body-md · 14</span>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="pd-body-sm text-[var(--pd-ink-2)]">
                    Secondary buttons, sidebar items, inputs, and metadata — Sentence Case only.
                  </span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)] shrink-0">body-sm · 13</span>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="pd-caption text-[var(--pd-ink-3)] pd-tabular">
                    1,482 albums · 18,904 tracks · 24-bit / 96 kHz · 04:18
                  </span>
                  <span className="pd-micro pd-tabular text-[var(--pd-ink-3)] shrink-0">caption · 12</span>
                </div>
              </div>

              {/* Side-by-Side 3-Font Shootout (Real WebView2 Pixels) */}
              <div className="flex flex-col gap-2.5">
                <div className="pd-caption text-[var(--pd-ink-2)]">
                  Side-by-Side UI Font Shootout (Click any card to activate globally)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(Object.keys(UI_FONTS) as UiFontKey[]).map((key) => {
                    const f = UI_FONTS[key];
                    const active = uiFont === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setUiFont(key)}
                        style={{
                          borderRadius: 'var(--r-sm)',
                          backgroundColor: active ? 'var(--pd-surface-3)' : 'var(--pd-surface-1)',
                          border: active
                            ? '1px solid var(--pd-accent)'
                            : '1px solid var(--pd-hairline)',
                          padding: '12px',
                          fontFamily: f.stack,
                        }}
                        className="pd-press text-left flex flex-col gap-2 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[13px] font-semibold text-[var(--pd-ink-1)]">
                            {f.label}
                          </span>
                          {active && (
                            <PdIcon name="check_circle" size={16} filled className="text-[var(--pd-accent)]" />
                          )}
                        </div>
                        <div className="text-[12px] text-[var(--pd-ink-2)] leading-snug">
                          Midnight Telemetry · Floating Points
                        </div>
                        <div className="pd-tabular text-[12px] font-medium text-[var(--pd-ink-1)] flex items-center justify-between pt-1 border-t border-[var(--pd-hairline)]">
                          <span>01 · 03:42</span>
                          <span className="text-[var(--pd-ink-2)]">24/96</span>
                        </div>
                        <div className="pd-tabular text-[12px] font-medium text-[var(--pd-ink-1)] flex items-center justify-between">
                          <span>12 · 11:08</span>
                          <span className="text-[var(--pd-ink-2)]">16/44.1</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div
                  style={{
                    borderRadius: 'var(--r-sm)',
                    backgroundColor: 'var(--pd-surface-1)',
                    padding: '8px 10px',
                  }}
                  className="flex items-center justify-between gap-2 text-[11px] text-[var(--pd-ink-3)]"
                >
                  <span>Raw Monospace Escape Hatch (copyable paths only):</span>
                  <code className="pd-mono-escape selectable text-[var(--pd-ink-2)] truncate">
                    D:\Music\Floating Points\01.flac
                  </code>
                </div>
              </div>
            </div>
          </section>

          {/* ==============================================================
              SECTION 2: Material Symbols Rounded Interactive Fill-Morph
              Concentric math: inner tile 12px + pad 12px = 24px outer
              ============================================================== */}
          <section
            style={{
              backgroundColor: 'var(--pd-surface-1)',
              borderRadius: '24px',
              padding: '12px',
            }}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-end justify-between gap-4 px-2 pt-1.5">
              <div>
                <div className="pd-caption text-[var(--pd-accent)] mb-1">
                  02 · Iconography (Material Symbols Rounded Variable)
                </div>
                <h2 className="pd-display-md">180ms FILL 0 → 1 Morphing</h2>
              </div>
              <div className="flex items-center gap-2">
                <PdBadge tone="neutral">sm: 18px</PdBadge>
                <PdBadge tone="neutral">md &amp; sidebar: 20px</PdBadge>
                <PdBadge tone="neutral">lg &amp; mobile: 22–24px</PdBadge>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
              {DEMO_ICONS.map((ic) => {
                const isFilled = Boolean(filledIcons[ic.name]);
                return (
                  <button
                    key={ic.name}
                    type="button"
                    onClick={() =>
                      setFilledIcons((prev) => ({ ...prev, [ic.name]: !prev[ic.name] }))
                    }
                    style={{
                      borderRadius: 'var(--r-md)',
                      backgroundColor: isFilled ? 'var(--pd-accent-soft)' : 'var(--pd-surface-2)',
                      border: isFilled
                        ? '1px solid color-mix(in srgb, var(--pd-accent) 40%, transparent)'
                        : '1px solid var(--pd-hairline)',
                      padding: '14px 10px',
                    }}
                    className="pd-press pd-icon-hover-fill flex flex-col items-center gap-2 cursor-pointer"
                  >
                    <PdIcon
                      name={ic.name}
                      size={24}
                      filled={isFilled}
                      className={isFilled ? 'text-[var(--pd-accent)]' : 'text-[var(--pd-ink-1)]'}
                    />
                    <span className="pd-caption text-[var(--pd-ink-2)]">{ic.label}</span>
                    <span className="pd-micro pd-tabular text-[var(--pd-ink-3)]">
                      {isFilled ? 'FILL 1' : 'FILL 0'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* ==============================================================
              SECTION 3: Locked Control Heights (32 / 38 / 44px) & Primitives
              Concentric math: inner card 16px + pad 12px = 28px outer
              ============================================================== */}
          <section
            style={{
              backgroundColor: 'var(--pd-surface-1)',
              borderRadius: '28px',
              padding: '12px',
            }}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-end justify-between gap-4 px-2 pt-1.5">
              <div>
                <div className="pd-caption text-[var(--pd-accent)] mb-1">
                  03 · Locked Primitives &amp; Concentric Geometry
                </div>
                <h2 className="pd-display-md">Identical Row Heights (32 / 38 / 44px)</h2>
              </div>
              <div className="flex items-center gap-2">
                <PdBadge tone="ok" icon="verified">
                  Verified Lossless
                </PdBadge>
                <PdBadge tone="warn" icon="upgrade">
                  Upgrade Available
                </PdBadge>
                <PdBadge tone="err" icon="error">
                  Suspect Rip
                </PdBadge>
                <PdBadge tone="hires" icon="high_quality">
                  24/96 Hi-Res
                </PdBadge>
              </div>
            </div>

            {(['sm', 'md', 'lg'] as ControlSize[]).map((sz) => {
              const pxLabel = sz === 'sm' ? '32px' : sz === 'md' ? '38px' : '44px';
              return (
                <div
                  key={sz}
                  style={{
                    backgroundColor: 'var(--pd-surface-2)',
                    borderRadius: '16px',
                    padding: '16px',
                  }}
                  className="flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="pd-caption text-[var(--pd-ink-2)] pd-tabular">
                      Size <strong className="text-[var(--pd-ink-1)]">{sz}</strong> · Locked height{' '}
                      <strong className="text-[var(--pd-ink-1)]">{pxLabel}</strong> · Uniform 8px gap
                    </span>
                    <span className="pd-micro text-[var(--pd-ink-3)]">
                      1 Primary Pill CTA max per row
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <PdButton
                      size={sz}
                      variant="primary"
                      icon="download"
                      iconFilled
                      onClick={() => showToast(`Primary ${sz} (${pxLabel}) clicked`)}
                    >
                      Grab Album
                    </PdButton>
                    <PdButton
                      size={sz}
                      variant="secondary"
                      icon="graphic_eq"
                      onClick={() => showToast(`Secondary ${sz} clicked`)}
                    >
                      Inspect
                    </PdButton>
                    <PdButton
                      size={sz}
                      variant="ghost"
                      icon="folder_open"
                      onClick={() => showToast(`Ghost ${sz} clicked`)}
                    >
                      Reveal
                    </PdButton>
                    <PdButton
                      size={sz}
                      variant="danger"
                      icon="delete"
                      onClick={() => showToast(`Danger ${sz} clicked`)}
                    >
                      Remove
                    </PdButton>
                    <PdIconButton
                      size={sz}
                      icon="favorite"
                      label="Follow Artist"
                      pill
                      active={toggleStates[sz]}
                      onClick={() =>
                        setToggleStates((s) => ({ ...s, [sz]: !s[sz] }))
                      }
                    />
                    <PdInput
                      size={sz}
                      placeholder="Filter tracks..."
                      value={searchDraft}
                      onChange={setSearchDraft}
                    />
                    <PdSelect
                      size={sz}
                      value={qualityFilter}
                      onChange={setQualityFilter}
                      options={[
                        { value: 'flac24', label: 'FLAC 24-bit', icon: 'high_quality' },
                        { value: 'flac16', label: 'FLAC 16-bit', icon: 'verified' },
                        { value: 'any', label: 'Any Lossless', icon: 'library_music' },
                      ]}
                    />
                    <PdSegmented
                      size={sz}
                      value={scopeTab}
                      onChange={setScopeTab}
                      options={[
                        { value: 'all', label: 'All' },
                        { value: 'active', label: 'Active' },
                        { value: 'done', label: 'Done' },
                      ]}
                    />
                    <div
                      style={{ height: SIZE_SPECS[sz].height }}
                      className="inline-flex items-center px-1"
                    >
                      <PdToggle
                        checked={toggleStates[sz]}
                        onChange={(v) => setToggleStates((s) => ({ ...s, [sz]: v }))}
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Tonal Surface Elevation + Concentric Radius Proof */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { name: 'surface-0', desc: 'Window canvas', bg: 'var(--pd-surface-0)' },
                { name: 'surface-1', desc: 'Sidebar & sections', bg: 'var(--pd-surface-1)' },
                { name: 'surface-2', desc: 'Cards & inputs', bg: 'var(--pd-surface-2)' },
                { name: 'surface-3', desc: 'Hover & elevated', bg: 'var(--pd-surface-3)' },
              ].map((s) => (
                <div
                  key={s.name}
                  style={{
                    backgroundColor: s.bg,
                    borderRadius: 'var(--r-lg)',
                    border: '1px solid var(--pd-hairline)',
                    padding: '14px',
                  }}
                  className="flex flex-col gap-1"
                >
                  <span className="pd-body-sm font-semibold">{s.name}</span>
                  <span className="pd-caption text-[var(--pd-ink-3)]">{s.desc}</span>
                </div>
              ))}
            </div>
          </section>

          {/* ==============================================================
              SECTION 4: Crate Highlights Hero Cards ("Useful Visual Candy")
              ============================================================== */}
          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="pd-caption text-[var(--pd-accent)] mb-1">
                  04 · Home Hero Rail ("Useful Visual Candy")
                </div>
                <h2 className="pd-display-md">Crate Highlights</h2>
              </div>
              <span className="pd-caption text-[var(--pd-ink-3)]">
                Right-click any card to test the Frosted Dynamic Context Menu
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {HIGHLIGHT_CARDS.map((card) => (
                <div
                  key={card.id}
                  onContextMenu={(e) => openContextMenu(e, card.title, 'highlight')}
                  style={{
                    borderRadius: 'var(--r-xl)',
                    background: card.gradient,
                    backgroundClip: 'padding-box',
                    minHeight: '244px',
                    padding: '16px',
                  }}
                  className="pd-highlight-card relative overflow-hidden flex flex-col justify-between text-white cursor-default"
                >
                  {/* Razor-clean inner rim overlay (eliminates 1px curved-corner gradient bleed) */}
                  <div
                    aria-hidden="true"
                    style={{
                      borderRadius: 'inherit',
                      boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.12)',
                    }}
                    className="pointer-events-none absolute inset-0 z-20"
                  />

                  {/* Layered tilted album cover art thumbnails (Noctis-inspired backdrop) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                  >
                    <div
                      style={{
                        position: 'absolute',
                        top: '-42px',
                        right: '-42px',
                        width: '150px',
                        height: '150px',
                        borderRadius: '9999px',
                        background: `radial-gradient(circle, ${card.accentDot}55 0%, transparent 70%)`,
                      }}
                    />
                    {/* Back sleeve thumbnail */}
                    <div
                      style={{
                        position: 'absolute',
                        top: '38px',
                        right: '30px',
                        width: '78px',
                        height: '78px',
                        borderRadius: '10px',
                        background: card.covers[1],
                        transform: 'rotate(-11deg)',
                        opacity: 0.62,
                        boxShadow: '0 8px 20px rgba(0, 0, 0, 0.38)',
                        border: '1px solid rgba(255, 255, 255, 0.16)',
                      }}
                    />
                    {/* Front cover art thumbnail */}
                    <div
                      style={{
                        position: 'absolute',
                        top: '46px',
                        right: '-10px',
                        width: '92px',
                        height: '92px',
                        borderRadius: '12px',
                        background: card.covers[0],
                        transform: 'rotate(11deg)',
                        opacity: 0.9,
                        boxShadow: '0 12px 28px rgba(0, 0, 0, 0.48)',
                        border: '1px solid rgba(255, 255, 255, 0.22)',
                      }}
                      className="flex items-center justify-center"
                    >
                      <div
                        style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '9999px',
                          backgroundColor: 'rgba(9, 9, 11, 0.38)',
                          border: '2px solid rgba(255, 255, 255, 0.28)',
                        }}
                      />
                    </div>
                    {/* Soft bottom scrim so typography stays crisp */}
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background:
                          'linear-gradient(180deg, rgba(9,9,11,0.06) 0%, rgba(9,9,11,0.18) 46%, rgba(9,9,11,0.72) 100%)',
                      }}
                    />
                  </div>

                  {/* Top Row: exact 32px height parity between status badge and ••• button */}
                  <div className="relative z-10 flex items-center justify-between gap-2 h-8">
                    <span
                      style={{
                        height: '32px',
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'rgba(255,255,255,0.14)',
                        backdropFilter: 'blur(12px)',
                      }}
                      className="pd-caption px-3 inline-flex items-center gap-1.5 text-white"
                    >
                      <span
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '9999px',
                          backgroundColor: card.accentDot,
                        }}
                      />
                      {card.eyebrow}
                    </span>

                    <button
                      type="button"
                      aria-label={`More options for ${card.title}`}
                      onClick={(e) => openContextMenu(e, card.title, 'highlight')}
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'rgba(0,0,0,0.32)',
                      }}
                      className="pd-press inline-flex items-center justify-center text-white/85 hover:text-white cursor-pointer shrink-0"
                    >
                      <PdIcon name="more_horiz" size={18} />
                    </button>
                  </div>

                  <div className="relative z-10 flex flex-col gap-3">
                    <div>
                      <h3 className="pd-display-md text-white leading-tight">{card.title}</h3>
                      <p className="pd-caption text-white/75 mt-1">{card.subtitle}</p>
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => showToast(`${card.cta} — ${card.title}`)}
                        style={{
                          height: 'var(--pd-h-sm)',
                          borderRadius: 'var(--r-pill)',
                          backgroundColor: 'rgba(255,255,255,0.92)',
                          color: '#0E0E11',
                          padding: '0 14px',
                        }}
                        className="pd-press inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer hover:bg-white"
                      >
                        <PdIcon name={card.ctaIcon} size={17} filled />
                        <span>{card.cta}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ==============================================================
              SECTION 5: 3-Layer Audio Telemetry Track Rows
              Concentric math: row 8px + pad 8px = 16px list; 16px + pad 12px = 28px outer
              ============================================================== */}
          <section
            style={{
              backgroundColor: 'var(--pd-surface-1)',
              borderRadius: '28px',
              padding: '12px',
            }}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 px-2 pt-1.5">
              <div>
                <div className="pd-caption text-[var(--pd-accent)] mb-1">
                  05 · 3-Layer Audio Telemetry (Press Shift+I to toggle)
                </div>
                <h2 className="pd-display-md">
                  {studioTelemetry ? 'Studio Telemetry Active' : 'Calm by Default ("Only Problems Speak")'}
                </h2>
              </div>

              <div className="flex items-center gap-3">
                <PdToggle
                  checked={studioTelemetry}
                  onChange={setStudioTelemetry}
                  label="Studio Telemetry"
                />
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--pd-surface-2)',
                borderRadius: '16px',
                padding: '8px',
              }}
              className="flex flex-col gap-1"
            >
              {SAMPLE_TRACKS.map((track) => (
                <div
                  key={track.num}
                  onContextMenu={(e) => openContextMenu(e, track.title, 'track')}
                  style={{ borderRadius: 'var(--r-sm)' }}
                  className="group flex items-center justify-between gap-3 px-3 h-12 hover:bg-[var(--pd-surface-3)] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="pd-caption pd-tabular text-[var(--pd-ink-3)] w-5 text-right shrink-0">
                      {String(track.num).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="pd-body-md font-medium truncate text-[var(--pd-ink-1)]">
                        {track.title}
                      </div>
                      <div className="pd-caption text-[var(--pd-ink-3)] truncate">
                        {track.artist}
                      </div>
                    </div>
                  </div>

                  {/* Right side: Layer 1 calm vs Layer 3 Studio Telemetry */}
                  <div className="flex items-center gap-2 shrink-0">
                    {studioTelemetry && (
                      <div className="hidden sm:flex items-center gap-1.5">
                        {track.isHiRes ? (
                          <PdBadge tone="hires">{track.bitSpec}</PdBadge>
                        ) : (
                          <PdBadge tone="neutral">
                            {track.codec} {track.bitSpec}
                          </PdBadge>
                        )}
                        <span className="pd-caption pd-tabular text-[var(--pd-ink-3)] w-[74px] text-right">
                          {track.bitrate}
                        </span>
                      </div>
                    )}

                    {/* Actionable statuses always softly appear (Layer 1) */}
                    {track.status === 'upgrade' && (
                      <PdBadge tone="warn" icon="upgrade">
                        Upgrade
                      </PdBadge>
                    )}
                    {track.status === 'suspect' && (
                      <PdBadge tone="err" icon="warning">
                        Suspect
                      </PdBadge>
                    )}
                    {studioTelemetry && track.status === 'verified' && (
                      <PdBadge tone="ok" icon="verified">
                        Verified
                      </PdBadge>
                    )}

                    <span className="pd-caption pd-tabular text-[var(--pd-ink-2)] w-11 text-right">
                      {track.duration}
                    </span>

                    <PdIconButton
                      size="sm"
                      icon="graphic_eq"
                      label={`Inspect ${track.title}`}
                      onClick={() => {
                        showToast(`Mastering Certificate — ${track.title} (${track.codec} ${track.bitSpec})`);
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
        )}
      </main>

      {/* ------------------------------------------------------------------
          Floating Frosted Mini Player Capsule (Desktop Mode Only — PD1 Spec §7.2)
          Wide Spotify-style capsule + Full Transport + Wheel-Scrollable Volume
          ------------------------------------------------------------------ */}
      {previewMode === 'desktop' && (
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center">
        <div
          style={{
            height: '56px',
            maxWidth: '820px',
            width: 'min(820px, calc(100% - 48px))',
            borderRadius: 'var(--r-pill)',
            padding: '0 10px 0 9px',
          }}
          className="pd-glass pd-pop-in pointer-events-auto flex items-center gap-3"
        >
          {/* 38x38 Cover Art */}
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: 'var(--r-pill)',
              background: selectedAlbum.gradient,
              boxShadow: '0 2px 10px var(--pd-accent-glow)',
            }}
            className="shrink-0 flex items-center justify-center"
          >
            <div
              style={{
                width: '10px',
                height: '10px',
                borderRadius: '9999px',
                backgroundColor: 'var(--pd-surface-0)',
              }}
            />
          </div>

          {/* Title + Artist */}
          <div className="min-w-0 w-[148px] shrink-0">
            <div className="pd-body-sm font-semibold truncate text-[var(--pd-ink-1)] leading-tight">
              {selectedAlbum.title}
            </div>
            <div className="pd-micro text-[var(--pd-ink-2)] truncate leading-tight mt-0.5">
              {selectedAlbum.artist}
            </div>
          </div>

          {/* Full Transport Cluster: Previous, Play/Pause, Next, Stop */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              aria-label="Previous track"
              onClick={() => stepSampleAlbum(-1)}
              className="pd-press pd-glass-row inline-flex items-center justify-center w-8 h-8 rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
            >
              <PdIcon name="skip_previous" size={20} filled />
            </button>

            <button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={() => setIsPlaying((p) => !p)}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--r-pill)',
                backgroundColor: 'var(--pd-accent)',
                color: 'var(--pd-accent-ink)',
              }}
              className="pd-press inline-flex items-center justify-center mx-0.5 shrink-0 cursor-pointer"
            >
              <PdIcon name={isPlaying ? 'pause' : 'play_arrow'} size={22} filled />
            </button>

            <button
              type="button"
              aria-label="Next track"
              onClick={() => stepSampleAlbum(1)}
              className="pd-press pd-glass-row inline-flex items-center justify-center w-8 h-8 rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
            >
              <PdIcon name="skip_next" size={20} filled />
            </button>

            <button
              type="button"
              aria-label="Stop playback"
              onClick={() => {
                setIsPlaying(false);
                setScrubSec(0);
              }}
              className="pd-press pd-glass-row inline-flex items-center justify-center w-8 h-8 rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
            >
              <PdIcon name="stop" size={20} filled />
            </button>
          </div>

          {/* Wide Spotify-style Scrub Timeline */}
          <div className="flex-1 flex items-center gap-2.5 min-w-0 px-1">
            <span className="pd-micro pd-tabular text-[var(--pd-ink-2)] w-9 text-right shrink-0">
              {formatTime(scrubSec)}
            </span>
            <input
              type="range"
              aria-label="Seek preview"
              min={0}
              max={378}
              value={scrubSec}
              onChange={(e) => setScrubSec(Number(e.target.value))}
              style={
                {
                  ['--pd-range-pct' as string]: `${((scrubSec / 378) * 100).toFixed(2)}%`,
                } as React.CSSProperties
              }
              className="pd-range flex-1 min-w-[80px]"
            />
            <span className="pd-micro pd-tabular text-[var(--pd-ink-3)] w-9 shrink-0">
              06:18
            </span>
          </div>

          {/* Wheel-Scrollable Volume Zone (±5% steps anywhere over Mute + Slider) */}
          <div
            ref={volumeZoneRef}
            title={`Volume ${muted ? 0 : volume}% — scroll mouse wheel to adjust`}
            className="hidden sm:flex items-center gap-1.5 shrink-0 px-2 py-1.5 -my-1.5 rounded-full hover:bg-[var(--pd-glass-hover)] transition-colors"
          >
            <button
              type="button"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() => setMuted((m) => !m)}
              className="pd-press inline-flex items-center justify-center w-7 h-7 rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
            >
              <PdIcon name={muted || volume === 0 ? 'volume_off' : 'volume_up'} size={18} />
            </button>
            <input
              type="range"
              aria-label="Volume"
              min={0}
              max={100}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              style={
                {
                  ['--pd-range-pct' as string]: `${muted ? 0 : volume}%`,
                } as React.CSSProperties
              }
              className="pd-range w-20"
            />
          </div>
        </div>
      </div>
      )}

      {/* ------------------------------------------------------------------
          Frosted Dynamic Context Menu (PD1 Spec §9: r-lg 16px / 8px pad / r-sm 8px)
          ------------------------------------------------------------------ */}
      {contextMenu && (
        <div
          role="menu"
          onMouseDown={(e) => e.stopPropagation()}
          onMouseLeave={() => setActiveMenuIdx(-1)}
          style={{
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
            width: '244px',
            borderRadius: 'var(--r-lg)',
            padding: '8px',
          }}
          className="pd-glass pd-pop-in fixed z-50 flex flex-col gap-0.5"
        >
          <div className="px-2.5 py-1 pd-micro text-[var(--pd-ink-3)] truncate">
            {contextMenu.subject}
          </div>
          {getContextItems(contextMenu.kind).map((item, idx) => (
            <React.Fragment key={item.id}>
              {item.dividerBefore && (
                <div
                  style={{ backgroundColor: 'var(--pd-hairline)' }}
                  className="h-px my-1 mx-1"
                />
              )}
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setActiveMenuIdx(idx)}
                onClick={() => {
                  showToast(`${item.label} — ${contextMenu.subject}`);
                  setContextMenu(null);
                }}
                style={{
                  borderRadius: 'var(--r-sm)',
                  backgroundColor:
                    activeMenuIdx === idx ? 'var(--pd-glass-hover)' : 'transparent',
                  color: item.danger ? 'var(--pd-err)' : 'var(--pd-ink-1)',
                }}
                className="flex items-center justify-between gap-2 px-2.5 h-8 text-[13px] font-medium cursor-pointer text-left transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <PdIcon
                    name={item.icon}
                    size={18}
                    filled={activeMenuIdx === idx}
                    className={item.danger ? 'text-[var(--pd-err)]' : 'text-[var(--pd-ink-2)]'}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.shortcut && (
                  <span className="pd-micro text-[var(--pd-ink-3)] shrink-0">
                    {item.shortcut}
                  </span>
                )}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Subtle Action Toast */}
      {toastMsg && (
        <div
          style={{ borderRadius: 'var(--r-pill)', padding: '8px 16px' }}
          className="pd-glass pd-pop-in fixed top-16 right-5 z-50 pd-body-sm font-medium text-[var(--pd-ink-1)]"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
