import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

export interface ParsedFadeMoveArgs {
  color: number
  durationSec: number
  targetAlpha: number
}

/**
 * Parses `[fadeMove <color> <durationSec> <targetAlpha>]` arguments.
 *
 * Returns `null` with a descriptive `reason` when color, duration, or target
 * alpha is missing or non-numeric.
 */
export function parseFadeMoveArgs(
  args: string[],
): { ok: true; value: ParsedFadeMoveArgs } | { ok: false; reason: string } {
  const parsedColor = parseFadeColor(args[0])
  if (!parsedColor.valid) {
    return {
      ok: false,
      reason: `Invalid fadeMove color: ${args[0] ?? '(missing)'}`,
    }
  }

  if (args[1] === undefined) {
    return { ok: false, reason: 'Missing fadeMove duration' }
  }
  const parsedDuration = Number.parseFloat(args[1])
  if (!Number.isFinite(parsedDuration)) {
    return { ok: false, reason: `Invalid fadeMove duration: ${args[1]}` }
  }
  const durationSec = Math.max(0, parsedDuration)

  let targetAlpha = parsedColor.alpha
  if (args[2] !== undefined) {
    const parsedAlpha = Number.parseFloat(args[2])
    if (!Number.isFinite(parsedAlpha)) {
      return { ok: false, reason: `Invalid fadeMove targetAlpha: ${args[2]}` }
    }
    targetAlpha = Math.max(0, Math.min(1, parsedAlpha))
  }

  return {
    ok: true,
    value: {
      color: parsedColor.rgb,
      durationSec,
      targetAlpha,
    },
  }
}

/**
 * Command: `[fadeMove <color> <durationSec> <targetAlpha>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 94 / 8,897 JP scripts (1.1%), 248 total occurrences
 *   (100% standalone, 0 inline; 100% exact case `fadeMove`; 100% 3-arg form).
 * - **Eras**: Part 1 (`01*`: 7 scripts), Part 1.5 (`02*`: 1), Part 2 (`03*`: 19),
 *   Ordeal Call (`04*`: 5), Interludes (`91*`: 4), Events (`94*`: 58).
 * - **Colors (7 distinct tokens)**: `white` (115), `black` (98), `8b008b` (24),
 *   `b9ffff` (6), `FFFFFF` (2), `96218a` (2), `A9CEEC` (1).
 * - **Duration**: `0` to `5.0s` (100% numeric; `1.0` x56, `0.4` x42, `0.1` x27,
 *   `1.5` x26, `2.0` x25, `0.2` x19, `0.5` x17, ..., `0` x2).
 * - **Target alpha**: `0.0` to `1.0` (`1.0` x52, `0.0`/`0` x56, `0.4` x35,
 *   `0.6` x22, `0.5` x21, `0.7` x15, `0.3` x14, `0.8` x12, `0.2` x8, `0.9` x5,
 *   `0.1` x3, `0.75` x2, `0.07`/`0.25`/`0.95` x1 each).
 *
 * ## Semantics
 * Linearly ramps the PixiJS v8 `fadeLayer` curtain from its **current alpha**
 * (`fromAlpha` omitted) to `targetAlpha` tinted with `color` over `durationSec`.
 * Execution is non-blocking and registers its `WaitHandle` on the `'fade'` wait
 * channel so `[wait fade]` / `[wt]` can synchronize with completion. During
 * seek or rollback (`ctx.instant === true`) or when `durationSec === 0`, the
 * curtain snaps immediately to `targetAlpha`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100031430:L257` — `[fadeMove white 1.5 0.9]` (Part 1 Okeanos, first appearance)
 * - `JP/0200031210:L630,L638` — `[fadeMove black 0.4 0.25]` -> `[fadeMove black 0.4 0.5]` (Part 1.5 Shimousa)
 * - `JP/0300010220:L24,L27` — `[fadeMove black 0.2 0.8]` -> `[fadeMove black 0.2 1.0]` (Part 2 LB1 blinking-eyes sequence)
 * - `JP/0400020830:L565,L577,L591` — `[fadeMove black 2.0 0.3]` -> `1.0` -> `0` (Ordeal Call I)
 * - `JP/9111020110:L8,L142` — `[fadeMove black 1.5 0.6]` -> `[fadeMove black 0.5 1.0]` (Interlude)
 * - `JP/9400210810:L85,L160` — `[fadeMove black 0.4 0.75]` -> `[fadeMove black 0.4 0.0]` (Event)
 */
export const fadeMoveCommand = registerCommand({
  name: 'fadeMove',
  description:
    'Linearly transitions the PixiJS v8 fade overlay from its current alpha to a target color and alpha.',
  execute(ctx, args, raw, line) {
    const parsed = parseFadeMoveArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'fadeMove', raw, parsed.reason)
      return
    }

    if (!ctx.stage) return

    const handle = ctx.stage.startFade({
      color: parsed.value.color,
      toAlpha: parsed.value.targetAlpha,
      durationSec: parsed.value.durationSec,
      instant: ctx.instant,
    })

    ctx.registerWait('fade', handle)
  },
})
