import { registerCommand } from '../core/registry.ts'

export interface ParsedCueSeContinueArgs {
  cueSheet: string
  cueName: string
  fadeSec: number
  volume: number
  instanceId?: string
}

export interface ParsedCueSeContinueStopArgs {
  cueName: string
  fadeOutSec: number
  instanceId?: string
}

export interface ParsedCueSeContinueVolumeArgs {
  cueName: string
  durationSec: number
  volume: number
  instanceId?: string
}

function parseNonNegativeNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const normalized = raw.trim().replace(',', '.')
  if (!normalized) return null
  const val = Number(normalized)
  return Number.isFinite(val) && val >= 0 ? val : null
}

/**
 * Formats the unique `AudioEngine` track key for a `[cueSeContinue]` instance.
 */
export function makeCueSeContinueTrackKey(
  cueName: string,
  instanceId?: string,
): string {
  return instanceId ? `${cueName}#${instanceId}` : cueName
}

/**
 * Parses `[cueSeContinue ...]` arguments across all 3 JP-corpus arities:
 * - 3-arg `[cueSeContinue <cueSheet> <cueName> <instanceId>]` (`fadeSec = 0`, `volume = 1.0`)
 * - 4-arg `[cueSeContinue <cueSheet> <cueName> <volume> <instanceId>]` (`fadeSec = 0`)
 * - 5-arg `[cueSeContinue <cueSheet> <cueName> <fadeSec> <volume> <instanceId>]`
 */
export function parseCueSeContinueArgs(
  args: string[],
): ParsedCueSeContinueArgs | null {
  if (args.length < 2) return null
  const cueSheet = args[0]?.trim()
  const cueName = args[1]?.trim()
  if (!cueSheet || !cueName) return null

  if (args.length === 2) {
    return { cueSheet, cueName, fadeSec: 0, volume: 1.0 }
  }
  if (args.length === 3) {
    return {
      cueSheet,
      cueName,
      fadeSec: 0,
      volume: 1.0,
      instanceId: args[2].trim(),
    }
  }
  if (args.length === 4) {
    const volume = parseNonNegativeNumber(args[2])
    if (volume === null) return null
    return {
      cueSheet,
      cueName,
      fadeSec: 0,
      volume,
      instanceId: args[3].trim(),
    }
  }
  const fadeSec = parseNonNegativeNumber(args[2])
  const volume = parseNonNegativeNumber(args[3])
  if (fadeSec === null || volume === null) return null
  return {
    cueSheet,
    cueName,
    fadeSec,
    volume,
    instanceId: args[4]?.trim(),
  }
}

/**
 * Parses `[cueSeContinueStop ...]` arguments across all 3 JP-corpus arities:
 * - 2-arg `[cueSeContinueStop <cueName> <fadeOutSec>]`
 * - 3-arg `[cueSeContinueStop <cueName> <fadeOutSec> <instanceId>]`
 * - 4-arg `[cueSeContinueStop <cueSheet> <cueName> <fadeOutSec> <instanceId>]`
 *   (e.g. `JP/9415901321:L610` `[cueSeContinueStop SE_26 26_ade1429 1.0 1]`).
 */
export function parseCueSeContinueStopArgs(
  args: string[],
): ParsedCueSeContinueStopArgs | null {
  if (args.length < 1) return null
  const first = args[0]?.trim()
  if (!first) return null

  if (args.length === 1) {
    return { cueName: first, fadeOutSec: 0 }
  }

  if (args.length >= 4 && parseNonNegativeNumber(args[1]) === null) {
    const cueName = args[1]?.trim()
    const fadeOutSec = parseNonNegativeNumber(args[2])
    if (!cueName || fadeOutSec === null) return null
    const instanceId = args[3]?.trim() || undefined
    return { cueName, fadeOutSec, instanceId }
  }

  const fadeOutSec = parseNonNegativeNumber(args[1])
  if (fadeOutSec === null) return null
  const instanceId = args[2]?.trim() || undefined
  return { cueName: first, fadeOutSec, instanceId }
}

/**
 * Parses `[cueSeContinueVolume <cueName> <durationSec> <volume> [instanceId]]` arguments.
 */
export function parseCueSeContinueVolumeArgs(
  args: string[],
): ParsedCueSeContinueVolumeArgs | null {
  if (args.length < 3) return null
  const cueName = args[0]?.trim()
  const durationSec = parseNonNegativeNumber(args[1])
  const volume = parseNonNegativeNumber(args[2])
  if (!cueName || durationSec === null || volume === null) return null
  const instanceId = args[3]?.trim() || undefined
  return { cueName, durationSec, volume, instanceId }
}

function collectMatchingTrackKeys(
  activeSeIds: readonly string[],
  cueName: string,
  instanceId?: string,
): string[] {
  if (instanceId) {
    return [makeCueSeContinueTrackKey(cueName, instanceId)]
  }
  const prefix = `${cueName}#`
  const matched = activeSeIds.filter(
    (id) => id === cueName || id.startsWith(prefix),
  )
  return matched.length > 0 ? matched : [cueName]
}

