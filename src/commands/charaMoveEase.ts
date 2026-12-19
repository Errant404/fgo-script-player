import { registerCommand } from '../core/registry.ts'
import type { CommandHandler } from '../core/types.ts'
import { resolveFsOffsetX, type FsSide } from './charaFSPositions.ts'
import { charaMoveCommand, parseCharaMoveArgs } from './charaMove.ts'
import { charaMoveReturnCommand } from './charaMoveReturn.ts'
import {
  charaMoveScaleCommand,
  parseCharaMoveScaleArgs,
} from './charaMoveScale.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

/**
 * Normalizes `[charaMoveEase]` arguments, including the single corpus 5-arg
 * typo (`[charaMoveEase Z 0,0 0 1.0 easeOutExpo]` at `JP/9415561710:L1709`
 * where a stray `0` precedes `<durationSec> <easing>`).
 */
export function normalizeCharaMoveEaseArgs(args: string[]): string[] {
  if (
    args.length >= 5 &&
    args[1]?.includes(',') &&
    parseNonNegativeFloat(args[2]) !== null &&
    parseNonNegativeFloat(args[3]) !== null &&
    args[4]
  ) {
    return [args[0], args[1], args[3], args[4]]
  }
  return args
}

function registerCharaMoveEaseVariant(
  name: string,
  options: { side?: FsSide; returnToStart: boolean },
): CommandHandler {
  const { side, returnToStart } = options
  const baseCommand = returnToStart ? charaMoveReturnCommand : charaMoveCommand
  const minArgs = returnToStart ? 5 : 4

  return registerCommand({
    name,
    description: returnToStart
      ? `Eased round-trip character motion (${side ? `fullscreen-${side}` : 'standard'}) delegating to [charaMoveReturn].`
      : `Eased character translation (${side ? `fullscreen-${side}` : 'standard'}) delegating to [charaMove].`,
    async execute(ctx, args, raw, line) {
      const normalized = returnToStart
        ? args
        : normalizeCharaMoveEaseArgs(args)
      const slot = normalized[0]?.trim()
      if (!slot || normalized.length < minArgs) {
        ctx.recordGap(
          line,
          name,
          raw,
          returnToStart
            ? `Expected 5 arguments: <slot> <x,y> <durationSec> <outEasing> <returnEasing>`
            : `Expected 4 arguments: <slot> <x,y> <durationSec> <easing>`,
        )
        return
      }

      const slotState = ctx.getState().characters[slot]
      if (!slotState) {
        ctx.recordGap(
          line,
          name,
          raw,
          `Unknown character slot "${slot}" (not registered via [charaSet]/[imageSet])`,
        )
        return
      }

      const parsed = parseCharaMoveArgs(normalized, slotState)
      const offsetX = side ? resolveFsOffsetX(ctx, side) : 0
      const delegatedArgs = [
        parsed.slot,
        `${parsed.x + offsetX},${parsed.y}`,
        String(parsed.durationSec),
        ...(parsed.easing ? [parsed.easing] : []),
        ...(returnToStart && normalized[4]?.trim()
          ? [normalized[4].trim()]
          : []),
      ]
      await baseCommand.execute(ctx, delegatedArgs, raw, line)
    },
  })
}

