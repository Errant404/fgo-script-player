import { registerCommand } from '../core/registry.ts'
import { parseNonNegativeFloat, parseNonNegativeInt } from './utils/parseArgs.ts'

export interface ParsedCharaFaceFadeArgs {
  slot: string
  face: number
  durationSec: number
}

/**
 * Parses `[charaFaceFade <slot> <faceId> <durationSec>]` arguments.
 *
 * Returns `null` when required arguments are missing, `<faceId>` is not a
 * non-negative integer, or `<durationSec>` is not a non-negative finite number.
 */
export function parseCharaFaceFadeArgs(
  args: string[],
): ParsedCharaFaceFadeArgs | null {
  if (args.length < 3) {
    return null
  }
  const slot = args[0]?.trim()
  const face = parseNonNegativeInt(args[1])
  const durationSec = parseNonNegativeFloat(args[2])
  if (!slot || face === null || durationSec === null) {
    return null
  }
  return { slot, face, durationSec }
}

/**
 * Command: `[charaFaceFade <slot> <faceId> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,823 / 8,897 JP scripts (20.5%), 6,417 total occurrences
 *   (6,186 standalone + 231 inline inside dialogue lines, 100% exact camelCase)
 *   across all 5 modern eras (`03*` x674, `04*` x1,289, `05*` x121, `91*` x206, `94*` x4,127).
 * - **Arity**: Strictly 3 arguments (`<slot> <faceId> <durationSec>`) across 100%
 *   of all 6,417 hits.
 *
 * ## Semantics
 * - Updates `state.characters[slot].face = face` while preserving all other
 *   slot fields (`charaGraphId`, `basePosition`, `baseName`, `visible`, `alpha`,
 *   `depth`, `scale`).
 * - When the slot is visible on stage and `!ctx.instant` with `durationSec > 0`,
 *   crossfades smoothly from the previous expression to the new expression via
 *   `stage.fadeCharacterFace(slot, face, durationSec, ctx.instant)` (reusing
 *   `CharacterLayer`'s GPU crossfade pipeline with zero texture leaks) and
 *   registers the returned `WaitHandle` on the `'charaFace'` wait channel.
 * - Pre-setting a hidden slot updates the face state without eager texture loads.
 * - Calling `[charaFaceFade]` on an unregistered slot or with malformed args
 *   records a non-fatal gap.
 * - Deterministic under `?step=N` seek and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300030310:L2782` (Part 2 LB3 — first `[charaFaceFade E 5 0.5]` in FGO)
 * - `JP/0300031521:L89` (Part 2 LB3 — `[charaFaceFade B 18 0.4]`)
 * - `JP/0400000110` / `JP/0500010010` (Ordeal Call / Part 2 Finale)
 */
export const charaFaceFadeCommand = registerCommand({
  name: 'charaFaceFade',
  description:
    'Smoothly crossfades a character slot to a new 0-indexed facial expression over <durationSec>.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaFaceFadeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaFaceFade',
        raw,
        'Expected 3 arguments: <slot> <non-negative integer faceId> <non-negative durationSec>',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaFaceFade',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...existing,
      face: parsed.face,
    })

    const handle = ctx.stage?.fadeCharacterFace?.(
      parsed.slot,
      parsed.face,
      parsed.durationSec,
      ctx.instant,
    )
    if (handle) {
      ctx.registerWait('charaFace', handle, parsed.slot)
    }
  },
})
