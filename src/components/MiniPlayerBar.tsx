import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { Pause, Play, Volume2, X } from 'lucide-react';
import { mediaUrl } from '../state/connection';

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
  playTrack: (track: PlayerTrack) => void;
  togglePlay: () => void;
  setPlaying: (v: boolean) => void;
  setProgress: (progress: number, duration: number) => void;
  stop: () => void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  current: null,
  playing: false,
  progress: 0,
  duration: 0,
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
  const { current, playing, progress, duration, togglePlay, setPlaying, setProgress, stop } =
    usePlayerStore();

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !current) return;
    const resolved = mediaUrl(current.srcUrl) ?? current.srcUrl;
    if (audio.src !== new URL(resolved, window.location.origin).href) {
      audio.src = resolved;
    }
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

  return (
    <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-40 w-[calc(100%-24px)] max-w-xl -translate-x-1/2 rounded-2xl border border-hairline-strong bg-rail/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl md:bottom-4">
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime, e.currentTarget.duration || 0)}
        onEnded={() => setPlaying(false)}
      />
      <div className="flex items-center gap-3">
        {resolvedCover ? (
          <img
            src={resolvedCover}
            alt={current.title}
            className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-hairline"
          />
        ) : (
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-desk text-ink-2">
            <Volume2 className="h-4 w-4" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-[13px] font-medium text-ink">{current.title}</p>
            {current.isPreview && (
              <span className="shrink-0 rounded border border-hairline bg-desk px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-ink-2">
                30s
              </span>
            )}
          </div>
          <p className="truncate text-[12px] text-ink-2">
            {current.artist}
            {current.album ? ` · ${current.album}` : ''}
          </p>
          <div className="mt-1 flex items-center gap-2">
            <span className="font-mono-spec text-[10.5px] text-muted">{fmtSec(progress)}</span>
            <div
              onClick={(e) => {
                if (!audioRef.current || duration <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                audioRef.current.currentTime = ratio * duration;
              }}
              className="relative h-1 flex-1 cursor-pointer overflow-hidden rounded-full bg-ink/[0.08]"
              role="slider"
              aria-label="Seek"
              aria-valuenow={Math.round(progress)}
              aria-valuemax={Math.round(duration || 100)}
            >
              <div
                className="h-full rounded-full bg-accent transition-all duration-150"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="font-mono-spec text-[10.5px] text-muted">{fmtSec(duration)}</span>
          </div>
        </div>

        <button
          onClick={togglePlay}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink transition-colors duration-150 hover:bg-accent/90"
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-0.5" />}
        </button>
        <button
          onClick={stop}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-hover hover:text-ink"
          title="Close player"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
