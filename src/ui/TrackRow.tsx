import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { Icon } from './Icon';

export interface TrackRowProps {
  /** Optional leading slot (e.g. Checkbox or CoverImage thumbnail) */
  leading?: ReactNode;
  /** Track number (supports wide numbers like `1012` without clipping) */
  trackNumber?: number | string | null;
  /** Primary track title */
  title: ReactNode;
  /** Optional secondary line (e.g. artist / album / subtitle) */
  subtitle?: ReactNode;
  /** Optional badges placed inline next to title */
  badges?: ReactNode;
  /** Formatted duration string (e.g. "3:42"), rendered in a fixed-width tabular-nums column */
  duration?: string | null;
  /** Right-aligned fixed-width action/status slot so durations align in a straight vertical line */
  actions?: ReactNode;
  /** Whether to reserve the right-hand action/status column (default true; pass false when no row in the list has actions) */
  hasActions?: boolean;
  /** Fixed min-width for the action/status column (default 72px to fit two 32px icons snugly) */
  actionColumnWidth?: string;
  /** Optional play handler (shows play button over track number on hover) */
  onPlay?: () => void;
  /** Tooltip / aria-label for the hover play trigger */
  playLabel?: string;
  /** Optional row click handler */
  onClick?: () => void;
  /** Optional right-click context menu handler */
  onContextMenu?: (e: ReactMouseEvent<HTMLDivElement>) => void;
  /** Highlight row as currently playing or active */
  active?: boolean;
  /** Calm muted styling for missing / unowned / failed tracks */
  muted?: boolean;
  /** Extra classes on root grid container */
  className?: string;
}

/**
 * PD1 Locked CSS-Grid Track Row
 * Separates optional leading slot, centered track number (`40px`),
 * flexible title column, fixed-width `tabular-nums` duration (`56px`), and compact
 * action/status slot (`minmax(72px, auto)` default) so durations sit right next to actions.
 */
export function TrackRow({
  leading,
  trackNumber,
  title,
  subtitle,
  badges,
  duration,
  actions,
  hasActions = true,
  actionColumnWidth = 'minmax(72px, auto)',
  onPlay,
  playLabel = 'Play track',
  onClick,
  onContextMenu,
  active = false,
  muted = false,
  className = '',
}: TrackRowProps) {
  const hasLeading = leading !== undefined && leading !== null;
  const hasNumber = trackNumber !== undefined && trackNumber !== null;

  const columns: string[] = [];
  if (hasLeading) columns.push('auto');
  if (hasNumber) columns.push('minmax(40px, auto)');
  columns.push('minmax(0, 1fr)');
  columns.push('56px');
  if (hasActions) columns.push(actionColumnWidth);

  return (
    <div
      onClick={onClick}
      onContextMenu={onContextMenu}
      style={{
        display: 'grid',
        gridTemplateColumns: columns.join(' '),
        alignItems: 'center',
        columnGap: '12px',
      }}
      className={`group min-h-[48px] px-4 py-2 transition-colors ${
        active ? 'bg-[var(--pd-accent-soft)]' : 'hover:bg-[var(--pd-surface-3)]/50'
      } ${onClick ? 'cursor-pointer' : ''} ${className}`}
    >
      {hasLeading && <div className="flex shrink-0 items-center">{leading}</div>}

      {hasNumber && (
        <div className="relative flex h-8 min-w-[40px] items-center justify-center">
          <span
            className={`pd-caption pd-tabular text-center whitespace-nowrap ${
              active
                ? 'text-[var(--pd-accent)]'
                : muted
                  ? 'text-[var(--pd-ink-3)]/70'
                  : 'text-[var(--pd-ink-3)]'
            } ${onPlay ? 'transition-opacity group-hover:opacity-0' : ''}`}
          >
            {trackNumber}
          </span>
          {onPlay && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlay();
              }}
              aria-label={playLabel}
              data-pd-tooltip={playLabel}
              className="pd-press absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full opacity-0 transition-[opacity,background-color] hover:bg-[var(--pd-accent-soft)] group-hover:opacity-100"
            >
              <Icon
                name="play_arrow"
                size={20}
                filled
                style={{ color: 'var(--pd-accent)' }}
              />
            </button>
          )}
        </div>
      )}

      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <div
            className={`pd-body-md truncate font-medium ${
              active
                ? 'text-[var(--pd-accent)]'
                : muted
                  ? 'text-[var(--pd-ink-3)]'
                  : 'text-[var(--pd-ink-1)]'
            }`}
          >
            {title}
          </div>
          {badges && <div className="flex shrink-0 items-center gap-1.5">{badges}</div>}
        </div>
        {subtitle && (
          <div
            className={`pd-caption mt-0.5 truncate ${
              muted ? 'text-[var(--pd-ink-3)]/80' : 'text-[var(--pd-ink-2)]'
            }`}
          >
            {subtitle}
          </div>
        )}
      </div>

      <span
        className={`pd-caption pd-tabular text-right whitespace-nowrap ${
          muted ? 'text-[var(--pd-ink-3)]/70' : 'text-[var(--pd-ink-3)]'
        }`}
      >
        {duration ?? '—'}
      </span>

      {hasActions && <div className="flex items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}
