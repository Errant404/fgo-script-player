import { registerCommand } from '../core/registry.ts'
import { parseEffectArgs } from './effect.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'
import { parseNonNegativeFloat, parseNonNegativeInt } from './utils/parseArgs.ts'

export interface ParsedEffectMessageArgs {
  name: string
  x: number
  y: number
  durationSec: number
  endFrame: number
}

/**
 * Parses `[effectmessage <effectName> [x,y] [durationSec] [endFrame]]` arguments,
 * reusing `parseEffectArgs` for `<effectName>` and `<x,y>` and `parseArgs.ts` for
 * `<durationSec>` and `<endFrame>`.
 */
export function parseEffectMessageArgs(
  args: string[],
): ParsedEffectMessageArgs | null {
  const base = parseEffectArgs(args.slice(0, 2))
  if (!base) {
    return null
  }
  const durationSec =
    args[2] !== undefined ? (parseNonNegativeFloat(args[2]) ?? 0) : 0
  const endFrame =
    args[3] !== undefined ? (parseNonNegativeInt(args[3]) ?? 0) : 0
  return {
    name: base.name,
    x: base.x,
    y: base.y,
    durationSec,
    endFrame,
  }
}

/**
 * Command: `[effectmessage <effectName> <x,y> <durationSec> <endFrame>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts (0.2%), 27 total occurrences
 *   (100% standalone, 0 inline, 100% exact lowercase `effectmessage`, 100% 4-arg)
 *   across 3 modern eras (`04*`: 3, `05*`: 9, `94*`: 15).
 * - **Arguments**:
 *   - `arg0`: effect asset name (`bit_talk_*_text*` or `bit_talk_speaker_break`)
 *   - `arg1`: `x,y` coordinates (`440,177`..`442,180`, dialogue/nameplate region)
 *   - `arg2`: `durationSec` (`0`..`6.2s`)
 *   - `arg3`: `endFrame` (`0`..`62`)
 * - **Semantics**:
 *   - Plays the named message-box effect on the PixiJS v8 `EffectOverlay` foreground
 *     plane (`foreground: true`) and registers its `WaitHandle` on `'effectmessage'`
 *     keyed by `name` (supporting `[wait effectmessage <name>]`, e.g.
 *     `JP/9413890540:L952`).
 *   - Paired with `[effectmessageStop <effectName>]` to clear the effect when the
 *     dialogue beat ends.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400042110:L506,L518` (`[effectmessage bit_talk_hknf_text 440,179 1.5 48]` + `[effectmessageStop bit_talk_hknf_text]` — Ordeal Call III, first appearance)
 * - `JP/0400052420:L453,L460` (`[effectmessage bit_talk_pencilanim_text 440,177 6.2 20]` — Ordeal Call IV)
 * - `JP/0500010211:L4344,L4351` (`[effectmessage bit_talk_change_text01 440,177 4.7 19]` — Part 2 Finale)
 * - `JP/9403660831:L185,L189` (`[effectmessage bit_talk_rewind_text01 440,177 1.0 25]` — Event Ooku)
 * - `JP/9408790010:L58,L62` (`[effectmessage bit_talk_fade_text01 440,177 1.0 62]` — Event)
 * - `JP/9413890540:L950,L952` (`[effectmessage bit_talk_speaker_break 442,180 0.5 0]` + inline `[effectmessageStop bit_talk_speaker_break]` + `[wait effectmessage bit_talk_speaker_break]`)
 */
export const effectmessageCommand = registerCommand({
  name: 'effectmessage',
  description:
    'Plays a foreground dialogue-region effect on EffectOverlay and registers an effectmessage wait handle.',
  inspectGap: (args) =>
    inspectProceduralEffectGap(parseEffectMessageArgs(args)?.name),
  execute(ctx, args, raw, line) {
    const parsed = parseEffectMessageArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'effectmessage',
        raw,
        'Expected at least 1 argument: <effectName> [x,y] [durationSec] [endFrame]',
      )
      return
    }

    if (ctx.stage?.playEffect) {
      const handle = ctx.stage.playEffect({
        name: parsed.name,
        x: parsed.x,
        y: parsed.y,
        foreground: true,
        instant: ctx.instant,
      })
      ctx.registerWait('effectmessage', handle, parsed.name)
      ctx.registerWait('effect', handle, parsed.name)
    }
  },
})

/**
 * Command: `[effectmessageStop [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts (0.2%), 25 total occurrences
 *   (24 standalone + 1 inline at `JP/9413890540:L952`, 100% exact case
 *   `effectmessageStop`, 100% 1-arg) across `04*` (3), `05*` (9), `94*` (13).
 * - **Semantics**: Stops the named foreground message-region effect via
 *   `stage.stopEffect(name, true)` (or all foreground effects if 0-arg).
 */
export const effectmessageStopCommand = registerCommand({
  name: 'effectmessageStop',
  description:
    'Stops an active foreground message-region effect started by [effectmessage].',
  execute(ctx, args) {
    const name = args[0]?.trim() || undefined
    ctx.stage?.stopEffect?.(name, true)
  },
})
