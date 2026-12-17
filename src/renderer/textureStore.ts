import { ImageSource, Rectangle, Texture } from 'pixi.js';
import type { Region, SvtScript } from '../types/atlas';
import {
  fetchSvtScripts,
  getCachedSvtScript,
  getCharaFigureBaseUrl,
} from '../services/atlasApi';
import { resourceCache, type ImageDimensions } from '../services/cache';
import { CHARA_FIGURE_DEFAULT_SIZE } from '../engine/constants';

const MAX_CACHED_TEXTURES = 140;
const SVT_SCRIPT_RETRY_COOLDOWN_MS = 30_000;

/**
 * Manages PixiJS v8 GPU Textures backed strictly by `resourceCache.resolveAssetUrl()`
 * so Cache API zero-network reloads remain 100% intact.
 */
export class PixiTextureStore {
  private textures = new Map<string, Texture>();
  private loading = new Map<string, Promise<Texture | null>>();
  private failed = new Set<string>();
  private baseDims = new Map<string, ImageDimensions>();
  private loadingBaseDims = new Set<string>();
  private loadingSvtScripts = new Set<string>();
  private svtScriptFailedAt = new Map<string, number>();
  private frameCache = new Map<string, Texture>();
  private destroyed = false;
  private unsubscribeInvalidation: (() => void) | null = null;

  constructor() {
    const cacheWithSub = resourceCache as unknown as {
      subscribeInvalidation?: (cb: (revokedUrl?: string) => void) => () => void;
    };
    if (typeof cacheWithSub.subscribeInvalidation === 'function') {
      this.unsubscribeInvalidation = cacheWithSub.subscribeInvalidation((revokedUrl) => {
        if (this.destroyed) return;
        if (!revokedUrl) {
          this.clearFailed();
        } else {
          this.failed.delete(revokedUrl);
        }
      });
    }
  }

  clearFailed(): void {
    this.failed.clear();
    this.svtScriptFailedAt.clear();
  }

  getTexture(url: string | null | undefined): Texture | null {
    if (this.destroyed || !url) return null;
    const tex = this.textures.get(url);
    if (tex) {
      // Touch LRU
      this.textures.delete(url);
      this.textures.set(url, tex);
      return tex;
    }
    // Fast synchronous path: if resourceCache already decoded this HTMLImageElement,
    // bind it into Pixi immediately on Frame 0 with zero blank-frame flicker.
    const decoded = resourceCache.getDecodedImage(url);
    if (decoded && decoded.complete && decoded.naturalWidth > 0) {
      const fresh = new Texture({
        source: new ImageSource({ resource: decoded, addressMode: 'clamp-to-edge' }),
      });
      this.putTexture(url, fresh);
      return fresh;
    }
    if (!this.failed.has(url) && !this.loading.has(url)) {
      this.ensureTexture(url);
    }
    return null;
  }

  ensureTexture(url: string): Promise<Texture | null> {
    if (this.destroyed) return Promise.resolve(null);
    const existing = this.textures.get(url);
    if (existing) return Promise.resolve(existing);
    if (this.failed.has(url)) return Promise.resolve(null);
    const inflight = this.loading.get(url);
    if (inflight) return inflight;

    const promise = (async (): Promise<Texture | null> => {
      try {
        const tex = await this.loadUrlIntoTexture(url);
        if (this.destroyed) {
          tex.destroy(true);
          return null;
        }
        const raced = this.textures.get(url);
        if (raced) {
          tex.destroy(true);
          return raced;
        }
        this.putTexture(url, tex);
        return tex;
      } catch {
        if (this.destroyed) return null;
        // Fallback for fullscreen background `_1344_626.png` -> `.png`
        if (url.includes('_1344_626.png')) {
          const fallbackUrl = url.replace('_1344_626.png', '.png');
          try {
            const fallbackTex = await this.loadUrlIntoTexture(fallbackUrl);
            if (this.destroyed) {
              fallbackTex.destroy(true);
              return null;
            }
            const raced = this.textures.get(url);
            if (raced) {
              fallbackTex.destroy(true);
              return raced;
            }
            this.putTexture(url, fallbackTex);
            return fallbackTex;
          } catch {
            // Fall through to mark failed
          }
        }
      }
      if (!this.destroyed) {
        this.failed.add(url);
      }
      return null;
    })().finally(() => {
      this.loading.delete(url);
    });

    this.loading.set(url, promise);
    return promise;
  }

