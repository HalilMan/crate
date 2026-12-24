import type { CSSProperties } from 'react';

export type IconSize = 14 | 16 | 18 | 20 | 22 | 24 | 28 | 32 | number;

export interface IconProps {
  /** Material Symbols Rounded ligature name (e.g. "home", "play_arrow", "favorite") */
  name: string;
  /** Variable FILL axis: false -> FILL 0, true -> FILL 1 (smooth 180ms morph) */
  filled?: boolean;
  /** Optical icon size in px (PD1 standard: 18 sm, 20 md/sidebar, 22-24 lg/mobile) */
  size?: IconSize;
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: boolean;
}

export function Icon({
  name,
  filled = false,
  size = 20,
  className = '',
  style,
  'aria-hidden': ariaHidden = true,
}: IconProps) {
  return (
    <span
      aria-hidden={ariaHidden}
      data-filled={filled ? 'true' : 'false'}
      className={`pd-icon ${className}`}
      style={{
        fontSize: `${size}px`,
        width: `${size}px`,
        height: `${size}px`,
        ...style,
      }}
    >
      {name}
    </span>
  );
}
