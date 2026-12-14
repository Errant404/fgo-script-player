const CACHE_NAME = 'fgo-script-player-v1';
const MAX_CONCURRENT_PRELOADS = 6;
const MAX_MEM_IMAGES = 120;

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
  private audioBlobUrlMem = new Map<string, string>();
  private preloadedUrls = new Set<string>();
  private failedUrls = new Set<string>();
  private inflightFetches = new Map<string, Promise<Response>>();
  private preloadQueue: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  private activePreloads = 0;
  private listeners = new Set<StatsListener>();

  private stats: BufferStats = {
    queued: 0,
    loaded: 0,
    failed: 0,
  };

  private emitStats() {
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

  async fetchCachedResponse(url: string): Promise<Response> {
    const inflight = this.inflightFetches.get(url);
    if (inflight) {
      return inflight.then((r) => r.clone());
    }

    const promise = (async () => {
      const cache = await this.openCache();
      if (cache) {
        const cached = await cache.match(url);
        if (cached && cached.ok) {
          return cached;
        }
      }

      const response = await fetch(url);
      if (response.ok && cache) {
        cache.put(url, response.clone()).catch(() => {});
      }
      return response;
    })();

    this.inflightFetches.set(url, promise);
    try {
      const res = await promise;
      return res.clone();
    } finally {
      this.inflightFetches.delete(url);
    }
  }

  async fetchJson<T>(url: string): Promise<T> {
    if (this.jsonMem.has(url)) {
      return this.jsonMem.get(url) as T;
    }
    const res = await this.fetchCachedResponse(url);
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
    const res = await this.fetchCachedResponse(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const text = await res.text();
    this.textMem.set(url, text);
    return text;
  }

  getImageDimensions(url: string): Promise<ImageDimensions> {
    const cached = this.imageDimMem.get(url);
    if (cached) return Promise.resolve(cached);

    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const dims = { width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 };
        if (this.imageDimMem.size >= MAX_MEM_IMAGES) {
          const firstKey = this.imageDimMem.keys().next().value;
          if (firstKey) this.imageDimMem.delete(firstKey);
        }
        this.imageDimMem.set(url, dims);
        resolve(dims);
      };
      img.onerror = () => {
        const fallback = { width: 1024, height: 1024 };
        this.imageDimMem.set(url, fallback);
        resolve(fallback);
      };
      img.src = url;
    });
  }

  resetPreloadQueue() {
    this.preloadQueue = [];
    this.stats.queued = 0;
    this.emitStats();
  }

  enqueuePreload(
    items: Array<{ url: string; kind: 'image' | 'audio' }>,
    options?: { priority?: boolean }
  ) {
    const toAdd: Array<{ url: string; kind: 'image' | 'audio' }> = [];
    for (const item of items) {
      if (!item.url) continue;
      if (this.preloadedUrls.has(item.url) || this.failedUrls.has(item.url)) continue;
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
      this.stats.queued += toAdd.length;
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

  private async preloadSingle(item: { url: string; kind: 'image' | 'audio' }) {
    try {
      if (item.kind === 'image') {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            if (!this.imageDimMem.has(item.url)) {
              this.imageDimMem.set(item.url, {
                width: img.naturalWidth || 1024,
                height: img.naturalHeight || 1024,
              });
            }
            if (typeof img.decode === 'function') {
              img.decode().catch(() => {}).finally(resolve);
            } else {
              resolve();
            }
          };
          img.onerror = () => reject(new Error('Image load failed'));
          img.src = item.url;
        });
      } else {
        const res = await this.fetchCachedResponse(item.url);
        if (!res.ok) throw new Error(`Audio HTTP ${res.status}`);
        const blob = await res.blob();
        if (!this.audioBlobUrlMem.has(item.url) && typeof URL !== 'undefined' && URL.createObjectURL) {
          this.audioBlobUrlMem.set(item.url, URL.createObjectURL(blob));
        }
      }
      this.preloadedUrls.add(item.url);
      this.stats.loaded++;
    } catch {
      this.failedUrls.add(item.url);
      this.stats.failed++;
    } finally {
      this.stats.queued = Math.max(0, this.stats.queued - 1);
      this.emitStats();
    }
  }

  async preloadAndWait(
    items: Array<{ url: string; kind: 'image' | 'audio' }>,
    timeoutMs = 8000
  ): Promise<void> {
    const pending: Array<{ url: string; kind: 'image' | 'audio' }> = [];
    const seen = new Set<string>();
    for (const item of items) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      if (this.preloadedUrls.has(item.url) || this.failedUrls.has(item.url)) continue;
      pending.push(item);
    }
    if (pending.length === 0) return;

    this.stats.queued += pending.length;
    this.emitStats();

    const loadAll = Promise.all(pending.map((item) => this.preloadSingle(item))).then(
      () => undefined
    );
    const timeout = new Promise<void>((resolve) => {
      window.setTimeout(resolve, timeoutMs);
    });

    await Promise.race([loadAll, timeout]);
  }

  getAudioUrl(url: string): string {
    return this.audioBlobUrlMem.get(url) ?? url;
  }

  async clearAll() {
    this.jsonMem.clear();
    this.textMem.clear();
    this.imageDimMem.clear();
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
      for (const blobUrl of this.audioBlobUrlMem.values()) {
        URL.revokeObjectURL(blobUrl);
      }
    }
    this.audioBlobUrlMem.clear();
    this.preloadedUrls.clear();
    this.failedUrls.clear();
    this.preloadQueue = [];
    this.stats = { queued: 0, loaded: 0, failed: 0 };
    this.emitStats();
    if (typeof caches !== 'undefined') {
      await caches.delete(CACHE_NAME).catch(() => {});
    }
  }
}

export const resourceCache = new ResourceCacheManager();
