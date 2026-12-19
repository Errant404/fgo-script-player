import { ATLAS_API_BASE, ATLAS_STATIC_BASE } from './constants.ts'
import type { Region } from './types.ts'

export interface RawAssetStorageEntry {
  path: string
  folder: string
  fileName: string
}

/**
 * Fallback set of Image/* names that ship dedicated 21:9 `*_fs` assets on Atlas Academy CDN
 * (verified across both `JP/asset_storage.json` and `NA/asset_storage.json`), used before
 * the live manifest finishes warming up.
 */
const BUILTIN_FS_IMAGE_BASES = new Set([
  'back10000',
  'back10001',
  'cut063_cinema',
  'cut258_scope',
])

const ASSET_STORAGE_CACHE_NAME = 'fgo-asset-storage-v1'

export interface RegionAssetIndex {
  readonly region: Region
  readonly count: number
  /** lowercase `Image/<name>` base name -> exact fileName (e.g. `cut063_cinema` -> `cut063_cinema`) */
  readonly images: Map<string, string>
  /** lowercase base name (without `_fs`) -> exact `_fs` fileName */
  readonly fullScreenImages: Map<string, string>
  /** lowercase `back<id>` and `<id>` -> exact fileName (`back10000`) */
  readonly backs: Map<string, string>
  /** lowercase charaFigure IDs present in `CharaFigure/` */
  readonly charaFigures: Set<string>
  /** lowercase equip IDs present in `CharaGraph/` */
  readonly charaGraphs: Set<string>
  /** lowercase bgm name (without `.cpk.bytes`) -> exact track name */
  readonly bgms: Map<string, string>
  /** lowercase movie name (without `.usm`) -> exact movie name */
  readonly movies: Map<string, string>
  /** lowercase audio bank/sheet name (without `.cpk.bytes`) -> exact bank name */
  readonly audioBanks: Map<string, string>
  /** lowercase `Effect/Talk/<name>` -> exact effect name */
  readonly talkEffects: Map<string, string>
  /** lowercase effect base name (without `_fs`) -> exact `_fs` effect name */
  readonly fullScreenEffects: Map<string, string>
  /** lowercase wipe name -> exact `Wipe/<name>` fileName */
  readonly wipes: Map<string, string>
  /** lowercase insertion animation name -> exact name */
  readonly insertionAnimations: Map<string, string>
}

export function buildRegionAssetIndex(
  region: Region,
  entries: readonly RawAssetStorageEntry[],
): RegionAssetIndex {
  const images = new Map<string, string>()
  const fullScreenImages = new Map<string, string>()
  const backs = new Map<string, string>()
  const charaFigures = new Set<string>()
  const charaGraphs = new Set<string>()
  const bgms = new Map<string, string>()
  const movies = new Map<string, string>()
  const audioBanks = new Map<string, string>()
  const talkEffects = new Map<string, string>()
  const fullScreenEffects = new Map<string, string>()
  const wipes = new Map<string, string>()
  const insertionAnimations = new Map<string, string>()

  for (const entry of entries) {
    const path = entry.path
    const folder = entry.folder
    const fileName = entry.fileName
    if (!path || !fileName) continue

    const lowerFile = fileName.toLowerCase()

    if (folder === 'Image') {
      images.set(lowerFile, fileName)
      if (lowerFile.endsWith('_fs') && lowerFile.length > 3) {
        fullScreenImages.set(lowerFile.slice(0, -3), fileName)
      }
    } else if (folder === 'Back') {
      backs.set(lowerFile, fileName)
      if (lowerFile.startsWith('back') && lowerFile.length > 4) {
        backs.set(lowerFile.slice(4), fileName)
      }
    } else if (folder === 'CharaFigure' || folder.startsWith('CharaFigure/Form/')) {
      charaFigures.add(lowerFile)
    } else if (folder === 'CharaGraph') {
      charaGraphs.add(lowerFile)
    } else if (folder === 'Audio/Bgm') {
      const base = stripSuffix(fileName, '.cpk.bytes')
      bgms.set(base.toLowerCase(), base)
    } else if (folder === 'Audio') {
      const base = stripSuffix(fileName, '.cpk.bytes')
      audioBanks.set(base.toLowerCase(), base)
    } else if (folder === 'Movie') {
      const base = stripSuffix(fileName, '.usm')
      movies.set(base.toLowerCase(), base)
    } else if (folder === 'Effect/Talk' || folder.startsWith('Effect/Talk/')) {
      talkEffects.set(lowerFile, fileName)
      if (lowerFile.endsWith('_fs') && lowerFile.length > 3) {
        fullScreenEffects.set(lowerFile.slice(0, -3), fileName)
      }
    } else if (folder === 'Wipe') {
      wipes.set(lowerFile, fileName)
    } else if (
      folder === 'InsertionAnimations' ||
      folder.startsWith('InsertionAnimations/')
    ) {
      insertionAnimations.set(lowerFile, fileName)
    }
  }

  return {
    region,
    count: entries.length,
    images,
    fullScreenImages,
    backs,
    charaFigures,
    charaGraphs,
    bgms,
    movies,
    audioBanks,
    talkEffects,
    fullScreenEffects,
    wipes,
    insertionAnimations,
  }
}

