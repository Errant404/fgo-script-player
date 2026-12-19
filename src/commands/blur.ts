import { registerCommand } from '../core/registry.ts'
import type { BlurType } from '../core/types.ts'
import { inspectBlurGap } from './utils/gapInspectors.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedBlurArgs {
  type: BlurType
  durationSec: number
  strength: number
  maxDepth?: number
}

export interface ParsedBlurOffArgs {
  type: BlurType | null
  durationSec: number
}

const VALID_BLUR_TYPES = new Set<string>(['lens', 'motion', 'glass'])

/**
 * Parses `[blur <type> <durationSec> <strength> [maxDepth ...]]` arguments:
 * - `lens` (4-arg): `[blur lens <durationSec> <strength> <maxDepth>]`
 * - `motion` (8-arg): `[blur motion <durationSec> <strength> <maxDepth> <cx> <cy> <zoomSpeed> <zoomMax>]`
 * - `glass` (7-arg): `[blur glass <durationSec> <strength> <maxDepth> <tex> <scale> <param>]`
 *
 * Returns `null` if `<type>` is unrecognized or `<durationSec>`/`<strength>` are non-numeric.
 */
export function parseBlurArgs(args: string[]): ParsedBlurArgs | null {
  if (args.length < 3) return null
  const rawType = args[0]?.trim().toLowerCase()
  if (!rawType || !VALID_BLUR_TYPES.has(rawType)) {
    return null
  }
  const durationSec = parseNonNegativeFloat(args[1])
  const strength = parseNonNegativeFloat(args[2])
  if (durationSec === null || strength === null) {
    return null
  }
  const maxDepth =
    args[3] !== undefined ? (parseNonNegativeFloat(args[3]) ?? undefined) : undefined
  return {
    type: rawType as BlurType,
    durationSec,
    strength,
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  }
}

/**
 * Parses `[blurOff [type] [durationSec ...]]` arguments:
 * - 0-arg `[blurOff]` (187 hits): immediate clear (`durationSec = 0`).
 * - 1-arg `[blurOff <durationSec>]` (1 hit, `JP/0400000110:L1982`): fade out over `<durationSec>`.
 * - 2-arg `[blurOff <type> <durationSec>]` (1,446 hits) and 4-arg (2 hits):
 *   fade out `<type>` blur over `<durationSec>`.
 */
export function parseBlurOffArgs(args: string[]): ParsedBlurOffArgs | null {
  if (args.length === 0) {
    return { type: null, durationSec: 0 }
  }
  if (args.length === 1) {
    const dur = parseNonNegativeFloat(args[0])
    if (dur !== null) {
      return { type: null, durationSec: dur }
    }
    const rawType = args[0]?.trim().toLowerCase()
    if (rawType && VALID_BLUR_TYPES.has(rawType)) {
      return { type: rawType as BlurType, durationSec: 0 }
    }
    return null
  }
  const rawType = args[0]?.trim().toLowerCase()
  const dur = parseNonNegativeFloat(args[1])
  if (!rawType || !VALID_BLUR_TYPES.has(rawType) || dur === null) {
    return null
  }
  return { type: rawType as BlurType, durationSec: dur }
}

/**
 * Command: `[blur <type> <durationSec> <strength> <maxDepth> ...]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,022 / 8,897 JP scripts (11.5%), 1,671 total occurrences
 *   (1,668 standalone + 3 inline) across 5 eras (`03*` x125, `04*` x188,
 *   `05*` x15, `91*` x39, `94*` x655), 100% exact case `blur`.
 * - **Types & Arities**:
 *   - `lens` (916 hits, 4-arg): `[blur lens <durationSec> <strength> <maxDepth>]`
 *   - `motion` (754 hits, 8-arg): `[blur motion <durationSec> <strength> <maxDepth> <cx> <cy> <zoomSpeed> <zoomMax>]`
 *   - `glass` (1 hit, 7-arg): `JP/0400070250:L835` `[blur glass 0.1 4 50 frosted_glass 1.5 20]`
 * - **Ranges**: `durationSec` `0.0..60.0s`, `strength` `0..5` (`4` x997, `2` x430, `3` x127, `1` x114).
 *
 * ## Semantics
 * Applies a PixiJS v8 `BlurFilter` across camera-managed stage containers
 * (`background`, `backgroundEffect`, `characters`) while keeping UI and top
 * overlays sharp, smoothly tweening blur strength over `durationSec` via
 * `src/renderer/Tween.ts` and registering a `'blur'` wait handle (`[wait blur]`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300050610:L118` (`[blur lens 1 3 20]` — Part 2 LB5, first appearance)
 * - `JP/0300060210:L2261` (`[blur motion 0.3 4 10 0.5 0.6 0.05 100]` — Part 2 LB5.2)
 * - `JP/0400070250:L835` (`[blur glass 0.1 4 50 frosted_glass 1.5 20]` — Ordeal Call IV)
 * - `JP/9120530230` (Interlude)
 * - `JP/9409870421` (Event)
 */
export const blurCommand = registerCommand({
  name: 'blur',
  description:
    'Applies or tweens a stage-wide PixiJS v8 BlurFilter across camera-managed layers.',
  inspectGap: (args) => inspectBlurGap(args, 'blur'),
  execute(ctx, args, raw, line) {
    const parsed = parseBlurArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'blur', raw, `Invalid [blur] arguments: ${raw}`)
      return
    }
    if (!ctx.stage?.setBlur) return

    const handle = ctx.stage.setBlur({
      type: parsed.type,
      durationSec: parsed.durationSec,
      strength: parsed.strength,
      maxDepth: parsed.maxDepth,
      instant: ctx.instant,
    })
    ctx.registerWait('blur', handle)
  },
})

/**
 * Command: `[blurOff [type] [durationSec ...]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 971 / 8,897 JP scripts (10.9%), 1,636 total occurrences
 *   (1,632 standalone + 4 inline) across 5 eras (`03*` x119, `04*` x180,
 *   `05*` x17, `91*` x30, `94*` x625), 100% exact case `blurOff`.
 * - **Arities**: 0-arg x187 (`JP/0300080010:L209`), 1-arg x1 (`JP/0400000110:L1982`
 *   `[blurOff 1.0]`), 2-arg x1,446 (`[blurOff lens 0.1]`), 4-arg x2 (`JP/9409870421:L461`).
 * - **Duration range**: `0.0..3.0s`.
 *
 * ## Semantics
 * Smoothly fades active `BlurFilter` strength to `0` over `durationSec` (or
 * snaps immediately when `durationSec === 0` or `ctx.instant === true`), then
 * destroys the `BlurFilter` cleanly while preserving any active `[cameraFilter]`.
 */
export const blurOffCommand = registerCommand({
  name: 'blurOff',
  description: 'Fades out and destroys the active stage BlurFilter.',
  execute(ctx, args, raw, line) {
    const parsed = parseBlurOffArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'blurOff', raw, `Invalid [blurOff] arguments: ${raw}`)
      return
    }
    if (!ctx.stage?.clearBlur) return

    const handle = ctx.stage.clearBlur(parsed.durationSec, ctx.instant)
    ctx.registerWait('blur', handle)
  },
})
