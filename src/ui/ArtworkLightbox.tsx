import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { copyTextWithToast, openCrateContextMenu, type ContextMenuEntry } from './ContextMenu';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { usePresence } from './usePresence';

export interface ArtworkLightboxProps {
  open: boolean;
  onClose: () => void;
  /** Primary artwork URL (will automatically be upgraded to full resolution). */
  src?: string | null;
  /** Already-loaded preview URL shown immediately while full-res loads and used as fallback. */
  previewSrc?: string | null;
  /** Secondary fallback URL if primary artwork fails. */
  fallbackSrc?: string | null;
  alt: string;
  title?: string;
  subtitle?: string;
  shape?: 'square' | 'circle';
  contextMenuEntries?: ContextMenuEntry[];
}

/**
 * Resolves the highest available resolution URL for local `/api/v1/artwork/`
 * endpoints (stripping `?size=...`) as well as known catalog CDNs.
 */
export function toFullResArtworkUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  // Strip `?size=320` or `&size=320` from local Crate artwork endpoints
  if (trimmed.includes('/api/v1/artwork/')) {
    try {
      const hasOrigin = /^https?:\/\//i.test(trimmed);
      const parsed = new URL(trimmed, 'http://crate.local');
      if (parsed.searchParams.has('size')) {
        parsed.searchParams.delete('size');
        const qs = parsed.searchParams.toString();
        const rebuilt = `${parsed.pathname}${qs ? `?${qs}` : ''}`;
        return hasOrigin ? `${parsed.origin}${rebuilt}` : rebuilt;
      }
      return trimmed;
    } catch {
      return trimmed
        .replace(/([?&])size=\d+&?/i, '$1')
        .replace(/[?&]$/, '');
    }
  }

  // Upscale iTunes / Apple Music thumbnail URLs
  if (/\d+x\d+bb\.(jpg|jpeg|png|webp)(\?.*)?$/i.test(trimmed)) {
    return trimmed.replace(/(\d+x\d+)(bb\.(?:jpg|jpeg|png|webp))(\?.*)?$/i, '1200x1200$2$3');
  }

  // Upscale Deezer CDN cover/artist URLs
  if (/dzcdn\.net/i.test(trimmed) && /\d+x\d+-000000-\d+-0-0\.jpg/i.test(trimmed)) {
    return trimmed.replace(/\d+x\d+-000000-\d+-0-0\.jpg/i, '1000x1000-000000-80-0-0.jpg');
  }

  return trimmed;
}

/**
 * PD1 Frosted Artwork & Avatar Lightbox
 * - Smooth `usePresence` fade & spring scale-in/out
 * - Frosted dark backdrop, `×` close `IconButton`, `Esc` + backdrop dismissal
 * - Requests full-res artwork with instant preview underlayer & fallback chain
 * - Right-click PD1 frosted context menu support
 */
