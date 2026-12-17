import { registerCommand } from '../core/registry.ts'

export interface ParsedSeContinueArgs {
  seId: string
  fadeSec: number
  volume: number
  instanceId?: string
}

export interface ParsedSeContinueStopArgs {
  seId: string
  fadeOutSec: number
  instanceId?: string
}

export interface ParsedSeContinueVolumeArgs {
  seId: string
  durationSec: number
  volume: number
  instanceId?: string
}

function parseNonNegativeNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const val = Number.parseFloat(raw.trim().replace(',', '.'))
  return Number.isFinite(val) && val >= 0 ? val : null
}

/**
 * Formats the unique `AudioEngine` track key for a `[seContinue]` instance.
 */
export function makeSeContinueTrackKey(
  seId: string,
  instanceId?: string,
): string {
  return instanceId ? `${seId}#${instanceId}` : seId
}

/**
 * Parses `[seContinue ...]` arguments across all 3 JP-corpus arities:
 * - 2-arg `[seContinue <seId> <instanceId>]` (`fadeSec = 0`, `volume = 1.0`)
 * - 3-arg `[seContinue <seId> <volume> <instanceId>]` (`fadeSec = 0`)
 * - 4-arg `[seContinue <seId> <fadeSec> <volume> <instanceId>]`
 */
export function parseSeContinueArgs(
  args: string[],
): ParsedSeContinueArgs | null {
  if (args.length < 1) return null
  const seId = args[0]?.trim()
  if (!seId) return null

  if (args.length === 1) {
    return { seId, fadeSec: 0, volume: 1.0 }
  }
  if (args.length === 2) {
    return { seId, fadeSec: 0, volume: 1.0, instanceId: args[1].trim() }
  }
  if (args.length === 3) {
    const volume = parseNonNegativeNumber(args[1])
    if (volume === null) return null
    return { seId, fadeSec: 0, volume, instanceId: args[2].trim() }
  }
  const fadeSec = parseNonNegativeNumber(args[1])
  const volume = parseNonNegativeNumber(args[2])
  if (fadeSec === null || volume === null) return null
  return { seId, fadeSec, volume, instanceId: args[3]?.trim() }
}

/**
 * Parses `[seContinueStop <seId> <fadeOutSec> [instanceId]]` arguments.
 */
export function parseSeContinueStopArgs(
  args: string[],
): ParsedSeContinueStopArgs | null {
  if (args.length < 1) return null
  const seId = args[0]?.trim()
  if (!seId) return null
  if (args.length === 1) {
    return { seId, fadeOutSec: 0 }
  }
  const fadeOutSec = parseNonNegativeNumber(args[1])
  if (fadeOutSec === null) return null
  const instanceId = args[2]?.trim() || undefined
  return { seId, fadeOutSec, instanceId }
}

/**
 * Parses `[seContinueVolume <seId> <durationSec> <volume> [instanceId]]` arguments.
 */
export function parseSeContinueVolumeArgs(
  args: string[],
): ParsedSeContinueVolumeArgs | null {
  if (args.length < 3) return null
  const seId = args[0]?.trim()
  const durationSec = parseNonNegativeNumber(args[1])
  const volume = parseNonNegativeNumber(args[2])
  if (!seId || durationSec === null || volume === null) return null
  const instanceId = args[3]?.trim() || undefined
  return { seId, durationSec, volume, instanceId }
}

function collectMatchingTrackKeys(
  activeSeIds: readonly string[],
  seId: string,
  instanceId?: string,
): string[] {
  if (instanceId) {
    return [makeSeContinueTrackKey(seId, instanceId)]
  }
  const prefix = `${seId}#`
  const matched = activeSeIds.filter((id) => id === seId || id.startsWith(prefix))
  return matched.length > 0 ? matched : [seId]
}

