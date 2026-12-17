import { Texture } from 'pixi.js'
import type { AssetLoaderController, Region } from './types.ts'

const ATLAS_STATIC_BASE = 'https://static.atlasacademy.io'
const ASSET_CACHE_NAME = 'fgo-script-player-assets-v1'
const MAX_CACHE_ENTRIES = 256

/**
 * Asset & script loader:
 * - Static binary assets (images) use Cache API + Blob URL + LRU eviction.
 * - Scripts / JSON API responses are NOT persisted to Cache API (in-memory only).
 * - Strict readiness: never skips an active asset via aggressive timeouts.
 */
export class AssetLoader implements AssetLoaderController {
  private readonly textureCache = new Map<string, Texture>()
  private readonly blobUrlMap = new Map<string, string>()
  private readonly scriptMemoryCache = new Map<string, string>()
  private readonly lruKeys: string[] = []

  getScriptUrl(region: Region, scriptId: string): string {
    let scriptPath: string
    if (scriptId === 'WarEpilogue108') {
      scriptPath = '01/WarEpilogue108'
    } else if (scriptId.startsWith('94')) {
      scriptPath = `94/${scriptId.slice(0, 4)}/${scriptId}`
    } else if (scriptId.startsWith('0') || scriptId.startsWith('9')) {
      scriptPath = `${scriptId.slice(0, 2)}/${scriptId}`
    } else {
      scriptPath = `Common/${scriptId}`
    }
    return `${ATLAS_STATIC_BASE}/${region}/Script/${scriptPath}.txt`
  }

  getBackgroundUrl(region: Region, bgId: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/Back/back${bgId}.png`
  }

  getBgmUrl(region: Region, bgmName: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/Audio/Bgm/${bgmName}/${bgmName}.mp3`
  }

  getCharaFigureUrl(region: Region, charaGraphId: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/CharaFigure/${charaGraphId}/${charaGraphId}.png`
  }

  getSeUrl(region: Region, seId: string): string {
    const yearMatch = /^(\d{2})_/.exec(seId)
    if (yearMatch) {
      return `${ATLAS_STATIC_BASE}/${region}/Audio/SE_${yearMatch[1]}/${seId}.mp3`
    }
    if (/^ba[cs]?\d/i.test(seId)) {
      return `${ATLAS_STATIC_BASE}/${region}/Audio/Battle/${seId}.mp3`
    }
    if (/^(?:ar|co|su|wo)\d/i.test(seId)) {
      return `${ATLAS_STATIC_BASE}/${region}/Audio/ResidentSE/${seId}.mp3`
    }
    return `${ATLAS_STATIC_BASE}/${region}/Audio/SE/${seId}.mp3`
  }

  async loadScript(
    region: Region,
    scriptId: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cacheKey = `${region}:${scriptId}`
    const cached = this.scriptMemoryCache.get(cacheKey)
    if (cached !== undefined) {
      return cached
    }

    const url = this.getScriptUrl(region, scriptId)
    const res = await fetch(url, { signal })
    if (!res.ok) {
      throw new Error(`Failed to load script ${region}/${scriptId}: HTTP ${res.status}`)
    }
    const text = await res.text()
    this.scriptMemoryCache.set(cacheKey, text)
    return text
  }

  async loadTexture(url: string, signal?: AbortSignal): Promise<Texture> {
    const existing = this.textureCache.get(url)
    if (existing) {
      this.touchLru(url)
      return existing
    }

    const blob = await this.fetchBinaryCached(url, signal)
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const bitmap = await createImageBitmap(blob)
    const texture = Texture.from(bitmap)
    this.textureCache.set(url, texture)
    this.touchLru(url)
    this.evictIfNeeded()
    return texture
  }

  async clearCache(): Promise<void> {
    for (const blobUrl of this.blobUrlMap.values()) {
      URL.revokeObjectURL(blobUrl)
    }
    this.blobUrlMap.clear()
    this.scriptMemoryCache.clear()
    this.lruKeys.length = 0
    // Keep currently rendered Textures alive until replaced so the active stage
    // never flashes black when clearing cache.
    this.textureCache.clear()

    if (typeof caches !== 'undefined') {
      await caches.delete(ASSET_CACHE_NAME)
    }
  }

  getCachedCount(): number {
    return this.textureCache.size + this.scriptMemoryCache.size
  }

  private async fetchBinaryCached(url: string, signal?: AbortSignal): Promise<Blob> {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ASSET_CACHE_NAME)
        const matched = await cache.match(url)
        if (matched) {
          return await matched.blob()
        }
        const response = await fetch(url, { mode: 'cors', signal })
        if (!response.ok) {
          throw new Error(`Failed to fetch asset ${url}: HTTP ${response.status}`)
        }
        await cache.put(url, response.clone())
        return await response.blob()
      } catch (err) {
        if (signal?.aborted) throw err
      }
    }

    const response = await fetch(url, { mode: 'cors', signal })
    if (!response.ok) {
      throw new Error(`Failed to fetch asset ${url}: HTTP ${response.status}`)
    }
    return await response.blob()
  }

  private touchLru(key: string): void {
    const idx = this.lruKeys.indexOf(key)
    if (idx !== -1) {
      this.lruKeys.splice(idx, 1)
    }
    this.lruKeys.push(key)
  }

  private evictIfNeeded(): void {
    while (this.lruKeys.length > MAX_CACHE_ENTRIES) {
      const oldest = this.lruKeys.shift()
      if (!oldest) break
      const tex = this.textureCache.get(oldest)
      if (tex) {
        tex.destroy(true)
        this.textureCache.delete(oldest)
      }
      const blobUrl = this.blobUrlMap.get(oldest)
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
        this.blobUrlMap.delete(oldest)
      }
    }
  }
}
