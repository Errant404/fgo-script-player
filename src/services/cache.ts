import { CHARA_FIGURE_DEFAULT_SIZE } from '../engine/constants';

const CACHE_NAME = 'fgo-script-player-v1';
const MAX_CONCURRENT_PRELOADS = 6;
const MAX_CACHE_ENTRIES = 500;
const MAX_BLOB_URLS = 200;
const MAX_DECODED_IMAGES = 120;
const PRUNE_EVERY_N_WRITES = 20;
const TRANSIENT_FAIL_COOLDOWN_MS = 10_000;

class HttpStatusError extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} fetching ${url}`);
    this.status = status;
  }
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface BufferStats {
  queued: number;
  loaded: number;
  failed: number;
}

type StatsListener = (stats: BufferStats) => void;
type InvalidationListener = (revokedUrl?: string) => void;

class ResourceCacheManager {
  private jsonMem = new Map<string, unknown>();
  private textMem = new Map<string, string>();
  private imageDimMem = new Map<string, ImageDimensions>();
  private decodedImageMem = new Map<string, HTMLImageElement>();
  private blobUrlMem = new Map<string, string>();
  private blobAliases = new Map<string, Set<string>>();
  private preloadedUrls = new Set<string>();
  private failedUrls = new Set<string>();
  private transientFailedUntil = new Map<string, number>();
  private inflightFetches = new Map<string, Promise<Blob>>();
  private inflightBlobs = new Map<string, Promise<string>>();
  private inflightPreloads = new Map<string, Promise<void>>();
  private preloadQueue: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  private activePreloads = 0;
  private cacheWritesSincePrune = 0;
  private cacheEpoch = 0;
  private listeners = new Set<StatsListener>();
  private invalidationListeners = new Set<InvalidationListener>();

  private stats: BufferStats = {
    queued: 0,
    loaded: 0,
    failed: 0,
  };

  private emitStats() {
    this.stats.queued = this.preloadQueue.length + this.inflightPreloads.size;
    const snapshot = { ...this.stats };
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private emitInvalidation(revokedUrl?: string) {
    for (const listener of Array.from(this.invalidationListeners)) {
      listener(revokedUrl);
    }
  }

  subscribeStats(listener: StatsListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.stats });
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Notifies subscribers when cache entries are invalidated:
   * - `revokedUrl === undefined` means `clearAll()` wiped the entire cache.
   * - `revokedUrl` string means that specific URL's blob URL was evicted/revoked.
   */
  subscribeInvalidation(listener: InvalidationListener): () => void {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }

  private isPermanentFailure(err: unknown): boolean {
    return err instanceof HttpStatusError && (err.status === 404 || err.status === 410);
  }

  private registerBlobAlias(backingUrl: string, aliasUrl: string) {
    if (backingUrl === aliasUrl) return;
    let set = this.blobAliases.get(backingUrl);
    if (!set) {
      set = new Set();
      this.blobAliases.set(backingUrl, set);
    }
    set.add(aliasUrl);
  }

  private async openCache(): Promise<Cache | null> {
    if (typeof caches === 'undefined') return null;
    try {
      return await caches.open(CACHE_NAME);
    } catch {
      return null;
    }
  }

  private async prunePersistentCache(cache: Cache) {
    try {
      const keys = await cache.keys();
      if (keys.length <= MAX_CACHE_ENTRIES) return;
      const excess = keys.length - MAX_CACHE_ENTRIES;
      await Promise.all(keys.slice(0, excess).map((req) => cache.delete(req)));
    } catch {
      // Ignore cache prune errors
    }
  }

  private putBlobUrl(url: string, blobUrl: string) {
    if (this.blobUrlMem.has(url)) {
      this.blobUrlMem.delete(url);
    }
    this.blobUrlMem.set(url, blobUrl);
    while (this.blobUrlMem.size > MAX_BLOB_URLS) {
      const oldestKey = this.blobUrlMem.keys().next().value;
      if (!oldestKey) break;
      const oldBlob = this.blobUrlMem.get(oldestKey);
      this.blobUrlMem.delete(oldestKey);
      this.preloadedUrls.delete(oldestKey);
      const aliases = this.blobAliases.get(oldestKey);
      if (aliases) {
        this.blobAliases.delete(oldestKey);
        for (const alias of aliases) {
          this.preloadedUrls.delete(alias);
          this.decodedImageMem.delete(alias);
          this.emitInvalidation(alias);
        }
      }
      if (oldBlob && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        URL.revokeObjectURL(oldBlob);
      }
      this.emitInvalidation(oldestKey);
    }
  }

  getAssetUrl(url: string): string {
    const existing = this.blobUrlMem.get(url);
    if (existing) {
      // Touch for LRU recency
      this.blobUrlMem.delete(url);
      this.blobUrlMem.set(url, existing);
      return existing;
    }
    return url;
  }

  async resolveAssetUrl(url: string): Promise<string> {
    if (!url) return url;
    const existing = this.blobUrlMem.get(url);
    if (existing) {
      this.blobUrlMem.delete(url);
      this.blobUrlMem.set(url, existing);
      return existing;
    }

    const inflight = this.inflightBlobs.get(url);
    if (inflight) return inflight;

    const epoch = this.cacheEpoch;
    const promise = (async () => {
      const blob = await this.fetchCachedBlob(url, epoch);
      if (epoch !== this.cacheEpoch) {
        return url;
      }
      if (typeof URL !== 'undefined' && URL.createObjectURL) {
        const blobUrl = URL.createObjectURL(blob);
        if (epoch !== this.cacheEpoch) {
          URL.revokeObjectURL?.(blobUrl);
          return url;
        }
        this.putBlobUrl(url, blobUrl);
        return blobUrl;
      }
      return url;
    })();

    this.inflightBlobs.set(url, promise);
    try {
      return await promise;
    } finally {
      if (this.inflightBlobs.get(url) === promise) {
        this.inflightBlobs.delete(url);
      }
    }
  }

  private async fetchCachedBlob(url: string, epoch = this.cacheEpoch): Promise<Blob> {
    const inflight = this.inflightFetches.get(url);
    if (inflight) return inflight;

    const promise = (async () => {
      const cache = await this.openCache();
      if (epoch !== this.cacheEpoch) {
        throw new Error('Cache invalidated');
      }
      if (cache) {
        const cached = await cache.match(url);
        if (epoch !== this.cacheEpoch) {
          throw new Error('Cache invalidated');
        }
        if (cached && cached.ok) {
          return cached.blob();
        }
      }

      const response = await fetch(url);
      if (epoch !== this.cacheEpoch) {
        throw new Error('Cache invalidated');
      }
      if (!response.ok) {
        throw new HttpStatusError(response.status, url);
      }
      const contentType = response.headers.get('content-type') || 'application/octet-stream';
      const blob = await response.blob();
      if (epoch !== this.cacheEpoch) {
        throw new Error('Cache invalidated');
      }
      if (cache) {
        cache
          .put(url, new Response(blob, { status: 200, headers: { 'Content-Type': contentType } }))
          .then(() => {
            if (epoch !== this.cacheEpoch) return;
            this.cacheWritesSincePrune++;
            if (this.cacheWritesSincePrune >= PRUNE_EVERY_N_WRITES) {
              this.cacheWritesSincePrune = 0;
              return this.prunePersistentCache(cache);
            }
          })
          .catch(() => {});
      }
      return blob;
    })();

    this.inflightFetches.set(url, promise);
    try {
      return await promise;
    } finally {
      if (this.inflightFetches.get(url) === promise) {
        this.inflightFetches.delete(url);
      }
    }
  }

  async fetchJson<T>(url: string): Promise<T> {
    if (this.jsonMem.has(url)) {
      return this.jsonMem.get(url) as T;
    }
    const epoch = this.cacheEpoch;
    const res = await fetch(url);
    if (!res.ok) {
      throw new HttpStatusError(res.status, url);
    }
    const data = (await res.json()) as T;
    if (epoch === this.cacheEpoch) {
      this.jsonMem.set(url, data);
    }
    return data;
  }

  async fetchText(url: string): Promise<string> {
    if (this.textMem.has(url)) {
      return this.textMem.get(url)!;
    }
    const epoch = this.cacheEpoch;
    const blob = await this.fetchCachedBlob(url, epoch);
    const text = await blob.text();
    if (epoch === this.cacheEpoch) {
      this.textMem.set(url, text);
    }
    return text;
  }

  getCachedImageDimensions(url: string): ImageDimensions | undefined {
    return this.imageDimMem.get(url);
  }

  async getImageDimensions(url: string): Promise<ImageDimensions> {
    const cached = this.imageDimMem.get(url);
    if (cached) return cached;

    const epoch = this.cacheEpoch;
    let src = url;
    try {
      src = await this.resolveAssetUrl(url);
    } catch {
      const fallback = { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
      if (epoch === this.cacheEpoch) {
        this.imageDimMem.set(url, fallback);
      }
      return fallback;
    }

    if (epoch !== this.cacheEpoch) {
      return { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const dims = {
          width: img.naturalWidth || CHARA_FIGURE_DEFAULT_SIZE,
          height: img.naturalHeight || CHARA_FIGURE_DEFAULT_SIZE,
        };
        if (epoch === this.cacheEpoch) {
          this.imageDimMem.set(url, dims);
        }
        resolve(dims);
      };
      img.onerror = () => {
        const fallback = { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
        if (epoch === this.cacheEpoch) {
          this.imageDimMem.set(url, fallback);
        }
        resolve(fallback);
      };
      img.src = src;
    });
  }

  resetPreloadQueue() {
    this.preloadQueue = [];
    this.emitStats();
  }

  enqueuePreload(
    items: Array<{ url: string; kind: 'image' | 'audio' }>,
    options?: { priority?: boolean }
  ) {
    const now = Date.now();
    const toAdd: Array<{ url: string; kind: 'image' | 'audio' }> = [];
    for (const item of items) {
      if (!item.url) continue;
      const transientUntil = this.transientFailedUntil.get(item.url) ?? 0;
      if (
        this.preloadedUrls.has(item.url) ||
        this.failedUrls.has(item.url) ||
        transientUntil > now ||
        this.inflightPreloads.has(item.url)
      ) {
        continue;
      }
      if (this.preloadQueue.some((q) => q.url === item.url)) continue;
      if (toAdd.some((q) => q.url === item.url)) continue;
      toAdd.push(item);
    }
    if (toAdd.length > 0) {
      if (options?.priority) {
        this.preloadQueue.unshift(...toAdd);
      } else {
        this.preloadQueue.push(...toAdd);
      }
      this.emitStats();
      this.drainQueue();
    }
  }

  private drainQueue() {
    while (this.activePreloads < MAX_CONCURRENT_PRELOADS && this.preloadQueue.length > 0) {
      const next = this.preloadQueue.shift()!;
      this.activePreloads++;
      this.preloadSingle(next).finally(() => {
        this.activePreloads--;
        this.drainQueue();
      });
    }
  }

  getDecodedImage(url: string): HTMLImageElement | undefined {
    const img = this.decodedImageMem.get(url);
    if (img) {
      this.decodedImageMem.delete(url);
      this.decodedImageMem.set(url, img);
    }
    return img;
  }

  private putDecodedImage(url: string, img: HTMLImageElement) {
    if (this.decodedImageMem.has(url)) {
      this.decodedImageMem.delete(url);
    }
    this.decodedImageMem.set(url, img);
    while (this.decodedImageMem.size > MAX_DECODED_IMAGES) {
      const oldest = this.decodedImageMem.keys().next().value;
      if (!oldest) break;
      this.decodedImageMem.delete(oldest);
      this.preloadedUrls.delete(oldest);
    }
  }

  isAllReady(items: Array<{ url: string; kind: 'image' | 'audio' }>): boolean {
    for (const item of items) {
      if (!item.url) continue;
      if (this.failedUrls.has(item.url)) continue;
      if (!this.preloadedUrls.has(item.url)) {
        return false;
      }
      if (item.kind === 'image' && !this.decodedImageMem.has(item.url)) {
        return false;
      }
    }
    return true;
  }

  private async decodeImageFromUrl(
    url: string,
    cacheKey: string,
    epoch: number
  ): Promise<HTMLImageElement> {
    const blobUrl = await this.resolveAssetUrl(url);
    if (epoch !== this.cacheEpoch) {
      throw new Error('Cache invalidated');
    }
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (epoch !== this.cacheEpoch) {
          reject(new Error('Cache invalidated'));
          return;
        }
        if (!this.imageDimMem.has(cacheKey)) {
          this.imageDimMem.set(cacheKey, {
            width: img.naturalWidth || CHARA_FIGURE_DEFAULT_SIZE,
            height: img.naturalHeight || CHARA_FIGURE_DEFAULT_SIZE,
          });
        }
        const finish = () => {
          if (epoch !== this.cacheEpoch) {
            reject(new Error('Cache invalidated'));
            return;
          }
          this.putDecodedImage(cacheKey, img);
          resolve(img);
        };
        if (typeof img.decode === 'function') {
          img.decode().catch(() => {}).finally(finish);
        } else {
          finish();
        }
      };
      img.onerror = () => reject(new Error('Image decode failed'));
      img.src = blobUrl;
    });
  }

  private preloadSingle(item: { url: string; kind: 'image' | 'audio' }): Promise<void> {
    if (this.failedUrls.has(item.url)) {
      return Promise.resolve();
    }
    if (
      this.preloadedUrls.has(item.url) &&
      (item.kind !== 'image' || this.decodedImageMem.has(item.url))
    ) {
      return Promise.resolve();
    }
    const existing = this.inflightPreloads.get(item.url);
    if (existing) return existing;

    const epoch = this.cacheEpoch;
    let promise: Promise<void> | undefined;
    promise = (async () => {
      try {
        if (item.kind === 'image') {
          try {
            await this.decodeImageFromUrl(item.url, item.url, epoch);
          } catch (err) {
            if (epoch !== this.cacheEpoch) return;
            if (item.url.includes('_1344_626.png')) {
              const fallbackUrl = item.url.replace('_1344_626.png', '.png');
              await this.decodeImageFromUrl(fallbackUrl, item.url, epoch);
              if (epoch === this.cacheEpoch) {
                this.registerBlobAlias(fallbackUrl, item.url);
              }
            } else {
              throw err;
            }
          }
        } else {
          await this.resolveAssetUrl(item.url);
        }
        if (epoch !== this.cacheEpoch) return;
        this.transientFailedUntil.delete(item.url);
        this.preloadedUrls.add(item.url);
        this.stats.loaded++;
      } catch (err) {
        if (epoch !== this.cacheEpoch) return;
        if (this.isPermanentFailure(err)) {
          this.failedUrls.add(item.url);
        } else {
          this.transientFailedUntil.set(item.url, Date.now() + TRANSIENT_FAIL_COOLDOWN_MS);
        }
        this.stats.failed++;
      } finally {
        if (promise && this.inflightPreloads.get(item.url) === promise) {
          this.inflightPreloads.delete(item.url);
        }
        if (epoch === this.cacheEpoch) {
          this.emitStats();
        }
      }
    })();

    this.inflightPreloads.set(item.url, promise);
    this.emitStats();
    return promise;
  }

  async preloadAndWait(
    items: Array<{ url: string; kind: 'image' | 'audio' }>
  ): Promise<void> {
    const waits: Promise<void>[] = [];
    const newItems: Array<{ url: string; kind: 'image' | 'audio' }> = [];
    const seen = new Set<string>();
    for (const item of items) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      if (this.failedUrls.has(item.url)) continue;
      if (
        this.preloadedUrls.has(item.url) &&
        (item.kind !== 'image' || this.decodedImageMem.has(item.url))
      ) {
        continue;
      }
      // Remove from background queue if already queued so it isn't double-counted
      const qIdx = this.preloadQueue.findIndex((q) => q.url === item.url);
      if (qIdx !== -1) this.preloadQueue.splice(qIdx, 1);
      const inflight = this.inflightPreloads.get(item.url);
      if (inflight) {
        waits.push(inflight);
      } else {
        newItems.push(item);
      }
    }
    if (newItems.length > 0) {
      for (const item of newItems) {
        waits.push(this.preloadSingle(item));
      }
    }
    if (waits.length === 0) return;

    await Promise.all(waits);
  }

  async clearAll() {
    this.cacheEpoch++;
    this.jsonMem.clear();
    this.textMem.clear();
    this.imageDimMem.clear();
    this.decodedImageMem.clear();
    this.inflightPreloads.clear();
    this.inflightFetches.clear();
    this.inflightBlobs.clear();
    this.blobAliases.clear();
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
      for (const blobUrl of this.blobUrlMem.values()) {
        URL.revokeObjectURL(blobUrl);
      }
    }
    this.blobUrlMem.clear();
    this.preloadedUrls.clear();
    this.failedUrls.clear();
    this.transientFailedUntil.clear();
    this.preloadQueue = [];
    this.cacheWritesSincePrune = 0;
    this.stats = { queued: 0, loaded: 0, failed: 0 };
    this.emitStats();
    this.emitInvalidation(undefined);
    if (typeof caches !== 'undefined') {
      await caches.delete(CACHE_NAME).catch(() => {});
    }
  }
}

export const resourceCache = new ResourceCacheManager();