/**
 * Command: `[seContinue]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 100 / 8,897 JP scripts (1.1%), 576 total occurrences
 *   (574 standalone + 2 inline) across 3 modern eras (`04*`: 8, `05*`: 7, `94*`: 85).
 * - **Case**: Strictly camelCase `seContinue` across all 576 hits.
 * - **Arities**:
 *   - 4-arg `[seContinue <seId> <fadeSec> <volume> <instanceId>]`: 478 hits
 *     (e.g. `JP/0400070120:L1247` `[seContinue ad864 0 1.0 1]`).
 *   - 2-arg `[seContinue <seId> <instanceId>]`: 89 hits
 *     (e.g. `JP/0400074210:L125` `[seContinue ad322 1]`).
 *   - 3-arg `[seContinue <seId> <volume> <instanceId>]`: 9 hits
 *     (e.g. `JP/9415280220` `[seContinue ade255 0.5 1]`).
 *
 * ## Semantics
 * Plays an independently keyed instance (`<seId>#<instanceId>`) of an SE asset so
 * multiple overlapping instances of the same sound effect can run concurrently and
 * be controlled independently via `[seContinueVolume]` and `[seContinueStop]`.
 * Auto-loops when paired with a later `[seContinueStop]` / `[seStop]`.
 */
export const seContinueCommand = registerCommand({
  name: 'seContinue',
  description:
    'Plays an independently keyed continuous/overlapping SE instance on the Web Audio SE bus.',
  async execute(ctx, args, raw, line) {
    const parsed = parseSeContinueArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'seContinue',
        raw,
        'Expected [seContinue <seId> <instanceId> | <seId> <volume> <instanceId> | <seId> <fadeSec> <volume> <instanceId>]',
      )
      return
    }

    const shouldLoop = ctx.hasLaterSeStop?.(parsed.seId, line) ?? false
    if (ctx.instant && !shouldLoop) {
      return
    }

    const trackKey = makeSeContinueTrackKey(parsed.seId, parsed.instanceId)
    const url = ctx.loader.getSeUrl(ctx.region, parsed.seId)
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
 * Command: `[seContinueStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 22 / 8,897 JP scripts, 60 total occurrences (58 standalone + 2 inline)
 *   across 3 modern eras (`04*`: 4, `05*`: 3, `94*`: 15); 100% exact case `seContinueStop`.
 * - **Arities**:
 *   - 3-arg `[seContinueStop <seId> <fadeOutSec> <instanceId>]`: 51 hits
 *     (e.g. `JP/0400074210:L159` `[seContinueStop ad322 1.5 1]`).
 *   - 2-arg `[seContinueStop <seId> <fadeOutSec>]`: 9 hits
 *     (e.g. `JP/0400070250:L107` `[seContinueStop ad284 1.5]`, stops all instances of `ad284`).
 */
export const seContinueStopCommand = registerCommand({
  name: 'seContinueStop',
  description:
    'Stops or fades out one (or all) active [seContinue] instances for <seId>.',
  execute(ctx, args, raw, line) {
    const parsed = parseSeContinueStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'seContinueStop',
        raw,
        'Expected [seContinueStop <seId> <fadeOutSec> [instanceId]]',
      )
      return
    }

    const effectiveFade = ctx.instant ? 0 : parsed.fadeOutSec
    const keys = collectMatchingTrackKeys(
      ctx.audio.getTelemetry().activeSeIds,
      parsed.seId,
      parsed.instanceId,
    )
    for (const key of keys) {
      ctx.audio.stopSe(key, effectiveFade)
    }
  },
})

/**
 * Command: `[seContinueVolume]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4 / 8,897 JP scripts, 11 total occurrences (100% standalone, 100% exact case)
 *   across 3 modern eras (`04*`: 1, `05*`: 1, `94*`: 2).
 * - **Arities**:
 *   - 4-arg `[seContinueVolume <seId> <durationSec> <volume> <instanceId>]`: 10 hits
 *     (e.g. `JP/0400075711:L1197` `[seContinueVolume ad31 1.2 0.5 1]`,
 *     `JP/0500010530:L640` `[seContinueVolume ad59 1.0 1.0 001]`).
 *   - 3-arg `[seContinueVolume <seId> <durationSec> <volume>]`: 1 hit
 *     (`JP/9414580730:L2022` `[seContinueVolume ade446 0.5 0.5]`).
 */
export const seContinueVolumeCommand = registerCommand({
  name: 'seContinueVolume',
  description:
    'Smoothly ramps linear gain for one (or all) active [seContinue] instances of <seId>.',
  execute(ctx, args, raw, line) {
    const parsed = parseSeContinueVolumeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'seContinueVolume',
        raw,
        'Expected [seContinueVolume <seId> <durationSec> <volume> [instanceId]]',
      )
      return
    }

    const keys = collectMatchingTrackKeys(
      ctx.audio.getTelemetry().activeSeIds,
      parsed.seId,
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