/**
 * Command: `[cueSeContinue]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 88 / 8,897 JP scripts (1.0%), 442 total occurrences
 *   (423 standalone + 19 inline) across 4 eras (`04*`: 3, `05*`: 7, `91*`: 1, `94*`: 77).
 * - **Case**: Strictly camelCase `cueSeContinue` across all 442 hits.
 * - **Arities**:
 *   - 5-arg `[cueSeContinue <cueSheet> <cueName> <fadeSec> <volume> <instanceId>]`: 312 hits
 *     (e.g. `JP/0400070910:L859` `[cueSeContinue SE_21 21_ade665 0 0.4 1]`).
 *   - 3-arg `[cueSeContinue <cueSheet> <cueName> <instanceId>]`: 107 hits
 *     (e.g. `JP/0400074210:L760` `[cueSeContinue Servants_9943960 m23605 1]`).
 *   - 4-arg `[cueSeContinue <cueSheet> <cueName> <volume> <instanceId>]`: 23 hits
 *     (e.g. `JP/9415280220:L494` `[cueSeContinue SE_23 23_ad1314 0.5 2]`).
 *
 * ## Semantics
 * Plays an independently keyed instance (`<cueName>#<instanceId>`) of a CRI Atom
 * cue-sheet SE asset (`Audio/<cueSheet>/<cueName>.mp3`) so multiple overlapping
 * instances can play concurrently and be controlled independently via
 * `[cueSeContinueVolume]` and `[cueSeContinueStop]`.
 */
export const cueSeContinueCommand = registerCommand({
  name: 'cueSeContinue',
  description:
    'Plays an independently keyed overlapping CRI Atom cue-sheet SE instance on the Web Audio SE bus.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCueSeContinueArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSeContinue',
        raw,
        'Expected [cueSeContinue <cueSheet> <cueName> <instanceId> | ... <volume> <instanceId> | ... <fadeSec> <volume> <instanceId>]',
      )
      return
    }

    const shouldLoop = ctx.hasLaterSeStop?.(parsed.cueName, line) ?? false
    if (ctx.instant && !shouldLoop) {
      return
    }

    const trackKey = makeCueSeContinueTrackKey(
      parsed.cueName,
      parsed.instanceId,
    )
    const url = ctx.loader.getCueSeUrl
      ? ctx.loader.getCueSeUrl(ctx.region, parsed.cueSheet, parsed.cueName)
      : `https://static.atlasacademy.io/${ctx.region}/Audio/${encodeURIComponent(parsed.cueSheet)}/${encodeURIComponent(parsed.cueName)}.mp3`

    const handle = await ctx.audio.playSe(trackKey, url, {
      fadeSec: parsed.fadeSec,
      volume: parsed.volume,
      ...(shouldLoop ? { loop: true } : {}),
      instant: ctx.instant,
    })
    ctx.registerWait('se', handle, trackKey)
  },
})

/**
 * Command: `[cueSeContinueStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 31 / 8,897 JP scripts, 89 total occurrences (100% standalone, 100% exact case)
 *   across 3 eras (`04*`: 2, `05*`: 4, `94*`: 25).
 * - **Arities**:
 *   - 3-arg `[cueSeContinueStop <cueName> <fadeOutSec> <instanceId>]`: 70 hits
 *     (e.g. `JP/0400070910:L866` `[cueSeContinueStop 21_ade665 1.4 1]`).
 *   - 2-arg `[cueSeContinueStop <cueName> <fadeOutSec>]`: 17 hits
 *     (e.g. `JP/9415561510:L1350`, stops all instances of `<cueName>`).
 *   - 4-arg `[cueSeContinueStop <cueSheet> <cueName> <fadeOutSec> <instanceId>]`: 2 hits
 *     (`JP/9415901321:L610-L611`).
 */
export const cueSeContinueStopCommand = registerCommand({
  name: 'cueSeContinueStop',
  description:
    'Stops or fades out one (or all) active [cueSeContinue] instances for <cueName>.',
  execute(ctx, args, raw, line) {
    const parsed = parseCueSeContinueStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSeContinueStop',
        raw,
        'Expected [cueSeContinueStop <cueName> <fadeOutSec> [instanceId]]',
      )
      return
    }

    const effectiveFade = ctx.instant ? 0 : parsed.fadeOutSec
    const keys = collectMatchingTrackKeys(
      ctx.audio.getTelemetry().activeSeIds,
      parsed.cueName,
      parsed.instanceId,
    )
    for (const key of keys) {
      ctx.audio.stopSe(key, effectiveFade)
    }
  },
})

/**
 * Command: `[cueSeContinueVolume]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5 / 8,897 JP scripts, 29 total occurrences (100% standalone, 100% exact case,
 *   100% 4-arg) across `05*` (1) and `94*` (4).
 * - **Syntax**: `[cueSeContinueVolume <cueName> <durationSec> <volume> <instanceId>]`
 *   (e.g. `JP/0500010810:L515` `[cueSeContinueVolume 26_ad1550 1.0 0.7 10]`).
 */
export const cueSeContinueVolumeCommand = registerCommand({
  name: 'cueSeContinueVolume',
  description:
    'Smoothly ramps linear gain for one (or all) active [cueSeContinue] instances of <cueName>.',
  execute(ctx, args, raw, line) {
    const parsed = parseCueSeContinueVolumeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSeContinueVolume',
        raw,
        'Expected [cueSeContinueVolume <cueName> <durationSec> <volume> [instanceId]]',
      )
      return
    }

    const keys = collectMatchingTrackKeys(
      ctx.audio.getTelemetry().activeSeIds,
      parsed.cueName,
      parsed.instanceId,
    )
    for (const key of keys) {
      ctx.audio.setSeTrackVolume?.(
        key,
        parsed.volume,
        parsed.durationSec,
        ctx.instant,
      )
    }
  },
})
