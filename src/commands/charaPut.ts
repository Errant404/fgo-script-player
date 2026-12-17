import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState } from '../core/types.ts'

export interface ParsedCharaPutArgs {
  slot: string
  x: number
  y: number
}

function parsePositionToken(
  token: string,
  fallbackX: number,
  fallbackY: number,
): { x: number; y: number } {
  if (token.includes(',')) {
    const [rawX, rawY] = token.split(',')
    const x = Number.parseFloat(rawX)
    const y = Number.parseFloat(rawY)
    return {
      x: Number.isFinite(x) ? x : fallbackX,
      y: Number.isFinite(y) ? y : fallbackY,
    }
  }
  const num = Number.parseFloat(token)
  if (!Number.isFinite(num)) {
    return { x: fallbackX, y: fallbackY }
  }
  if (Number.isInteger(num) && num in POSITION_LIST) {
    return { x: POSITION_LIST[num], y: 0 }
  }
  return { x: num, y: fallbackY }
}

/**
 * Parses `[charaPut <slot> <x,y | posIndex>]` arguments with corpus-observed
 * edge-case handling:
 * - Standard 2-arg: `[charaPut A 2]`, `[charaPut F 1]`, `[charaPut R 2500,2500]`
 * - Space-after-comma 3-arg typo: `[charaPut H 1200, 1200]` (`JP/0300130120:L541`)
 * - Space-separated `x y` 3-arg typo: `[charaPut V 2000 2500]` (`JP/9407620110:L72`)
 * - Stray trailing token on 3-arg typos: `[charaPut C 0,400 0]`, `[charaPut H 2 0.4]`,
 *   `[charaPut X 0,-200 FAST]` -> ignores trailing token cleanly.
 */
export function parseCharaPutArgs(
  args: string[],
  slotState: CharacterSlotState,
): ParsedCharaPutArgs | null {
  const slot = args[0]?.trim()
  const rawPos = args[1]?.trim()
  if (!slot || !rawPos) {
    return null
  }

  const fallbackX = slotState.x ?? POSITION_LIST[slotState.basePosition] ?? 0
  const fallbackY = slotState.y ?? 0

  // Space-after-comma typo: `[charaPut H 1200, 1200]`
  if (rawPos.endsWith(',') && args[2] !== undefined) {
    const pos = parsePositionToken(
      `${rawPos}${args[2].trim()}`,
      fallbackX,
      fallbackY,
    )
    return { slot, x: pos.x, y: pos.y }
  }

  // Space-separated off-stage coordinate typo: `[charaPut V 2000 2500]`
  if (
    !rawPos.includes(',') &&
    args.length >= 3 &&
    args[2] !== undefined &&
    !(Number.isInteger(Number(rawPos)) && Number(rawPos) in POSITION_LIST)
  ) {
    const px = Number.parseFloat(rawPos)
    const py = Number.parseFloat(args[2])
    if (Number.isFinite(px) && Number.isFinite(py)) {
      return { slot, x: px, y: py }
    }
  }

  const pos = parsePositionToken(rawPos, fallbackX, fallbackY)
  return { slot, x: pos.x, y: pos.y }
}

/**
 * Command: `[charaPut <slot> <x,y | posIndex>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5,075 / 8,897 JP scripts (57.0%), 44,655 total occurrences
 *   (44,526 standalone + 129 inline inside dialogue lines) across all eras
 *   (`01*` x68, `02*` x169, `03*` x784, `04*` x410, `05*` x40, `91*` x433, `94*` x3,171).
 * - **Arities**: 2-arg (44,646 hits), plus 9 rare 3-arg script typos
 *   (`1200, 1200`, `2000 2500`, stray trailing duration/token).
 * - **Position forms**:
 *   - Canonical `POSITION_LIST` slot indices (`0..6`, e.g. `1` x12,877, `2` x177, `0` x101).
 *   - Explicit `x,y` Unity offsets (`0,0`, `0,-200`, `300,0`) including off-stage
 *     parking idioms for dummy effect slots (`1200,1200` x7,668, `2000,2000` x4,943,
 *     `2000,2500` x3,448, `2500,2500` x1,261, `0,-10000` x253).
 *
 * ## Semantics
 * - Instantly sets a registered character slot's `(x, y)` coordinates in runtime
 *   state **without** mutating `visible` or `alpha` and without eagerly fetching
 *   textures for hidden slots.
 * - If the slot is already mounted on `CharacterLayer`, immediately snaps its
 *   sprite position (`durationSec: 0, instant: true`) to `(x, y)`.
 * - Hidden slots retain their placed `(x, y)` for subsequent `[charaEffect]`,
 *   2-arg `[charaFadein]`, or `[charaSpecialEffect ... appearance]` commands.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100041241:L228-L229` (`[charaPut A 2]`, `[charaPut E 0]` — Part 1 London, first appearance)
 * - `JP/0100050720:L194` (`[charaPut F 0]` before `[charaSpecialEffect F appearance 0 1.0]` — Part 1 America)
 * - `JP/0200010211:L17` (`[charaPut F 1]` before `[charaEffect F bit_talk_10_LowLevel]` — Part 1.5 Shinjuku)
 * - `JP/0300010210:L19` (`[charaPut H 1]` before `[charaEffect H bit_talk_snowstorm_02]` — Part 2 LB1)
 * - `JP/0400020131:L71,L78` (`[charaPut R 1]` -> `[charaPut R 2500,2500]` off-stage parking — Ordeal Call I)
 */
export const charaPutCommand = registerCommand({
  name: 'charaPut',
  description:
    'Instantly positions a registered character slot at (x, y) or slot index without changing visibility.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot || args[1] === undefined) {
      ctx.recordGap(
        line,
        'charaPut',
        raw,
        'Missing required <slot> or <position> argument for [charaPut]',
      )
      return
    }

    const slotState = ctx.getState().characters[slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaPut',
        raw,
        `Unknown character slot "${slot}" (not registered via [charaSet])`,
      )
      return
    }

    const parsed = parseCharaPutArgs(args, slotState)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaPut',
        raw,
        `Invalid arguments for [charaPut]: ${raw}`,
      )
      return
    }

    ctx.setCharacterSlot(slot, {
      ...slotState,
      x: parsed.x,
      y: parsed.y,
    })

    // Snap live sprite position immediately if already mounted on stage; never mounts hidden slots.
    ctx.stage?.moveCharacter?.({
      slot,
      toX: parsed.x,
      toY: parsed.y,
      durationSec: 0,
      instant: true,
    })
  },
})
