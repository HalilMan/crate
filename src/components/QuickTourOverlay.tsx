import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, X } from '@phosphor-icons/react';
import { useUiPrefsStore } from '../state/uiPrefs';

export const TOUR_SEEN_KEY = 'crate.tour_seen.v1';

interface TourStop {
  targetId: 'desk' | 'dig' | 'shelf' | 'deck';
  title: string;
  description: string;
}

const TOUR_STOPS: TourStop[] = [
  {
    targetId: 'desk',
    title: 'Desk — Your Archive Pulse',
    description:
      'Monitor lossless health, New Drops from followed artists, incomplete albums ready to pack-grab, and live download throughput at a glance.',
  },
  {
    targetId: 'dig',
    title: 'Dig — Smart Catalog & Peer Search',
    description:
      'Search Deezer/MusicBrainz or direct Soulseek peers, import public Spotify & Apple Music playlists, and grab verified lossless tracks.',
  },
  {
    targetId: 'shelf',
    title: 'Shelf & Wanted — Library & DSP Lab',
    description:
      'Browse albums and artists, scan missing tracks across your discographies, and upgrade lossy MP3s through automated FFT inspection.',
  },
  {
    targetId: 'deck',
    title: 'Tape Deck — Transfers & Mastering Proof',
    description:
      'Inspect live downloads, switch peers cleanly on the fly, approve borderline masters, or click any stamp to inspect its FFT Mastering Certificate.',
  },
];

export function markTourSeen() {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function QuickTourOverlay() {
  const tourOpen = useUiPrefsStore((s) => s.tourOpen);
  const tourStep = useUiPrefsStore((s) => s.tourStep);
  const setTourStep = useUiPrefsStore((s) => s.setTourStep);
  const closeTour = useUiPrefsStore((s) => s.closeTour);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const stop = TOUR_STOPS[tourStep] ?? TOUR_STOPS[0];

  useLayoutEffect(() => {
    if (!tourOpen) return;
    const measure = () => {
      const el = document.querySelector(`[data-tour-id="${stop.targetId}"]`);
      if (el instanceof HTMLElement) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setRect(r);
          return;
        }
      }
      setRect(null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [tourOpen, stop.targetId]);

  useEffect(() => {
    if (!tourOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markTourSeen();
        closeTour();
      } else if (e.key === 'ArrowRight') {
        if (tourStep < TOUR_STOPS.length - 1) setTourStep(tourStep + 1);
      } else if (e.key === 'ArrowLeft') {
        if (tourStep > 0) setTourStep(tourStep - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tourOpen, tourStep, setTourStep, closeTour]);

  if (!tourOpen) return null;

  const finish = () => {
    markTourSeen();
    closeTour();
  };

  // Position floating card cleanly near anchor or center on narrow screens
  const cardStyle: React.CSSProperties = (() => {
    if (!rect || typeof window === 'undefined' || window.innerWidth < 640) {
      return {
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
      };
    }
    const cardW = 360;
    const left = Math.min(
      Math.max(16, rect.left + rect.width / 2 - cardW / 2),
      window.innerWidth - cardW - 16,
    );
    const placeAbove = rect.top > window.innerHeight * 0.65;
    return placeAbove
      ? { left: `${left}px`, bottom: `${window.innerHeight - rect.top + 14}px` }
      : { left: `${left}px`, top: `${rect.bottom + 14}px` };
  })();

  return (
    <div className="fixed inset-0 z-50" aria-live="polite">
      {/* Soft dimming backdrop */}
      <div className="crate-backdrop-in fixed inset-0 bg-black/55" onClick={finish} />

      {/* Highlight ring around active target */}
      {rect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 rounded-xl ring-2 ring-accent shadow-[0_0_0_9999px_rgba(0,0,0,0.22)] transition-all duration-200"
          style={{
            left: `${Math.max(4, rect.left - 5)}px`,
            top: `${Math.max(4, rect.top - 5)}px`,
            width: `${rect.width + 10}px`,
            height: `${rect.height + 10}px`,
          }}
        />
      )}

      {/* Floating coach-mark card */}
      <div
        className="crate-modal-in fixed z-[51] w-[calc(100vw-2rem)] max-w-[360px] rounded-2xl border border-hairline-strong bg-rail p-4 shadow-2xl"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-mono-spec text-[11px] font-medium text-accent">
              Step {tourStep + 1} of {TOUR_STOPS.length}
            </p>
            <h3 className="mt-0.5 text-[15.5px] font-semibold text-ink">{stop.title}</h3>
          </div>
          <button
            type="button"
            onClick={finish}
            className="crate-press rounded-lg p-1 text-muted hover:bg-hover hover:text-ink"
            aria-label="Skip tour"
          >
            <X size={16} weight="regular" />
          </button>
        </div>

        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{stop.description}</p>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={finish}
            className="text-[12px] font-medium text-muted hover:text-ink-2"
          >
            Skip tour
          </button>
          <div className="flex items-center gap-1.5">
            {tourStep > 0 && (
              <button
                type="button"
                onClick={() => setTourStep(tourStep - 1)}
                className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
              >
                <ArrowLeft size={14} weight="regular" />
                Back
              </button>
            )}
            {tourStep < TOUR_STOPS.length - 1 ? (
              <button
                type="button"
                onClick={() => setTourStep(tourStep + 1)}
                className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] bg-accent px-3 text-[12px] font-medium text-accent-ink hover:bg-accent/90"
              >
                Next
                <ArrowRight size={14} weight="regular" />
              </button>
            ) : (
              <button
                type="button"
                onClick={finish}
                className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] bg-sage px-3 text-[12px] font-medium text-canvas hover:bg-sage/90"
              >
                <Check size={14} weight="regular" />
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
