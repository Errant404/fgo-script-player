import { registerCommand } from '../core/registry.ts'

export interface ParsedCueSeStopArgs {
  cueName: string
  fadeOutSec: number
}

function parseNonNegativeNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const val = Number.parseFloat(raw.trim().replace(',', '.'))
  return Number.isFinite(val) && val >= 0 ? val : null
}

/**
 * Parses `[cueSeStop ...]` arguments across all 3 JP-corpus forms:
 * - 1-arg `[cueSeStop <cueName>]`: immediate stop (`fadeOutSec = 0`).
 * - 2-arg `[cueSeStop <cueName> <fadeOutSec>]`: fade-out over `<fadeOutSec>` seconds.
 * - 3-arg `[cueSeStop <cueSheet> <cueName> <fadeOutSec>]` (e.g. `JP/0300010420:L96`
 *   `[cueSeStop Battle bac434 1.5]`): uses `args[1]` as `<cueName>` when `args[1]` is
 *   non-numeric, and `args[2]` as `<fadeOutSec>`.
 *   Also tolerates trailing-number typo (`JP/9404191110:L731` `[cueSeStop bac343 0.5 0.3]`).
 */
export function parseCueSeStopArgs(args: string[]): ParsedCueSeStopArgs | null {
  if (args.length === 0) {
    return null
  }
  const first = args[0]?.trim()
  if (!first) {
    return null
  }

  if (args.length >= 3) {
    const secondNum = parseNonNegativeNumber(args[1])
    if (secondNum === null) {
      const cueName = args[1]?.trim()
      if (!cueName) return null
      const fadeOutSec = parseNonNegativeNumber(args[2]) ?? 0
      return { cueName, fadeOutSec }
    }
    return { cueName: first, fadeOutSec: secondNum }
  }

  if (args.length === 2) {
    const fadeOutSec = parseNonNegativeNumber(args[1])
    if (fadeOutSec === null) {
      return null
    }
    return { cueName: first, fadeOutSec }
  }

  return { cueName: first, fadeOutSec: 0 }
}

/**
 * Command: `[cueSeStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,892 / 8,897 JP scripts (21.3%), 6,952 total occurrences
 *   (6,882 standalone + 70 inline inside dialogue lines) across 5 eras
 *   (`03*`: 195, `04*`: 292, `05*`: 34, `91*`: 53, `94*`: 1,318).
 * - **Case**: Strictly camelCase `cueSeStop` across all 6,952 hits.
 * - **Arities**:
 *   - 2-arg `[cueSeStop <cueName> <fadeOutSec>]`: 6,860 hits (98.7%), `fadeOutSec` `0..7.0s`.
 *   - 1-arg `[cueSeStop <cueName>]`: 69 hits — immediate stop (`fadeOutSec = 0`).
 *   - 3-arg `[cueSeStop <cueSheet> <cueName> <fadeOutSec>]`: 22 hits (including first
 *     appearance `JP/0300010420:L96` `[cueSeStop Battle bac434 1.5]`), plus 1 rare
 *     trailing-number typo (`JP/9404191110:L731` `[cueSeStop bac343 0.5 0.3]`).
 *
 * ## Semantics
 * 1. Stops the active CRI Atom cue-sheet SE track keyed by `<cueName>` via
 *    `ctx.audio.stopSe(cueName, fadeOutSec)`, ramping its Web Audio `GainNode`
 *    to `0` over `fadeOutSec` seconds (or stopping immediately when `ctx.instant`
 *    or `fadeOutSec <= 0`).
 * 2. Preserves all other concurrently playing SE tracks and stays idempotent when
 *    `<cueName>` is not currently active.
 * 3. `ScriptRuntime.hasLaterSeStopInternal` recognizes `[cueSeStop]` so preceding
 *    `[cueSe]` cues paired with a later `[cueSeStop]` loop smoothly and restore
 *    cleanly on `prevStep()` / `seekToStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300010420:L96` (`[cueSeStop Battle bac434 1.5]` — Part 2 LB1, first appearance, 3-arg)
 * - `JP/0300020311:L848` (`[cueSeStop bac233 0.2]` — Part 2 LB2, standard 2-arg)
 * - `JP/0400042420:L1654` (`[cueSeStop SE_24 24_ade1005 1.5]` — Ordeal Call, 3-arg)
 * - `JP/0500010010` — Part 2 Finale 2-arg `[cueSeStop]`
 * - `JP/9160300121:L168` (`[cueSeStop NoblePhantasm_603000 NP_603000_2 0.1]` — Interlude, 3-arg)
 * - `JP/9403221921:L136` (`[cueSeStop Battle bas13 0.3]` — Event, 3-arg)
 */
export const cueSeStopCommand = registerCommand({
  name: 'cueSeStop',
  description:
    'Stops or fades out a playing CRI Atom cue-sheet SE track by cueName.',
  execute(ctx, args, raw, line) {
    const parsed = parseCueSeStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSeStop',
        raw,
        'Expected [cueSeStop <cueName> [fadeOutSec]] or [cueSeStop <cueSheet> <cueName> <fadeOutSec>]',
      )
      return
    }

    const effectiveFade = ctx.instant ? 0 : parsed.fadeOutSec
    ctx.audio.stopSe(parsed.cueName, effectiveFade)
  },
})
