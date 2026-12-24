import { useEffect, useState } from 'react';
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
 * PD1 Full-Height Collapsible Left Sidebar
 * - Flush top-left to bottom-left (`surface-1`, `border-r border-[var(--pd-hairline)]`)
 * - 232px expanded / 68px icon rail; auto-collapses smoothly below 960px
 * - Customizable order & visibility + right-click context menu
 */
export function Sidebar({
  activeNav,
  onSelectNav,
  activeDownloadCount,
  aggregateDownloadPct,
  totalLiveSpeedBps,
  appIconId = 'icon1',
  showCustomTitlebar = false,
  onDragMouseDown,
  onDragDoubleClick,
}: SidebarProps) {
  const {
    sidebarCollapsed,
    toggleSidebarCollapsed,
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

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 959px)');
    const sync = () => setAutoNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const collapsed = autoNarrow || sidebarCollapsed;
  const hiddenSet = new Set<SidebarNavId>(sidebarHidden);
  const visibleItems = sidebarOrder.filter((id) => !hiddenSet.has(id));
  const dragProps = showCustomTitlebar ? { 'data-tauri-drag-region': '' } : {};
  const iconSrc = `/app-icons/${appIconId || 'icon1'}.png`;

  return (
    <aside
      aria-label="Primary navigation"
      style={{
        width: collapsed ? '68px' : '232px',
        backgroundColor: 'var(--pd-surface-1)',
        borderRight: '1px solid var(--pd-hairline)',
        transition: 'width var(--pd-dur-decel) var(--pd-ease-decel)',
      }}
      className="flex h-full shrink-0 flex-col select-none overflow-hidden"
    >
      {/* Top 48px Brand Header (aligned with right 48px Top Strip) */}
      <div
        {...dragProps}
        onMouseDown={onDragMouseDown}
        onDoubleClick={onDragDoubleClick}
        className={`flex h-12 shrink-0 items-center ${
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-4'
        }`}
      >
        <img
          src={iconSrc}
          alt="Crate"
          draggable={false}
          className="h-7 w-7 shrink-0 rounded-full object-cover shadow-xs"
        />
        {!collapsed && (
          <span
            {...dragProps}
            className="pd-heading-sm truncate text-[var(--pd-ink-1)] tracking-[-0.02em]"
          >
            Crate
          </span>
        )}
      </div>

      {/* Main Customizable Navigation List */}
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-2.5 py-2">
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
              aria-current={active ? 'page' : undefined}
              title={collapsed ? meta.label : undefined}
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
                borderRadius: 'var(--r-pill)',
                backgroundColor: active ? 'var(--pd-accent-soft)' : 'transparent',
                color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
              }}
              className={`pd-press group relative flex w-full shrink-0 items-center ${
                collapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3'
              } text-[13px] font-medium cursor-pointer transition-colors ${
                !active ? 'hover:bg-[var(--pd-surface-2)] hover:text-[var(--pd-ink-1)]' : ''
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                {hasActiveDownloads ? (
                  <QuietProgressRing pct={aggregateDownloadPct} />
                ) : (
                  <Icon name={meta.icon} size={20} filled={active} />
                )}
                {!collapsed && <span className="truncate">{meta.label}</span>}
              </span>

              {/* Downloads quiet count pill + Studio Telemetry speed */}
              {!collapsed && hasActiveDownloads && (
                <span className="flex shrink-0 items-center gap-1.5">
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
              {collapsed && hasActiveDownloads && (
                <span
                  style={{
                    borderRadius: 'var(--r-pill)',
                    backgroundColor: 'var(--pd-accent)',
                    color: 'var(--pd-accent-ink)',
                  }}
                  className="pd-micro pd-tabular pointer-events-none absolute right-1.5 top-1 flex h-4 min-w-[16px] items-center justify-center px-1 text-[10px]"
                >
                  {activeDownloadCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Pinned Bottom: Settings + Collapse/Expand */}
      <div
        style={{ borderTop: '1px solid var(--pd-hairline)' }}
        className="flex shrink-0 flex-col gap-1 px-2.5 py-2.5"
      >
        <button
          type="button"
          aria-current={activeNav === 'settings' ? 'page' : undefined}
          title={collapsed ? 'Settings (Ctrl+,)' : undefined}
          onClick={() => onSelectNav('settings')}
          style={{
            height: 'var(--pd-h-md)',
            borderRadius: 'var(--r-pill)',
            backgroundColor: activeNav === 'settings' ? 'var(--pd-accent-soft)' : 'transparent',
            color: activeNav === 'settings' ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
          }}
          className={`pd-press flex w-full shrink-0 items-center ${
            collapsed ? 'justify-center px-0' : 'gap-3 px-3'
          } text-[13px] font-medium cursor-pointer transition-colors ${
            activeNav !== 'settings'
              ? 'hover:bg-[var(--pd-surface-2)] hover:text-[var(--pd-ink-1)]'
              : ''
          }`}
        >
          <Icon name="settings" size={20} filled={activeNav === 'settings'} />
          {!collapsed && <span className="truncate">Settings</span>}
        </button>

        {!autoNarrow && (
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleSidebarCollapsed}
            style={{
              height: 'var(--pd-h-sm)',
              borderRadius: 'var(--r-pill)',
              color: 'var(--pd-ink-3)',
            }}
            className={`pd-press flex w-full shrink-0 items-center ${
              collapsed ? 'justify-center px-0' : 'gap-3 px-3'
            } text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--pd-surface-2)] hover:text-[var(--pd-ink-1)]`}
          >
            <Icon name={collapsed ? 'left_panel_open' : 'left_panel_close'} size={18} />
            {!collapsed && <span className="truncate">Collapse</span>}
          </button>
        )}
      </div>
    </aside>
  );
}
