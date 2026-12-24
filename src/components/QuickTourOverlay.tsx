import { useEffect, useLayoutEffect, useState } from 'react';
import { Button, IconButton } from '../ui';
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
    title: 'Home — Your Crate Highlights',
    description:
      'See new drops from followed artists, almost-complete records ready to finish, lossless upgrades, and recently added albums at a glance.',
  },
  {
    targetId: 'dig',
    title: 'Search — Catalog, Playlists & Soulseek',
    description:
      'Search the music catalog or direct Soulseek peers, import Spotify, Apple Music, and Deezer playlists, and grab verified lossless tracks.',
  },
  {
    targetId: 'shelf',
    title: 'Library, Wanted & Mastering',
    description:
      'Browse albums and artists, scan missing tracks across your discographies, and inspect or upgrade audio quality with one click.',
  },
  {
    targetId: 'deck',
    title: 'Downloads — Transfers & Quality Proof',
    description:
      'Track live downloads, switch peers on the fly, review flagged files, or open any track’s Mastering Certificate.',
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
    const cardW = 368;
    const left = Math.min(
      Math.max(16, rect.right + 16),
      window.innerWidth - cardW - 16,
    );
    const top = Math.min(
      Math.max(16, rect.top - 8),
      window.innerHeight - 220,
    );
    return { left: `${left}px`, top: `${top}px` };
  })();

  return (
    <div className="fixed inset-0 z-[95]" aria-live="polite">
      {/* Soft dimming backdrop */}
      <div className="fixed inset-0 bg-black/55 backdrop-blur-[2px]" onClick={finish} />

      {/* Highlight ring around active target */}
      {rect && (
        <div
          aria-hidden="true"
          style={{
            left: `${Math.max(4, rect.left - 5)}px`,
            top: `${Math.max(4, rect.top - 5)}px`,
            width: `${rect.width + 10}px`,
            height: `${rect.height + 10}px`,
            borderRadius: 'var(--r-pill)',
            boxShadow: '0 0 0 2px var(--pd-accent), 0 0 0 9999px rgba(0, 0, 0, 0.22)',
          }}
          className="pointer-events-none fixed z-[96] transition-all duration-200"
        />
      )}

      {/* Floating frosted coach-mark card */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={stop.title}
        style={{
          ...cardStyle,
          borderRadius: 'var(--r-xl)',
        }}
        className="pd-glass pd-pop-in fixed z-[97] w-[calc(100vw-2rem)] max-w-[368px] p-5"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="pd-micro pd-tabular" style={{ color: 'var(--pd-accent)' }}>
              Step {tourStep + 1} of {TOUR_STOPS.length}
            </p>
            <h3 className="pd-heading-sm mt-1 text-[var(--pd-ink-1)]">{stop.title}</h3>
          </div>
          <IconButton
            size="sm"
            variant="ghost"
            icon="close"
            label="Skip tour"
            pill
            onClick={finish}
          />
        </div>

        <p className="pd-body-sm mt-2 text-[var(--pd-ink-2)]">{stop.description}</p>

        <div className="mt-5 flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={finish}>
            Skip tour
          </Button>
          <div className="flex items-center gap-2">
            {tourStep > 0 && (
              <Button
                size="sm"
                variant="secondary"
                icon="arrow_back"
                onClick={() => setTourStep(tourStep - 1)}
              >
                Back
              </Button>
            )}
            {tourStep < TOUR_STOPS.length - 1 ? (
              <Button
                size="sm"
                variant="primary"
                iconRight="arrow_forward"
                onClick={() => setTourStep(tourStep + 1)}
              >
                Next
              </Button>
            ) : (
              <Button size="sm" variant="primary" icon="check" onClick={finish}>
                Done
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
