import { useEffect, useRef, useState } from 'react';
import { resourceCache } from '../services/cache';

export function useCachedAssetUrl(
  url: string | null | undefined,
  onError?: () => void
): string | null {
  const onErrorRef = useRef(onError);
  const [entry, setEntry] = useState<{ source: string; resolved: string; epoch: number } | null>(
    null
  );
  const [invalidationEpoch, setInvalidationEpoch] = useState(0);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!url) return;
    return resourceCache.subscribeInvalidation((revokedUrl) => {
      if (revokedUrl === undefined || revokedUrl === url) {
        setEntry((prev) => (prev && prev.source === url ? null : prev));
        setInvalidationEpoch((n) => n + 1);
      }
    });
  }, [url]);

  useEffect(() => {
    if (!url) return;

    const hit = resourceCache.getAssetUrl(url);
    if (hit !== url) return;

    let cancelled = false;
    const currentEpoch = invalidationEpoch;
    resourceCache
      .resolveAssetUrl(url)
      .then((resolved) => {
        if (!cancelled) {
          setEntry({ source: url, resolved, epoch: currentEpoch });
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (onErrorRef.current) {
            onErrorRef.current();
          } else {
            setEntry({ source: url, resolved: url, epoch: currentEpoch });
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url, invalidationEpoch]);

  if (!url) return null;
  const syncHit = resourceCache.getAssetUrl(url);
  if (syncHit !== url) return syncHit;
  if (entry && entry.source === url && entry.epoch === invalidationEpoch) return entry.resolved;
  return null;
}
