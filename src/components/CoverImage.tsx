import { useEffect, useRef, useState, type ReactNode } from 'react';
import { VinylRecord } from '@phosphor-icons/react';

interface CoverImageProps {
  src?: string | null;
  fallbackSrc?: string | null;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  iconClassName?: string;
  fallbackIcon?: ReactNode;
  loading?: 'lazy' | 'eager';
  /** Called whenever the primary `src` succeeds (false) or fails (true). */
  onPrimaryErrorChange?: (failed: boolean) => void;
}

/**
 * Resilient album/artist cover renderer:
 * - Resets error state cleanly whenever `src` or `fallbackSrc` changes
 * - Retries transient local artwork errors once before falling back
 * - Falls back to `fallbackSrc` (e.g. catalog cover_url or local artwork) before showing placeholder
 * - Never mutates `img.style.display = 'none'`, avoiding permanently hidden covers across re-renders
 */
export function CoverImage({
  src,
  fallbackSrc,
  alt,
  className = 'h-full w-full object-cover',
  fallbackClassName = 'flex h-full w-full items-center justify-center text-muted',
  iconClassName = 'h-8 w-8',
  fallbackIcon,
  loading = 'lazy',
  onPrimaryErrorChange,
}: CoverImageProps) {
  const primary = src && src.trim() ? src.trim() : null;
  const secondary =
    fallbackSrc && fallbackSrc.trim() && fallbackSrc.trim() !== primary
      ? fallbackSrc.trim()
      : null;

  // stage: 0 = primary, 1 = primary retry (local artwork only), 2 = secondary fallback, 3 = broken
  const [stage, setStage] = useState<0 | 1 | 2 | 3>(primary ? 0 : secondary ? 2 : 3);
  const [retryTick, setRetryTick] = useState(0);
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

  const handleError = () => {
    if (stage === 0 && primary) {
      const isLocalArtwork = primary.includes('/api/v1/artwork/');
      if (isLocalArtwork) {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
        }
        // Retry once after a short delay in case the backend was mid-scan or busy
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

  if (!activeUrl) {
    return (
      <div className={fallbackClassName}>
        {fallbackIcon ?? <VinylRecord weight="regular" className={iconClassName} />}
      </div>
    );
  }

  return (
    <img
      key={activeUrl}
      src={activeUrl}
      alt={alt}
      loading={loading}
      decoding="async"
      onLoad={() => {
        if (stage === 0 || stage === 1) {
          onPrimaryErrorRef.current?.(false);
        }
      }}
      onError={handleError}
      className={className}
    />
  );
}
