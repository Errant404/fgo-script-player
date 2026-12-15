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
    const source = new ImageSource({ resource: img });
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
      // Clean derived sub-frame textures referencing this URL
      for (const [fKey, fTex] of this.frameCache.entries()) {
        if (fKey.startsWith(`${oldestUrl}|`)) {
          fTex.destroy(false);
          this.frameCache.delete(fKey);
        }
      }
      oldTex?.destroy(true);
    }
  }

  /**
   * Returns a cached cropped sub-texture (body or face frame) sharing the parent ImageSource.
   */
  getSubTexture(url: string, parentTex: Texture, x: number, y: number, w: number, h: number): Texture {
    const maxW = Math.max(1, Math.min(w, parentTex.source.width - x));
    const maxH = Math.max(1, Math.min(h, parentTex.source.height - y));
    const clampedX = Math.max(0, Math.min(x, Math.max(0, parentTex.source.width - 1)));
    const clampedY = Math.max(0, Math.min(y, Math.max(0, parentTex.source.height - 1)));
    const key = `${url}|${clampedX},${clampedY},${maxW},${maxH}`;
    let sub = this.frameCache.get(key);
    if (!sub || sub.source !== parentTex.source) {
      sub?.destroy(false);
      sub = new Texture({
        source: parentTex.source,
        frame: new Rectangle(clampedX, clampedY, maxW, maxH),
      });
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
    if (!this.loadingBaseDims.has(key)) {
      this.loadingBaseDims.add(key);
      const baseUrl = getCharaFigureBaseUrl(region, charaGraphId);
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
    for (const fTex of this.frameCache.values()) {
      fTex.destroy(false);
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
