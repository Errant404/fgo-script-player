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
  private frameCache = new Map<string, Texture>();

  getTexture(url: string | null | undefined): Texture | null {
    if (!url) return null;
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
    const existing = this.textures.get(url);
    if (existing) return Promise.resolve(existing);
    if (this.failed.has(url)) return Promise.resolve(null);
    const inflight = this.loading.get(url);
    if (inflight) return inflight;

    const promise = (async (): Promise<Texture | null> => {
      try {
        const tex = await this.loadUrlIntoTexture(url);
        if (tex) {
          this.putTexture(url, tex);
          return tex;
        }
      } catch {
        // Fallback for fullscreen background `_1344_626.png` -> `.png`
        if (url.includes('_1344_626.png')) {
          const fallbackUrl = url.replace('_1344_626.png', '.png');
          try {
            const fallbackTex = await this.loadUrlIntoTexture(fallbackUrl);
            if (fallbackTex) {
              this.putTexture(url, fallbackTex);
              return fallbackTex;
            }
          } catch {
            // Fall through to mark failed
          }
        }
      }
      this.failed.add(url);
      return null;
    })().finally(() => {
      this.loading.delete(url);
    });

    this.loading.set(url, promise);
    return promise;
  }

  private async loadUrlIntoTexture(url: string): Promise<Texture> {
    const blobUrl = await resourceCache.resolveAssetUrl(url);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to decode image ${url}`));
      el.src = blobUrl;
    });
    const source = new ImageSource({ resource: img, addressMode: 'clamp-to-edge' });
    return new Texture({ source });
  }

  private putTexture(url: string, texture: Texture): void {
    if (this.textures.has(url)) {
      this.textures.delete(url);
    }
    this.textures.set(url, texture);
    while (this.textures.size > MAX_CACHED_TEXTURES) {
      const oldestUrl = this.textures.keys().next().value;
      if (!oldestUrl) break;
      const oldTex = this.textures.get(oldestUrl);
      this.textures.delete(oldestUrl);
      // Clean derived sub-frame textures referencing this URL (destroy source only for isolated canvases)
      for (const [fKey, fTex] of this.frameCache.entries()) {
        if (fKey.startsWith(`${oldestUrl}|`)) {
          fTex.destroy(fTex.source !== oldTex?.source);
          this.frameCache.delete(fKey);
        }
      }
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
    const cached = getCachedSvtScript(region, charaGraphId);
    if (cached) return cached;
    const key = `${region}:${charaGraphId}`;
    if (!this.loadingSvtScripts.has(key)) {
      this.loadingSvtScripts.add(key);
      fetchSvtScripts(region, [charaGraphId]).finally(() => {
        this.loadingSvtScripts.delete(key);
      });
    }
    return undefined;
  }

  getCharaBaseDims(region: Region, charaGraphId: number): ImageDimensions {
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
          this.baseDims.set(key, dims);
        })
        .finally(() => {
          this.loadingBaseDims.delete(key);
        });
    }
    return { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };
  }

  destroy(): void {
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
  }
}
