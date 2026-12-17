import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaEffectArgs {
  slot: string
  name: string
  offsetX: number
  offsetY: number
  flipX: boolean
  flipY: boolean
  scale: number
}

// Verified FGO Unity 1024x576 logical stage horizontal slot table (POSITION_LIST):
// 0=-256 (left), 1=0 (center), 2=+256 (right), 3=-438 (outer-left),
// 4=-512 (edge-left), 5=+438 (outer-right), 6=+512 (edge-right).
const POSITION_LIST_X: Record<number, number> = {
  0: -256,
  1: 0,
  2: 256,
  3: -438,
  4: -512,
  5: 438,
  6: 512,
}

/**
 * Parses arguments for `[charaEffect <slot> <effectName> [x,y | posIndex] [H|V|F | scale]]`.
 *
 * Supported JP-corpus parameter forms:
 * - 2-arg: `[charaEffect <slot> <effectName>]` -> anchored at slot position with `(0, 0)` offset
 * - 3-arg `x,y`: `[charaEffect <slot> <effectName> <x>,<y>]` -> relative Unity offset (`+X` right, `+Y` up)
 * - 3-arg numeric: `[charaEffect <slot> <effectName> <posIndex|x>]`
 * - 4-arg flip flag: `[charaEffect <slot> <effectName> <x,y> H|V|F]` -> `H` horizontal, `V` vertical, `F` both
 */
export function parseCharaEffectArgs(args: string[]): ParsedCharaEffectArgs | null {
  const slot = args[0]?.trim()
  const name = args[1]?.trim()
  if (!slot || !name) {
    return null
  }

  let offsetX = 0
  let offsetY = 0
  let flipX = false
  let flipY = false
  let scale = 1

  const arg2 = args[2]?.trim()
  const arg3 = args[3]?.trim()

  if (arg2 !== undefined && arg2.length > 0) {
    if (arg2.includes(',')) {
      const [rawX, rawY] = arg2.split(',')
      const px = Number.parseFloat(rawX ?? '')
      const py = Number.parseFloat(rawY ?? '')
      if (Number.isFinite(px)) offsetX = px
      if (Number.isFinite(py)) offsetY = py
    } else {
      const num = Number.parseFloat(arg2)
      if (Number.isFinite(num)) {
        offsetX = num in POSITION_LIST_X ? POSITION_LIST_X[num] : num
      }
    }
  }

  if (arg3 !== undefined && arg3.length > 0) {
    const upper = arg3.toUpperCase()
    if (upper === 'H') {
      flipX = true
    } else if (upper === 'V') {
      flipY = true
    } else if (upper === 'F') {
      flipX = true
      flipY = true
    } else {
      const parsedScale = Number.parseFloat(arg3)
      if (Number.isFinite(parsedScale) && parsedScale > 0) {
        scale = parsedScale
      }
    }
  }

  return { slot, name, offsetX, offsetY, flipX, flipY, scale }
}

/**
 * Command: `[charaEffect <slot> <effectName> [x,y] [H|V|F]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,848 / 8,897 JP scripts (54.5%), 17,900 total occurrences
 *   (17,785 standalone + 115 inline dialogue occurrences, e.g. `JP/0100052231:L44`,
 *   `JP/0200011510:L1643`; 100% exact case `charaEffect`).
 * - **Arity**:
 *   - 2-arg `[charaEffect <slot> <name>]`: 15,280 hits
 *   - 3-arg `[charaEffect <slot> <name> <x,y | num>]`: 1,926 hits
 *   - 4-arg `[charaEffect <slot> <name> <x,y> <H|V|F>]`: 694 hits (`H` x482, `V` x143, `F` x64)
 * - **Top effect families (1,150 distinct names)**:
 *   - Communication/hologram scanlines: `bit_talk_10_LowLevel` (2,197), `bit_talk_10` (254),
 *     `bit_talk_10_LowLevel_depth` (180)
 *   - Quick-move / aura / charge: `bit_talk_quickmove` (852), `bit_talk_06` (567),
 *     `bit_talk_36` (370), `bit_talk_charge_red` (173)
 *   - Impact / combat: `bit_talk_14` (513), `bit_talk_impactlanding` (367), `bit_talk_13` (288),
 *     `bit_talk_11` (281)
 *   - Speedlines / sepia: `bit_talk_41_fs` (356), `bit_talk_41` (349), `bit_talk_42` (162),
 *     `bit_sepia01_depth_fs` (268)
 *
 * ## Semantics
 * Anchors a procedural PixiJS v8 visual effect on `EffectOverlay` at the target character slot's
 * current stage position (`live sprite position -> character state position -> (0, 0)` for
 * unmounted dummy effect slots such as `98115000`), plus any explicit `(offsetX, offsetY)`.
 * Registers the returned `WaitHandle` on `'charaEffect'` keyed by `(slot, effectName)` and
 * resets cleanly under seek/rollback (`ctx.instant`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000410:L20` (Part 1 Fuyuki — first appearance in FGO: `[charaEffect F bit_talk_12]`)
 * - `JP/0100000841:L81` (Part 1 Fuyuki — `[charaEffect A bit_talk_14]` on Mash)
 * - `JP/0200010110:L50` (Part 1.5 Shinjuku — `[charaEffect F bit_talk_10_LowLevel]`)
 * - `JP/0300010210:L20` (Part 2 LB1 — `[charaEffect H bit_talk_snowstorm_02]`)
 * - `JP/0400020421:L59` (Ordeal Call I — 4-arg `[charaEffect S bit_talk_strike_02 0,0 H]`)
 * - `JP/9400110111:L56` (Event — `[charaEffect]` anchored on character slot)
 */
export const charaEffectCommand = registerCommand({
  name: 'charaEffect',
  description: 'Plays a visual effect anchored to a character slot on the PixiJS v8 effect layer.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'charaEffect', raw, `Missing [charaEffect] slot or effect name: ${raw}`)
      return
    }

    const liveSprite = ctx.stage?.getCharacterSprites?.()?.[parsed.slot]
    const charaState = ctx.getState().characters[parsed.slot]

    let anchorX = 0
    let anchorY = 0
    if (liveSprite) {
      anchorX = liveSprite.x
      anchorY = liveSprite.y
    } else if (charaState) {
      anchorX = charaState.x ?? (POSITION_LIST_X[charaState.basePosition] ?? 0)
      anchorY = charaState.y ?? 0
    }

    const handle = ctx.stage?.playEffect?.({
      name: parsed.name,
      slot: parsed.slot,
      x: anchorX + parsed.offsetX,
      y: anchorY + parsed.offsetY,
      flipX: parsed.flipX,
      flipY: parsed.flipY,
      scale: parsed.scale,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('charaEffect', handle, parsed.slot, parsed.name)
    }
  },
})
