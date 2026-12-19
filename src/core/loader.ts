import { Texture } from 'pixi.js'
import { fetchScriptMeta } from '../services/atlasApi.ts'
import {
  AssetStorageCatalog,
  type RawAssetStorageEntry,
} from './assetStorage.ts'
import {
  ATLAS_API_BASE,
  ATLAS_STATIC_BASE,
  DEFAULT_FACE_SIZE,
} from './constants.ts'
import type {
  AssetLoaderController,
  Region,
  SvtScriptMeta,
} from './types.ts'

/**
 * Resolves the Atlas Academy CDN URL for an inline `[image <name>]` dialogue glyph
 * (verified HTTP 200 `image/png` on `berserker_language_1`, `npc_language_5`, `talk_language_2`).
 */
export function getMarkImageUrl(region: Region, imageName: string): string {
  return `${ATLAS_STATIC_BASE}/${region}/Marks/${encodeURIComponent(imageName.trim())}.png`
}

/**
 * Resolves the Atlas Academy CDN URL for a full-stage `[pictureFrame <name>]`
 * or `[imageSet]` image overlay (verified HTTP 200 `image/png` on
 * `cut063_cinema`, `cut049_frame01`, `cut170_gameframe_bright`, `cut297_frame17`, `cut131_frame`).
 */
export function getImageUrl(region: Region, imageName: string): string {
  const encoded = encodeURIComponent(imageName.trim())
  return `${ATLAS_STATIC_BASE}/${region}/Image/${encoded}/${encoded}.png`
}

/**
 * Resolves the Atlas Academy CDN URL for a Craft Essence portrait registered via
 * `[equipSet <slot> <equipId> ...]` (verified HTTP 200 `image/png` on `9402180`,
 * `9400780`, `9807080`).
 */
export function getEquipGraphUrl(region: Region, equipId: string): string {
  const encoded = encodeURIComponent(equipId.trim())
  return `${ATLAS_STATIC_BASE}/${region}/CharaGraph/${encoded}/${encoded}a.png`
}
const ASSET_CACHE_NAME = 'fgo-script-player-assets-v1'
// LRU texture cache upper bound to cap GPU/Blob memory usage across long chapters.
const MAX_CACHE_ENTRIES = 256
// 60s negative-cache cooldown to prevent repeated Atlas Academy API 404 storms.
const NEGATIVE_META_TTL_MS = 60_000

interface SharedInflight<T> {
  promise: Promise<T>
  controller: AbortController
  waiters: number
}

/**
 * Deduplicates concurrent requests for the same key while preserving true HTTP
 * cancellation: the shared `AbortController` is aborted only when *all* active
 * callers have aborted (so aborting one caller never disrupts another).
 */
function joinInflight<T>(
  map: Map<string, SharedInflight<T>>,
  key: string,
  factory: (sharedSignal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }

  let entry = map.get(key)
  if (!entry) {
    const controller = new AbortController()
    const created: SharedInflight<T> = {
      promise: Promise.resolve() as Promise<T>,
      controller,
      waiters: 0,
    }
    created.promise = factory(controller.signal).finally(() => {
      if (map.get(key) === created) {
        map.delete(key)
      }
    })
    map.set(key, created)
    entry = created
  }

  entry.waiters += 1
  if (!signal) {
    return entry.promise.finally(() => {
      entry.waiters = Math.max(0, entry.waiters - 1)
    })
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false
    const releaseWaiter = () => {
      entry.waiters = Math.max(0, entry.waiters - 1)
      if (entry.waiters === 0 && !settled) {
        entry.controller.abort()
        if (map.get(key) === entry) {
          map.delete(key)
        }
      }
    }
    const onAbort = () => {
      if (settled) return
      releaseWaiter()
      settled = true
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    entry.promise.then(
      (value) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        entry.waiters = Math.max(0, entry.waiters - 1)
        resolve(value)
      },
      (err) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        entry.waiters = Math.max(0, entry.waiters - 1)
        reject(err)
      },
    )
  })
}

/**
 * Asset & script loader:
 * - Static binary assets (images) use Cache API + Blob URL + LRU eviction.
 * - Scripts / JSON API responses are NOT persisted to Cache API (in-memory only).
 * - Strict readiness: never skips an active asset via aggressive timeouts.
 */
