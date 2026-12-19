import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaShadowArgs {
  slot: string
  shadow: boolean
}

/**
 * Parses `[charaShadow <slot> true|false]` arguments.
 *
 * Returns `null` when required arguments are missing or `<enabled>` is neither
 * `true` nor `false` (case-insensitive).
 */
export function parseCharaShadowArgs(args: string[]): ParsedCharaShadowArgs | null {
  if (args.length < 2) {
    return null
  }
  const slot = args[0]?.trim()
  const rawEnabled = args[1]?.trim().toLowerCase()
  if (!slot || (rawEnabled !== 'true' && rawEnabled !== 'false')) {
    return null
  }
  return {
    slot,
    shadow: rawEnabled === 'true',
  }
}

/**
 * Command: `[charaShadow <slot> true|false]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 80 / 8,897 JP scripts (0.9%), 347 total occurrences
 *   (100% standalone, 0 inline; 100% exact case `charaShadow`; 100% 2-arg form).
 * - **Eras**: Part 1 (`01*`: 8 scripts), Part 1.5 (`02*`: 1), Ordeal Call (`04*`: 1),
 *   Interludes (`91*`: 43), Events (`94*`: 27).
 * - **`<slot>` (`arg0`)**: 16 distinct registered slot keys `A`..`P`
 *   (`E` x143, `F` x54, `B` x36, `D` x32, `C` x21, `G` x21, `H` x12, `O` x5,
 *   `L`/`M`/`N` x4, `A`/`P` x3, `I`/`K` x2, `J` x1; 0 unregistered slots).
 * - **`<enabled>` (`arg1`)**: Strictly `true` (204 hits) or `false` (143 hits).
 * - **Ordering**: 170 hits appear before `[charaFadein]` (pre-configuring a
 *   slot as a mystery silhouette before it enters) and 177 hits appear after
 *   `[charaFadein]` (revealing a shadowed character or toggling silhouette on-stage).
 *
 * ## Semantics
 * - Sets `state.characters[slot].shadow = shadow` while preserving all other
 *   slot fields and leaving other slots untouched.
 * - Delegates to `stage.setCharacterShadow(slot, shadow)` on `CharacterLayer`.
 *   While `shadow` is `true`, the character renders as a solid black silhouette
 *   (`tint = 0x000000`), overriding `[charaTalk]` highlight (`0xffffff`) and
 *   dim (`0x808080`) tints while keeping `[charaTalk]` depth sorting intact.
 * - When `shadow` returns to `false`, `CharacterLayer` immediately restores
 *   the active `[charaTalk]` highlight or dim tint.
 * - Calling `[charaShadow]` on an unregistered slot records a non-fatal gap
 *   without creating a ghost slot entry.
 * - Deterministic seek and rollback replay `[charaSet]`, `[charaShadow]`, and
 *   `[charaFadein]` in order, restoring the exact historical shadow state.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000520:L51,L57` — `[charaShadow F true]` before `[charaFadein F 0.1 1]`, then `[charaShadow F false]` (Part 1 Fuyuki)
 * - `JP/0100000610:L47,L60` — `[charaShadow F true]` / `[charaShadow F false]` (Part 1 Fuyuki)
 * - `JP/0200011620:L154` — `[charaShadow H true]` (Part 1.5 Shinjuku)
 * - `JP/0400070230:L19,L212,L221` — `[charaShadow F true]` / `[charaShadow F false]` (Ordeal Call)
 * - `JP/9110050311:L16,L40` — `[charaShadow D true]` / `[charaShadow D false]` (Interlude)
 * - `JP/9400110410:L359,L369` — `[charaShadow H true]` / `[charaShadow H false]` (Event)
 */
export const charaShadowCommand = registerCommand({
  name: 'charaShadow',
  description:
    'Toggles black silhouette (shadow) rendering for a registered character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaShadowArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaShadow',
        raw,
        'Expected 2 arguments: <slot> true|false',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaShadow',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...existing,
      shadow: parsed.shadow,
    })
    ctx.stage?.setCharacterShadow?.(parsed.slot, parsed.shadow)
  },
})
