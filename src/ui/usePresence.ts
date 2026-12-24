import { useEffect, useState } from 'react';

/**
 * Lightweight presence hook for smooth PD1 exit animations.
 * Keeps content mounted for `exitMs` after `open` flips to `false`, exposing
 * `closing` so callers can swap enter classes for exit classes cleanly.
 */
export function usePresence(
  open: boolean,
  exitMs = 150,
): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return {
    mounted: open || mounted,
    closing: !open && mounted,
  };
}
