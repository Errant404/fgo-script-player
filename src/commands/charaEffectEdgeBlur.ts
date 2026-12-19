import { parseHexRgba } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

// Corpus-modal defaults when 2/3/4-arg forms omit trailing blurWidth or frequency.
const DEFAULT_EDGE_BLUR_WIDTH = 4
const DEFAULT_EDGE_BLUR_FREQUENCY = 2.0

export interface ParsedCharaEffectEdgeBlurArgs {
  slot: string
  color1: number
  color2: number
  blurWidth: number
  frequency: number
  syncScale: boolean
}

/**
 * Parses `[charaEffectEdgeBlur <slot> <color1Hex> [color2Hex] [blurWidth] [frequency] [syncScale]]`
 * arguments using `parseHexRgba` (`src/core/color.ts`) and `parseNonNegativeFloat` (`src/commands/parseArgs.ts`).
 */
export function parseCharaEffectEdgeBlurArgs(
  args: string[],
): ParsedCharaEffectEdgeBlurArgs | null {
  const slot = args[0]?.trim()
  const rawColor1 = args[1]?.trim()
  if (!slot || !rawColor1) {
    return null
  }
  const parsedColor1 = parseHexRgba(rawColor1)
  if (!parsedColor1) {
    return null
  }
  const parsedColor2 = args[2] ? parseHexRgba(args[2].trim()) : null
  const color2 = parsedColor2 ? parsedColor2.rgb : parsedColor1.rgb
  const blurWidth =
    args[3] !== undefined
      ? (parseNonNegativeFloat(args[3]) ?? DEFAULT_EDGE_BLUR_WIDTH)
      : DEFAULT_EDGE_BLUR_WIDTH
  const frequency =
    args[4] !== undefined
      ? (parseNonNegativeFloat(args[4]) ?? DEFAULT_EDGE_BLUR_FREQUENCY)
      : DEFAULT_EDGE_BLUR_FREQUENCY
  const syncScale = args
    .slice(5)
    .some((tok) => tok.trim().toLowerCase() === 'syncscale')

  return {
    slot,
    color1: parsedColor1.rgb,
    color2,
    blurWidth,
    frequency,
    syncScale,
  }
}