function stripSuffix(value: string, suffix: string): string {
  return value.toLowerCase().endsWith(suffix.toLowerCase())
    ? value.slice(0, -suffix.length)
    : value
}

/**
 * Lightweight, region-scoped `asset_storage.json` catalog and URL resolver.
 * Falls back cleanly to deterministic convention URLs whenever a region's
 * manifest has not yet loaded (or in offline/unit-test environments).
 */
export class AssetStorageCatalog {
  private readonly indices = new Map<Region, RegionAssetIndex>()
  private readonly inflight = new Map<Region, Promise<RegionAssetIndex | null>>()

  hasIndex(region: Region): boolean {
    return this.indices.has(region)
  }

  getIndex(region: Region): RegionAssetIndex | null {
    return this.indices.get(region) ?? null
  }

  setEntries(region: Region, entries: readonly RawAssetStorageEntry[]): RegionAssetIndex {
    const index = buildRegionAssetIndex(region, entries)
    this.indices.set(region, index)
    return index
  }

  clear(region?: Region): void {
    if (region) {
      this.indices.delete(region)
      this.inflight.delete(region)
    } else {
      this.indices.clear()
      this.inflight.clear()
    }
  }

  /**
   * Loads & indexes `${ATLAS_API_BASE}/export/${region}/asset_storage.json` once
   * per region (deduplicated + Cache API backed when running in a browser).
   */
  async ensureLoaded(
    region: Region,
    signal?: AbortSignal,
  ): Promise<RegionAssetIndex | null> {
    const existing = this.indices.get(region)
    if (existing) return existing

    let pending = this.inflight.get(region)
    if (!pending) {
      pending = this.fetchAndIndex(region)
        .catch(() => null)
        .finally(() => {
          this.inflight.delete(region)
        })
      this.inflight.set(region, pending)
    }

    if (!signal) {
      return pending
    }
    if (signal.aborted) {
      return null
    }
    return Promise.race([
      pending,
      new Promise<null>((resolve) => {
        signal.addEventListener('abort', () => resolve(null), { once: true })
      }),
    ])
  }

  /**
   * Resolves a slot/cut-in image name to its CDN URL using the region manifest:
   * checks `Image/<name>` first, then `Back/back<name>`, then `CharaFigure/<name>`.
   */
  resolveImageUrl(region: Region, imageName: string): string | null {
    const index = this.indices.get(region)
    if (!index) return null
    const trimmed = imageName.trim()
    if (!trimmed) return null
    const lower = trimmed.toLowerCase()

    const exactImage = index.images.get(lower)
    if (exactImage) {
      const enc = encodeURIComponent(exactImage)
      return `${ATLAS_STATIC_BASE}/${region}/Image/${enc}/${enc}.png`
    }

    const exactBack = index.backs.get(lower)
    if (exactBack) {
      return `${ATLAS_STATIC_BASE}/${region}/Back/${encodeURIComponent(exactBack)}.png`
    }

    if (index.charaFigures.has(lower)) {
      const enc = encodeURIComponent(trimmed)
      return `${ATLAS_STATIC_BASE}/${region}/CharaFigure/${enc}/${enc}.png`
    }

    return null
  }

  /**
   * Resolves whether `<imageName>` has a dedicated 21:9 `_fs` variant
   * (`Image/<name>_fs`) in this region, returning the exact variant name if found.
   */
  resolveFullScreenImageName(region: Region, imageName: string): string | null {
    const trimmed = imageName.trim()
    if (!trimmed) return null
    const lower = trimmed.toLowerCase()
    if (lower.endsWith('_fs')) return trimmed

    const index = this.indices.get(region)
    if (index) {
      return index.fullScreenImages.get(lower) ?? null
    }
    return BUILTIN_FS_IMAGE_BASES.has(lower) ? `${trimmed}_fs` : null
  }

