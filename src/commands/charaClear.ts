import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import { charaFadeoutCommand } from './charaFadeout.ts'
import { charaMoveCommand } from './charaMove.ts'
import { charaMoveReturnCommand } from './charaMoveReturn.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedCharaReturnArgs {
  slot: string
  durationSec: number
  isMoveReturn: boolean
}

/**
 * Parses `[charaReturn <slot> <durationSec>]` (2-arg return to base position)
 * and `[charaReturn <slot> <x,y> <durationSec>]` (3-arg shorthand for
 * `[charaMoveReturn]`).
 */
export function parseCharaReturnArgs(
  args: string[],
): ParsedCharaReturnArgs | null {
  const slot = args[0]?.trim()
  if (!slot || args.length < 2) return null

  // 3-arg form (e.g. `JP/9406430541:L85` `[charaReturn A 0,-5 0.5]`)
  if (args.length >= 3 && (args[1] ?? '').includes(',')) {
    const durationSec = parseNonNegativeFloat(args[2])
    if (durationSec === null) return null
    return { slot, durationSec, isMoveReturn: true }
  }

  // Standard 2-arg form (e.g. `JP/9400910110:L958` `[charaReturn B 0.1]`)
  const durationSec = parseNonNegativeFloat(args[1])
  if (durationSec === null) return null
  return { slot, durationSec, isMoveReturn: false }
}

/**
 * Command: `[charaClear [slot]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5 / 8,897 JP scripts (0.1%), 6 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `charaClear`, 100% 1-arg)
 *   in Part 1 Babylonia (`01*` x6).
 *
 * ## Semantics
 * Immediately hides `<slot>` (or all active character slots when omitted) via
 * zero-duration fadeout and stops any character-attached effects on that slot
 * (both normal and background planes).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100070921:L365-L366` (`[charaClear F]`, `[charaClear G]` — Part 1 Babylonia, first appearance)
 * - `JP/0100070930:L192` (`[charaClear B]` — Part 1 Babylonia)
 * - `JP/0100071240:L330` (`[charaClear F]` — Part 1 Babylonia)
 * - `JP/0100072120:L700` (`[charaClear D]` — Part 1 Babylonia)
 * - `JP/0100072210:L833` (`[charaClear D]` — Part 1 Babylonia)
 */
export const charaClearCommand = registerCommand({
  name: 'charaClear',
  description:
    'Immediately hides and clears a character slot (or all character slots if omitted) along with its attached effects.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const targets = slot ? [slot] : Object.keys(ctx.getState().characters)

    for (const targetSlot of targets) {
      if (ctx.getState().characters[targetSlot]) {
        charaFadeoutCommand.execute(ctx, [targetSlot, '0'], raw, line)
      }
      ctx.stage?.stopEffect?.(undefined, false, targetSlot, false)
      ctx.stage?.stopEffect?.(undefined, false, targetSlot, true)
    }
  },
})

/**
 * Command: `[charaReturn <slot> <durationSec>]` / `[charaReturn <slot> <x,y> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4 / 8,897 JP scripts (<0.1%), 4 total occurrences
 *   (3 standalone + 1 inline; 100% exact case `charaReturn`) in `94*` Event.
 * - **Arities**:
 *   - 2-arg `[charaReturn <slot> <durationSec>]` (3 hits): returns `<slot>` to
 *     its base position `(POSITION_LIST[basePosition], 0)` over `durationSec`,
 *     registering on the `'charaMove'` wait channel for `[wait charaMove <slot>]`.
 *   - 3-arg `[charaReturn <slot> <x,y> <durationSec>]` (1 inline hit:
 *     `JP/9406430541:L85`): shorthand alias of `[charaMoveReturn]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9400910110:L958` (`[charaReturn B 0.1]` — Event Christmas, first appearance)
 * - `JP/9401560130:L383` (`[charaReturn D 0.1]` — Event All the Statesmen)
 * - `JP/9401561010:L349` (`[charaReturn B 0.1]` — Event All the Statesmen)
 * - `JP/9406430541:L85` (`[charaReturn A 0,-5 0.5]` — Event Christmas, inline 3-arg)
 */
export const charaReturnCommand = registerCommand({
  name: 'charaReturn',
  description:
    'Smoothly returns a character slot to its base position over durationSec (or delegates 3-arg form to [charaMoveReturn]).',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaReturnArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaReturn',
        raw,
        `Invalid arguments for [charaReturn]: ${raw}`,
      )
      return
    }

    if (parsed.isMoveReturn) {
      charaMoveReturnCommand.execute(ctx, args, raw, line)
      return
    }

    const slotState = ctx.getState().characters[parsed.slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaReturn',
        raw,
        `Unknown character slot "${parsed.slot}" for [charaReturn]`,
      )
      return
    }

    const baseX = POSITION_LIST[slotState.basePosition] ?? 0
    charaMoveCommand.execute(
      ctx,
      [parsed.slot, `${baseX},0`, String(parsed.durationSec)],
      raw,
      line,
    )
  },
})
