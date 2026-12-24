import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './Icon';

export type CoverRadius = 'none' | 'sm' | 'md' | 'lg' | 'pill';

const RADIUS_MAP: Record<CoverRadius, string> = {
  none: '0px',
  sm: 'var(--r-sm)',
  md: 'var(--r-md)',
  lg: 'var(--r-lg)',
  pill: 'var(--r-pill)',
};

export interface CoverImageProps {
  src?: string | null;
  fallbackSrc?: string | null;
  alt: string;
  radius?: CoverRadius;
  fallbackIconName?: string;
  fallbackIconSize?: number;
  fallbackIcon?: ReactNode;
  className?: string;
  fallbackClassName?: string;
  style?: CSSProperties;
  loading?: 'lazy' | 'eager';
  onPrimaryErrorChange?: (failed: boolean) => void;
}

/**
 * PD1 Atomic CoverImage:
 * - Resets cleanly whenever `src` or `fallbackSrc` changes
 * - Retries transient local `/api/v1/artwork/` errors once before falling back
 * - Aspect-locked container with Soft & Sculpted radii (`--r-sm` <=56px, `--r-md` >=80px)
 */
export function CoverImage({
  src,
  fallbackSrc,
  alt,
  radius = 'md',
  fallbackIconName = 'album',
  fallbackIconSize = 28,
  fallbackIcon,
  className = 'h-full w-full object-cover',
  fallbackClassName = 'flex h-full w-full items-center justify-center bg-[var(--pd-surface-3)] text-[var(--pd-ink-3)]',
  style,
  loading = 'lazy',
  onPrimaryErrorChange,
}: CoverImageProps) {
  const primary = src && src.trim() ? src.trim() : null;
  const secondary =
    fallbackSrc && fallbackSrc.trim() && fallbackSrc.trim() !== primary
      ? fallbackSrc.trim()
      : null;

  const [stage, setStage] = useState<0 | 1 | 2 | 3>(primary ? 0 : secondary ? 2 : 3);
  const [retryTick, setRetryTick] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const onPrimaryErrorRef = useRef(onPrimaryErrorChange);
  onPrimaryErrorRef.current = onPrimaryErrorChange;
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setRetryTick(0);
    if (primary) {
      setStage(0);
    } else if (secondary) {
      setStage(2);
    } else {
      setStage(3);
    }
    onPrimaryErrorRef.current?.(false);

    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [primary, secondary]);

  const activeUrl =
    stage === 0
      ? primary
      : stage === 1 && primary
        ? `${primary}${primary.includes('?') ? '&' : '?'}r=${retryTick}`
        : stage === 2
          ? secondary
          : null;

  // Reset opacity fade when activeUrl changes, skipping fade if already cached/complete
  useLayoutEffect(() => {
    if (!activeUrl) {
      setLoaded(false);
      return;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [activeUrl]);

  const handleError = () => {
    if (stage === 0 && primary) {
      const isLocalArtwork = primary.includes('/api/v1/artwork/');
      if (isLocalArtwork) {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
        }
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          setRetryTick((t) => t + 1);
          setStage(1);
        }, 350);
        return;
      }
      onPrimaryErrorRef.current?.(true);
      setStage(secondary ? 2 : 3);
      return;
    }

    if (stage === 1) {
      onPrimaryErrorRef.current?.(true);
      setStage(secondary ? 2 : 3);
      return;
    }

    setStage(3);
  };

  const radiusStyle: CSSProperties = { borderRadius: RADIUS_MAP[radius], ...style };

  if (!activeUrl) {
    return (
      <div className={fallbackClassName} style={radiusStyle}>
        {fallbackIcon ?? <Icon name={fallbackIconName} size={fallbackIconSize} />}
      </div>
    );
  }

  return (
    <img
      key={activeUrl}
      ref={imgRef}
      src={activeUrl}
      alt={alt}
      loading={loading}
      decoding="async"
      style={{
        ...radiusStyle,
        opacity: loaded ? 1 : 0,
        transition: 'opacity 200ms var(--pd-ease-decel)',
      }}
      onLoad={() => {
        setLoaded(true);
        if (stage === 0 || stage === 1) {
          onPrimaryErrorRef.current?.(false);
        }
      }}
      onError={handleError}
      className={className}
    />
  );
}
