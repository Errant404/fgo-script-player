import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState, CommandContext } from '../core/types.ts'

/**
 * Replaces a character/image/scene/equip slot definition in runtime state and
 * clears any previously displayed PixiJS sprite/filter/scale/shadow on that slot.
 */
export function replaceCharacterSlotDefinition(
  ctx: CommandContext,
  slotState: CharacterSlotState,
): void {
  const prevVisible =
    (ctx.getState().characters[slotState.slot]?.visible ?? false) ||
    (ctx.stage?.getCharacterSprites?.()?.[slotState.slot]?.visible ?? false)
  ctx.setCharacterSlot(slotState.slot, slotState)
  if (prevVisible) {
    ctx.stage?.fadeOutCharacter?.({
      slot: slotState.slot,
      durationSec: 0,
      instant: true,
    })
  }
  ctx.stage?.setCharacterFilter?.(slotState.slot, null)
  ctx.stage?.setCharacterScale?.(slotState.slot, 1)
  ctx.stage?.setCharacterShadow?.(slotState.slot, false)
}

export type BasePosition = 0 | 1 | 2

export interface ParsedCharaSetArgs {
  slot: string
  charaGraphId: string
  basePosition: BasePosition
  baseName: string
  invalidPosition?: string
}

/**
 * Parses `[charaSet <slot> <charaGraphId> <basePosition> [baseName...]]` arguments.
 *
 * Returns `null` when fewer than 3 required arguments are provided.
 */
export function parseCharaSetArgs(args: string[]): ParsedCharaSetArgs | null {
  if (args.length < 3) {
    return null
  }
  const slot = args[0]
  const charaGraphId = args[1]
  const rawPos = args[2]
  if (!slot || !charaGraphId) {
    return null
  }

  let basePosition: BasePosition = 1
  let invalidPosition: string | undefined
  if (rawPos === '0') {
    basePosition = 0
  } else if (rawPos === '1') {
    basePosition = 1
  } else if (rawPos === '2') {
    basePosition = 2
  } else {
    invalidPosition = rawPos
  }

  const baseName = args.length > 3 ? args.slice(3).join(' ') : ''
  return {
    slot,
    charaGraphId,
    basePosition,
    baseName,
    invalidPosition,
  }
}

/**
 * Creates a fresh hidden character slot state with default transform and expression fields.
 */
export function createCharacterSlotState(
  parsed: Pick<ParsedCharaSetArgs, 'slot' | 'charaGraphId' | 'basePosition' | 'baseName'>,
): CharacterSlotState {
  return {
    slot: parsed.slot,
    charaGraphId: parsed.charaGraphId,
    basePosition: parsed.basePosition,
    baseName: parsed.baseName,
    visible: false,
    alpha: 0,
    face: 0,
    depth: 0,
    scale: 1,
  }
}

/**
 * Command: `[charaSet]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,842 / 8,897 JP scripts (99.4%), 98,732 total occurrences.
 * - **Syntax**: `[charaSet <slot> <charaGraphId> <basePosition> [baseName...]]`
 *   (exact case `charaSet` in 100% of occurrences).
 * - **Arities**:
 *   - 4-arg standard form: 98,726 hits (e.g. `[charaSet A 98001000 0 マシュ]`).
 *   - 3-arg form with empty `baseName`: 4 hits (e.g. `JP/9120090110:L257`, `JP/9400050110:L85`).
 *   - 6-arg form with multi-word `baseName`: 2 hits (`JP/9170100120:L11` & `JP/9170100121:L11`:
 *     `[charaSet F 98016000 1 ローマ兵 or 連合兵]`). All tokens from index 3 onward are joined with `' '`.
 * - **Slot keys**: 29 distinct string keys across the JP corpus (`A`–`Z`, plus 3 script-specific
 *   keys: `?` in `JP/0200030220:L10`, `Ā` in `JP/9401530510:L425`, and `C195` in `JP/9406900110:L11`).
 *   Stored verbatim as string keys in `state.characters`.
 * - **`charaGraphId`**: Always stored as a string (never coerced to a number) to preserve
 *   6/7/8/10/11-digit identifiers and leading zeros (e.g. `00000000000` in `JP/9408790510:L10`).
 * - **`basePosition`**: Strictly `0` (left, 403 hits), `1` (center, 97,458 hits), or `2` (right, 871 hits).
 *   Serves as the slot's default horizontal position when subsequent display commands omit a position.
 * - **Inline occurrences**: 4 hits embedded inside dialogue lines (`JP/0200040830:L581`,
 *   `JP/0300031110:L1623`, `JP/9150300180:L778`, `JP/9405340710:L573`).
 *
 * ## Semantics
 * - Registers a character definition in `state.characters[slot]` in a hidden initial state
 *   (`visible: false`, `alpha: 0`, `face: 0`, `depth: 0`, `scale: 1`).
 * - **Mid-script re-assignment**: Re-invoking `[charaSet]` on an existing slot cleanly replaces
 *   the slot record and resets its visibility, alpha, expression, depth, and scale to defaults
 *   (used for name reveals such as `？？？` -> `マシュ`, costume/form swaps, or reusing a slot
 *   for a different character).
 * - **Deferred asset loading**: Never triggers eager texture or metadata network requests for
 *   hidden slots; textures are fetched only when a display command makes the slot visible.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L6-L11` (Part 1 Fuyuki Prologue — `0`/`1`/`2` basePositions across slots `A`–`F`)
 * - `JP/0100000011:L6,L142,L190,L204` (Part 1 Fuyuki — mid-script name & position re-assignment)
 * - `JP/0200010110:L296,L311,L324` (Part 1.5 Shinjuku — slot `G` reassigned across 3 `charaGraphId`s)
 * - `JP/0300000210:L11-L12,L162-L163` (Part 2 Prologue — 10-digit IDs & mid-script slot reuse)
 * - `JP/0400000110:L16,L1198,L1528` (Ordeal Call Prologue — 22 slots & slot `I` reassigned twice)
 * - `JP/9400050110:L85` (Event — 3-arg form with empty `baseName`: `[charaSet D 98006200 1]`)
 * - `JP/9170100120:L11` (Interlude — multi-word `baseName`: `[charaSet F 98016000 1 ローマ兵 or 連合兵]`)
 */
export const charaSetCommand = registerCommand({
  name: 'charaSet',
  description:
    'Registers or replaces a character slot definition (hidden until displayed, zero eager texture fetches).',
  collectPreload(args, c) {
    const parsed = parseCharaSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, { charaGraphId: parsed.charaGraphId })
    }
  },
  execute(ctx, args, raw, line) {
    const parsed = parseCharaSetArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaSet',
        raw,
        'Missing required arguments (<slot> <charaGraphId> <basePosition>)',
      )
      return
    }
    if (parsed.invalidPosition !== undefined) {
      ctx.recordGap(
        line,
        'charaSet',
        raw,
        `Unexpected basePosition "${parsed.invalidPosition}", defaulting to 1`,
      )
    }
    replaceCharacterSlotDefinition(ctx, createCharacterSlotState(parsed))
  },
})