  resolveBgmUrl(region: Region, bgmName: string): string | null {
    const index = this.indices.get(region)
    if (!index) return null
    const trimmed = bgmName.trim()
    if (!trimmed) return null
    const exact = index.bgms.get(trimmed.toLowerCase())
    if (!exact) return null
    const enc = encodeURIComponent(exact)
    return `${ATLAS_STATIC_BASE}/${region}/Audio/Bgm/${enc}/${enc}.mp3`
  }

  resolveMovieUrl(
    region: Region,
    movieName: string,
  ): { exists: boolean; url: string | null } | null {
    const index = this.indices.get(region)
    if (!index) return null
    const trimmed = movieName.trim()
    if (!trimmed) return { exists: false, url: null }
    const exact = index.movies.get(trimmed.toLowerCase())
    if (!exact) {
      return { exists: false, url: null }
    }
    return {
      exists: true,
      url: `${ATLAS_STATIC_BASE}/${region}/Movie/${encodeURIComponent(exact)}.mp4`,
    }
  }

  /**
   * Resolves primary & fallback voice URLs using actual voice banks present in
   * `Audio/*.cpk.bytes` (`ChrVoice_`, `Servants_`, `ValVoice_`, `NoblePhantasm_`)
   * so missing banks never trigger blind 404 probes once the manifest is loaded.
   */
  resolveVoiceUrls(
    region: Region,
    voiceId: string,
  ): { primary: string; fallback: string | null } | null {
    const index = this.indices.get(region)
    if (!index) return null
    const trimmed = voiceId.trim()
    if (!trimmed) return null

    const npMatch = /^NP_(\d+)_(.+)$/i.exec(trimmed)
    if (npMatch) {
      const bankKey = `noblephantasm_${npMatch[1]}`
      const exactBank =
        index.audioBanks.get(bankKey) ?? `NoblePhantasm_${npMatch[1]}`
      return {
        primary: `${ATLAS_STATIC_BASE}/${region}/Audio/${exactBank}/${trimmed}.mp3`,
        fallback: null,
      }
    }

    const splitIdx = trimmed.indexOf('_')
    if (splitIdx <= 0 || splitIdx >= trimmed.length - 1) {
      return null
    }
    const prefix = trimmed.slice(0, splitIdx)
    const file = trimmed.slice(splitIdx + 1)
    const isBattleCue = /^\d+_B/i.test(file)

    const preferredOrder = isBattleCue
      ? [`Servants_${prefix}`, `ChrVoice_${prefix}`, `ValVoice_${prefix}`]
      : [`ChrVoice_${prefix}`, `ValVoice_${prefix}`, `Servants_${prefix}`]

    const existingBanks = preferredOrder
      .map((candidate) => index.audioBanks.get(candidate.toLowerCase()))
      .filter((bank): bank is string => bank !== undefined)

    if (existingBanks.length === 0) {
      return null
    }

    return {
      primary: `${ATLAS_STATIC_BASE}/${region}/Audio/${existingBanks[0]}/${file}.mp3`,
      fallback: existingBanks[1]
        ? `${ATLAS_STATIC_BASE}/${region}/Audio/${existingBanks[1]}/${file}.mp3`
        : null,
    }
  }

  private async fetchAndIndex(region: Region): Promise<RegionAssetIndex | null> {
    const url = `${ATLAS_API_BASE}/export/${region}/asset_storage.json`

    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ASSET_STORAGE_CACHE_NAME)
        const cached = await cache.match(url)
        if (cached) {
          const entries = (await cached.json()) as RawAssetStorageEntry[]
          if (Array.isArray(entries)) {
            return this.setEntries(region, entries)
          }
        }
        const res = await fetch(url, { mode: 'cors' })
        if (!res.ok) return null
        await cache.put(url, res.clone())
        const entries = (await res.json()) as RawAssetStorageEntry[]
        if (!Array.isArray(entries)) return null
        return this.setEntries(region, entries)
      } catch {
        // Fall through to plain fetch if Cache API throws (e.g. quota/private mode)
      }
    }

    const res = await fetch(url, { mode: 'cors' })
    if (!res.ok) return null
    const entries = (await res.json()) as RawAssetStorageEntry[]
    if (!Array.isArray(entries)) return null
    return this.setEntries(region, entries)
  }
}
