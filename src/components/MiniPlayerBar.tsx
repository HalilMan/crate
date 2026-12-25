import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useAmbientArtworkColor } from '../lib/artworkColor';
import { mediaUrl } from '../state/connection';
import { useUiPrefsStore } from '../state/uiPrefs';
import { CoverImage, Icon, MarqueeText, Slider, copyTextWithToast, openCrateContextMenu, usePresence } from '../ui';

const VOLUME_STORAGE_KEY = 'crate.player.volume.v1';

function readStoredVolume(): { volume: number; muted: boolean } {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return { volume: 0.85, muted: false };
    const parsed = JSON.parse(raw) as { volume?: unknown; muted?: unknown };
    const vol =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0, parsed.volume))
        : 0.85;
    const muted = typeof parsed.muted === 'boolean' ? parsed.muted : false;
    return { volume: vol, muted };
  } catch {
    return { volume: 0.85, muted: false };
  }
}

function writeStoredVolume(volume: number, muted: boolean) {
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify({ volume, muted }));
  } catch {
    // ignore storage quota errors
  }
}

function rgbTripletToHex(rgb: string | null): string | null {
  if (!rgb) return null;
  const parts = rgb.split(',').map((p) => Number.parseInt(p.trim(), 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`.toUpperCase();
}

export interface PlayerTrack {
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string | null;
  srcUrl: string;
  isPreview?: boolean;
  localTrackId?: number | null;
  localAlbumId?: number | null;
  catalogProvider?: string | null;
  catalogId?: string | null;
  localArtistId?: number | null;
  catalogArtistProvider?: string | null;
  catalogArtistId?: string | null;
}

let activeAudioSeekHandler: ((seconds: number) => void) | null = null;

export function seekPlayer(seconds: number): void {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (activeAudioSeekHandler) {
    activeAudioSeekHandler(clamped);
  }
  const st = usePlayerStore.getState();
  st.setProgress(clamped, st.duration);
}

interface PlayerState {
  current: PlayerTrack | null;
  queue: PlayerTrack[];
  queueIndex: number;
  playing: boolean;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  playTrack: (track: PlayerTrack, queue?: PlayerTrack[]) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  togglePlay: () => void;
  setPlaying: (v: boolean) => void;
  setProgress: (progress: number, duration: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  stop: () => void;
}

const initialAudio = readStoredVolume();

export const usePlayerStore = create<PlayerState>((set, get) => ({
  current: null,
  queue: [],
  queueIndex: -1,
  playing: false,
  progress: 0,
  duration: 0,
  volume: initialAudio.volume,
  muted: initialAudio.muted,
  playTrack: (track, queue) => {
    const cur = get().current;
    if (cur?.srcUrl === track.srcUrl) {
      set({ playing: !get().playing });
      return;
    }
    if (queue && queue.length > 0) {
      const idx = queue.findIndex((t) => t.srcUrl === track.srcUrl);
      set({
        current: track,
        queue,
        queueIndex: idx >= 0 ? idx : 0,
        playing: true,
        progress: 0,
        duration: 0,
      });
    } else {
      set({
        current: track,
        queue: [track],
        queueIndex: 0,
        playing: true,
        progress: 0,
        duration: 0,
      });
    }
  },
  nextTrack: () => {
    const { queue, queueIndex } = get();
    if (queue.length > 1 && queueIndex >= 0 && queueIndex < queue.length - 1) {
      const nextIdx = queueIndex + 1;
      set({
        current: queue[nextIdx],
        queueIndex: nextIdx,
        playing: true,
        progress: 0,
        duration: 0,
      });
    }
  },
  prevTrack: () => {
    const { queue, queueIndex } = get();
    if (queue.length > 1 && queueIndex > 0) {
      const prevIdx = queueIndex - 1;
      set({
        current: queue[prevIdx],
        queueIndex: prevIdx,
        playing: true,
        progress: 0,
        duration: 0,
      });
    }
  },
  togglePlay: () => set((s) => ({ playing: !s.playing })),
  setPlaying: (playing) => set({ playing }),
  setProgress: (progress, duration) => set({ progress, duration }),
  setVolume: (raw) => {
    const volume = Math.min(1, Math.max(0, Number(raw.toFixed(3))));
    const muted = volume === 0;
    writeStoredVolume(volume, muted);
    set({ volume, muted });
  },
  toggleMute: () => {
    const cur = get();
    const nextMuted = !cur.muted;
    const nextVolume = !nextMuted && cur.volume === 0 ? 0.5 : cur.volume;
    writeStoredVolume(nextVolume, nextMuted);
    set({ muted: nextMuted, volume: nextVolume });
  },
  stop: () => set({ current: null, playing: false, progress: 0, duration: 0 }),
}));

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * PD1 Floating Frosted Mini Player Capsule
 * - Wider Spotify-style (`max-w-[820px]`, `h-14`, `--r-pill`, `.pd-glass`)
 * - Full transport cluster: Previous / Play-Pause / Next / Stop (square `stop`, no far-right `×`)
 * - Wide `flex-1` PD1 Slider + wheel-scrollable (`±5%`) Mute + Volume zone
 */
export function MiniPlayerBar({
  onOpenAlbum,
  onOpenArtist,
  onExpand,
  compact = false,
  hidden = false,
}: {
  onOpenAlbum?: (track: PlayerTrack) => void;
  onOpenArtist?: (track: PlayerTrack) => void;
  onExpand?: () => void;
  compact?: boolean;
  hidden?: boolean;
} = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const volumeZoneRef = useRef<HTMLDivElement | null>(null);
  const lastTrackRef = useRef<PlayerTrack | null>(null);
  const swipeTouchRef = useRef<{
    startX: number;
    startY: number;
    axis: 'none' | 'x' | 'y';
    moved: boolean;
  } | null>(null);
  const suppressTapRef = useRef(false);
  const [swipeOffset, setSwipeOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [swiping, setSwiping] = useState(false);
  const {
    current,
    queue,
    queueIndex,
    playing,
    progress,
    duration,
    volume,
    muted,
    togglePlay,
    nextTrack,
    prevTrack,
    setPlaying,
    setProgress,
    setVolume,
    toggleMute,
    stop,
  } = usePlayerStore();

  if (current) {
    lastTrackRef.current = current;
  }
  const { mounted, closing } = usePresence(Boolean(current), 180);
  const displayTrack = current ?? lastTrackRef.current;

  const resolvedCover = mediaUrl(displayTrack?.coverUrl);
  const ambientRgb = useAmbientArtworkColor(mediaUrl(current?.coverUrl));

  // Feed Dynamic Color seed from active playing artwork
  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    if (!current) {
      setSeed(null, 'playing');
      return;
    }
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'playing');
  }, [current, ambientRgb]);

  useEffect(() => {
    activeAudioSeekHandler = (seconds: number) => {
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = seconds;
      }
    };
    return () => {
      activeAudioSeekHandler = null;
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted, current]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!current) {
      audio.pause();
      return;
    }
    const resolved = mediaUrl(current.srcUrl) ?? current.srcUrl;
    if (audio.src !== new URL(resolved, window.location.origin).href) {
      audio.src = resolved;
    }
    audio.volume = volume;
    audio.muted = muted;
    if (playing) {
      audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }, [current, playing, setPlaying]);

  // Wheel-scrollable volume zone (±5% steps anywhere over Mute + Slider)
  useEffect(() => {
    const el = volumeZoneRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const state = usePlayerStore.getState();
      const base = state.muted ? 0 : state.volume;
      const delta = e.deltaY < 0 ? 0.05 : -0.05;
      state.setVolume(Math.min(1, Math.max(0, base + delta)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mounted]);

  const audioEl = (
    <audio
      ref={audioRef}
      className="hidden"
      onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime, e.currentTarget.duration || 0)}
      onEnded={() => {
        if (queue.length > 1 && queueIndex >= 0 && queueIndex < queue.length - 1) nextTrack();
        else setPlaying(false);
      }}
    />
  );

  if (hidden || !mounted || !displayTrack) {
    return audioEl;
  }

  const effectiveVol = muted ? 0 : volume;
  const volPct = Math.round(effectiveVol * 100);
  const hasPrev = queue.length > 1 && queueIndex > 0;
  const hasNext = queue.length > 1 && queueIndex >= 0 && queueIndex < queue.length - 1;
  const volumeIconName =
    effectiveVol === 0 ? 'volume_off' : effectiveVol < 0.5 ? 'volume_down' : 'volume_up';

  const handlePrev = () => {
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      setProgress(0, duration);
      return;
    }
    if (hasPrev) {
      prevTrack();
    } else if (audioRef.current) {
      audioRef.current.currentTime = 0;
      setProgress(0, duration);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (progress / duration) * 100)) : 0;

  if (compact) {
    const handleCompactTouchStart = (e: React.TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      suppressTapRef.current = false;
      swipeTouchRef.current = { startX: t.clientX, startY: t.clientY, axis: 'none', moved: false };
      setSwiping(true);
    };

    const handleCompactTouchMove = (e: React.TouchEvent) => {
      const cur = swipeTouchRef.current;
      const t = e.touches[0];
      if (!cur || !t) return;
      const rawDx = t.clientX - cur.startX;
      const rawDy = t.clientY - cur.startY;
      if (cur.axis === 'none') {
        if (Math.abs(rawDx) > 8 || Math.abs(rawDy) > 8) {
          cur.axis = Math.abs(rawDx) >= Math.abs(rawDy) ? 'x' : 'y';
          cur.moved = true;
        } else {
          return;
        }
      }
      if (cur.axis === 'x') {
        setSwipeOffset({ x: Math.max(-96, Math.min(96, rawDx)), y: 0 });
      } else if (cur.axis === 'y' && rawDy > 0) {
        setSwipeOffset({ x: 0, y: Math.min(84, rawDy) });
      }
    };

    const handleCompactTouchEnd = () => {
      const cur = swipeTouchRef.current;
      swipeTouchRef.current = null;
      setSwiping(false);
      if (cur?.moved) {
        suppressTapRef.current = true;
      }
      if (cur?.axis === 'x') {
        if (swipeOffset.x < -48 && hasNext) {
          nextTrack();
        } else if (swipeOffset.x > 48) {
          handlePrev();
        }
      } else if (cur?.axis === 'y' && swipeOffset.y > 44) {
        stop();
      }
      setSwipeOffset({ x: 0, y: 0 });
    };

    const handleExpandTap = () => {
      if (suppressTapRef.current) {
        suppressTapRef.current = false;
        return;
      }
      onExpand?.();
    };

    return (
      <div
        style={{
          bottom:
            'calc(var(--p1a-nav-h, 68px) + var(--p1a-safe-bottom, env(safe-area-inset-bottom, 0px)) + var(--p1a-mini-gap, 8px))',
          left: 'var(--p1a-gutter, 16px)',
          right: 'var(--p1a-gutter, 16px)',
        }}
        className="pointer-events-none fixed z-30 flex justify-center"
      >
        {audioEl}
        <div
          onTouchStart={handleCompactTouchStart}
          onTouchMove={handleCompactTouchMove}
          onTouchEnd={handleCompactTouchEnd}
          onTouchCancel={handleCompactTouchEnd}
          style={{
            height: 'var(--p1a-mini-h, 60px)',
            borderRadius: 'var(--r-lg)',
            padding: '8px',
            transform:
              swipeOffset.x !== 0 || swipeOffset.y !== 0
                ? `translate3d(${swipeOffset.x.toFixed(1)}px, ${swipeOffset.y.toFixed(1)}px, 0)`
                : undefined,
            opacity:
              swipeOffset.y > 0 ? Math.max(0.35, 1 - swipeOffset.y / 110) : undefined,
            transition: swiping
              ? 'none'
              : 'transform 200ms var(--pd-ease-decel), opacity 180ms ease',
          }}
          className={`pd-glass ${
            closing ? 'pd-mini-out pointer-events-none' : 'pd-pop-in pointer-events-auto'
          } relative flex w-full max-w-lg items-center gap-2.5 overflow-hidden`}
        >
          <button
            type="button"
            onClick={handleExpandTap}
            aria-label={`Expand Now Playing: ${displayTrack.title}`}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
          >
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: 'var(--r-sm)',
                boxShadow: '0 2px 10px var(--pd-accent-glow)',
              }}
              className="shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
            >
              <CoverImage
                src={resolvedCover}
                alt={displayTrack.title}
                radius="sm"
                loading="eager"
                fallbackIconName="album"
                fallbackIconSize={20}
                className="h-full w-full object-cover"
              />
            </div>

            <div className="min-w-0 flex-1">
              <MarqueeText
                as="p"
                className="pd-body-md font-semibold leading-tight text-[var(--pd-ink-1)]"
              >
                {displayTrack.title}
              </MarqueeText>
              <p className="pd-caption mt-0.5 truncate leading-tight text-[var(--pd-ink-2)]">
                {displayTrack.artist}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              className="pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center cursor-pointer"
            >
              <span
                style={{
                  borderRadius: 'var(--r-pill)',
                  backgroundColor: 'var(--pd-accent)',
                  color: 'var(--pd-accent-ink)',
                }}
                className="inline-flex h-9 w-9 items-center justify-center"
              >
                <Icon name={playing ? 'pause' : 'play_arrow'} size={22} filled />
              </span>
            </button>
            <button
              type="button"
              aria-label="Next track"
              disabled={!hasNext}
              onClick={(e) => {
                e.stopPropagation();
                nextTrack();
              }}
              className={`pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                hasNext
                  ? 'pd-glass-row text-[var(--pd-ink-1)] cursor-pointer'
                  : 'text-[var(--pd-ink-3)] opacity-40'
              }`}
            >
              <Icon name="skip_next" size={22} filled />
            </button>
          </div>

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[var(--pd-hairline)]">
            <div
              style={{ width: `${progressPct}%`, backgroundColor: 'var(--pd-accent)' }}
              className="h-full transition-[width] duration-200"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex justify-center">
      {audioEl}

      <div
        style={{
          height: '56px',
          maxWidth: '820px',
          width: 'min(820px, calc(100% - 48px))',
          borderRadius: 'var(--r-pill)',
          padding: '0 10px 0 9px',
        }}
        className={`pd-glass ${
          closing ? 'pd-mini-out pointer-events-none' : 'pd-pop-in pointer-events-auto'
        } flex items-center gap-3`}
      >
        {/* 38x38 Cover Art + Separate Clickable Title (Album) & Artist (Artist Detail) */}
        {(() => {
          const canOpenAlbum = Boolean(
            onOpenAlbum &&
              (displayTrack.localAlbumId ||
                (displayTrack.catalogProvider && displayTrack.catalogId)),
          );
          const canOpenArtist = Boolean(onOpenArtist && displayTrack.artist.trim());
          const albumTitle = displayTrack.album?.trim() || displayTrack.title.trim();
          const albumTooltip =
            canOpenAlbum && albumTitle ? `Open album: ${albumTitle}` : undefined;
          const artistTooltip = canOpenArtist
            ? `Open artist: ${displayTrack.artist.trim()}`
            : undefined;

          return (
            <div
              onContextMenu={(e) =>
                openCrateContextMenu(
                  e,
                  [
                    ...(canOpenAlbum
                      ? [
                          {
                            label: 'Open Album',
                            icon: 'album',
                            onSelect: () => onOpenAlbum!(displayTrack),
                          },
                        ]
                      : []),
                    ...(canOpenArtist
                      ? [
                          {
                            label: 'Open Artist',
                            icon: 'person',
                            onSelect: () => onOpenArtist!(displayTrack),
                          },
                        ]
                      : []),
                    ...(canOpenAlbum || canOpenArtist ? [{ type: 'separator' as const }] : []),
                    {
                      label: 'Copy Track & Artist',
                      icon: 'content_copy',
                      onSelect: () =>
                        void copyTextWithToast(
                          `${displayTrack.artist} — ${displayTrack.title}`,
                          'Copied track',
                        ),
                    },
                    ...(displayTrack.album
                      ? [
                          {
                            label: 'Copy Album Title',
                            icon: 'album',
                            onSelect: () =>
                              void copyTextWithToast(displayTrack.album!, 'Copied album'),
                          },
                        ]
                      : []),
                  ],
                  displayTrack.title,
                )
              }
              className="flex min-w-0 w-[186px] shrink-0 items-center gap-2.5"
            >
              <button
                type="button"
                disabled={!canOpenAlbum}
                onClick={() => {
                  if (canOpenAlbum) onOpenAlbum!(displayTrack);
                }}
                data-pd-tooltip={albumTooltip}
                aria-label={albumTooltip ?? displayTrack.title}
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--r-pill)',
                  boxShadow: '0 2px 10px var(--pd-accent-glow)',
                }}
                className={`shrink-0 overflow-hidden bg-[var(--pd-surface-3)] transition-[filter,transform] ${
                  canOpenAlbum
                    ? 'pd-press cursor-pointer hover:brightness-110'
                    : 'cursor-default'
                }`}
              >
                <CoverImage
                  src={resolvedCover}
                  alt={displayTrack.title}
                  radius="pill"
                  loading="eager"
                  fallbackIconName="album"
                  fallbackIconSize={18}
                  className="h-full w-full object-cover"
                />
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {canOpenAlbum ? (
                    <button
                      type="button"
                      onClick={() => onOpenAlbum!(displayTrack)}
                      data-pd-tooltip={albumTooltip}
                      className="selectable pd-body-sm min-w-0 truncate text-left font-semibold leading-tight text-[var(--pd-ink-1)] transition-[color,filter] hover:underline hover:brightness-110 cursor-pointer"
                    >
                      {displayTrack.title}
                    </button>
                  ) : (
                    <p className="selectable pd-body-sm truncate font-semibold leading-tight text-[var(--pd-ink-1)]">
                      {displayTrack.title}
                    </p>
                  )}
                  {displayTrack.isPreview && (
                    <span
                      style={{
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'var(--pd-surface-3)',
                        color: 'var(--pd-ink-2)',
                      }}
                      className="pd-micro pd-tabular shrink-0 px-1.5 py-0.5 text-[10px] leading-none"
                    >
                      30s
                    </span>
                  )}
                </div>
                {canOpenArtist ? (
                  <button
                    type="button"
                    onClick={() => onOpenArtist!(displayTrack)}
                    data-pd-tooltip={artistTooltip}
                    className="pd-micro mt-0.5 block max-w-full truncate text-left leading-tight text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)] hover:underline cursor-pointer"
                  >
                    {displayTrack.artist}
                  </button>
                ) : (
                  <p className="pd-micro mt-0.5 truncate leading-tight text-[var(--pd-ink-2)]">
                    {displayTrack.artist}
                  </p>
                )}
              </div>
            </div>
          );
        })()}

        {/* Full Transport Cluster: Previous / Play-Pause / Next / Stop */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Previous track"
            title="Previous"
            onClick={handlePrev}
            className="pd-press pd-glass-row inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
          >
            <Icon name="skip_previous" size={20} filled />
          </button>

          <button
            type="button"
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            onClick={togglePlay}
            style={{
              width: '38px',
              height: '38px',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-accent)',
              color: 'var(--pd-accent-ink)',
            }}
            className="pd-press mx-0.5 inline-flex shrink-0 items-center justify-center cursor-pointer hover:brightness-110"
          >
            <Icon name={playing ? 'pause' : 'play_arrow'} size={22} filled />
          </button>

          <button
            type="button"
            aria-label="Next track"
            title="Next"
            disabled={!hasNext}
            onClick={nextTrack}
            className={`pd-press inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
              hasNext
                ? 'pd-glass-row text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer'
                : 'cursor-not-allowed text-[var(--pd-ink-3)] opacity-40'
            }`}
          >
            <Icon name="skip_next" size={20} filled />
          </button>

          <button
            type="button"
            aria-label="Stop playback"
            title="Stop"
            onClick={stop}
            className="pd-press pd-glass-row inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
          >
            <Icon name="stop" size={20} filled />
          </button>
        </div>

        {/* Wide Spotify-style Scrub Timeline */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-1">
          <span className="pd-micro pd-tabular w-9 shrink-0 text-right text-[var(--pd-ink-2)]">
            {fmtSec(progress)}
          </span>
          <Slider
            aria-label="Seek"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={duration > 0 ? Math.min(duration, progress) : 0}
            onChange={(val) => {
              if (!audioRef.current || duration <= 0) return;
              audioRef.current.currentTime = val;
              setProgress(val, duration);
            }}
            className="min-w-[80px] flex-1"
          />
          <span className="pd-micro pd-tabular w-9 shrink-0 text-[var(--pd-ink-3)]">
            {fmtSec(duration)}
          </span>
        </div>

        {/* Wheel-Scrollable Volume Zone (±5% steps anywhere over Mute + Slider) */}
        <div
          ref={volumeZoneRef}
          title={`Volume ${volPct}% — scroll mouse wheel to adjust`}
          className="flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 -my-1.5 transition-colors hover:bg-[var(--pd-glass-hover)]"
        >
          <button
            type="button"
            aria-label={muted ? 'Unmute' : 'Mute'}
            title={muted ? 'Unmute' : 'Mute'}
            onClick={toggleMute}
            className="pd-press inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--pd-ink-2)] hover:text-[var(--pd-ink-1)] cursor-pointer transition-colors"
          >
            <Icon name={volumeIconName} size={18} />
          </button>
          <Slider
            aria-label="Volume"
            min={0}
            max={100}
            step={1}
            value={volPct}
            onChange={(v) => setVolume(v / 100)}
            className="w-20"
          />
        </div>
      </div>
    </div>
  );
}
