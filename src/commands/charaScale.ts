import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaScaleArgs {
  slot: string
  scale: number
}

/**
 * Parses `[charaScale <slot> <scale>]` arguments.
 *
 * Returns `null` when required arguments are missing or `<scale>` is not a
 * finite non-negative number. No artificial upper clamp is applied (JP corpus
 * uses scales from `0` up to `20.0`).
 */
export function parseCharaScaleArgs(args: string[]): ParsedCharaScaleArgs | null {
  const slot = args[0]?.trim()
  const rawScale = args[1]?.trim()
  if (!slot || !rawScale) {
    return null
  }
  const parsed = Number.parseFloat(rawScale.replace(',', '.'))
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null
  }
  return { slot, scale: parsed }
}

/**
 * Command: `[charaScale <slot> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,741 / 8,897 JP scripts (53.3%), 60,773 total occurrences
 *   (60,761 standalone + 12 inline; 100% exact case `charaScale`; 100% 2-arg form).
 * - **Eras**: All 7 eras — Part 1 (`01*`: 52), Part 1.5 (`02*`: 104),
 *   Part 2 (`03*`: 698), Ordeal Call (`04*`: 520), Part 2 Finale (`05*`: 45),
 *   Interludes (`91*`: 304), Events (`94*`: 3,018).
 * - **Scale distribution**: Non-negative floats from `0` (2 hits) up to `20.0`
 *   (0 negative values, 0 non-numeric values): `1.2` (15,902), `1.0` (13,886),
 *   `1.1` (5,048), `1.3` (4,939), `1.4` (4,812), `1.01` (3,614), `1.5` (1,854),
 *   `0.9` (1,298), `1.05` (1,203), `0.8` (1,041), `2.0` (885).
 *
 * ## Semantics
 * - Updates `state.characters[slot].scale = scale` when the slot is registered,
 *   preserving all other slot fields (`charaGraphId`, `x`, `y`, `depth`, `face`,
 *   `shadow`, `filter`, `visible`, `alpha`).
 * - Delegates to `stage.setCharacterScale(slot, scale)` on `CharacterLayer`,
 *   which composes multiplicatively with `svtScript.scale` and HD texture
 *   normalization (`baseScale * entry.scale * svtScale`) inside `layoutCharaFigureSprite`.
 * - May be called before `[charaFadein]` (pre-configuring the slot's entry scale)
 *   or after `[charaFadein]` (rescaling the live sprite immediately).
 * - Resets to `1` when `[charaSet]` reassigns the slot to a new character.
 * - Deterministic seek and rollback replay `[charaScale]` in exact order.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060420:L320` — `[charaScale ...]` (Part 1 Camelot, first appearance)
 * - `JP/0100071221:L340` — inline `[charaScale G 1.12]` mid-dialogue (Part 1 Babylonia)
 * - `JP/0300122060:L109` — inline `[charaScale B 1.0]` mid-dialogue (Part 2)
 * - `JP/0400042350:L1855` — inline `[charaScale P 1.0]` mid-dialogue (Ordeal Call)
 * - `JP/9400660110:L209` — inline `[charaScale D 1.2]` -> `[charaScale D 1.4]` (Event close-up gag)
 */
export const charaScaleCommand = registerCommand({
  name: 'charaScale',
  description:
    'Sets the uniform display scale multiplier for a character slot on the PixiJS v8 stage.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaScaleArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaScale',
        raw,
        'Expected 2 arguments: <slot> <non-negative number scale>',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (existing) {
      ctx.setCharacterSlot(parsed.slot, {
        ...existing,
        scale: parsed.scale,
      })
    }

    ctx.stage?.setCharacterScale?.(parsed.slot, parsed.scale)
  },
})
