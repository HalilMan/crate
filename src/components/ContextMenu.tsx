import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { create } from 'zustand';
import { ClipboardText, Copy, Scissors, SelectionAll } from '@phosphor-icons/react';
import { isNativeMobile } from '../state/connection';
import { useDownloadsUiStore } from '../state/downloadsUi';

export type ContextMenuEntry =
  | {
      type?: 'item';
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { type: 'separator' };

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuEntry[];
  openMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
  closeMenu: () => void;
}

export const useContextMenuStore = create<ContextMenuState>((set) => ({
  open: false,
  x: 0,
  y: 0,
  items: [],
  openMenu: (x, y, items) => set({ open: true, x, y, items }),
  closeMenu: () => set((s) => (s.open ? { open: false, items: [] } : s)),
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
): void {
  if (isNativeMobile()) return;
  e.preventDefault();
  e.stopPropagation();
  const items = normalizeEntries(rawItems);
  if (items.length === 0) {
    useContextMenuStore.getState().closeMenu();
    return;
  }
  useContextMenuStore.getState().openMenu(e.clientX, e.clientY, items);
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

export function ContextMenuHost() {
  const { open, x, y, items, openMenu, closeMenu } = useContextMenuStore();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [activeIdx, setActiveIdx] = useState<number>(-1);

  // Global right-click interceptor: provides text/input menu where applicable and suppresses browser menu on chrome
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
            icon: <Scissors size={14} weight="regular" />,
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
            icon: <Copy size={14} weight="regular" />,
            shortcut: 'Ctrl+C',
            disabled: !hasSelection,
            onSelect: () => {
              void copyTextWithToast(selectedText, 'Copied');
            },
          },
          {
            label: 'Paste',
            icon: <ClipboardText size={14} weight="regular" />,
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
            icon: <SelectionAll size={14} weight="regular" />,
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
            icon: <Copy size={14} weight="regular" />,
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
            icon: <Copy size={14} weight="regular" />,
            onSelect: () => {
              void copyTextWithToast(copyVal, copyLabel);
            },
          },
        ]);
        return;
      }

      // 4. Non-interactive chrome: suppress native menu cleanly
      closeMenu();
    };

    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, [openMenu, closeMenu]);

  // Clamp menu within viewport bounds
  useLayoutEffect(() => {
    if (!open) return;
    setActiveIdx(-1);
    const el = menuRef.current;
    const pad = 8;
    const rect = el?.getBoundingClientRect();
    const w = rect?.width ?? 210;
    const h = rect?.height ?? 160;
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
        const curPos = selectableIndices.indexOf(activeIdx);
        const nextIdx = selectableIndices[(curPos + 1) % selectableIndices.length];
        setActiveIdx(nextIdx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = selectableIndices.indexOf(activeIdx);
        const prevIdx =
          selectableIndices[(curPos - 1 + selectableIndices.length) % selectableIndices.length];
        setActiveIdx(prevIdx);
      } else if (e.key === 'Enter' && activeIdx >= 0) {
        const entry = items[activeIdx];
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
  }, [open, items, activeIdx, closeMenu]);

  if (!open || items.length === 0) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: pos.left, top: pos.top }}
      className="crate-modal-in fixed z-[100] min-w-[196px] max-w-[260px] rounded-[8px] border border-hairline-strong bg-surface-1/98 p-1 shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-md"
    >
      {items.map((entry, idx) => {
        if (entry.type === 'separator') {
          return <div key={`sep-${idx}`} role="separator" className="my-1 h-px bg-hairline" />;
        }
        const isActive = idx === activeIdx;
        return (
          <button
            key={`${entry.label}-${idx}`}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => {
              if (!entry.disabled) setActiveIdx(idx);
            }}
            onClick={() => {
              if (entry.disabled) return;
              closeMenu();
              entry.onSelect();
            }}
            className={`flex w-full items-center justify-between gap-3 rounded-[5px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors duration-100 ${
              entry.disabled
                ? 'cursor-not-allowed text-muted/50'
                : entry.danger
                  ? isActive
                    ? 'bg-err/15 text-err'
                    : 'text-err hover:bg-err/15'
                  : isActive
                    ? 'bg-hover text-ink'
                    : 'text-ink hover:bg-hover'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              {entry.icon && (
                <span className={entry.disabled ? 'text-muted/40' : 'text-ink-2'}>
                  {entry.icon}
                </span>
              )}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="shrink-0 font-mono-spec text-[10.5px] text-muted">
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