  private async loadUrlIntoTexture(url: string): Promise<Texture> {
    const blobUrl = await resourceCache.resolveAssetUrl(url);
    if (this.destroyed) {
      throw new Error('TextureStore destroyed');
    }
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to decode image ${url}`));
      el.src = blobUrl;
    });
    if (this.destroyed) {
      throw new Error('TextureStore destroyed');
    }
    const source = new ImageSource({ resource: img, addressMode: 'clamp-to-edge' });
    return new Texture({ source });
  }

  private evictFrameCacheFor(url: string, parentTex?: Texture): void {
    for (const [fKey, fTex] of this.frameCache.entries()) {
      if (fKey.startsWith(`${url}|`)) {
        fTex.destroy(fTex.source !== parentTex?.source);
        this.frameCache.delete(fKey);
      }
    }
  }

  private putTexture(url: string, texture: Texture): void {
    if (this.destroyed) {
      texture.destroy(true);
      return;
    }
    const existing = this.textures.get(url);
    if (existing) {
      if (existing !== texture) {
        this.evictFrameCacheFor(url, existing);
        existing.destroy(true);
      }
      this.textures.delete(url);
    }
    this.textures.set(url, texture);
    while (this.textures.size > MAX_CACHED_TEXTURES) {
      const oldestUrl = this.textures.keys().next().value;
      if (!oldestUrl) break;
      const oldTex = this.textures.get(oldestUrl);
      this.textures.delete(oldestUrl);
      // Clean derived sub-frame textures referencing this URL (destroy source only for isolated canvases)
      this.evictFrameCacheFor(oldestUrl, oldTex);
      oldTex?.destroy(true);
    }
  }

  /**
   * Returns a zero-copy frame-cropped texture for the full body region `(0, 0, w, h)`
   * without allocating a 2048x2048 CPU canvas on the animation frame. Trims 1px off the
   * bottom edge when cropped from a taller merged sheet so bilinear filtering never samples
   * the face tile row below.
   */
  getBodyTexture(url: string, parentTex: Texture, w: number, h: number): Texture {
    const srcW = parentTex.source.width;
    const srcH = parentTex.source.height;
    const maxW = Math.max(1, Math.min(w, srcW));
    const trimmedH = h < srcH ? Math.max(1, h - 1) : Math.max(1, Math.min(h, srcH));
    if (maxW === srcW && trimmedH === srcH) {
      return parentTex;
    }
    const key = `${url}|body:${maxW}x${trimmedH}`;
    let sub = this.frameCache.get(key);
    if (!sub) {
      sub = new Texture({
        source: parentTex.source,
        frame: new Rectangle(0, 0, maxW, trimmedH),
      });
      this.frameCache.set(key, sub);
    }
    return sub;
  }

  /**
   * Returns a cached cropped sub-texture (face frame) isolated on its own
   * `clamp-to-edge` ImageSource so WebGL bilinear filtering NEVER bleeds adjacent
   * sprite-sheet tiles into hairline seams at fractional zoom or 4K resolution.
   */
  getSubTexture(url: string, parentTex: Texture, x: number, y: number, w: number, h: number): Texture {
    const srcW = parentTex.source.width;
    const srcH = parentTex.source.height;
    const clampedX = Math.max(0, Math.min(x, Math.max(0, srcW - 1)));
    const clampedY = Math.max(0, Math.min(y, Math.max(0, srcH - 1)));
    const maxW = Math.max(1, Math.min(w, srcW - clampedX));
    const maxH = Math.max(1, Math.min(h, srcH - clampedY));
    if (clampedX === 0 && clampedY === 0 && maxW === srcW && maxH === srcH) {
      return parentTex;
    }

    const key = `${url}|${clampedX},${clampedY},${maxW},${maxH}`;
    let sub = this.frameCache.get(key);
    if (!sub) {
      const resource = parentTex.source.resource as CanvasImageSource;
      const canvas = document.createElement('canvas');
      canvas.width = maxW;
      canvas.height = maxH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(resource, clampedX, clampedY, maxW, maxH, 0, 0, maxW, maxH);
      }
      const isoSource = new ImageSource({
        resource: canvas,
        addressMode: 'clamp-to-edge',
      });
      sub = new Texture({ source: isoSource });
      this.frameCache.set(key, sub);
    }
    return sub;
  }

  getSvtScript(region: Region, charaGraphId: number): SvtScript | undefined {
    if (this.destroyed) return undefined;
    const cached = getCachedSvtScript(region, charaGraphId) as SvtScript | null | undefined;
    if (cached === null) return undefined;
    if (cached) return cached;
    const key = `${region}:${charaGraphId}`;
    const failedAt = this.svtScriptFailedAt.get(key);
    if (failedAt !== undefined && Date.now() - failedAt < SVT_SCRIPT_RETRY_COOLDOWN_MS) {
      return undefined;
    }
    if (!this.loadingSvtScripts.has(key)) {
      this.loadingSvtScripts.add(key);
      fetchSvtScripts(region, [charaGraphId])
        .then((res) => {
          if (this.destroyed) return;
          const afterCached = getCachedSvtScript(region, charaGraphId) as SvtScript | null | undefined;
          if (!res.has(charaGraphId) && afterCached === undefined) {
            this.svtScriptFailedAt.set(key, Date.now());
          } else {
            this.svtScriptFailedAt.delete(key);
          }
        })
        .catch(() => {
          if (!this.destroyed) {
            this.svtScriptFailedAt.set(key, Date.now());
          }
        })
        .finally(() => {
          this.loadingSvtScripts.delete(key);
        });
    }
    return undefined;
  }

  getCharaBaseDims(region: Region, charaGraphId: number): ImageDimensions {
    if (this.destroyed) {
      return { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
    }
    const key = `${region}:${charaGraphId}`;
    const existing = this.baseDims.get(key);
    if (existing) return existing;
    const baseUrl = getCharaFigureBaseUrl(region, charaGraphId);
    const cachedDims = resourceCache.getCachedImageDimensions(baseUrl);
    if (cachedDims) {
      this.baseDims.set(key, cachedDims);
      return cachedDims;
    }
    if (!this.loadingBaseDims.has(key)) {
      this.loadingBaseDims.add(key);
      resourceCache
        .getImageDimensions(baseUrl)
        .then((dims) => {
          if (!this.destroyed) {
            this.baseDims.set(key, dims);
          }
        })
        .catch(() => {
          // Keep default dimensions on transient error
        })
        .finally(() => {
          this.loadingBaseDims.delete(key);
        });
    }
    return { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribeInvalidation?.();
    this.unsubscribeInvalidation = null;

    const parentSources = new Set<unknown>();
    for (const tex of this.textures.values()) {
      parentSources.add(tex.source);
    }
    for (const fTex of this.frameCache.values()) {
      fTex.destroy(!parentSources.has(fTex.source));
    }
    this.frameCache.clear();
    for (const tex of this.textures.values()) {
      tex.destroy(true);
    }
    this.textures.clear();
    this.loading.clear();
    this.failed.clear();
    this.baseDims.clear();
    this.loadingBaseDims.clear();
    this.loadingSvtScripts.clear();
    this.svtScriptFailedAt.clear();
  }
}
