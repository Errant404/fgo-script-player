import { CHARA_FIGURE_DEFAULT_SIZE } from '../engine/constants';

const CACHE_NAME = 'fgo-script-player-v1';
const MAX_CONCURRENT_PRELOADS = 6;
const MAX_CACHE_ENTRIES = 500;
const MAX_BLOB_URLS = 200;
const MAX_DECODED_IMAGES = 120;
const PRUNE_EVERY_N_WRITES = 20;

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

class ResourceCacheManager {
  private jsonMem = new Map<string, unknown>();
  private textMem = new Map<string, string>();
  private imageDimMem = new Map<string, ImageDimensions>();
  private decodedImageMem = new Map<string, HTMLImageElement>();
  private blobUrlMem = new Map<string, string>();
  private preloadedUrls = new Set<string>();
  private failedUrls = new Set<string>();
  private inflightFetches = new Map<string, Promise<Blob>>();
  private inflightBlobs = new Map<string, Promise<string>>();
  private inflightPreloads = new Map<string, Promise<void>>();
  private preloadQueue: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  private activePreloads = 0;
  private cacheWritesSincePrune = 0;
  private listeners = new Set<StatsListener>();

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

  subscribeStats(listener: StatsListener): () => void {
    this.listeners.add(listener);
    listener({ ...this.stats });
    return () => {
      this.listeners.delete(listener);
    };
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
      if (oldBlob && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        URL.revokeObjectURL(oldBlob);
      }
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

    const promise = (async () => {
      const blob = await this.fetchCachedBlob(url);
      if (typeof URL !== 'undefined' && URL.createObjectURL) {
        const blobUrl = URL.createObjectURL(blob);
        this.putBlobUrl(url, blobUrl);
        return blobUrl;
      }
      return url;
    })();

    this.inflightBlobs.set(url, promise);
    try {
      return await promise;
    } finally {
      this.inflightBlobs.delete(url);
    }
  }

  private async fetchCachedBlob(url: string): Promise<Blob> {
    const inflight = this.inflightFetches.get(url);
    if (inflight) return inflight;

    const promise = (async () => {
      const cache = await this.openCache();
      if (cache) {
        const cached = await cache.match(url);
        if (cached && cached.ok) {
          return cached.blob();
        }
      }

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${url}`);
      }
      const contentType = response.headers.get('content-type') || 'application/octet-stream';
      const blob = await response.blob();
      if (cache) {
        cache
          .put(url, new Response(blob, { status: 200, headers: { 'Content-Type': contentType } }))
          .then(() => {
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
      this.inflightFetches.delete(url);
    }
  }

  async fetchJson<T>(url: string): Promise<T> {
    if (this.jsonMem.has(url)) {
      return this.jsonMem.get(url) as T;
    }
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const data = (await res.json()) as T;
    this.jsonMem.set(url, data);
    return data;
  }

  async fetchText(url: string): Promise<string> {
    if (this.textMem.has(url)) {
      return this.textMem.get(url)!;
    }
    const blob = await this.fetchCachedBlob(url);
    const text = await blob.text();
    this.textMem.set(url, text);
    return text;
  }

  getCachedImageDimensions(url: string): ImageDimensions | undefined {
    return this.imageDimMem.get(url);
  }

  async getImageDimensions(url: string): Promise<ImageDimensions> {
    const cached = this.imageDimMem.get(url);
    if (cached) return cached;

    let src = url;
    try {
      src = await this.resolveAssetUrl(url);
    } catch {
      const fallback = { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
      this.imageDimMem.set(url, fallback);
      return fallback;
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const dims = {
          width: img.naturalWidth || CHARA_FIGURE_DEFAULT_SIZE,
          height: img.naturalHeight || CHARA_FIGURE_DEFAULT_SIZE,
        };
        this.imageDimMem.set(url, dims);
        resolve(dims);
      };
      img.onerror = () => {
        const fallback = { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
        this.imageDimMem.set(url, fallback);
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
    const toAdd: Array<{ url: string; kind: 'image' | 'audio' }> = [];
    for (const item of items) {
      if (!item.url) continue;
      if (
        this.preloadedUrls.has(item.url) ||
        this.failedUrls.has(item.url) ||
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
    }
  }

  isAllReady(items: Array<{ url: string; kind: 'image' | 'audio' }>): boolean {
    for (const item of items) {
      if (!item.url) continue;
      if (!this.preloadedUrls.has(item.url) && !this.failedUrls.has(item.url)) {
        return false;
      }
    }
    return true;
  }

  private async decodeImageFromUrl(url: string, cacheKey: string): Promise<HTMLImageElement> {
    const blobUrl = await this.resolveAssetUrl(url);
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (!this.imageDimMem.has(cacheKey)) {
          this.imageDimMem.set(cacheKey, {
            width: img.naturalWidth || CHARA_FIGURE_DEFAULT_SIZE,
            height: img.naturalHeight || CHARA_FIGURE_DEFAULT_SIZE,
          });
        }
        const finish = () => {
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
    if (this.preloadedUrls.has(item.url) || this.failedUrls.has(item.url)) {
      return Promise.resolve();
    }
    const existing = this.inflightPreloads.get(item.url);
    if (existing) return existing;

    const promise = (async () => {
      try {
        if (item.kind === 'image') {
          try {
            await this.decodeImageFromUrl(item.url, item.url);
          } catch (err) {
            if (item.url.includes('_1344_626.png')) {
              const fallbackUrl = item.url.replace('_1344_626.png', '.png');
              await this.decodeImageFromUrl(fallbackUrl, item.url);
            } else {
              throw err;
            }
          }
        } else {
          await this.resolveAssetUrl(item.url);
        }
        this.preloadedUrls.add(item.url);
        this.stats.loaded++;
      } catch {
        this.failedUrls.add(item.url);
        this.stats.failed++;
      } finally {
        this.inflightPreloads.delete(item.url);
        this.emitStats();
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
      if (this.preloadedUrls.has(item.url) || this.failedUrls.has(item.url)) continue;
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
    this.jsonMem.clear();
    this.textMem.clear();
    this.imageDimMem.clear();
    this.decodedImageMem.clear();
    this.inflightPreloads.clear();
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
      for (const blobUrl of this.blobUrlMem.values()) {
        URL.revokeObjectURL(blobUrl);
      }
    }
    this.blobUrlMem.clear();
    this.preloadedUrls.clear();
    this.failedUrls.clear();
    this.preloadQueue = [];
    this.cacheWritesSincePrune = 0;
    this.stats = { queued: 0, loaded: 0, failed: 0 };
    this.emitStats();
    if (typeof caches !== 'undefined') {
      await caches.delete(CACHE_NAME).catch(() => {});
    }
  }
}

export const resourceCache = new ResourceCacheManager();
