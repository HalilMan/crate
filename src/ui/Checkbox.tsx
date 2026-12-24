import { useRef, type ButtonHTMLAttributes } from 'react';
import { Icon } from './Icon';

export interface CheckboxProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'children'> {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}

/**
 * PD1 Custom Checkbox
 * - Matches Toggle contrast tokens (`--pd-toggle-track-off`) and tactile press feedback
 * - Locked `32px` (`--pd-h-sm`) hit target with crisp `18px` rounded-square visual box
 */
export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
  className = '',
  id,
  'aria-label': ariaLabel,
  ...rest
}: CheckboxProps) {
  const isActive = checked || indeterminate;
  const lastIconRef = useRef<'check' | 'remove'>('check');
  if (isActive) {
    lastIconRef.current = indeterminate ? 'remove' : 'check';
  }

  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel ?? label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      style={{
        minHeight: 'var(--pd-h-sm)',
        minWidth: label ? undefined : 'var(--pd-h-sm)',
        borderRadius: 'var(--r-sm)',
      }}
      className={`pd-press inline-flex shrink-0 items-center justify-center gap-2 transition-colors ${
        label ? 'px-1.5' : ''
      } ${
        disabled
          ? 'cursor-not-allowed opacity-45'
          : 'cursor-pointer hover:bg-[var(--pd-surface-3)]'
      } ${className}`}
      {...rest}
    >
      <span
        style={{
          width: '18px',
          height: '18px',
          borderRadius: '6px',
          backgroundColor: isActive ? 'var(--pd-accent)' : 'var(--pd-toggle-track-off)',
          color: 'var(--pd-accent-ink)',
          transition:
            'background-color 160ms var(--pd-ease-decel), transform var(--pd-dur-spring) var(--pd-ease-spring)',
        }}
        className="flex shrink-0 items-center justify-center"
      >
        <Icon
          name={lastIconRef.current}
          size={14}
          filled
          style={{
            opacity: isActive ? 1 : 0,
            transform: isActive ? 'scale(1)' : 'scale(0.5)',
            transition:
              'opacity 140ms var(--pd-ease-decel), transform 180ms var(--pd-ease-spring)',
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