export class AssetLoader implements AssetLoaderController {
  private readonly textureCache = new Map<string, Texture>()
  private readonly inflightTextures = new Map<string, SharedInflight<Texture>>()
  private readonly blobUrlMap = new Map<string, string>()
  private readonly scriptMemoryCache = new Map<string, string>()
  private readonly svtScriptCache = new Map<string, SvtScriptMeta | null>()
  private readonly inflightSvtScripts = new Map<
    string,
    SharedInflight<SvtScriptMeta | null>
  >()
  private readonly svtScriptNegativeUntil = new Map<string, number>()
  private readonly lruKeys: string[] = []
  private readonly assetCatalog = new AssetStorageCatalog()

  async ensureAssetStorage(region: Region, signal?: AbortSignal): Promise<void> {
    await this.assetCatalog.ensureLoaded(region, signal)
  }

  /** Seeds the region's `asset_storage.json` index directly (useful in tests). */
  seedAssetStorage(region: Region, entries: readonly RawAssetStorageEntry[]): void {
    this.assetCatalog.setEntries(region, entries)
  }

  getBackgroundUrl(region: Region, bgId: string): string {
    const index = this.assetCatalog.getIndex(region)
    if (index) {
      const exact = index.backs.get(bgId.trim().toLowerCase())
      if (exact) {
        return `${ATLAS_STATIC_BASE}/${region}/Back/${encodeURIComponent(exact)}.png`
      }
    }
    return `${ATLAS_STATIC_BASE}/${region}/Back/back${bgId}.png`
  }

  getBgmUrl(region: Region, bgmName: string): string {
    return (
      this.assetCatalog.resolveBgmUrl(region, bgmName) ??
      `${ATLAS_STATIC_BASE}/${region}/Audio/Bgm/${bgmName}/${bgmName}.mp3`
    )
  }

