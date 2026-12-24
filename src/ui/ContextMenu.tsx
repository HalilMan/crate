import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { create } from 'zustand';
import { isNativeMobile } from '../state/connection';
import { useDownloadsUiStore } from '../state/downloadsUi';
import { Icon } from './Icon';
import { usePresence } from './usePresence';

export type ContextMenuEntry =
  | {
      type?: 'item';
      label: string;
      /** Material Symbols Rounded ligature name OR legacy ReactNode */
      icon?: string | ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator' };

interface ContextMenuState {
  open: boolean;
  openSeq: number;
  x: number;
  y: number;
  subject?: string;
  items: ContextMenuEntry[];
  openMenu: (x: number, y: number, items: ContextMenuEntry[], subject?: string) => void;
  closeMenu: () => void;
}

export const useContextMenuStore = create<ContextMenuState>((set) => ({
  open: false,
  openSeq: 0,
  x: 0,
  y: 0,
  subject: undefined,
  items: [],
  openMenu: (x, y, items, subject) =>
    set((s) => ({ open: true, openSeq: s.openSeq + 1, x, y, items, subject })),
  closeMenu: () => set((s) => (s.open ? { open: false } : s)),
}));

function normalizeEntries(raw: ContextMenuEntry[]): ContextMenuEntry[] {
  const out: ContextMenuEntry[] = [];
  for (const entry of raw) {
    if (entry.type === 'separator') {
      if (out.length === 0 || out[out.length - 1].type === 'separator') continue;
      out.push(entry);
    } else {
      out.push(entry);
    }
  }
  while (out.length > 0 && out[out.length - 1].type === 'separator') {
    out.pop();
  }
  return out;
}

export async function copyTextWithToast(text: string, label = 'Copied to clipboard'): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    await navigator.clipboard.writeText(trimmed);
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = trimmed;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      return;
    }
  }
  useDownloadsUiStore.getState().pushToast({
    title: label,
    subtitle: trimmed.length > 72 ? `${trimmed.slice(0, 72)}…` : trimmed,
  });
}

export function openCrateContextMenu(
  e: ReactMouseEvent | MouseEvent,
  rawItems: ContextMenuEntry[],
  subject?: string,
): void {
  if (isNativeMobile()) return;
  e.preventDefault();
  e.stopPropagation();
  const items = normalizeEntries(rawItems);
  if (items.length === 0) {
    useContextMenuStore.getState().closeMenu();
    return;
  }
  useContextMenuStore.getState().openMenu(e.clientX, e.clientY, items, subject);
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, nextValue: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function isEditableTextElement(
  el: HTMLElement | null,
): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const t = (el.type || 'text').toLowerCase();
    return (
      t === 'text' ||
      t === 'search' ||
      t === 'url' ||
      t === 'email' ||
      t === 'password' ||
      t === 'tel' ||
      t === 'number'
    );
  }
  return false;
}

/**
 * First-Class PD1 Frosted Dynamic Context Menu (`.pd-glass`, `--r-lg` 16px / `8px` pad / `--r-sm` 8px)
 */
