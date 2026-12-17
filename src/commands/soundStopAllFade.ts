import { registerCommand } from '../core/registry.ts'

export interface ParsedSoundStopAllFadeArgs {
  fadeSec: number
}

const STRICT_NON_NEGATIVE_FLOAT_RE = /^(?:\d+(?:[.,]\d*)?|\.\d+)$/

/**
 * Parses `[soundStopAllFade]` positional arguments:
 * - 0-arg (defensive fallback): immediate stop (`fadeSec = 0`).
 * - 1-arg `[soundStopAllFade <fadeSec>]`: linear fade-out of all active audio channels
 *   over `fadeSec` seconds (no artificial upper clamp).
 *
 * Returns `null` when an argument is provided but is not a valid non-negative number.
 */
export function parseSoundStopAllFadeArgs(
  args: string[],
): ParsedSoundStopAllFadeArgs | null {
  if (args.length === 0) {
    return { fadeSec: 0 }
  }

  const raw = args[0]?.trim()
  if (!raw) {
    return { fadeSec: 0 }
  }

  if (!STRICT_NON_NEGATIVE_FLOAT_RE.test(raw)) {
    return null
  }

  const val = Number.parseFloat(raw.replace(',', '.'))
  if (!Number.isFinite(val) || val < 0) {
    return null
  }

  return { fadeSec: val }
}

/**
 * Command: `[soundStopAllFade]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 171 / 8,897 JP scripts (1.9%), 177 total occurrences
 *   (100% standalone, 0 inline occurrences, 100% exact case `soundStopAllFade`).
 * - **Parameter forms**:
 *   - 1-arg `[soundStopAllFade <fadeSec>]`: 177 / 177 hits (0 non-numeric values).
 *   - Observed durations: `0.4` (167 hits), `0.1` (4 hits), `0.7` (3 hits),
 *     `3.0` (2 hits), `2.0` (1 hit). No artificial ceiling clamp is applied.
 *   - 0-arg: 0 corpus hits (handled defensively as immediate stop `fadeSec = 0`).
 * - **Common usage**:
 *   - Branch/scene cleanup right after `[input selectBranch]` or before a dramatic scene cut,
 *     fading out any active BGM, SE, and voice channels simultaneously.
 *   - Opening battle-BGM carry-over fade (`[bgmStop ... 3.0]` + `[soundStopAllFade 3.0]`).
 *
 * ## Semantics
 * - During live playback with `fadeSec > 0`:
 *   1. Linearly ramps active BGM, all active SE instances, and active voice `GainNode`s
 *      from their current gain to `0` over `fadeSec` seconds, then tears down their
 *      `<audio>` elements and Web Audio nodes.
 *   2. Preserves silently prefetched lookahead BGM buffers.
 *   3. Registers a `'bgm'` wait handle for the fade duration (with `settleNow` for instant seek)
 *      and resolves pending `[wait se]` handles upon SE teardown so waits never deadlock.
 * - During seek/fast-forward (`ctx.instant === true`) or when `fadeSec <= 0`, snaps fade
 *   duration to `0` and immediately silences all channels (flushing any in-flight fade-outs).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1395` (`[soundStopAllFade 0.4]` — Part 1 Fuyuki, first appearance in FGO)
 * - `JP/0300090720:L340` (`[soundStopAllFade 0.7]` — Part 2, 0.7s fade-out of active `BGM_EVENT_80`)
 * - `JP/0400030110:L87` (`[soundStopAllFade 0.4]` — Ordeal Call II, 0.4s fade-out after branch)
 * - `JP/0500010640:L438` (`[soundStopAllFade 0.4]` — Part 2 Finale, 0.4s fade-out)
 * - `JP/9404910420:L121` (`[soundStopAllFade 0.1]` — Event, 0.1s fade-out of active `BGM_EVENT_5`)
 * - `JP/9409560311:L9` (`[soundStopAllFade 3.0]` — Event, longest 3.0s fade-out in JP corpus)
 */
export const soundStopAllFadeCommand = registerCommand({
  name: 'soundStopAllFade',
  description:
    'Fades out and stops all active BGM, SE, and voice channels over the specified duration.',
  execute(ctx, args, raw, line) {
    const parsed = parseSoundStopAllFadeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'soundStopAllFade',
        raw,
        `Invalid [soundStopAllFade] duration: ${args[0]}`,
      )
      return
    }

    const effectiveFadeSec = ctx.instant ? 0 : parsed.fadeSec
    if (ctx.audio.stopAllFade) {
      ctx.audio.stopAllFade(effectiveFadeSec)
    } else if (effectiveFadeSec <= 0) {
      ctx.audio.stopAll()
    } else {
      ctx.audio.stopBgm(effectiveFadeSec)
      ctx.audio.stopSe(undefined, effectiveFadeSec)
      ctx.audio.stopVoice(effectiveFadeSec)
    }

    if (effectiveFadeSec > 0) {
      let timer: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
        resolveFn()
      }
      timer = setTimeout(finish, Math.ceil(effectiveFadeSec * 1000))
      ctx.registerWait('bgm', { promise, settleNow: finish })
    }
  },
})
