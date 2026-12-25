import { useEffect, useRef, useState } from 'react';
import { formatSpeed } from '../state/downloadsUi';
import { useUiPrefsStore, type SidebarNavId } from '../state/uiPrefs';
import { Icon, openCrateContextMenu } from '../ui';

export interface SidebarNavMeta {
  id: SidebarNavId;
  label: string;
  icon: string;
  tourId?: string;
}

export const SIDEBAR_NAV_META: Record<SidebarNavId, SidebarNavMeta> = {
  home: { id: 'home', label: 'Home', icon: 'home', tourId: 'desk' },
  search: { id: 'search', label: 'Search', icon: 'search', tourId: 'dig' },
  library: { id: 'library', label: 'Library', icon: 'library_music', tourId: 'shelf' },
  wanted: { id: 'wanted', label: 'Wanted', icon: 'playlist_add' },
  mastering: { id: 'mastering', label: 'Mastering', icon: 'graphic_eq' },
  downloads: { id: 'downloads', label: 'Downloads', icon: 'download', tourId: 'deck' },
};

export interface SidebarProps {
  activeNav: SidebarNavId | 'settings';
  onSelectNav: (id: SidebarNavId | 'settings') => void;
  activeDownloadCount: number;
  aggregateDownloadPct: number;
  totalLiveSpeedBps: number;
  appIconId?: string;
  showCustomTitlebar?: boolean;
  onDragMouseDown?: (e: React.MouseEvent<HTMLElement>) => void;
  onDragDoubleClick?: (e: React.MouseEvent<HTMLElement>) => void;
}

const COLLAPSED_WIDTH = 68;
const MIN_WIDTH = 180;
const MAX_WIDTH = 320;
const DRAG_THRESHOLD_PX = 4;

function QuietProgressRing({ pct }: { pct: number }) {
  const clamped = Math.max(8, Math.min(100, pct));
  const r = 7;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 18 18"
      aria-hidden="true"
      className="shrink-0 -rotate-90"
    >
      <circle
        cx={9}
        cy={9}
        r={r}
        fill="none"
        stroke="var(--pd-hairline-strong)"
        strokeWidth={2}
      />
      <circle
        cx={9}
        cy={9}
        r={r}
        fill="none"
        stroke="var(--pd-accent)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        style={{ transition: 'stroke-dashoffset 220ms var(--pd-ease-decel)' }}
      />
    </svg>
  );
}

/**
 * PD1 Full-Height Collapsible & Resizable Left Sidebar
 * - Flush top-left to bottom-left (`surface-1`, `border-r border-[var(--pd-hairline)]`)
 * - Icons anchored at a fixed left offset (`14px` inside `10px` nav padding = centered in `68px` rail)
 *   so collapse/expand never jumps horizontally while labels fade smoothly
 * - Right edge is draggable to resize (`180px–320px`), and plain click toggles collapse/expand
 * - Optional "Expand on hover" overlays cleanly at expanded width without pushing page content
 */