/**
 * Eased character motion and scale commands:
 * - `[charaMoveEase <slot> <x,y> <durationSec> <easing>]`
 * - `[charaMoveScaleEase <slot> <targetScale> <durationSec> <easing>]`
 * - `[charaMoveEaseFSL/FSR/FSSideL/FSSideR <slot> <x,y> <durationSec> <easing>]`
 * - `[charaMoveReturnEase <slot> <x,y> <durationSec> <outEasing> <returnEasing>]`
 * - `[charaMoveReturnEaseFSL/FSR/FSSideL/FSSideR <slot> <x,y> <durationSec> <outEasing> <returnEasing>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned — 11 commands, 14,354 total hits)
 * - `[charaMoveEase]`: **1,477 scripts / 11,613 hits** (11,519 standalone + 94 inline;
 *   4-arg x11,612 + 5-arg typo x1 at `JP/9415561710:L1709`; eras `04*` x328, `05*` x33,
 *   `91*` x42, `94*` x1,074; first seen `JP/0400030220:L1200`).
 * - `[charaMoveScaleEase]`: **651 scripts / 1,961 hits** (1,937 standalone + 24 inline;
 *   100% 4-arg across `04*` x142, `05*` x17, `91*` x11, `94*` x481; first seen
 *   `JP/0400030310:L400`).
 * - `[charaMoveEaseFSL]`: **168 scripts / 317 hits** (100% standalone, 100% 4-arg across
 *   `04*` x31, `05*` x7, `91*` x2, `94*` x128; first seen `JP/0400030520:L1236`).
 * - `[charaMoveEaseFSR]`: **164 scripts / 304 hits** (302 standalone + 2 inline, 100% 4-arg
 *   across `04*` x27, `05*` x7, `91*` x3, `94*` x127; first seen `JP/0400030520:L982`).
 * - `[charaMoveEaseFSSideL]`: **15 scripts / 24 hits** (100% standalone, 100% 4-arg across
 *   `04*` x4, `05*` x1, `94*` x10; first seen `JP/0400031651:L101`).
 * - `[charaMoveEaseFSSideR]`: **22 scripts / 59 hits** (58 standalone + 1 inline, 100% 4-arg
 *   across `04*` x4, `05*` x1, `94*` x17; first seen `JP/0400031651:L105`).
 * - `[charaMoveReturnEase]`: **16 scripts / 58 hits** (100% standalone, 100% 5-arg with
 *   separate `<outEasing>` and `<returnEasing>` across `04*` x2, `91*` x2, `94*` x12;
 *   first seen `JP/0400050211:L1279`).
 * - `[charaMoveReturnEaseFSL]` (**2 / 5**), `[charaMoveReturnEaseFSR]` (**2 / 5**),
 *   `[charaMoveReturnEaseFSSideL]` (**1 / 4**), `[charaMoveReturnEaseFSSideR]` (**1 / 4**):
 *   100% standalone, 100% 5-arg across `04*` and `91*` (`JP/0400050211:L1275,L1283`,
 *   `JP/9110530140:L1789-L1815`).
 * - **Easing curves**: Evaluates all Robert Penner easing names (`easeOutSine`,
 *   `easeOutCubic`, `easeOutQuad`, `easeInOutSine`, `easeOutQuint`, `easeOutQuart`,
 *   `easeOutExpo`, `easeOutBack`, `easeInBack`, `easeOutCirc`, `easeOutElastic`, etc.)
 *   via `evaluateEasing` in `src/renderer/Tween.ts`.
 * - **Delegation**: Reuses `charaMoveCommand`, `charaMoveScaleCommand`,
 *   `charaMoveReturnCommand`, and `resolveFsOffsetX` (`±160px` on `1344x576` fullscreen
 *   stages), preserving wait channels (`charaMove` / `charaMoveScale`) and deterministic
 *   seek/rollback snapping.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400030220:L1200` — `[charaMoveEase U -330,0 1.0 easeOutSine]` (Ordeal Call II)
 * - `JP/0400030310:L400` — `[charaMoveScaleEase A 1.5 0.3 easeOutQuint]` (Ordeal Call II)
 * - `JP/0400030520:L1236,L1238` — `[charaMoveEaseFSL G -380,40 1.0 easeOutQuart]` / `FSR`
 * - `JP/0400050211:L1275-L1283` — `[charaMoveReturnEase* H/I/J ... 1.0 easeInSine easeOutSine]`
 * - `JP/0500010010` — Part 2 Finale eased character motion
 * - `JP/9110530140:L1789-L1795` — Interlude `charaMoveReturnEaseFSSideL/R` & `FSL/R`
 * - `JP/9415561710:L1709` — `[charaMoveEase Z 0,0 0 1.0 easeOutExpo]` (Event 5-arg typo)
 */
export const charaMoveScaleEaseCommand = registerCommand({
  name: 'charaMoveScaleEase',
  description:
    'Smoothly animates a registered character or image slot scale with a named easing curve.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaMoveScaleArgs(args)
    if (!parsed || !parsed.easing) {
      ctx.recordGap(
        line,
        'charaMoveScaleEase',
        raw,
        'Expected 4 arguments: <slot> <non-negative targetScale> <non-negative durationSec> <easing>',
      )
      return
    }
    await charaMoveScaleCommand.execute(ctx, args, raw, line)
  },
})

export const charaMoveEaseCommands = {
  charaMoveEase: registerCharaMoveEaseVariant('charaMoveEase', {
    returnToStart: false,
  }),
  charaMoveScaleEase: charaMoveScaleEaseCommand,
  charaMoveEaseFSL: registerCharaMoveEaseVariant('charaMoveEaseFSL', {
    side: 'L',
    returnToStart: false,
  }),
  charaMoveEaseFSR: registerCharaMoveEaseVariant('charaMoveEaseFSR', {
    side: 'R',
    returnToStart: false,
  }),
  charaMoveEaseFSSideL: registerCharaMoveEaseVariant('charaMoveEaseFSSideL', {
    side: 'L',
    returnToStart: false,
  }),
  charaMoveEaseFSSideR: registerCharaMoveEaseVariant('charaMoveEaseFSSideR', {
    side: 'R',
    returnToStart: false,
  }),
  charaMoveReturnEase: registerCharaMoveEaseVariant('charaMoveReturnEase', {
    returnToStart: true,
  }),
  charaMoveReturnEaseFSL: registerCharaMoveEaseVariant(
    'charaMoveReturnEaseFSL',
    { side: 'L', returnToStart: true },
  ),
  charaMoveReturnEaseFSR: registerCharaMoveEaseVariant(
    'charaMoveReturnEaseFSR',
    { side: 'R', returnToStart: true },
  ),
  charaMoveReturnEaseFSSideL: registerCharaMoveEaseVariant(
    'charaMoveReturnEaseFSSideL',
    { side: 'L', returnToStart: true },
  ),
  charaMoveReturnEaseFSSideR: registerCharaMoveEaseVariant(
    'charaMoveReturnEaseFSSideR',
    { side: 'R', returnToStart: true },
  ),
} as const
