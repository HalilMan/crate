import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client';
import {
  seekPlayer,
  usePlayerStore,
  type PlayerTrack,
} from '../components/MiniPlayerBar';
import { useAmbientArtworkColor } from '../lib/artworkColor';
import { mediaUrl, useConnectionStore } from '../state/connection';
import { useDownloadsUiStore } from '../state/downloadsUi';
import {
  ArtworkLightbox,
  CoverImage,
  Icon,
  IconButton,
  MarqueeText,
  Slider,
  copyTextWithToast,
  usePresence,
} from '../ui';
import {
  MobileActionSheet,
  type MobileActionSheetItem,
  type MobileCertPayload,
} from './MobileSheets';

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function extractLocalTrackId(track: PlayerTrack | null): number | null {
  if (!track) return null;
  if (typeof track.localTrackId === 'number' && Number.isFinite(track.localTrackId)) {
    return track.localTrackId;
  }
  const match = track.srcUrl.match(/\/api\/v1\/stream\/local\/(\d+)/i);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function MobilePlayerSheet({
  open,
  onClose,
  onOpenAlbum,
  onOpenArtist,
  onOpenCert,
}: {
  open: boolean;
  onClose: () => void;
  onOpenAlbum: (track: PlayerTrack) => void;
  onOpenArtist: (track: PlayerTrack) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const {
    current,
    queue,
    queueIndex,
    playing,
    progress,
    duration,
    togglePlay,
    nextTrack,
    prevTrack,
    stop,
  } = usePlayerStore();
  const isOnline = useConnectionStore((s) => s.pcStatus === 'online');
  const pushToast = useDownloadsUiStore((s) => s.pushToast);

  const lastTrackRef = useRef<PlayerTrack | null>(null);
  if (current) lastTrackRef.current = current;
  const isActive = open && Boolean(current);
  const { mounted, closing } = usePresence(isActive, 200);
  const displayTrack = current ?? lastTrackRef.current;

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef<{
    startY: number;
    startTime: number;
    active: boolean;
  } | null>(null);

  const resolvedCover = mediaUrl(displayTrack?.coverUrl);
  const ambientRgb = useAmbientArtworkColor(resolvedCover);

  useEffect(() => {
    if (!isActive) {
      setDragY(0);
      setDragging(false);
      touchRef.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxOpen) {
          setLightboxOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, lightboxOpen, onClose]);

  const handleOpenCert = useCallback(async () => {
    if (!displayTrack || auditing) return;
    const localTrackId = extractLocalTrackId(displayTrack);
    if (!localTrackId || !isOnline) return;
    setAuditing(true);
    try {
      const res = await api.auditLocalTrack(localTrackId);
      onOpenCert({
        title: displayTrack.title,
        artist: displayTrack.artist,
        album: displayTrack.album,
        report: res.report,
      });
    } catch (err) {
      pushToast({
        title: 'Mastering audit failed',
        subtitle: (err as Error).message || 'Could not inspect audio file',
        tone: 'error',
      });
    } finally {
      setAuditing(false);
    }
  }, [displayTrack, auditing, isOnline, onOpenCert, pushToast]);

  if (!mounted || !displayTrack) return null;

  const hasPrev = queue.length > 1 && queueIndex > 0;
  const hasNext = queue.length > 1 && queueIndex >= 0 && queueIndex < queue.length - 1;

  const canOpenAlbum = Boolean(
    displayTrack.localAlbumId || (displayTrack.catalogProvider && displayTrack.catalogId),
  );
  const canOpenArtist = Boolean(
    displayTrack.localArtistId ||
      (displayTrack.catalogArtistProvider && displayTrack.catalogArtistId) ||
      displayTrack.artist.trim(),
  );
  const localTrackId = extractLocalTrackId(displayTrack);
  const canInspectCert = Boolean(localTrackId && isOnline && !displayTrack.isPreview);

  const handlePrev = () => {
    if (progress > 3) {
      seekPlayer(0);
      return;
    }
    if (hasPrev) {
      prevTrack();
    } else {
      seekPlayer(0);
    }
  };

  const handleStop = () => {
    stop();
    onClose();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input[type="range"]')) {
      touchRef.current = null;
      return;
    }
    const atTop = (scrollRef.current?.scrollTop ?? 0) <= 0;
    if (!atTop) {
      touchRef.current = null;
      return;
    }
    const y = e.touches[0]?.clientY ?? 0;
    touchRef.current = { startY: y, startTime: performance.now(), active: false };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const cur = touchRef.current;
    if (!cur) return;
    const rawDy = (e.touches[0]?.clientY ?? 0) - cur.startY;
    if (!cur.active) {
      const atTop = (scrollRef.current?.scrollTop ?? 0) <= 0;
      if (atTop && rawDy > 8) {
        cur.active = true;
        cur.startY = e.touches[0]?.clientY ?? cur.startY;
        cur.startTime = performance.now();
        setDragging(true);
      } else if (rawDy < -8) {
        touchRef.current = null;
        return;
      } else {
        return;
      }
    }
    const dy = (e.touches[0]?.clientY ?? 0) - cur.startY;
    setDragY(dy < 0 ? dy * 0.18 : dy);
  };

  const handleTouchEnd = () => {
    const cur = touchRef.current;
    if (!cur) return;
    const wasActive = cur.active;
    const elapsed = Math.max(1, performance.now() - cur.startTime);
    const velocity = dragY / elapsed;
    const shouldDismiss = wasActive && (dragY > 110 || (dragY > 40 && velocity > 0.55));
    touchRef.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldDismiss) {
      onClose();
    }
  };

  const overflowActions: MobileActionSheetItem[] = [
    ...(canOpenAlbum
      ? [
          {
            label: 'Open Album',
            icon: 'album',
            onSelect: () => {
              onClose();
              onOpenAlbum(displayTrack);
            },
          },
        ]
      : []),
    ...(canOpenArtist
      ? [
          {
            label: 'Open Artist',
            icon: 'person',
            onSelect: () => {
              onClose();
              onOpenArtist(displayTrack);
            },
          },
        ]
      : []),
    ...(canInspectCert
      ? [
          {
            label: 'Mastering Certificate',
            icon: 'graphic_eq',
            onSelect: () => void handleOpenCert(),
          },
        ]
      : []),
    {
      label: 'Copy Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(`${displayTrack.artist} — ${displayTrack.title}`, 'Copied track'),
    },
  ];

  const sheetOpacity = Math.max(0.45, 1 - Math.max(0, dragY) / 540);

  const sheet = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Now Playing: ${displayTrack.title}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        backgroundColor: 'var(--pd-surface-0)',
        backgroundImage: ambientRgb
          ? `radial-gradient(ellipse 110% 60% at 50% 0%, rgba(${ambientRgb}, 0.34), transparent 72%), linear-gradient(180deg, rgba(${ambientRgb}, 0.12) 0%, transparent 48%)`
          : `radial-gradient(ellipse 110% 60% at 50% 0%, var(--pd-accent-soft), transparent 72%)`,
        transform: dragY !== 0 ? `translate3d(0, ${dragY.toFixed(1)}px, 0)` : undefined,
        opacity: dragY > 0 ? sheetOpacity : undefined,
        transition: dragging
          ? 'none'
          : 'transform 220ms var(--pd-ease-decel), opacity 180ms ease',
      }}
      className={`${
        closing ? 'pd-sheet-out-bottom pointer-events-none' : dragY === 0 && !dragging ? 'pd-sheet-in-bottom' : ''
      } fixed inset-0 z-[90] flex h-[100dvh] w-full flex-col overflow-hidden text-[var(--pd-ink-1)]`}
    >
      {/* Top Drag Handle & Header Bar */}
      <div
        style={{
          paddingTop: 'calc(var(--p1a-safe-top, env(safe-area-inset-top, 0px)) + 6px)',
          paddingLeft: 'var(--p1a-gutter, 16px)',
          paddingRight: 'var(--p1a-gutter, 16px)',
        }}
        className="mx-auto w-full max-w-lg shrink-0"
      >
        <div className="flex justify-center pb-1">
          <span className="h-1 w-9 rounded-full bg-[var(--pd-ink-3)]/45" />
        </div>
        <div className="flex h-12 items-center justify-between gap-2">
          <IconButton
            icon="keyboard_arrow_down"
            size="lg"
            variant="ghost"
            pill
            onClick={onClose}
            label="Dismiss Now Playing"
            className="-ml-2"
          />

          <div className="min-w-0 flex-1 text-center">
            <p className="pd-micro truncate text-[var(--pd-ink-2)]">
              {displayTrack.isPreview ? '30s Catalog Preview' : 'Now Playing'}
            </p>
            {displayTrack.album && (
              <MarqueeText as="p" className="pd-caption text-[var(--pd-ink-3)]">
                {displayTrack.album}
              </MarqueeText>
            )}
          </div>

          <IconButton
            icon="more_vert"
            size="lg"
            variant="ghost"
            pill
            onClick={() => setOverflowOpen(true)}
            label="More playback options"
            className="-mr-2 shrink-0"
          />
        </div>
      </div>

      {/* Main Content — tighter vertical rhythm pulling scrub + transport snugly beneath artwork */}
      <div
        ref={scrollRef}
        style={{
          paddingLeft: '20px',
          paddingRight: '20px',
          paddingBottom: 'calc(var(--p1a-safe-bottom, env(safe-area-inset-bottom, 0px)) + 24px)',
        }}
        className="pd-scrollbar-none mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col justify-center gap-5 overflow-y-auto pt-2"
      >
        {/* Artwork (tappable for full-res ArtworkLightbox) */}
        <div className="flex items-center justify-center">
          <button
            type="button"
            disabled={!resolvedCover}
            onClick={() => resolvedCover && setLightboxOpen(true)}
            aria-label={`View full size cover for ${displayTrack.title}`}
            style={{
              width: 'min(100%, 304px, 42dvh)',
              borderRadius: 'var(--r-xl)',
              boxShadow: ambientRgb
                ? `0 20px 52px rgba(0, 0, 0, 0.48), 0 8px 28px rgba(${ambientRgb}, 0.24)`
                : '0 20px 52px rgba(0, 0, 0, 0.46)',
            }}
            className="pd-press aspect-square cursor-zoom-in overflow-hidden bg-[var(--pd-surface-2)] disabled:cursor-default"
          >
            <CoverImage
              src={resolvedCover}
              alt={displayTrack.title}
              radius="lg"
              loading="eager"
              fallbackIconName="album"
              fallbackIconSize={56}
              className="h-full w-full object-cover"
            />
          </button>
        </div>

        {/* Track Title + Clickable Artist & Album Links */}
        <div className="space-y-0.5 text-left">
          <MarqueeText as="h1" className="pd-display-md selectable text-[var(--pd-ink-1)]">
            {displayTrack.title}
          </MarqueeText>

          <div className="-my-1.5 flex flex-wrap items-center gap-x-1.5">
            {canOpenArtist ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenArtist(displayTrack);
                }}
                className="pd-body-md inline-flex min-h-[44px] max-w-full items-center text-left font-medium text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)] hover:underline cursor-pointer"
              >
                <span className="truncate">{displayTrack.artist}</span>
              </button>
            ) : (
              <span className="pd-body-md inline-flex min-h-[44px] items-center truncate font-medium text-[var(--pd-ink-2)]">
                {displayTrack.artist}
              </span>
            )}

            {displayTrack.album && (
              <>
                <span aria-hidden="true" className="pd-caption text-[var(--pd-ink-3)]">
                  ·
                </span>
                {canOpenAlbum ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAlbum(displayTrack);
                    }}
                    className="pd-caption inline-flex min-h-[44px] max-w-full items-center text-left text-[var(--pd-ink-3)] transition-colors hover:text-[var(--pd-ink-1)] hover:underline cursor-pointer"
                  >
                    <span className="truncate">{displayTrack.album}</span>
                  </button>
                ) : (
                  <span className="pd-caption inline-flex min-h-[44px] items-center truncate text-[var(--pd-ink-3)]">
                    {displayTrack.album}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* Scrub Bar + 100% Symmetrical 5-Button Transport Cluster */}
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Slider
              aria-label="Seek playback position"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={duration > 0 ? Math.min(duration, progress) : 0}
              onChange={(val) => {
                if (duration <= 0) return;
                seekPlayer(val);
              }}
              className="w-full"
            />
            <div className="pd-micro pd-tabular flex items-center justify-between text-[var(--pd-ink-2)]">
              <span>{fmtSec(progress)}</span>
              <span className="text-[var(--pd-ink-3)]">{fmtSec(duration)}</span>
            </div>
          </div>

          <div className="flex w-full items-center justify-between">
            <button
              type="button"
              aria-label="Mastering Certificate"
              disabled={!canInspectCert || auditing}
              onClick={() => void handleOpenCert()}
              className={`pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent transition-colors ${
                canInspectCert
                  ? 'text-[var(--pd-ink-2)] hover:bg-[var(--pd-surface-2)]/60 hover:text-[var(--pd-ink-1)] cursor-pointer'
                  : 'text-[var(--pd-ink-3)] opacity-35'
              }`}
            >
              <Icon
                name={auditing ? 'progress_activity' : 'graphic_eq'}
                size={28}
                className={auditing ? 'animate-spin text-[var(--pd-accent)]' : ''}
              />
            </button>

            <button
              type="button"
              aria-label="Previous track"
              onClick={handlePrev}
              className="pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-[var(--pd-ink-1)] transition-colors hover:bg-[var(--pd-surface-2)]/60 cursor-pointer"
            >
              <Icon name="skip_previous" size={28} filled />
            </button>

            <button
              type="button"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
              style={{
                backgroundColor: 'var(--pd-accent)',
                color: 'var(--pd-accent-ink)',
                boxShadow: '0 8px 24px var(--pd-accent-glow)',
              }}
              className="pd-press inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-full cursor-pointer hover:brightness-110"
            >
              <Icon name={playing ? 'pause' : 'play_arrow'} size={36} filled />
            </button>

            <button
              type="button"
              aria-label="Next track"
              disabled={!hasNext}
              onClick={nextTrack}
              className={`pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent transition-colors ${
                hasNext
                  ? 'text-[var(--pd-ink-1)] hover:bg-[var(--pd-surface-2)]/60 cursor-pointer'
                  : 'text-[var(--pd-ink-3)] opacity-35'
              }`}
            >
              <Icon name="skip_next" size={28} filled />
            </button>

            <button
              type="button"
              aria-label="Stop playback"
              onClick={handleStop}
              className="pd-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-[var(--pd-ink-2)] transition-colors hover:bg-[var(--pd-surface-2)]/60 hover:text-[var(--pd-ink-1)] cursor-pointer"
            >
              <Icon name="stop" size={28} filled />
            </button>
          </div>
        </div>
      </div>

      <MobileActionSheet
        open={overflowOpen}
        onClose={() => setOverflowOpen(false)}
        title={displayTrack.title}
        subtitle={displayTrack.artist}
        coverUrl={resolvedCover}
        actions={overflowActions}
      />

      <ArtworkLightbox
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        src={resolvedCover}
        previewSrc={resolvedCover}
        alt={displayTrack.title}
        title={displayTrack.title}
        subtitle={displayTrack.artist}
        shape="square"
      />
    </div>
  );

  if (typeof document === 'undefined') return sheet;
  return createPortal(sheet, document.body);
}
