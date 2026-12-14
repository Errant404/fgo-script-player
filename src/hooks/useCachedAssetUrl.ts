import { useEffect, useRef, useState } from 'react';
import { resourceCache } from '../services/cache';

export function useCachedAssetUrl(
  url: string | null | undefined,
  onError?: () => void
): string | null {
  const onErrorRef = useRef(onError);
  const [entry, setEntry] = useState<{ source: string; resolved: string } | null>(null);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!url) return;

    const hit = resourceCache.getAssetUrl(url);
    if (hit !== url) return;

    let cancelled = false;
    resourceCache
      .resolveAssetUrl(url)
      .then((resolved) => {
        if (!cancelled) {
          setEntry({ source: url, resolved });
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (onErrorRef.current) {
            onErrorRef.current();
          } else {
            setEntry({ source: url, resolved: url });
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url) return null;
  const syncHit = resourceCache.getAssetUrl(url);
  if (syncHit !== url) return syncHit;
  if (entry && entry.source === url) return entry.resolved;
  return null;
}
