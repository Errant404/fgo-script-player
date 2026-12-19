import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'

export interface ParsedEffectArgs {
  name: string
  x: number
  y: number
  flipX: boolean
  flipY: boolean
  scale: number
}

/**
 * Parses arguments for `[effect <name> [x,y | posIndex] [H|V|F | scale]]`.
 *
 * Supported JP-corpus parameter forms:
 * - 1-arg: `[effect <name>]` -> centered at `(0, 0)`, `flipX = false`, `flipY = false`, `scale = 1`
 * - 2-arg `x,y`: `[effect <name> <x>,<y>]` -> Unity stage offset (`+X` right, `+Y` up)
 * - 2-arg slot position index: `[effect <name> 0..6]` -> canonical `POSITION_LIST` X offset
 * - 3-arg flip flag: `[effect <name> <x,y> H|V|F]` -> `H` horizontal flip, `V` vertical flip, `F` both
 * - 3-arg numeric: `[effect <name> <x,y> <scale>]` or space-separated `<x> <y>`
 */
export function parseEffectArgs(args: string[]): ParsedEffectArgs | null {
  const name = args[0]?.trim()
  if (!name) {
    return null
  }

  let x = 0
  let y = 0
  let flipX = false
  let flipY = false
  let scale = 1

  const arg1 = args[1]?.trim()
  const arg2 = args[2]?.trim()

  if (arg1 !== undefined && arg1.length > 0) {
    if (arg1.includes(',')) {
      const [rawX, rawY] = arg1.split(',')
      const px = Number.parseFloat(rawX ?? '')
      const py = Number.parseFloat(rawY ?? '')
      if (Number.isFinite(px)) x = px
      if (Number.isFinite(py)) y = py
    } else if (arg2 !== undefined && /^-?\d+(?:\.\d+)?$/.test(arg2) && !['H', 'V', 'F'].includes(arg2.toUpperCase())) {
      const px = Number.parseFloat(arg1)
      const py = Number.parseFloat(arg2)
      if (Number.isFinite(px)) x = px
      if (Number.isFinite(py)) y = py
      return { name, x, y, flipX, flipY, scale }
    } else if (/^\d+$/.test(arg1) && Number(arg1) in POSITION_LIST) {
      x = POSITION_LIST[Number(arg1)]
    } else {
      const px = Number.parseFloat(arg1)
      if (Number.isFinite(px)) x = px
    }
  }

  if (arg2 !== undefined && arg2.length > 0) {
    const upper = arg2.toUpperCase()
    if (upper === 'H') {
      flipX = true
    } else if (upper === 'V') {
      flipY = true
    } else if (upper === 'F') {
      flipX = true
      flipY = true
    } else {
      const parsedScale = Number.parseFloat(arg2)
      if (Number.isFinite(parsedScale) && parsedScale > 0) {
        scale = parsedScale
      }
    }
  }

  return { name, x, y, flipX, flipY, scale }
}

/**
 * Command: `[effect <effectName> [x,y | posIndex] [H|V|F]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 3,852 / 8,897 JP scripts (43.3%), 11,105 total occurrences
 *   (11,045 standalone + 60 inline dialogue occurrences, e.g. `JP/0100061141:L210`).
 * - **Case**: Strictly lowercase `effect` across all 11,105 hits.
 * - **Arity**:
 *   - 1-arg `[effect <name>]`: 8,275 hits — centered at `(0, 0)`.
 *   - 2-arg `[effect <name> <x,y>]` (2,181 hits) or `[effect <name> <0|1|2>]` (41 hits):
 *     offset in Unity stage coordinates (`+X` right, `+Y` up) or 3-slot position index.
 *   - 3-arg `[effect <name> <x,y> <flip>]`: 608 hits (`H` horizontal flip x398,
 *     `V` vertical flip x125, `F` both x77, plus 8 rare numeric scale/coord variants).
 * - **Top effect families (999 distinct names)**:
 *   - Impact / sparks: `bit_talk_14` (964), `bit_talk_impactlanding` (315), `bit_talk_13` (108),
 *     `bit_talk_blow02` (73), `bit_talk_rubble` (54).
 *   - Sepia / screen filters: `bit_sepia01_depth_fs` (369), `bit_sepia01` (238),
 *     `bit_sepia01_fade_fs` (99), `bit_talk_noise_gr` (109), `bit_talk_blood_stay` (51).
 *   - Speed lines: `bit_talk_41_fs` (280), `bit_talk_41` (272), `bit_talk_42` (67).
 *   - Slash / combat: `bit_talk_v_slash01` (163), `bit_talk_kengekiall02` (128),
 *     `bit_talk_h_slash01` (110), `bit_talk_v_slash02` (105), `bit_talk_x_slash01` (93),
 *     `bit_talk_claw_red02` (45).
 *   - Explosions / energy / summon: `bit_talk_35` (194), `bit_shot_01` (137),
 *     `bit_talk_explosion_triple02` (115), `bit_talk_06` (108), `bit_talk_07` (108),
 *     `bit_talk_np_buf_02` (93), `bit_talk_snowstorm_01`.
 *
 * ## Semantics
 * Plays a procedural PixiJS v8 visual effect on `effectLayer` (above background and
 * characters, below wipe/flash/fade overlays):
 * - **Looping / atmospheric effects** (`sepia`, `speedlines`, `snow`, `rain`, `aura`,
 *   `noise`, `blood_stay`): persist until `[effectStop]` / `[effectDestroy]` or stage reset;
 *   appear immediately on seek/rollback (`ctx.instant`).
 * - **One-shot combat / burst effects** (`slash`, `impact`, `explosion`, `burst`): animate
 *   smoothly on the PixiJS ticker, auto-cleanup on completion, register `('effect', handle, name)`
 *   for `[wait effect]`, and snap cleanly during `ctx.instant` fast-forward.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1333` & `L1367` (Part 1 Fuyuki — `[effect bit_talk_06]` & `[effect bit_talk_07]`)
 * - `JP/0100000611:L156` (Part 1 Fuyuki — 2-arg posIndex `[effect bit_talk_13 1]`)
 * - `JP/0200010110:L146` (Part 1.5 Shinjuku — `[effect bit_talk_14]`)
 * - `JP/0300012230:L72` (Part 2 LB1 — 3-arg flipped `[effect bit_talk_snowstorm_01 0,0 H]`)
 * - `JP/0400020110:L27` (Ordeal Call I — `[effect bit_sepia01_depth_fs]`)
 * - `JP/9400040210:L81` (Event — `[effect bit_talk_41]`)
 */
export const effectCommand = registerCommand({
  name: 'effect',
  description: 'Plays a visual particle or screen effect on the PixiJS v8 effect layer.',
  inspectGap: (args) => inspectProceduralEffectGap(parseEffectArgs(args)?.name),
  execute(ctx, args, raw, line) {
    const parsed = parseEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'effect', raw, 'Missing effect name argument')
      return
    }

    const handle = ctx.stage?.playEffect?.({
      name: parsed.name,
      x: parsed.x,
      y: parsed.y,
      flipX: parsed.flipX,
      flipY: parsed.flipY,
      scale: parsed.scale,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('effect', handle, parsed.name)
    }
  },
})