export function ArtworkLightbox({
  open,
  onClose,
  src,
  previewSrc,
  fallbackSrc,
  alt,
  title,
  subtitle,
  shape = 'square',
  contextMenuEntries,
}: ArtworkLightboxProps) {
  const { mounted, closing } = usePresence(open, 150);

  const candidates = useMemo(() => {
    const rawList = [
      toFullResArtworkUrl(src),
      previewSrc?.trim() || null,
      src?.trim() || null,
      toFullResArtworkUrl(fallbackSrc),
      fallbackSrc?.trim() || null,
    ];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const item of rawList) {
      if (item && !seen.has(item)) {
        seen.add(item);
        unique.push(item);
      }
    }
    return unique;
  }, [src, previewSrc, fallbackSrc]);

  const [candidateIdx, setCandidateIdx] = useState(0);
  const [highResLoaded, setHighResLoaded] = useState(false);

  useEffect(() => {
    setCandidateIdx(0);
    setHighResLoaded(false);
  }, [open, candidates]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!mounted) return null;

  const activeUrl = candidates[candidateIdx] ?? null;
  const previewClean = previewSrc?.trim() || null;
  const showPreviewUnderlayer = Boolean(
    previewClean && activeUrl && previewClean !== activeUrl && !highResLoaded,
  );
  const isCircle = shape === 'circle';
  const radiusStyle = isCircle ? 'var(--r-pill)' : 'var(--r-xl)';

  const handleContextMenu = (e: ReactMouseEvent) => {
    const copyLabel = title
      ? subtitle && subtitle.toLowerCase() !== 'artist'
        ? `${subtitle} — ${title}`
        : title
      : alt;

    const entries: ContextMenuEntry[] = [
      ...(contextMenuEntries && contextMenuEntries.length > 0
        ? [...contextMenuEntries, { type: 'separator' as const }]
        : []),
      {
        label: 'Copy Title',
        icon: 'content_copy',
        onSelect: () => void copyTextWithToast(copyLabel, 'Copied title'),
      },
      ...(activeUrl
        ? [
            {
              label: 'Copy Image URL',
              icon: 'link',
              onSelect: () => void copyTextWithToast(activeUrl, 'Copied image URL'),
            },
          ]
        : []),
      { type: 'separator' },
      {
        label: 'Close',
        icon: 'close',
        shortcut: 'Esc',
        onSelect: onClose,
      },
    ];
    openCrateContextMenu(e, entries, title ?? alt);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title ? `${title} artwork preview` : alt}
      onClick={onClose}
      onContextMenu={handleContextMenu}
      className={`fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/75 p-6 backdrop-blur-md ${
        closing ? 'pd-backdrop-out pointer-events-none' : 'pd-backdrop-in'
      }`}
    >
      {/* Top-right floating close control */}
      <div
        className="fixed right-5 top-5 z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <IconButton
          icon="close"
          label="Close"
          size="md"
          variant="secondary"
          pill
          onClick={onClose}
          data-pd-tooltip="Close (Esc)"
          className="pd-glass hover:bg-[var(--pd-surface-3)]"
        />
      </div>

      {/* Centered high-res artwork + subtle caption */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex max-w-full flex-col items-center gap-4 ${
          closing ? 'pd-pop-out' : 'pd-pop-in'
        }`}
      >
        <div
          style={{
            borderRadius: radiusStyle,
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.58)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
          }}
          className={`relative overflow-hidden bg-[var(--pd-surface-2)] ${
            isCircle
              ? 'aspect-square h-[min(76vw,68vh)] w-[min(76vw,68vh)] max-h-[560px] max-w-[560px]'
              : 'flex items-center justify-center'
          }`}
        >
          {showPreviewUnderlayer && previewClean && (
            <img
              src={previewClean}
              alt=""
              aria-hidden="true"
              draggable={false}
              style={{ borderRadius: radiusStyle }}
              className={
                isCircle
                  ? 'h-full w-full object-cover'
                  : 'max-h-[min(84vw,80vh)] max-w-[min(84vw,80vh)] object-contain'
              }
            />
          )}

          {activeUrl ? (
            <img
              key={activeUrl}
              src={activeUrl}
              alt={alt}
              decoding="async"
              draggable={false}
              onLoad={() => setHighResLoaded(true)}
              onError={() => {
                setHighResLoaded(false);
                setCandidateIdx((idx) => idx + 1);
              }}
              style={{
                borderRadius: radiusStyle,
                opacity: showPreviewUnderlayer ? (highResLoaded ? 1 : 0) : 1,
                transition: 'opacity 180ms var(--pd-ease-decel)',
              }}
              className={
                showPreviewUnderlayer
                  ? isCircle
                    ? 'absolute inset-0 h-full w-full object-cover'
                    : 'absolute inset-0 h-full w-full object-contain'
                  : isCircle
                    ? 'h-full w-full object-cover'
                    : 'max-h-[min(84vw,80vh)] max-w-[min(84vw,80vh)] object-contain'
              }
            />
          ) : (
            <div className="flex h-64 w-64 items-center justify-center text-[var(--pd-ink-3)]">
              <Icon name={isCircle ? 'person' : 'album'} size={48} />
            </div>
          )}
        </div>

        {(title || subtitle) && (
          <div
            style={{ borderRadius: 'var(--r-pill)' }}
            className="pd-glass flex max-w-[min(84vw,520px)] items-center gap-2 px-4 py-2 text-center"
          >
            {title && (
              <span className="pd-body-sm selectable truncate font-semibold text-[var(--pd-ink-1)]">
                {title}
              </span>
            )}
            {title && subtitle && (
              <span aria-hidden="true" className="pd-caption text-[var(--pd-ink-3)]">
                ·
              </span>
            )}
            {subtitle && (
              <span className="pd-caption selectable truncate text-[var(--pd-ink-2)]">
                {subtitle}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