  /**
   * Resolves the Atlas Academy MP3 URL for a CRI Atom `[cueSe <cueSheet> <cueName>]`
   * sound effect (verified HTTP 200 across `SE_21`..`SE_26`, `Battle`, `Servants_*`,
   * and `NoblePhantasm_*`).
   */
  getCueSeUrl(region: Region, cueSheet: string, cueName: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/Audio/${encodeURIComponent(cueSheet.trim())}/${encodeURIComponent(cueName.trim())}.mp3`
  }

  /**
   * Resolves the primary Atlas Academy voice MP3 URL for a `[voice <voiceId>]` cue:
   * - `NP_<svtId>_<idx>` -> `Audio/NoblePhantasm_<svtId>/<voiceId>.mp3`
   * - `<svtId>_<form>_B<...>` (battle cues) -> `Audio/Servants_<svtId>/<form>_B<...>.mp3`
   * - `<svtId>_<form>_M|X|S<...>` (story/MyRoom/event/summon cues) -> `Audio/ChrVoice_<svtId>/<form>_<cue>.mp3`
   */
  getVoiceUrl(region: Region, voiceId: string): string {
    const resolved = this.assetCatalog.resolveVoiceUrls(region, voiceId)
    if (resolved) return resolved.primary

    const trimmed = voiceId.trim()
    const npMatch = /^NP_(\d+)_(.+)$/i.exec(trimmed)
    if (npMatch) {
      return `${ATLAS_STATIC_BASE}/${region}/Audio/NoblePhantasm_${npMatch[1]}/${trimmed}.mp3`
    }
    const splitIdx = trimmed.indexOf('_')
    if (splitIdx > 0 && splitIdx < trimmed.length - 1) {
      const prefix = trimmed.slice(0, splitIdx)
      const file = trimmed.slice(splitIdx + 1)
      const isBattleCue = /^\d+_B/i.test(file)
      const bank = isBattleCue ? 'Servants' : 'ChrVoice'
      return `${ATLAS_STATIC_BASE}/${region}/Audio/${bank}_${prefix}/${file}.mp3`
    }
    return `${ATLAS_STATIC_BASE}/${region}/Audio/ChrVoice/${trimmed}.mp3`
  }

  /**
   * Alternate voice bank URL (`Servants_` <-> `ChrVoice_` / `ValVoice_`) used if
   * the primary bank returns 404. When `asset_storage.json` is loaded, skips banks
   * absent from that region's manifest.
   */
  getVoiceFallbackUrl(region: Region, voiceId: string): string | null {
    if (this.assetCatalog.hasIndex(region)) {
      return this.assetCatalog.resolveVoiceUrls(region, voiceId)?.fallback ?? null
    }

    const trimmed = voiceId.trim()
    if (/^NP_\d+_/i.test(trimmed)) return null
    const splitIdx = trimmed.indexOf('_')
    if (splitIdx <= 0 || splitIdx >= trimmed.length - 1) return null
    const prefix = trimmed.slice(0, splitIdx)
    const file = trimmed.slice(splitIdx + 1)
    const isBattleCue = /^\d+_B/i.test(file)
    const altBank = isBattleCue ? 'ChrVoice' : 'Servants'
    return `${ATLAS_STATIC_BASE}/${region}/Audio/${altBank}_${prefix}/${file}.mp3`
  }

  getMarkImageUrl(region: Region, imageName: string): string {
    return getMarkImageUrl(region, imageName)
  }

  getImageUrl(region: Region, imageName: string): string {
    return this.assetCatalog.resolveImageUrl(region, imageName) ?? getImageUrl(region, imageName)
  }

  resolveFullScreenImageName(region: Region, imageName: string): string | null {
    return this.assetCatalog.resolveFullScreenImageName(region, imageName)
  }

  getEquipGraphUrl(region: Region, equipId: string): string {
    return getEquipGraphUrl(region, equipId)
  }

  /**
   * Resolves the Atlas Academy MP4 CDN URL for `[movie <name>]` / `[criMovie <name>]`
   * (verified HTTP 200 `video/mp4` on `talk_mov001`, `talk_mov010`, `talk_mov043`).
   */
  getMovieUrl(region: Region, movieName: string): string {
    const resolved = this.assetCatalog.resolveMovieUrl(region, movieName)
    if (resolved?.url) return resolved.url
    return `${ATLAS_STATIC_BASE}/${region}/Movie/${encodeURIComponent(movieName.trim())}.mp4`
  }

  hasMovie(region: Region, movieName: string): boolean | null {
    const resolved = this.assetCatalog.resolveMovieUrl(region, movieName)
    return resolved ? resolved.exists : null
  }

  /**
   * Fallback `Back/` CDN URL for `[imageSet]` assets referencing stage backgrounds
   * (e.g. `back10000` or numeric `38000` -> `Back/back38000.png`).
   */
  getImageFallbackUrl(region: Region, imageName: string): string | null {
    const trimmed = imageName.trim()
    if (!trimmed) return null
    if (/^back/i.test(trimmed)) {
      return `${ATLAS_STATIC_BASE}/${region}/Back/${encodeURIComponent(trimmed)}.png`
    }
    if (/^\d+$/.test(trimmed)) {
      return `${ATLAS_STATIC_BASE}/${region}/Back/back${encodeURIComponent(trimmed)}.png`
    }
    return null
  }

  getCharaFigureUrl(region: Region, charaGraphId: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/CharaFigure/${charaGraphId}/${charaGraphId}.png`
  }

  getCharaFigureMergedUrl(region: Region, charaGraphId: string): string {
    return `${ATLAS_STATIC_BASE}/${region}/CharaFigure/${charaGraphId}/${charaGraphId}_merged.png`
  }

  async loadSvtScript(
    region: Region,
    charaGraphId: string,
    signal?: AbortSignal,
  ): Promise<SvtScriptMeta | null> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const key = `${region}:${charaGraphId}`
    if (this.svtScriptCache.has(key)) {
      return this.svtScriptCache.get(key) ?? null
    }
    const negUntil = this.svtScriptNegativeUntil.get(key)
    if (negUntil !== undefined && Date.now() < negUntil) {
      return null
    }

