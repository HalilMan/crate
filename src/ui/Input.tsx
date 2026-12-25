import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { CONTROL_SIZE_MAP, type ControlSize } from './Button';
import { Icon } from './Icon';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: ControlSize;
  icon?: string;
  trailing?: ReactNode;
  error?: boolean;
  wrapperClassName?: string;
}

/**
 * PD1 Input:
 * - Zero browser focus box on inner `<input>` (`.pd-input-field`)
 * - Clean accent focus ring on outer shell via `:focus-within` (`.pd-input-shell`)
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    size = 'md',
    icon,
    trailing,
    error = false,
    disabled = false,
    className = '',
    wrapperClassName = '',
    ...rest
  },
  ref,
) {
  const spec = CONTROL_SIZE_MAP[size];
  const isNumber = rest.type === 'number';

  return (
    <div
      data-error={error ? 'true' : undefined}
      style={{
        height: spec.height,
        borderRadius: spec.radius,
        backgroundColor: 'var(--pd-surface-2)',
        border: `1px solid ${error ? 'var(--pd-err)' : 'var(--pd-hairline-strong)'}`,
        paddingLeft: icon ? '10px' : '12px',
        paddingRight: trailing ? '8px' : '12px',
      }}
      className={`pd-input-shell flex min-w-0 w-full items-center gap-2 ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-text'
      } ${wrapperClassName}`}
    >
      {icon && <Icon name={icon} size={spec.iconSize - 2} className="text-[var(--pd-ink-3)]" />}
      <input
        ref={ref}
        disabled={disabled}
        inputMode={rest.inputMode ?? (isNumber ? 'numeric' : undefined)}
        style={{ fontSize: spec.fontSize, color: 'var(--pd-ink-1)' }}
        className={`pd-input-field selectable h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--pd-ink-3)] ${
          isNumber ? 'pd-tabular' : ''
        } ${className}`}
        {...rest}
      />
      {trailing && <div className="flex shrink-0 items-center gap-1">{trailing}</div>}
    </div>
  );
});