export function ContextMenuHost() {
  const { open, openSeq, x, y, subject, items, openMenu, closeMenu } = useContextMenuStore();
  const { mounted, closing } = usePresence(open, 150);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  // Global right-click interceptor: provides text/input menu and suppresses native browser menu on chrome
  useEffect(() => {
    if (isNativeMobile()) return;

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();

      const target = e.target as HTMLElement | null;

      // 1. Editable text inputs / textareas
      const editable = isEditableTextElement(target) ? target : null;
      if (editable) {
        const start = editable.selectionStart ?? 0;
        const end = editable.selectionEnd ?? 0;
        const hasSelection = end > start;
        const selectedText = hasSelection ? editable.value.slice(start, end) : '';
        const canEdit = !editable.readOnly && !editable.disabled;

        const entries: ContextMenuEntry[] = [
          {
            label: 'Cut',
            icon: 'content_cut',
            shortcut: 'Ctrl+X',
            disabled: !canEdit || !hasSelection,
            onSelect: () => {
              void navigator.clipboard.writeText(selectedText).catch(() => {});
              const next = editable.value.slice(0, start) + editable.value.slice(end);
              setNativeInputValue(editable, next);
              editable.focus();
              editable.setSelectionRange(start, start);
            },
          },
          {
            label: 'Copy',
            icon: 'content_copy',
            shortcut: 'Ctrl+C',
            disabled: !hasSelection,
            onSelect: () => {
              void copyTextWithToast(selectedText, 'Copied');
            },
          },
          {
            label: 'Paste',
            icon: 'content_paste',
            shortcut: 'Ctrl+V',
            disabled: !canEdit,
            onSelect: () => {
              void navigator.clipboard
                .readText()
                .then((clip) => {
                  const s = editable.selectionStart ?? editable.value.length;
                  const en = editable.selectionEnd ?? editable.value.length;
                  const next = editable.value.slice(0, s) + clip + editable.value.slice(en);
                  setNativeInputValue(editable, next);
                  editable.focus();
                  const caret = s + clip.length;
                  editable.setSelectionRange(caret, caret);
                })
                .catch(() => {});
            },
          },
          { type: 'separator' },
          {
            label: 'Select All',
            icon: 'select_all',
            shortcut: 'Ctrl+A',
            disabled: editable.value.length === 0,
            onSelect: () => {
              editable.focus();
              editable.select();
            },
          },
        ];

        openMenu(e.clientX, e.clientY, entries);
        return;
      }

      // 2. Highlighted text selection anywhere on the page
      const selection = window.getSelection()?.toString().trim() ?? '';
      if (selection.length > 0) {
        openMenu(e.clientX, e.clientY, [
          {
            label: 'Copy',
            icon: 'content_copy',
            shortcut: 'Ctrl+C',
            onSelect: () => {
              void copyTextWithToast(selection, 'Copied text');
            },
          },
        ]);
        return;
      }

      // 3. Explicit data-copy-text attribute on target or ancestor
      const copyHost = target?.closest<HTMLElement>('[data-copy-text]');
      const copyVal = copyHost?.dataset.copyText?.trim();
      if (copyVal) {
        const copyLabel = copyHost?.dataset.copyLabel || 'Copy';
        openMenu(e.clientX, e.clientY, [
          {
            label: copyLabel,
            icon: 'content_copy',
            onSelect: () => {
              void copyTextWithToast(copyVal, copyLabel);
            },
          },
        ]);
        return;
      }

      // 4. Non-text UI chrome: suppress native Chromium context menu cleanly
      closeMenu();
    };

    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, [openMenu, closeMenu]);

  // Clamp menu within viewport bounds
  useLayoutEffect(() => {
    if (!open) return;
    setActiveIndex(-1);
    const el = menuRef.current;
    const pad = 12;
    const rect = el?.getBoundingClientRect();
    const w = rect?.width ?? 232;
    const h = rect?.height ?? 180;
    const left = Math.max(pad, Math.min(x, window.innerWidth - w - pad));
    const top = Math.max(pad, Math.min(y, window.innerHeight - h - pad));
    setPos({ left, top });
  }, [open, x, y, items]);

  // Dismiss on outside click, scroll, blur, resize, or keyboard navigation
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const onDismiss = () => closeMenu();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        return;
      }
      const selectableIndices = items
        .map((it, idx) => (it.type !== 'separator' && !it.disabled ? idx : -1))
        .filter((idx) => idx >= 0);
      if (selectableIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const curPos = selectableIndices.indexOf(activeIndex);
        const nextIdx =
          curPos < 0 ? selectableIndices[0] : selectableIndices[(curPos + 1) % selectableIndices.length];
        setActiveIndex(nextIdx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = selectableIndices.indexOf(activeIndex);
        const prevIdx =
          curPos < 0
            ? selectableIndices[selectableIndices.length - 1]
            : selectableIndices[(curPos - 1 + selectableIndices.length) % selectableIndices.length];
        setActiveIndex(prevIdx);
      } else if (e.key === 'Enter' && activeIndex >= 0) {
        const entry = items[activeIndex];
        if (entry && entry.type !== 'separator' && !entry.disabled) {
          e.preventDefault();
          closeMenu();
          entry.onSelect();
        }
      }
    };

    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, items, activeIndex, closeMenu]);

  if (!mounted || items.length === 0) return null;

  return (
    <div
      key={openSeq}
      ref={menuRef}
      role="menu"
      onMouseLeave={() => setActiveIndex(-1)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        borderRadius: 'var(--r-lg)',
        padding: '8px',
      }}
      className={`pd-glass ${
        closing ? 'pd-pop-out pointer-events-none' : 'pd-pop-in'
      } fixed z-[100] flex min-w-[216px] max-w-[276px] flex-col gap-0.5`}
    >
      {subject && (
        <div className="pd-micro truncate px-2.5 py-1 text-[var(--pd-ink-3)]">{subject}</div>
      )}

      {items.map((entry, idx) => {
        if (entry.type === 'separator') {
          return (
            <div
              key={`sep-${idx}`}
              role="separator"
              style={{ backgroundColor: 'var(--pd-hairline)' }}
              className="mx-1 my-1 h-px"
            />
          );
        }
        const isActive = idx === activeIndex;
        const iconNode =
          typeof entry.icon === 'string' ? (
            <Icon
              name={entry.icon}
              size={18}
              filled={isActive}
              className={
                entry.disabled
                  ? 'text-[var(--pd-ink-3)] opacity-45'
                  : entry.danger
                    ? 'text-[var(--pd-err)]'
                    : 'text-[var(--pd-ink-2)]'
              }
            />
          ) : (
            entry.icon && (
              <span
                className={
                  entry.disabled
                    ? 'text-[var(--pd-ink-3)] opacity-45'
                    : entry.danger
                      ? 'text-[var(--pd-err)]'
                      : 'text-[var(--pd-ink-2)]'
                }
              >
                {entry.icon}
              </span>
            )
          );

        return (
          <button
            key={`${entry.label}-${idx}`}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => {
              if (!entry.disabled) setActiveIndex(idx);
            }}
            onClick={() => {
              if (entry.disabled) return;
              closeMenu();
              entry.onSelect();
            }}
            style={{
              borderRadius: 'var(--r-sm)',
              backgroundColor:
                isActive && !entry.disabled
                  ? entry.danger
                    ? 'color-mix(in srgb, var(--pd-err) 14%, transparent)'
                    : 'var(--pd-glass-hover)'
                  : 'transparent',
              color: entry.disabled
                ? 'var(--pd-ink-3)'
                : entry.danger
                  ? 'var(--pd-err)'
                  : 'var(--pd-ink-1)',
            }}
            className={`flex h-8 w-full items-center justify-between gap-3 px-2.5 text-left text-[13px] font-medium transition-colors ${
              entry.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              {iconNode}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="pd-micro pd-tabular shrink-0 text-[var(--pd-ink-3)]">
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
