import { registerCommand } from '../core/registry.ts'
import { executeCharaSwap } from './charaChange.ts'
import { parseNonNegativeFloat, parseNonNegativeInt } from './utils/parseArgs.ts'

export interface ParsedCharaCrossFadeArgs {
  slot: string
  charaGraphId: string
  face: number
  durationSec: number
  continueSilhouette: boolean
}

/**
 * Parses `[charaCrossFade <slot> <charaGraphId> <faceId> <durationSec> [continueSilhouette]]`:
 * - 4-arg (1,560/1,561 JP hits): `[charaCrossFade A 1098204400 4 0.1]`
 * - 5-arg (1/1,561 JP hit): `JP/9416090111:L467` `[charaCrossFade F 7054001 0 0.5 continueSilhouette]`
 */
export function parseCharaCrossFadeArgs(
  args: string[],
): ParsedCharaCrossFadeArgs | null {
  if (args.length < 4) return null
  const slot = args[0]?.trim()
  const charaGraphId = args[1]?.trim()
  const face = parseNonNegativeInt(args[2])
  const durationSec = parseNonNegativeFloat(args[3])
  if (!slot || !charaGraphId || face === null || durationSec === null) {
    return null
  }
  const continueSilhouette =
    (args[4] ?? '').trim().toLowerCase() === 'continuesilhouette'
  return { slot, charaGraphId, face, durationSec, continueSilhouette }
}

/**
 * Command: `[charaCrossFade <slot> <charaGraphId> <faceId> <durationSec> [continueSilhouette]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 809 / 8,897 JP scripts (9.1%), 1,561 total occurrences
 *   (1,519 standalone + 42 inline; 100% exact case `charaCrossFade`) across ALL 5
 *   modern eras (`03*` x119, `04*` x339, `05*` x18, `91*` x14, `94*` x1,071).
 * - **Arities**: 4-arg (1,560 hits) and 5-arg `continueSilhouette` (1 hit:
 *   `JP/9416090111:L467`).
 * - **Wait synchronization**: Registers on `'charaCrossFade'` wait channel for
 *   all 1,227 `[wait charaCrossFade <slot>]` occurrences in the JP corpus.
 *
 * ## Semantics
 * Delegates to `executeCharaSwap(..., transition: 'fade', waitChannel: 'charaCrossFade')`,
 * preloading the replacement CharaFigure texture + `svtScript` metadata via
 * `loadSlotTexture` and smoothly crossfading from the outgoing portrait to the
 * incoming portrait over `durationSec` while preserving slot position, scale,
 * depth, and silhouette/shadow state.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300070131:L156` (`[charaCrossFade A 1098204400 4 0.1]` — Part 2 Heian-kyo, first appearance)
 * - `JP/0400030110` — Ordeal Call II portrait crossfade
 * - `JP/0500010530` — Part 2 Finale portrait crossfade
 * - `JP/9120450130` — Interlude portrait crossfade
 * - `JP/9416090111:L467` (`[charaCrossFade F 7054001 0 0.5 continueSilhouette]` — Event, 5-arg)
 */
export const charaCrossFadeCommand = registerCommand({
  name: 'charaCrossFade',
  description:
    'Smoothly crossfades a registered character slot to a new CharaFigure asset and expression over durationSec.',
  collectPreload(args, c) {
    const parsed = parseCharaCrossFadeArgs(args)
    if (!parsed) return
    const prev = c.slots.get(parsed.slot)
    c.slots.set(parsed.slot, {
      ...prev,
      charaGraphId: parsed.charaGraphId,
    })
    c.addSlot(parsed.slot)
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaCrossFadeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaCrossFade',
        raw,
        `Invalid arguments for [charaCrossFade]: ${raw}`,
      )
      return
    }

    await executeCharaSwap(
      ctx,
      {
        commandName: 'charaCrossFade',
        waitChannel: 'charaCrossFade',
        slot: parsed.slot,
        charaGraphId: parsed.charaGraphId,
        face: parsed.face,
        transition: 'fade',
        durationSec: parsed.durationSec,
        continueSilhouette: parsed.continueSilhouette,
      },
      raw,
      line,
    )
  },
})
