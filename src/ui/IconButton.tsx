import { forwardRef, type ButtonHTMLAttributes, type CSSProperties } from 'react';
import { CONTROL_SIZE_MAP, type ControlSize } from './Button';
import { Icon } from './Icon';

export type IconButtonVariant = 'secondary' | 'ghost' | 'primary' | 'danger';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: string;
  label: string;
  size?: ControlSize;
  variant?: IconButtonVariant;
  pill?: boolean;
  active?: boolean;
  filled?: boolean;
  iconClassName?: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    icon,
    label,
    size = 'md',
    variant = 'secondary',
    pill = false,
    active = false,
    filled,
    iconClassName,
    disabled,
    className = '',
    style,
    type = 'button',
    title,
    ...rest
  },
  ref,
) {
  const spec = CONTROL_SIZE_MAP[size];
  const isFilled = filled ?? active;

  let variantStyle: CSSProperties = {};
  if (active) {
    variantStyle = {
      backgroundColor: 'var(--pd-accent-soft)',
      color: 'var(--pd-accent)',
    };
  } else if (variant === 'primary') {
    variantStyle = {
      backgroundColor: 'var(--pd-accent)',
      color: 'var(--pd-accent-ink)',
    };
  } else if (variant === 'danger') {
    variantStyle = {
      backgroundColor: 'color-mix(in srgb, var(--pd-err) 14%, transparent)',
      color: 'var(--pd-err)',
    };
  } else if (variant === 'secondary') {
    variantStyle = {
      color: 'var(--pd-ink-1)',
    };
  }

  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      data-pd-tooltip={title ?? label}
      disabled={disabled}
      style={{
        height: spec.height,
        width: spec.height,
        borderRadius: pill ? 'var(--r-pill)' : spec.radius,
        ...variantStyle,
        ...style,
      }}
      className={`pd-press pd-icon-hover-fill inline-flex shrink-0 items-center justify-center transition-[background-color,color,filter,transform] ${
        variant === 'ghost' && !active ? 'bg-transparent text-[var(--pd-ink-2)]' : ''
      } ${
        variant === 'secondary' && !active ? 'pd-btn-secondary' : ''
      } ${
        disabled
          ? 'cursor-not-allowed opacity-40'
          : variant === 'ghost' && !active
            ? 'cursor-pointer hover:bg-[var(--pd-surface-3)] hover:text-[var(--pd-ink-1)]'
            : variant === 'secondary' && !active
              ? 'cursor-pointer'
              : 'cursor-pointer hover:brightness-110'
      } ${className}`}
      {...rest}
    >
      <Icon name={icon} size={spec.iconSize} filled={isFilled} className={iconClassName} />
    </button>
  );
});
