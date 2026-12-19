import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import { parseCharaEffectArgs } from './charaEffect.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'

/**
 * Command: `[charaBackEffect <slot> <effectName> [x,y] [H|V|F | scale]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 202 / 8,897 JP scripts, 298 total occurrences (100% standalone,
 *   100% exact case `charaBackEffect`) across 6 eras
 *   (`01*` x8, `02*` x10, `03*` x13, `04*` x13, `91*` x9, `94*` x149).
 * - **Arities**:
 *   - 2-arg `[charaBackEffect <slot> <name>]`: 252 hits (84.6%) — anchored at `<slot>`'s
 *     current stage position on the background effect plane behind character portraits.
 *   - 3-arg `[charaBackEffect <slot> <name> <x,y>]`: 39 hits (13.1%, e.g.
 *     `JP/0300032040:L260`, `JP/0400050720:L317`) — relative Unity offset (`+X` right, `+Y` up).
 *   - 4-arg `[charaBackEffect <slot> <name> <x,y> <H|V|F>]`: 7 hits (2.3%, e.g.
 *     `JP/0300132241:L1109`, `JP/9408251610:L273-L274`, `JP/9409951110:L350`) —
 *     horizontal/vertical/both flip flags.
 * - **Top effect families**: `bit_talk_blood_aura_back_fs` (31),
 *   `bit_talk_water_aura02_back` (22), `bit_talk_41_black_out` (12),
 *   `bit_talk_blk_fire_aura` (11), `bit_talk_radiallight01` (9),
 *   `bit_talk_charge_aura_04` (9), `bit_talk_radiallight02_big` (9),
 *   `bit_talk_charge_aura_05` (9), `bit_talk_charge_aura_set` (8),
 *   `bit_talk_rakurai01` (8), `bit_talk_magicalchange_back` (7), `bit_talk_black_fog` (7).
 *
 * ## Semantics
 * Anchors a procedural PixiJS v8 visual effect on `EffectOverlay.backgroundContainer`
 * (strictly behind `characterLayer` portraits and above `backgroundLayer`) at the target
 * character slot's current stage position (`liveSprite -> state.characters[slot] -> (0, 0)`),
 * plus any explicit `(offsetX, offsetY)` and flip/scale flags. Registers the returned
 * `WaitHandle` on `'charaBackEffect'` keyed by `(slot, effectName)` and resets cleanly
 * under seek/rollback (`ctx.instant`). Records a non-fatal gap when `<slot>` or `<effectName>`
 * is missing.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100061811:L245` (Part 1 Camelot — first appearance in FGO: `[charaBackEffect E bit_talk_11]`)
 * - `JP/0200040330:L82` (Part 1.5 Salem — `[charaBackEffect C bit_talk_36_back]`)
 * - `JP/0300032040:L260` (Part 2 LB3 — 3-arg `[charaBackEffect H bit_talk_blood_aura_back 0,-85]`)
 * - `JP/0300132241:L1109` (Part 2 LB7 — 4-arg `[charaBackEffect G bit_talk_blood_splash 400,0 H]`)
 * - `JP/0400050720:L317` (Ordeal Call — 3-arg `[charaBackEffect D bit_talk_charge_aura_set 0,-250]`)
 * - `JP/9408251610:L274` (Event — 4-arg `[charaBackEffect C bit_talk_blood_aura_back_fs 0,0 V]`)
 */
export const charaBackEffectCommand = registerCommand({
  name: 'charaBackEffect',
  description:
    'Plays a visual effect anchored to a character slot on the background plane behind characters.',
  inspectGap: (args) =>
    inspectProceduralEffectGap(parseCharaEffectArgs(args)?.name, true),
  execute(ctx, args, raw, line) {
    const parsed = parseCharaEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaBackEffect',
        raw,
        `Missing [charaBackEffect] slot or effect name: ${raw}`,
      )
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
      anchorX = charaState.x ?? (POSITION_LIST[charaState.basePosition] ?? 0)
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
      background: true,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('charaBackEffect', handle, parsed.slot, parsed.name)
    }
  },
})
