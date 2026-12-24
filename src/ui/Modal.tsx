import { useEffect, type ReactNode } from 'react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { usePresence } from './usePresence';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  glass?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

const WIDTH_MAP = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-4xl',
} as const;

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'md',
  glass = true,
  children,
  footer,
}: ModalProps) {
  const { mounted, closing } = usePresence(open, 150);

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

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs ${
        closing ? 'pd-backdrop-out pointer-events-none' : 'pd-backdrop-in'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{
          borderRadius: 'var(--r-xl)',
          ...(glass
            ? {}
            : {
                backgroundColor: 'var(--pd-surface-2)',
                border: '1px solid var(--pd-hairline-strong)',
                boxShadow: 'var(--pd-glass-shadow)',
              }),
        }}
        className={`${glass ? 'pd-glass' : ''} ${
          closing ? 'pd-pop-out' : 'pd-pop-in'
        } flex max-h-[88vh] w-full flex-col overflow-hidden ${WIDTH_MAP[maxWidth]}`}
      >
        {(title || subtitle) && (
          <div
            style={{ borderBottom: '1px solid var(--pd-hairline)' }}
            className="flex shrink-0 items-center justify-between gap-3 px-5 py-4"
          >
            <div className="min-w-0">
              {title && <h2 className="pd-heading-sm truncate text-[var(--pd-ink-1)]">{title}</h2>}
              {subtitle && (
                <p className="pd-caption mt-0.5 truncate text-[var(--pd-ink-2)]">{subtitle}</p>
              )}
            </div>
            <IconButton icon="close" label="Close" size="sm" variant="ghost" pill onClick={onClose} />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div
            style={{ borderTop: '1px solid var(--pd-hairline)' }}
            className="flex shrink-0 items-center justify-end gap-2 px-5 py-3.5"
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="sm"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            size="sm"
            variant={danger ? 'danger' : 'primary'}
            loading={loading}
            onClick={() => {
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="pd-body-sm text-[var(--pd-ink-2)]">{description}</p>
    </Modal>
  );
}
