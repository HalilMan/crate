import type { CSSProperties } from 'react';

export type SkeletonRadius = 'sm' | 'md' | 'lg' | 'xl' | 'pill';

const RADIUS_MAP: Record<SkeletonRadius, string> = {
  sm: 'var(--r-sm)',
  md: 'var(--r-md)',
  lg: 'var(--r-lg)',
  xl: 'var(--r-xl)',
  pill: 'var(--r-pill)',
};

export interface SkeletonProps {
  radius?: SkeletonRadius;
  className?: string;
  style?: CSSProperties;
}

export function Skeleton({ radius = 'md', className = '', style }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      style={{
        borderRadius: RADIUS_MAP[radius],
        backgroundColor: 'var(--pd-surface-3)',
        ...style,
      }}
      className={`crate-skeleton ${className}`}
    />
  );
}
