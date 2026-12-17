import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState } from '../core/types.ts'

/**
 * Standard horizontal slot X offsets (in 1024x576 logical Unity coordinates,
 * origin at horizontal center, +X right, +Y up):
 * - `0` = left (`-256`)
 * - `1` = center (`0`)
 * - `2` = right (`+256`)
 * - `3`..`6` = extended multi-character slots (`-350`, `+350`, `-175`, `+175`)
 */
const POSITION_INDEX_X: Record<number, number> = {
  0: -256,
  1: 0,
  2: 256,
  3: -350,
  4: 350,
  5: -175,
  6: 175,
}

export interface ParsedCharaMoveArgs {
  slot: string
  x: number
  y: number
  durationSec: number
  easing?: string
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
  if (Number.isInteger(num) && num in POSITION_INDEX_X) {
    return { x: POSITION_INDEX_X[num], y: 0 }
  }
  // Rare bare X-offset typos (e.g. `-1256`, `-280`, `-2`).
  return { x: num, y: fallbackY }
}

function parseDurationToken(token: string | undefined): number {
  if (!token) return 0
  const parsed = Number.parseFloat(token.replace(',', '.'))
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

/**
 * Parses `[charaMove]` arguments with corpus-observed edge-case handling:
 * - Standard 3-arg: `[charaMove <slot> <x,y|posIndex> <durationSec>]`
 * - 4-arg with easing: `[charaMove <slot> <x,y|posIndex> <durationSec> <easing>]`
 *   (e.g. `JP/0400030220:L1379` `[charaMove R -10,-230 0.6 easeInOutSine]`)
 * - 4-arg shifted typo: `[charaMove <slot> 0 <x,y> <durationSec>]`
 *   (e.g. `JP/9402490311:L532` `[charaMove D 0 256,50 0.5]`)
 * - 2-arg omitted duration: `[charaMove <slot> <x,y|posIndex>]` -> `durationSec = 0`
 * - Comma-decimal duration typos (e.g. `0,4`, `1,0`, `4,5` in `JP/0300011331:L206`)
 *   -> normalized to `.`
 * - Negative duration typos -> clamped to `0`; no upper duration cap (up to `240.0s`).
 */
export function parseCharaMoveArgs(
  args: string[],
  slotState: CharacterSlotState,
): ParsedCharaMoveArgs {
  const slot = args[0] ?? slotState.slot
  const fallbackX =
    slotState.x ?? POSITION_INDEX_X[slotState.basePosition] ?? 0
  const fallbackY = slotState.y ?? 0

  // 4-arg shifted form: `[charaMove D 0 256,50 0.5]`
  if (args.length >= 4 && args[2]?.includes(',')) {
    const pos = parsePositionToken(args[2], fallbackX, fallbackY)
    const durationSec = parseDurationToken(args[3])
    return { slot, x: pos.x, y: pos.y, durationSec }
  }

  const pos =
    args[1] !== undefined
      ? parsePositionToken(args[1], fallbackX, fallbackY)
      : { x: fallbackX, y: fallbackY }
  const durationSec = parseDurationToken(args[2])
  const easing = args[3]?.trim() || undefined

  return { slot, x: pos.x, y: pos.y, durationSec, easing }
}

/**
 * Command: `[charaMove <slot> <x,y|posIndex> <durationSec> [easing]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5,174 / 8,897 JP scripts (58.2%), 34,771 total occurrences
 *   (34,205 standalone + 566 inline inside dialogue lines).
 * - **Arities**:
 *   - 3-arg `[charaMove <slot> <pos> <durationSec>]` (34,676 hits) — standard form.
 *   - 4-arg (86 hits): optional easing name (`easeInOutSine`, `easeOutSine`, `easeOutQuad`,
 *     `easeOutCubic`, `easeOutQuart`, e.g. `JP/0400030220:L1379`) or rare shifted
 *     `[charaMove <slot> 0 <x,y> <durationSec>]` typo (`JP/9402490311:L532`).
 *   - 2-arg (9 hits) — omitted duration -> immediate snap (`durationSec = 0`).
 * - **Position forms**:
 *   - Explicit `x,y` Unity offsets (33,423 hits): horizontal center origin, `+X` right, `+Y` up
 *     (including off-stage slide-out coordinates such as `-1000,0`).
 *   - Slot indices (1,347 hits): `0` (`-256,0`, 166), `1` (`0,0`, 1,014), `2` (`+256,0`, 141),
 *     plus extended `3..6` (24) and rare bare X offsets.
 * - **Duration**: `0` (39 hits) up to `240.0s` (`JP/9413662310:L438`), no artificial upper cap;
 *   comma-decimal typos (`0,4`, `1,0`) normalized to `.`.
 *
 * ## Semantics
 * Translates a registered character slot on the PixiJS v8 `characterLayer` from its
 * current `(x, y)` to target `(toX, toY)` over `durationSec` seconds on the PixiJS ticker.
 * Position tweens run independently of alpha tweens so simultaneous `[charaFadeout]` +
 * `[charaMove]` slide-outs compose smoothly.
 *
 * Updates the slot's `(x, y)` in runtime state even if the character is currently hidden
 * so a subsequent 2-arg `[charaFadein]` uses the updated coordinates. Registers a
 * `("charaMove", handle, slot)` wait handle for `[wait charaMove <slot>]` and snaps
 * immediately during seek/rollback (`ctx.instant === true`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L620` — `[charaMove A 2 1]` (Part 1 Fuyuki, slot index `2` right over 1s)
 * - `JP/0100070931:L706` — inline `[charaMove H 0,0 0.4]` inside dialogue line
 * - `JP/0200010110:L102` — Part 1.5 Shinjuku timed `x,y` translation
 * - `JP/0300011331:L206` — `[charaMove C 0,-50 0,4]` (Part 2 LB1 comma-decimal duration)
 * - `JP/0400030220:L1379` — `[charaMove R -10,-230 0.6 easeInOutSine]` (Ordeal Call 4-arg easing)
 * - `JP/9402490311:L532` — `[charaMove D 0 256,50 0.5]` (Event 4-arg shifted typo)
 */
export const charaMoveCommand = registerCommand({
  name: 'charaMove',
  description: 'Translates a character slot to target (x, y) or slot index on PixiJS v8.',
  execute(ctx, args, raw, line) {
    const slot = args[0]
    if (!slot) {
      ctx.recordGap(line, 'charaMove', raw, 'Missing character slot argument')
      return
    }

    const slotState = ctx.getState().characters[slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaMove',
        raw,
        `Unknown character slot "${slot}" (not registered via [charaSet])`,
      )
      return
    }

    const parsed = parseCharaMoveArgs(args, slotState)

    ctx.setCharacterSlot(slot, {
      ...slotState,
      x: parsed.x,
      y: parsed.y,
    })

    if (ctx.stage?.moveCharacter) {
      const handle = ctx.stage.moveCharacter({
        slot,
        toX: parsed.x,
        toY: parsed.y,
        durationSec: parsed.durationSec,
        easing: parsed.easing,
        instant: ctx.instant,
      })
      ctx.registerWait('charaMove', handle, slot)
    }
  },
})
