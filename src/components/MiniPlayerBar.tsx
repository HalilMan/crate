import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { Copy, Disc3, Volume1, Volume2, VolumeX, X } from 'lucide-react';
import { mediaUrl } from '../state/connection';
import { copyTextWithToast, openCrateContextMenu } from './ContextMenu';
import { CoverImage } from './CoverImage';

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

export interface PlayerTrack {
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string | null;
  srcUrl: string;
  isPreview?: boolean;
}

interface PlayerState {
  current: PlayerTrack | null;
  playing: boolean;
  progress: number;
  duration: number;
  volume: number;
  muted: boolean;
  playTrack: (track: PlayerTrack) => void;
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
  playing: false,
  progress: 0,
  duration: 0,
  volume: initialAudio.volume,
  muted: initialAudio.muted,
  playTrack: (track) => {
    const cur = get().current;
    if (cur?.srcUrl === track.srcUrl) {
      set({ playing: !get().playing });
    } else {
      set({ current: track, playing: true, progress: 0, duration: 0 });
    }
  },
  togglePlay: () => set((s) => ({ playing: !s.playing })),
  setPlaying: (playing) => set({ playing }),
  setProgress: (progress, duration) => set({ progress, duration }),
  setVolume: (raw) => {
    const volume = Math.min(1, Math.max(0, raw));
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

export function MiniPlayerBar() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const {
    current,
    playing,
    progress,
    duration,
    volume,
    muted,
    togglePlay,
    setPlaying,
    setProgress,
    setVolume,
    toggleMute,
    stop,
  } = usePlayerStore();

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted, current]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !current) return;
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

  if (!current) {
    return <audio ref={audioRef} className="hidden" />;
  }

  const resolvedCover = mediaUrl(current.coverUrl);
  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  const effectiveVol = muted ? 0 : volume;

  const VolumeIcon = effectiveVol === 0 ? VolumeX : effectiveVol < 0.5 ? Volume1 : Volume2;

  return (
    <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] z-40 h-14 border-t border-hairline-strong bg-rail sm:bottom-0">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime, e.currentTarget.duration || 0)}
        onEnded={() => setPlaying(false)}
      />

      {/* Flush 2px top-seam seek bar (expands to 4px on hover) */}
      <div
        onClick={(e) => {
          if (!audioRef.current || duration <= 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          audioRef.current.currentTime = ratio * duration;
        }}
        role="slider"
        aria-label="Seek"
        aria-valuenow={Math.round(progress)}
        aria-valuemax={Math.round(duration || 100)}
        className="group absolute inset-x-0 -top-1.5 z-10 h-3 cursor-pointer"
      >
        <div className="absolute inset-x-0 top-1.5 h-[2px] bg-hairline transition-[height] duration-150 group-hover:h-[4px]">
          <div
            className="h-full bg-accent transition-[width] duration-100"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* 3-Column Docked Console Row */}
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 lg:px-8">
        {/* Left: Cover + Track Info */}
        <div
          onContextMenu={(e) =>
            openCrateContextMenu(e, [
              {
                label: 'Copy Track & Artist',
                icon: <Copy className="h-3.5 w-3.5" />,
                onSelect: () => void copyTextWithToast(`${current.artist} — ${current.title}`, 'Copied track'),
              },
              ...(current.album
                ? [
                    {
                      label: 'Copy Album Title',
                      icon: <Copy className="h-3.5 w-3.5" />,
                      onSelect: () => void copyTextWithToast(current.album!, 'Copied album'),
                    },
                  ]
                : []),
            ])
          }
          className="flex min-w-0 flex-1 items-center gap-3"
        >
          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-[4px] border border-hairline bg-desk">
            <CoverImage
              src={resolvedCover}
              alt={current.title}
              loading="eager"
              className="h-full w-full object-cover"
              fallbackIcon={<Disc3 strokeWidth={1.5} className="h-4 w-4" />}
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="selectable truncate text-[13px] font-medium leading-tight text-ink">
                {current.title}
              </p>
              {current.isPreview && (
                <span className="shrink-0 rounded-[4px] border border-hairline bg-desk px-1.5 py-0.5 font-mono-spec text-[10px] leading-none uppercase text-ink-2">
                  30s
                </span>
              )}
            </div>
            <p className="truncate text-[12px] leading-tight text-ink-2">
              {current.artist}
              {current.album ? ` · ${current.album}` : ''}
            </p>
          </div>
        </div>

        {/* Center: Transport + Tabular Timestamps */}
        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden w-10 text-right font-mono-spec text-[11px] text-ink-2 sm:inline">
            {fmtSec(progress)}
          </span>
          <button
            type="button"
            onClick={togglePlay}
            className="crate-press flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-accent text-accent-ink hover:opacity-90"
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? (
              <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                <rect x="3.5" y="2.5" width="3" height="11" rx="0.75" />
                <rect x="9.5" y="2.5" width="3" height="11" rx="0.75" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true">
                <path d="M4.25 2.75a.75.75 0 0 1 1.13-.65l8.25 5.25a.75.75 0 0 1 0 1.3l-8.25 5.25a.75.75 0 0 1-1.13-.65v-10.5Z" />
              </svg>
            )}
          </button>
          <span className="hidden w-10 font-mono-spec text-[11px] text-muted sm:inline">
            {fmtSec(duration)}
          </span>
        </div>

        {/* Right: Volume Control + Close */}
        <div className="flex shrink-0 items-center justify-end gap-2 sm:flex-1">
          <div className="hidden items-center gap-1.5 sm:flex">
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute' : 'Mute'}
              aria-label={muted ? 'Unmute' : 'Mute'}
              className="crate-press flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-2 hover:bg-hover hover:text-ink"
            >
              <VolumeIcon strokeWidth={1.5} className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={effectiveVol}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Volume"
              className="crate-range w-[84px]"
            />
          </div>

          <button
            type="button"
            onClick={stop}
            className="crate-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted hover:bg-hover hover:text-ink"
            title="Close player"
            aria-label="Close player"
          >
            <X strokeWidth={1.5} className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
