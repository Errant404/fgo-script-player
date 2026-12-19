import { registerCommand } from '../core/registry.ts'
import { inspectWipeGap } from './utils/gapInspectors.ts'

export const WIPE_FILTER_PATTERNS = [
  'cinema',
  'circleIn',
  'openEye',
  'moya',
  'moza',
  'noiseUzumaki',
  'downToUp',
  'verBlind',
  'rightToLeft',
  'rectangleStripDownToUp',
  'sazanami',
  'upToDown',
  'cutVer',
] as const

export interface ParsedWipeFilterArgs {
  pattern: string
  range: number
  softness: number
}

/**
 * Parses arguments for `[wipeFilter <pattern> <range> <softness>]`.
 *
 * - `pattern`: wipe mask shape name (e.g. `cinema`, `circleIn`, `openEye`, `downToUp`, `rightToLeft`)
 * - `range`: static occlusion coverage in `[0, 1]` (`0` clears the filter; `0.5` is half coverage)
 * - `softness`: edge feather width (`0` = crisp hard edge, e.g. `cinema 0.5 0`; `0.1`..`2.0` = feathered edge)
 */
export function parseWipeFilterArgs(args: string[]): ParsedWipeFilterArgs | null {
  if (args.length < 3) {
    return null
  }
  const pattern = args[0]?.trim()
  const range = Number.parseFloat(args[1] ?? '')
  const softness = Number.parseFloat(args[2] ?? '')
  if (!pattern || !Number.isFinite(range) || !Number.isFinite(softness)) {
    return null
  }
  return {
    pattern,
    range: Math.max(0, Math.min(1, range)),
    softness: Math.max(0, softness),
  }
}

/**
 * Command: `[wipeFilter]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 581 / 8,897 JP scripts (6.5%), 769 total occurrences (100% standalone,
 *   0 inline occurrences, 100% 3-argument form `[wipeFilter <pattern> <range> <softness>]`).
 * - **All 13 wipe pattern names in JP scripts**:
 *   - `cinema` (620 hits) — top/bottom horizontal letterbox bars (almost always `0.5 0`)
 *   - `circleIn` (83 hits) — circular radial iris/vignette framing
 *   - `openEye` (42 hits) — horizontal almond/eyelid framing
 *   - `moya` (5 hits) — misty/organic noise vignette
 *   - `moza` (4 hits) — blocky mosaic tile mask
 *   - `noiseUzumaki` (4 hits) — spiral vortex noise mask
 *   - `downToUp` (3 hits) — bottom-to-top linear curtain
 *   - `verBlind` (3 hits) — vertical Venetian blinds
 *   - `rightToLeft` (1 hit) — right-to-left linear curtain
 *   - `rectangleStripDownToUp` (1 hit) — staggered vertical strips bottom-to-top
 *   - `sazanami` (1 hit) — horizontal wave/ripple mask
 *   - `upToDown` (1 hit) — top-to-bottom linear curtain
 *   - `cutVer` (1 hit) — vertical side curtains closing toward center
 * - **Parameter ranges**:
 *   - `range` (`arg1`): `0` .. `0.85` (normalized static occlusion coverage, NOT duration;
 *     0 occurrences of `[wait wipe]` immediately follow `[wipeFilter]`).
 *   - `softness` (`arg2`): `0` .. `2.0` (`0` = crisp hard edge, `> 0` = feathered edge).
 *
 * ## Semantics
 * Applies a persistent black wipe-mask overlay on the PixiJS v8 `effectLayer` (above
 * `backgroundLayer` and `characterLayer`, below `fadeLayer`) so subsequent `[fadein]` /
 * `[fadeout]` composite cleanly over the framed scene. The overlay persists across steps
 * until cleared by `[wipeOff]`, replaced by another wipe command, or reset on seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L14` — `[wipeFilter circleIn 0.6 1]` (Part 1 Fuyuki, radial vignette before `[fadein black 1]`)
 * - `JP/0100060620:L318` — `[wipeFilter cinema 0.5 0]` (Part 1 Camelot, crisp letterbox bars)
 * - `JP/0200010210:L13` — `[wipeFilter openEye 0.2 1.0]` (Part 1.5 Shinjuku, waking eye-slit)
 * - `JP/0200020310:L18` — `[wipeFilter downToUp 0.4 1.0]` (Part 1.5 Agartha, bottom-to-top soft mask)
 * - `JP/0400020820:L47` — `[wipeFilter rightToLeft 0.28 0.4]` (Ordeal Call I, right-to-left mask)
 * - `JP/9401940110:L19` — `[wipeFilter upToDown 0.5 0.5]` (Event, top-to-bottom mask)
 */
export const wipeFilterCommand = registerCommand({
  name: 'wipeFilter',
  description: 'Applies a persistent wipe-mask overlay on the PixiJS v8 effect layer.',
  inspectGap: (args) => inspectWipeGap(parseWipeFilterArgs(args)?.pattern),
  execute(ctx, args, raw, line) {
    const parsed = parseWipeFilterArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'wipeFilter', raw, 'Invalid wipeFilter arguments')
      return
    }
    ctx.stage?.setWipeFilter?.(parsed.pattern, parsed.range, parsed.softness)
  },
})