function executeStartEdgeBlur(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  commandName: 'charaEffectEdgeBlur' | 'charaEffectEdgeBlurPause',
  paused: boolean,
): void {
  const parsed = parseCharaEffectEdgeBlurArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Expected <slot> <colorHex> [color2Hex] [blurWidth] [frequency] [syncScale] for [${commandName}]`,
    )
    return
  }

  ctx.stage?.startCharacterEdgeBlur?.({
    slot: parsed.slot,
    color1: parsed.color1,
    color2: parsed.color2,
    blurWidth: parsed.blurWidth,
    frequency: parsed.frequency,
    syncScale: parsed.syncScale,
    paused,
    instant: ctx.instant,
  })
}

/**
 * Character edge-blur aura command family (`[charaEffectEdgeBlur]`,
 * `[charaEffectEdgeBlurDestroy]`, `[charaEffectEdgeBlurStop]`,
 * `[charaEffectEdgeBlurPause]`, `[charaEffectEdgeBlurStart]`).
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned — 1,458 total hits across 5 eras)
 * - **`[charaEffectEdgeBlur <slot> <color1> [color2] [blurWidth] [freq] [syncScale]]`**:
 *   328 scripts / 708 hits (706 standalone + 2 inline; 2-arg x25, 3-arg x42, 4-arg x24,
 *   5-arg x607, 6-arg `syncScale` x10 across `03*`/`04*`/`05*`/`91*`/`94*`).
 * - **`[charaEffectEdgeBlurDestroy <slot> ...]`**:
 *   251 scripts / 518 hits (100% standalone; 1-arg x507 + trailing copy-paste args x11).
 *   Immediately detaches and destroys the edge-blur filter on `<slot>`.
 * - **`[charaEffectEdgeBlurStop <slot> ...]`**:
 *   130 scripts / 218 hits (217 standalone + 1 inline; 1-arg x211 + trailing args x7).
 *   Smoothly fades out and removes the edge-blur filter on `<slot>` (or instant on seek).
 * - **`[charaEffectEdgeBlurPause <slot> <color1> <color2> <blurWidth> <freq>]`**:
 *   1 script / 7 hits (`JP/0400020840:L977-L983`) — attaches edge-blur aura in paused state.
 * - **`[charaEffectEdgeBlurStart <slot>]`**:
 *   1 script / 7 hits (`JP/0400020840:L1012-L1018`) — activates/unpauses the paused edge blur.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300130351:L208` (`[charaEffectEdgeBlur K f0f8ff f0f8ff 3 2.0]` — Part 2 LB7, first appearance)
 * - `JP/0300131431:L368,L459` (2-arg `[charaEffectEdgeBlur L ffffff]` + `[charaEffectEdgeBlurStop L]`)
 * - `JP/0400020840:L977,L1012` (`[charaEffectEdgeBlurPause A FFF9A5 FFF9A5 4 3.0]` + `[charaEffectEdgeBlurStart A]`)
 * - `JP/0500010130` — Part 2 Finale edge-blur aura
 * - `JP/9416401110:L67` (6-arg `[charaEffectEdgeBlur X 3366FF 88CCFF 4 5 syncScale]`)
 */
export const charaEffectEdgeBlurCommand = registerCommand({
  name: 'charaEffectEdgeBlur',
  description:
    'Attaches a pulsing colored outer-edge blur aura filter to a character slot on PixiJS v8.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [charaEffectEdgeBlur] uses PixiJS GlowFilter/outline pulse approximation instead of Unity edge-blur shader',
  execute(ctx, args, raw, line) {
    executeStartEdgeBlur(ctx, args, raw, line, 'charaEffectEdgeBlur', false)
  },
})

export const charaEffectEdgeBlurPauseCommand = registerCommand({
  name: 'charaEffectEdgeBlurPause',
  description:
    'Pre-attaches a character edge-blur aura in a paused state until [charaEffectEdgeBlurStart].',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [charaEffectEdgeBlurPause] uses PixiJS GlowFilter/outline pulse approximation instead of Unity edge-blur shader',
  execute(ctx, args, raw, line) {
    executeStartEdgeBlur(ctx, args, raw, line, 'charaEffectEdgeBlurPause', true)
  },
})

export const charaEffectEdgeBlurStartCommand = registerCommand({
  name: 'charaEffectEdgeBlurStart',
  description: 'Resumes a paused edge-blur aura attached by [charaEffectEdgeBlurPause].',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaEffectEdgeBlurStart',
        raw,
        'Missing required <slot> argument for [charaEffectEdgeBlurStart]',
      )
      return
    }
    ctx.stage?.resumeCharacterEdgeBlur?.(slot)
  },
})

export const charaEffectEdgeBlurStopCommand = registerCommand({
  name: 'charaEffectEdgeBlurStop',
  description: 'Smoothly fades out and removes an active edge-blur aura on a character slot.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaEffectEdgeBlurStop',
        raw,
        'Missing required <slot> argument for [charaEffectEdgeBlurStop]',
      )
      return
    }
    ctx.stage?.stopCharacterEdgeBlur?.(slot, ctx.instant)
  },
})

export const charaEffectEdgeBlurDestroyCommand = registerCommand({
  name: 'charaEffectEdgeBlurDestroy',
  description: 'Immediately removes and destroys an active edge-blur aura on a character slot.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaEffectEdgeBlurDestroy',
        raw,
        'Missing required <slot> argument for [charaEffectEdgeBlurDestroy]',
      )
      return
    }
    ctx.stage?.destroyCharacterEdgeBlur?.(slot)
  },
})
