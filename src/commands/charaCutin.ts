import { registerCommand } from '../core/registry.ts'
import { charaFadeinCommand } from './charaFadein.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'
import { inspectWipeGap } from './utils/gapInspectors.ts'

export interface ParsedCharaCutinArgs {
  slot: string
  pattern: string
  durationSec: number
  range: number
}

export interface ParsedCharaCutoutArgs {
  slot: string
  durationSec: number
}

/**
 * Parses `[charaCutin <slot> <pattern> <durationSec> <range>]` arguments.
 */
export function parseCharaCutinArgs(
  args: string[],
): ParsedCharaCutinArgs | null {
  const slot = args[0]?.trim()
  const pattern = args[1]?.trim()
  if (!slot || !pattern) return null

  const durationSec = parseNonNegativeFloat(args[2])
  const range = args[3] !== undefined ? parseNonNegativeFloat(args[3]) : 0
  if (durationSec === null || range === null) return null

  return { slot, pattern, durationSec, range }
}

/**
 * Parses `[charaCutout <slot> <durationSec>]` arguments.
 */
export function parseCharaCutoutArgs(
  args: string[],
): ParsedCharaCutoutArgs | null {
  const slot = args[0]?.trim()
  if (!slot) return null

  const durationSec =
    args[1] !== undefined ? parseNonNegativeFloat(args[1]) : 0
  if (durationSec === null) return null

  return { slot, durationSec }
}

/**
 * Command: `[charaCutin <slot> <pattern> <durationSec> <range>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 23 / 8,897 JP scripts (0.3%), 39 total occurrences
 *   (100% standalone, 100% exact camelCase `charaCutin`, 100% 4-arg) across
 *   3 eras (`01*` x9, `02*` x3, `94*` x11).
 * - **Patterns (11 observed, all present in `Wipe.ts` `PATTERN_TO_ID`)**:
 *   `leftToRight` (7), `upToDown` (6), `leftDownToRightUp` (6),
 *   `rightUpToLeftDown` (6), `circleIn` (5), `rightDownToLeftUp` (3),
 *   `verBlind` (2), `windRight` (1), `leftUpToRightDown` (1), `cutVer` (1),
 *   `downToUp` (1).
 * - **Duration & Softness (`range`)**: `durationSec` in `0.01..2.0`,
 *   `range` (wipe mask edge softness/feather) in `0..1.0` (`0` = sharp edge,
 *   `1.0` = wide soft feather).
 * - **Companion commands**: `[charaCutout <slot> <durationSec>]` (9 scripts /
 *   17 hits, 100% 2-arg), `[charaCutStop <slot>]` (3 scripts / 3 hits,
 *   100% 1-arg), and `[wait charaCut <slot>]` (72 hits).
 *
 * ## Semantics
 * Materializes the registered `[imageSet]` / `[charaSet]` slot onto
 * `CharacterLayer` (preserving configured `[charaScale]`, `[charaDepth]`,
 * `[charaPut]`, and `[charaFilter]`) and animates a per-slot GLSL wipe-mask
 * reveal (`0 -> 1`) via `CutinLayer`, registering its wait handle on the
 * `'charaCut'` channel for `[wait charaCut <slot>]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060420:L323-L325,L377-L378` (Part 1 Camelot — Da Vinci buggy `[charaCutin G/H leftToRight 1.0 0.0]` + `[wait charaCut H]` + `[charaCutout G/H 1.0]`)
 * - `JP/0100062811:L15` (Part 1 Camelot — `[charaCutin F upToDown 0.1 0]`)
 * - `JP/0100071511:L552-L560` (Part 1 Babylonia — `[charaCutin E leftToRight 0.4 1.0]` + `[charaCutin F circleIn 1.0 1.0]` + `[charaCutout]`)
 * - `JP/0200010110:L415` (Part 1.5 Shinjuku — `[charaCutin H leftToRight 0.1 1.0]`)
 * - `JP/9401760110:L53-L68` (Event — diagonal `[charaCutin G leftDownToRightUp 0.1 0.1]` + `[charaCutin F rightUpToLeftDown 1.0 0.1]` + `[charaCutout G 1.0]`)
 * - `JP/9414721410:L139-L140` (Event — `[charaCutout F 0.1]` + `[charaCutStop F]`)
 */
export const charaCutinCommand = registerCommand({
  name: 'charaCutin',
  description:
    'Reveals a registered character or image slot using a directional/radial wipe-mask cut-in.',
  inspectGap: (args) => inspectWipeGap(parseCharaCutinArgs(args)?.pattern),
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaCutinArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaCutin',
        raw,
        'Invalid or missing [charaCutin] arguments',
      )
      return
    }

    const slotState = ctx.getState().characters[parsed.slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaCutin',
        raw,
        `Unknown character slot "${parsed.slot}" (not registered via [charaSet]/[imageSet])`,
      )
      return
    }

    // Materialize slot sprite immediately at its configured position/scale/depth
    // via `charaFadeinCommand` (reusing texture/svtScript/imageSet loading with zero duplication).
    await charaFadeinCommand.execute(ctx, [parsed.slot, '0'], raw, line)
    if (ctx.signal.aborted) return

    const handle = ctx.stage?.startCharacterCutin?.({
      slot: parsed.slot,
      pattern: parsed.pattern,
      durationSec: parsed.durationSec,
      range: parsed.range,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('charaCut', handle, parsed.slot)
    }
  },
})

/**
 * Command: `[charaCutout <slot> <durationSec>]`
 *
 * Reverses the slot's active `[charaCutin]` wipe-mask (`1 -> 0`) over
 * `<durationSec>`, hides the slot on completion, and registers its wait handle
 * on `'charaCut'` for `[wait charaCut <slot>]`.
 */
export const charaCutoutCommand = registerCommand({
  name: 'charaCutout',
  description:
    'Hides a character or image slot by reversing its active cut-in wipe-mask.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaCutoutArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaCutout',
        raw,
        'Invalid or missing [charaCutout] arguments',
      )
      return
    }

    const slotState = ctx.getState().characters[parsed.slot]
    if (!slotState) {
      return
    }

    ctx.setCharacterSlot(parsed.slot, { ...slotState, visible: false })
    const handle = ctx.stage?.startCharacterCutout?.({
      slot: parsed.slot,
      durationSec: parsed.durationSec,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('charaCut', handle, parsed.slot)
    }
  },
})

/**
 * Command: `[charaCutStop <slot>]`
 *
 * Immediately stops and settles any active `[charaCutin]` / `[charaCutout]`
 * wipe-mask tween on `<slot>` (e.g. `JP/9408690710:L577`, `JP/9414721410:L140`).
 */
export const charaCutStopCommand = registerCommand({
  name: 'charaCutStop',
  description:
    'Immediately stops and settles any active cut-in/cut-out wipe animation on a slot.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaCutStop',
        raw,
        'Missing slot argument for [charaCutStop]',
      )
      return
    }
    ctx.stage?.stopCharacterCut?.(slot)
  },
})