export function Sidebar({
  activeNav,
  onSelectNav,
  activeDownloadCount,
  aggregateDownloadPct,
  totalLiveSpeedBps,
  showCustomTitlebar = false,
  onDragMouseDown,
  onDragDoubleClick,
}: SidebarProps) {
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    toggleSidebarCollapsed,
    sidebarWidth,
    setSidebarWidth,
    sidebarExpandOnHover,
    sidebarOrder,
    sidebarHidden,
    moveSidebarItem,
    toggleSidebarItemVisibility,
    resetSidebarCustomization,
    studioTelemetry,
  } = useUiPrefsStore();

  const [autoNarrow, setAutoNarrow] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 960 : false,
  );
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [liveWidth, setLiveWidth] = useState(sidebarWidth);
  const liveWidthRef = useRef(sidebarWidth);

  useEffect(() => {
    if (!isResizing) {
      setLiveWidth(sidebarWidth);
      liveWidthRef.current = sidebarWidth;
    }
  }, [sidebarWidth, isResizing]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 959px)');
    const sync = () => setAutoNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Base collapsed state (what layout reserves)
  const baseCollapsed = autoNarrow || sidebarCollapsed;
  // Overlay hover-expand only engages when collapsed and user enabled Expand on hover
  const isOverlayExpanded = baseCollapsed && sidebarExpandOnHover && hoverExpanded && !isResizing;
  // Visual expanded/collapsed state of the sidebar panel
  const visuallyCollapsed = baseCollapsed && !isOverlayExpanded;

  // Reset hover-expand if user explicitly expands or disables preference
  useEffect(() => {
    if (!baseCollapsed || !sidebarExpandOnHover) {
      setHoverExpanded(false);
    }
  }, [baseCollapsed, sidebarExpandOnHover]);

  const hiddenSet = new Set<SidebarNavId>(sidebarHidden);
  const visibleItems = sidebarOrder.filter((id) => !hiddenSet.has(id));
  const dragProps = showCustomTitlebar ? { 'data-tauri-drag-region': '' } : {};

  const expandedWidth = isResizing ? liveWidth : sidebarWidth;
  const layoutWidth = baseCollapsed ? COLLAPSED_WIDTH : expandedWidth;
  const visualWidth = visuallyCollapsed ? COLLAPSED_WIDTH : expandedWidth;

  const handleEdgePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startCollapsed = baseCollapsed;
    const startW = startCollapsed ? COLLAPSED_WIDTH : sidebarWidth;
    let didDrag = false;
    let uncollapsedDuringDrag = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!didDrag && Math.abs(dx) > DRAG_THRESHOLD_PX) {
        didDrag = true;
        setIsResizing(true);
        setHoverExpanded(false);
      }
      if (!didDrag) return;

      if (startCollapsed) {
        if (dx > 40 && !autoNarrow) {
          if (!uncollapsedDuringDrag) {
            uncollapsedDuringDrag = true;
            setSidebarCollapsed(false);
          }
          const next = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(COLLAPSED_WIDTH + dx)));
          liveWidthRef.current = next;
          setLiveWidth(next);
        }
        return;
      }

      const next = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(startW + dx)));
      liveWidthRef.current = next;
      setLiveWidth(next);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsResizing(false);

      if (!didDrag) {
        if (!autoNarrow) {
          setHoverExpanded(false);
          toggleSidebarCollapsed();
        }
        return;
      }

      if (!startCollapsed || uncollapsedDuringDrag) {
        setSidebarWidth(liveWidthRef.current);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      style={{
        width: `${layoutWidth}px`,
        transition: isResizing ? 'none' : 'width var(--pd-dur-decel) var(--pd-ease-decel)',
      }}
      className="relative z-30 h-full shrink-0"
    >
      <aside
        aria-label="Primary navigation"
        onMouseEnter={() => {
          if (baseCollapsed && sidebarExpandOnHover && !isResizing) {
            setHoverExpanded(true);
          }
        }}
        onMouseLeave={() => {
          if (hoverExpanded) {
            setHoverExpanded(false);
          }
        }}
        style={{
          width: `${visualWidth}px`,
          backgroundColor: isOverlayExpanded
            ? 'color-mix(in srgb, var(--pd-surface-2) 78%, transparent)'
            : 'var(--pd-surface-1)',
          backdropFilter: isOverlayExpanded ? 'blur(22px) saturate(165%)' : 'blur(0px) saturate(100%)',
          WebkitBackdropFilter: isOverlayExpanded
            ? 'blur(22px) saturate(165%)'
            : 'blur(0px) saturate(100%)',
          borderRightWidth: '1px',
          borderRightStyle: 'solid',
          borderRightColor: isOverlayExpanded ? 'var(--pd-glass-border)' : 'var(--pd-hairline)',
          boxShadow: isOverlayExpanded ? 'var(--pd-glass-shadow)' : 'none',
          transition: isResizing
            ? 'none'
            : 'width var(--pd-dur-decel) var(--pd-ease-decel), background-color var(--pd-dur-decel) var(--pd-ease-decel), backdrop-filter var(--pd-dur-decel) var(--pd-ease-decel), border-color var(--pd-dur-decel) var(--pd-ease-decel), box-shadow var(--pd-dur-decel) var(--pd-ease-decel)',
        }}
        className="absolute inset-y-0 left-0 flex h-full flex-col select-none overflow-hidden"
      >
        {/* Main Customizable Navigation List — fixed 14px left / 15px right inset gives an exact 38px circle inside the 68px rail (68 - 1px border - 29 = 38px) */}
        <nav
          {...dragProps}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onDragMouseDown?.(e);
          }}
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) onDragDoubleClick?.(e);
          }}
          style={{ paddingLeft: '14px', paddingRight: '15px' }}
          className="flex flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden pt-3 pb-2"
        >
          {visibleItems.map((id, idx) => {
            const meta = SIDEBAR_NAV_META[id];
            const active = activeNav === id;
            const isDownloads = id === 'downloads';
            const hasActiveDownloads = isDownloads && activeDownloadCount > 0;

            return (
              <button
                key={id}
                type="button"
                data-tour-id={meta.tourId}
                data-active={active ? 'true' : 'false'}
                aria-current={active ? 'page' : undefined}
                aria-label={visuallyCollapsed ? meta.label : undefined}
                data-pd-tooltip={visuallyCollapsed ? meta.label : undefined}
                onClick={() => onSelectNav(id)}
                onContextMenu={(e) =>
                  openCrateContextMenu(
                    e,
                    [
                      {
                        label: 'Move Up',
                        icon: 'arrow_upward',
                        disabled: idx === 0,
                        onSelect: () => moveSidebarItem(id, -1),
                      },
                      {
                        label: 'Move Down',
                        icon: 'arrow_downward',
                        disabled: idx === visibleItems.length - 1,
                        onSelect: () => moveSidebarItem(id, 1),
                      },
                      { type: 'separator' },
                      {
                        label: 'Hide from Sidebar',
                        icon: 'visibility_off',
                        disabled: id === 'home',
                        onSelect: () => toggleSidebarItemVisibility(id),
                      },
                      {
                        label: 'Reset Sidebar Order',
                        icon: 'restart_alt',
                        onSelect: () => resetSidebarCustomization(),
                      },
                      { type: 'separator' },
                      {
                        label: 'Customize Sidebar…',
                        icon: 'tune',
                        onSelect: () => onSelectNav('settings'),
                      },
                    ],
                    meta.label,
                  )
                }
                style={{
                  height: 'var(--pd-h-md)',
                  width: '100%',
                  borderRadius: 'var(--r-pill)',
                  paddingLeft: '9px',
                  paddingRight: '9px',
                }}
                className="pd-press pd-sidebar-item group relative flex shrink-0 cursor-pointer items-center justify-start overflow-visible text-[13px] font-medium transition-colors"
              >
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                  {hasActiveDownloads ? (
                    <QuietProgressRing pct={aggregateDownloadPct} />
                  ) : (
                    <Icon name={meta.icon} size={20} filled={active} />
                  )}
                </span>
                <span
                  aria-hidden={visuallyCollapsed}
                  style={{
                    opacity: visuallyCollapsed ? 0 : 1,
                    maxWidth: visuallyCollapsed ? '0px' : '180px',
                    marginLeft: visuallyCollapsed ? '0px' : '12px',
                    transition:
                      'opacity 150ms var(--pd-ease-decel), max-width var(--pd-dur-decel) var(--pd-ease-decel), margin-left var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className="min-w-0 flex-1 overflow-hidden truncate whitespace-nowrap text-left"
                >
                  {meta.label}
                </span>

                {/* Downloads quiet count pill + Studio Telemetry speed */}
                {hasActiveDownloads && (
                  <span
                    style={{
                      opacity: visuallyCollapsed ? 0 : 1,
                      maxWidth: visuallyCollapsed ? '0px' : '120px',
                      marginLeft: visuallyCollapsed ? '0px' : '8px',
                      transition:
                        'opacity 150ms var(--pd-ease-decel), max-width var(--pd-dur-decel) var(--pd-ease-decel), margin-left var(--pd-dur-decel) var(--pd-ease-decel)',
                    }}
                    className="flex shrink-0 items-center gap-1.5 overflow-hidden"
                  >
                    {studioTelemetry && totalLiveSpeedBps > 0 && (
                      <span className="pd-micro pd-tabular text-[var(--pd-ok)]">
                        {formatSpeed(totalLiveSpeedBps)}
                      </span>
                    )}
                    <span
                      style={{
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: active ? 'var(--pd-accent)' : 'var(--pd-accent-soft)',
                        color: active ? 'var(--pd-accent-ink)' : 'var(--pd-accent)',
                      }}
                      className="pd-micro pd-tabular inline-flex h-5 min-w-[20px] items-center justify-center px-1.5"
                    >
                      {activeDownloadCount}
                    </span>
                  </span>
                )}

                {/* Collapsed icon-rail quiet count badge */}
                {hasActiveDownloads && (
                  <span
                    style={{
                      borderRadius: 'var(--r-pill)',
                      backgroundColor: 'var(--pd-accent)',
                      color: 'var(--pd-accent-ink)',
                      border: '2px solid var(--pd-surface-1)',
                      opacity: visuallyCollapsed ? 1 : 0,
                      transition: 'opacity 150ms var(--pd-ease-decel)',
                    }}
                    className="pd-micro pd-tabular pointer-events-none absolute -top-1 -right-1 z-10 inline-flex h-5 min-w-[20px] items-center justify-center px-1 text-[10px] leading-none"
                  >
                    {activeDownloadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Pinned Bottom: Settings + Collapse/Expand (exact same fixed icon X offset as main nav) */}
        <div
          style={{
            borderTop: '1px solid var(--pd-hairline)',
            paddingLeft: '14px',
            paddingRight: '15px',
          }}
          className="flex shrink-0 flex-col gap-1 py-3"
        >
          <button
            type="button"
            data-active={activeNav === 'settings' ? 'true' : 'false'}
            aria-current={activeNav === 'settings' ? 'page' : undefined}
            aria-label={visuallyCollapsed ? 'Settings' : undefined}
            data-pd-tooltip={visuallyCollapsed ? 'Settings (Ctrl+,)' : undefined}
            onClick={() => onSelectNav('settings')}
            style={{
              height: 'var(--pd-h-md)',
              width: '100%',
              borderRadius: 'var(--r-pill)',
              paddingLeft: '9px',
              paddingRight: '9px',
            }}
            className="pd-press pd-sidebar-item flex shrink-0 cursor-pointer items-center justify-start overflow-hidden text-[13px] font-medium transition-colors"
          >
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
              <Icon name="settings" size={20} filled={activeNav === 'settings'} />
            </span>
            <span
              aria-hidden={visuallyCollapsed}
              style={{
                opacity: visuallyCollapsed ? 0 : 1,
                maxWidth: visuallyCollapsed ? '0px' : '180px',
                marginLeft: visuallyCollapsed ? '0px' : '12px',
                transition:
                  'opacity 150ms var(--pd-ease-decel), max-width var(--pd-dur-decel) var(--pd-ease-decel), margin-left var(--pd-dur-decel) var(--pd-ease-decel)',
              }}
              className="min-w-0 flex-1 overflow-hidden truncate whitespace-nowrap text-left"
            >
              Settings
            </span>
          </button>

          {!autoNarrow && (
            <button
              type="button"
              aria-label={baseCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              data-pd-tooltip={
                baseCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'
              }
              onClick={() => {
                setHoverExpanded(false);
                toggleSidebarCollapsed();
              }}
              style={{
                height: 'var(--pd-h-md)',
                width: '100%',
                borderRadius: 'var(--r-pill)',
                paddingLeft: '9px',
                paddingRight: '9px',
              }}
              className="pd-press pd-sidebar-item flex shrink-0 cursor-pointer items-center justify-start overflow-hidden text-[13px] font-medium transition-colors"
            >
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                <Icon name={baseCollapsed ? 'left_panel_open' : 'left_panel_close'} size={20} />
              </span>
              <span
                aria-hidden={visuallyCollapsed}
                style={{
                  opacity: visuallyCollapsed ? 0 : 1,
                  maxWidth: visuallyCollapsed ? '0px' : '180px',
                  marginLeft: visuallyCollapsed ? '0px' : '12px',
                  transition:
                    'opacity 150ms var(--pd-ease-decel), max-width var(--pd-dur-decel) var(--pd-ease-decel), margin-left var(--pd-dur-decel) var(--pd-ease-decel)',
                }}
                className="min-w-0 flex-1 overflow-hidden truncate whitespace-nowrap text-left"
              >
                {baseCollapsed ? 'Pin open' : 'Collapse'}
              </span>
            </button>
          )}
        </div>

        {/* Draggable Right Edge: drag to resize (180–320px), click without drag toggles collapse */}
        {!autoNarrow && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize or toggle sidebar"
            data-pd-tooltip="Drag to resize · Click to toggle (Ctrl+B)"
            onPointerDown={handleEdgePointerDown}
            className="group/edge absolute inset-y-0 right-0 z-40 w-2 cursor-col-resize"
          >
            <div
              style={{
                backgroundColor: isResizing ? 'var(--pd-accent)' : undefined,
              }}
              className={`absolute inset-y-0 right-0 w-[2px] transition-colors duration-150 ${
                isResizing ? 'opacity-100' : 'opacity-0 group-hover/edge:bg-[var(--pd-accent)]/60 group-hover/edge:opacity-100'
              }`}
            />
          </div>
        )}
      </aside>
    </div>
  );
}