    return joinInflight(
      this.inflightSvtScripts,
      key,
      async (sharedSignal) => {
        try {
          const url = `${ATLAS_API_BASE}/raw/${region}/svtScript?charaId=${encodeURIComponent(charaGraphId)}`
          const res = await fetch(url, { mode: 'cors', signal: sharedSignal })
          if (!res.ok) {
            this.svtScriptNegativeUntil.set(key, Date.now() + NEGATIVE_META_TTL_MS)
            return null
          }
          const list = (await res.json()) as Array<{
            id?: number
            form?: number
            faceX?: number
            faceY?: number
            offsetX?: number
            offsetY?: number
            scale?: number
            extendData?: {
              faceSize?: number
              faceSizeRect?: number[]
            }
          }>
          if (!Array.isArray(list) || list.length === 0) {
            this.svtScriptCache.set(key, null)
            return null
          }
          const entry = list.find((item) => item.form === 0) ?? list[0]
          const defaultFaceSize =
            typeof entry.extendData?.faceSize === 'number' &&
            entry.extendData.faceSize > 0
              ? entry.extendData.faceSize
              : DEFAULT_FACE_SIZE
          const rect = entry.extendData?.faceSizeRect
          const faceWidth =
            Array.isArray(rect) && typeof rect[0] === 'number' && rect[0] > 0
              ? rect[0]
              : defaultFaceSize
          const faceHeight =
            Array.isArray(rect) && typeof rect[1] === 'number' && rect[1] > 0
              ? rect[1]
              : defaultFaceSize
          const meta: SvtScriptMeta = {
            id: Number(entry.id ?? charaGraphId) || 0,
            form: entry.form ?? 0,
            faceX:
              typeof entry.faceX === 'number' && Number.isFinite(entry.faceX)
                ? entry.faceX
                : undefined,
            faceY:
              typeof entry.faceY === 'number' && Number.isFinite(entry.faceY)
                ? entry.faceY
                : undefined,
            faceSize: faceWidth,
            faceWidth,
            faceHeight,
            offsetX: typeof entry.offsetX === 'number' ? entry.offsetX : 0,
            offsetY: typeof entry.offsetY === 'number' ? entry.offsetY : 0,
            scale:
              typeof entry.scale === 'number' && entry.scale > 0 ? entry.scale : 1,
          }
          this.svtScriptCache.set(key, meta)
          return meta
        } catch (err) {
          if (sharedSignal.aborted) throw err
          this.svtScriptNegativeUntil.set(key, Date.now() + NEGATIVE_META_TTL_MS)
          return null
        }
      },
      signal,
    )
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
    scriptUrl?: string,
  ): Promise<string> {
    const cacheKey = `${region}:${scriptId}`
    const cached = this.scriptMemoryCache.get(cacheKey)
    if (cached !== undefined) {
      return cached
    }

    let url = scriptUrl?.trim() || ''
    if (!url) {
      const meta = await fetchScriptMeta(region, scriptId, signal)
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      if (!meta?.script) {
        throw new Error(`Failed to resolve script URL for ${region}/${scriptId}`)
      }
      url = meta.script
    }

    const res = await fetch(url, { signal })
    if (!res.ok) {
      throw new Error(`Failed to load script ${region}/${scriptId}: HTTP ${res.status}`)
    }
    const text = await res.text()
    this.scriptMemoryCache.set(cacheKey, text)
    return text
  }

  async loadTexture(url: string, signal?: AbortSignal): Promise<Texture> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const existing = this.textureCache.get(url)
    if (existing) {
      this.touchLru(url)
      return existing
    }

    return joinInflight(
      this.inflightTextures,
      url,
      async (sharedSignal) => {
        const blob = await this.fetchBinaryCached(url, sharedSignal)
        if (sharedSignal.aborted) {
          throw new DOMException('Aborted', 'AbortError')
        }
        const bitmap = await createImageBitmap(blob)
        const texture = Texture.from(bitmap)
        this.textureCache.set(url, texture)
        this.touchLru(url)
        this.evictIfNeeded()
        return texture
      },
      signal,
    )
  }

  async clearCache(): Promise<void> {
    for (const entry of this.inflightTextures.values()) {
      entry.controller.abort()
    }
    for (const entry of this.inflightSvtScripts.values()) {
      entry.controller.abort()
    }
    this.inflightTextures.clear()
    this.inflightSvtScripts.clear()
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
