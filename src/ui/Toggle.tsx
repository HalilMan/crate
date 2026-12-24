import type { ButtonHTMLAttributes } from 'react';

export interface ToggleProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'children'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}

/**
 * PD1 Tactile Switch:
 * - Borderless tonal track 44x24px (`border: none` in BOTH OFF and ON states)
 * - Fixed 18px thumb at `top: 3px; left: 3px` translating `20px` when ON
 * - Identical 3px optical padding on all 4 sides in both OFF and ON states
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
  className = '',
  id,
  'aria-label': ariaLabel,
  ...rest
}: ToggleProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`inline-flex shrink-0 items-center gap-2.5 rounded-full ${
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
      } ${className}`}
      {...rest}
    >
      <span
        style={{
          position: 'relative',
          boxSizing: 'border-box',
          display: 'inline-block',
          width: '44px',
          minWidth: '44px',
          maxWidth: '44px',
          height: '24px',
          minHeight: '24px',
          maxHeight: '24px',
          borderRadius: '9999px',
          border: 'none',
          backgroundColor: checked ? 'var(--pd-accent)' : 'var(--pd-toggle-track-off)',
          transition: 'background-color 180ms var(--pd-ease-decel)',
        }}
        className="shrink-0"
      >
        <span
          style={{
            position: 'absolute',
            top: '3px',
            left: '3px',
            width: '18px',
            height: '18px',
            borderRadius: '9999px',
            backgroundColor: checked ? 'var(--pd-accent-ink)' : 'var(--pd-toggle-thumb-off)',
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.22)',
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
            transition:
              'transform var(--pd-dur-spring) var(--pd-ease-spring), background-color 160ms var(--pd-ease-decel)',
          }}
        />
      </span>
      {label && (
        <span className="pd-body-sm font-medium text-[var(--pd-ink-1)] whitespace-nowrap">
          {label}
        </span>
      )}
    </button>
  );
}
