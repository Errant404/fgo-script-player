import {
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../core/constants.ts'
import { registerCommand } from '../core/registry.ts'
import type { CommandContext, CommandHandler } from '../core/types.ts'
import { charaFadeinCommand, parseCharaFadeinArgs } from './charaFadein.ts'
import { charaMoveCommand, parseCharaMoveArgs } from './charaMove.ts'
import { charaMoveReturnCommand } from './charaMoveReturn.ts'
import { charaPutCommand, parseCharaPutArgs } from './charaPut.ts'

export type FsSide = 'L' | 'R'

/**
 * Computes the fullscreen-edge horizontal shift `±(logicalWidth - STAGE_WIDTH_STANDARD) / 2`
 * (`-160` for left variants, `+160` for right variants on a 1344x576 fullscreen stage;
 * `0` on a standard 1024x576 stage).
 */
export function resolveFsOffsetX(ctx: CommandContext, side: FsSide): number {
  const logicalWidth =
    ctx.stage?.logicalWidth ??
    (ctx.getState().fullScreen ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD)
  const fsDelta = (logicalWidth - STAGE_WIDTH_STANDARD) / 2
  return side === 'L' ? -fsDelta : fsDelta
}

function registerFsFadein(name: string, side: FsSide): CommandHandler {
  return registerCommand({
    name,
    description: `Fullscreen-${side === 'L' ? 'left' : 'right'}-relative wrapper around [charaFadein].`,
    async execute(ctx, args, raw, line) {
      const slot = args[0]
      if (!slot) {
        ctx.recordGap(line, name, raw, 'Missing character slot argument')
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
      const parsed = parseCharaFadeinArgs(args, slotState)
      const offsetX = resolveFsOffsetX(ctx, side)
      await charaFadeinCommand.execute(
        ctx,
        [parsed.slot, String(parsed.durationSec), `${parsed.x + offsetX},${parsed.y}`],
        raw,
        line,
      )
    },
  })
}

function registerFsMove(
  name: string,
  side: FsSide,
  returnToStart: boolean,
): CommandHandler {
  const baseCommand = returnToStart ? charaMoveReturnCommand : charaMoveCommand
  return registerCommand({
    name,
    description: `Fullscreen-${side === 'L' ? 'left' : 'right'}-relative wrapper around [${returnToStart ? 'charaMoveReturn' : 'charaMove'}].`,
    async execute(ctx, args, raw, line) {
      const slot = args[0]
      if (!slot) {
        ctx.recordGap(line, name, raw, 'Missing character slot argument')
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
      const parsed = parseCharaMoveArgs(args, slotState)
      const offsetX = resolveFsOffsetX(ctx, side)
      const delegatedArgs = [
        parsed.slot,
        `${parsed.x + offsetX},${parsed.y}`,
        String(parsed.durationSec),
        ...(parsed.easing ? [parsed.easing] : []),
      ]
      await baseCommand.execute(ctx, delegatedArgs, raw, line)
    },
  })
}

function registerFsPut(name: string, side: FsSide): CommandHandler {
  return registerCommand({
    name,
    description: `Fullscreen-${side === 'L' ? 'left' : 'right'}-relative wrapper around [charaPut].`,
    async execute(ctx, args, raw, line) {
      const slot = args[0]?.trim()
      if (!slot || args[1] === undefined) {
        ctx.recordGap(
          line,
          name,
          raw,
          `Missing required <slot> or <position> argument for [${name}]`,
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
      const parsed = parseCharaPutArgs(args, slotState)
      if (!parsed) {
        ctx.recordGap(line, name, raw, `Invalid arguments for [${name}]: ${raw}`)
        return
      }
      const offsetX = resolveFsOffsetX(ctx, side)
      await charaPutCommand.execute(
        ctx,
        [parsed.slot, `${parsed.x + offsetX},${parsed.y}`],
        raw,
        line,
      )
    },
  })
}

/**
 * Fullscreen-edge-relative character positioning wrappers (`*FSL`, `*FSR`, `*FSSideL`,
 * `*FSSideR`, `*FSLNotNotch`, `*FSRNotNotch`).
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,396 / 8,897 JP scripts (26.9%), 19,711 total occurrences
 *   (19,469 standalone + 242 inline) across 5 eras (`03*`: 383, `04*`: 278,
 *   `05*`: 29, `91*`: 105, `94*`: 1,601), 100% exact camelCase:
 *   - `charaFadeinFSR` (2,154 scripts / 6,500 hits), `charaFadeinFSL` (2,120 / 6,358),
 *     `charaFadeinFSSideR` (292 / 462), `charaFadeinFSSideL` (245 / 385),
 *     `charaFadeinFSRNotNotch` (9 / 21), `charaFadeinFSLNotNotch` (8 / 16)
 *   - `charaMoveFSL` (687 / 1,444), `charaMoveFSR` (687 / 1,349),
 *     `charaMoveFSSideR` (106 / 177), `charaMoveFSSideL` (85 / 135)
 *   - `charaMoveReturnFSR` (321 / 686), `charaMoveReturnFSL` (300 / 667),
 *     `charaMoveReturnFSSideR` (40 / 69), `charaMoveReturnFSSideL` (38 / 56)
 *   - `charaPutFSR` (370 / 744), `charaPutFSL` (327 / 567),
 *     `charaPutFSSideR` (31 / 41), `charaPutFSSideL` (27 / 32),
 *     `charaPutFSRNotNotch` (1 / 1), `charaPutFSLNotNotch` (1 / 1)
 * - **Offset Semantics**:
 *   - Let `fsDelta = (logicalWidth - STAGE_WIDTH_STANDARD) / 2` (`160px` on a
 *     `1344x576` widescreen stage enabled by `[enableFullScreen]`; `0px` on a
 *     standard `1024x576` stage).
 *   - Left variants (`*FSL`, `*FSSideL`, `*FSLNotNotch`) shift target `x` by `-fsDelta`.
 *   - Right variants (`*FSR`, `*FSSideR`, `*FSRNotNotch`) shift target `x` by `+fsDelta`.
 *   - Browser viewports have 0 mobile notch inset, so `*NotNotch` uses the exact same `±fsDelta`.
 * - **Delegation**: Each wrapper reuses the canonical argument parser and command handler
 *   of `[charaFadein]`, `[charaMove]`, `[charaMoveReturn]`, or `[charaPut]`, preserving
 *   all wait channels, texture preloading, easing, and instant seek/rollback behavior.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300070010:L64-L65` (`[charaFadeinFSR B 0.4 100,0]` + `[charaMoveFSL B -100,0 1.8]` — Part 2 Heian-kyo)
 * - `JP/0300071610:L893-L894` (`[charaFadeinFSSideR G 0.4 550,0]` -> `[charaMoveFSSideR G 500,0 0.4]` — Part 2 Heian-kyo side entry)
 * - `JP/0300070341:L1714-L1720` (`[charaPutFSL S -256,0]`, `[charaPutFSR T 256,0]`, `[charaMoveReturnFSL G -256,-5 0.4]`, `[charaMoveReturnFSR F 256,-5 0.4]`)
 * - `JP/0400074310:L239-L243` (`[charaFadeinFSRNotNotch L 0.2 270,-105]`, `[charaFadeinFSLNotNotch K 0.2 -110,-105]` — Ordeal Call IV)
 * - `JP/0500010010` — Part 2 Finale widescreen FSL/FSR staging
 * - `JP/9110270110` — Interlude widescreen FSL/FSR staging
 * - `JP/9415570320:L625-L626` (`[charaPutFSRNotNotch E 250,0]`, `[charaPutFSLNotNotch F -250,0]` — Event)
 */
export const charaFSCommands = {
  charaFadeinFSL: registerFsFadein('charaFadeinFSL', 'L'),
  charaFadeinFSR: registerFsFadein('charaFadeinFSR', 'R'),
  charaFadeinFSSideL: registerFsFadein('charaFadeinFSSideL', 'L'),
  charaFadeinFSSideR: registerFsFadein('charaFadeinFSSideR', 'R'),
  charaFadeinFSLNotNotch: registerFsFadein('charaFadeinFSLNotNotch', 'L'),
  charaFadeinFSRNotNotch: registerFsFadein('charaFadeinFSRNotNotch', 'R'),

  charaMoveFSL: registerFsMove('charaMoveFSL', 'L', false),
  charaMoveFSR: registerFsMove('charaMoveFSR', 'R', false),
  charaMoveFSSideL: registerFsMove('charaMoveFSSideL', 'L', false),
  charaMoveFSSideR: registerFsMove('charaMoveFSSideR', 'R', false),

  charaMoveReturnFSL: registerFsMove('charaMoveReturnFSL', 'L', true),
  charaMoveReturnFSR: registerFsMove('charaMoveReturnFSR', 'R', true),
  charaMoveReturnFSSideL: registerFsMove('charaMoveReturnFSSideL', 'L', true),
  charaMoveReturnFSSideR: registerFsMove('charaMoveReturnFSSideR', 'R', true),

  charaPutFSL: registerFsPut('charaPutFSL', 'L'),
  charaPutFSR: registerFsPut('charaPutFSR', 'R'),
  charaPutFSSideL: registerFsPut('charaPutFSSideL', 'L'),
  charaPutFSSideR: registerFsPut('charaPutFSSideR', 'R'),
  charaPutFSLNotNotch: registerFsPut('charaPutFSLNotNotch', 'L'),
  charaPutFSRNotNotch: registerFsPut('charaPutFSRNotNotch', 'R'),
} as const
