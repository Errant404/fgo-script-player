import { registerCommand } from '../core/registry.ts'
import { parseEffectArgs } from './effect.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'

/**
 * Command: `[backEffect <effectName> [x,y | posIndex] [H|V|F | scale]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 314 / 8,897 JP scripts (3.5%), 441 total occurrences
 *   (440 standalone lines + 1 inline dialogue occurrence).
 * - **Case**: Strictly camelCase `backEffect` across all 441 hits.
 * - **Arity** (identical parameter grammar to `[effect]` and `[fowardEffect]`):
 *   - 1-arg `[backEffect <name>]`: 314 hits — centered at `(0, 0)`.
 *   - 2-arg `[backEffect <name> <x,y>]` or `[backEffect <name> <posIndex>]`: 116 hits —
 *     Unity stage offset (`+X` right, `+Y` up) or slot position index.
 *   - 3-arg `[backEffect <name> <x,y> <flip>]`: 11 hits (`H` / `V` / `F`).
 * - **Top effect names**: `bit_talk_sparks` (35), `bit_talk_haboob_02` (23),
 *   `bit_talk_valentine_brilliant_fs` (19), `bit_talk_explosion_triple02_bk` (18),
 *   `bit_talk_caligula_np` (11), `bit_talk_29` (10), `bit_talk_14` (10),
 *   `bit_talk_lightning_01t` (9), `bit_talk_helloween01` (7), `bit_talk_fire_fs` (7).
 * - **Companion commands**: `[backEffectStop]` (177 hits), `[backEffectDestroy]` (116 hits),
 *   `[wait backEffect]` (5 hits).
 *
 * ## Semantics
 * Plays a background-plane visual effect via `EffectOverlay.backgroundContainer`,
 * mounted on `PixiStage` ABOVE `backgroundLayer` and BELOW `characterLayer` so
 * characters stand cleanly IN FRONT of active back effects:
 * - Looping back effects persist until `[backEffectStop]` / `[backEffectDestroy]` or
 *   stage reset, and appear immediately on seek/rollback (`ctx.instant`).
 * - One-shot back effects animate on the PixiJS ticker, auto-clean on completion,
 *   register `('backEffect', handle, name)` for `[wait backEffect]`, and snap cleanly
 *   during `ctx.instant` fast-forward.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100041141:L218` (Part 1 London — first appearance `[backEffect bit_talk_lightning_01t]`)
 * - `JP/0100081010:L558` (Part 1 Solomon — 2-arg `[backEffect bit_talk_41 18,168]`)
 * - `JP/0300060651:L113` (Part 2 LB6 — `[backEffect bit_talk_sparks]`)
 * - `JP/0400051510:L296` (Ordeal Call — `[backEffect bit_talk_barrier_gld_normal]`)
 * - `JP/9400050110:L80` (Event Halloween — 2-arg posIndex `[backEffect bit_talk_helloween01 1]`)
 * - `JP/9406961530:L120` (Event — 3-arg flipped `[backEffect bit_talk_rain01 0,0 H]`)
 */
export const backEffectCommand = registerCommand({
  name: 'backEffect',
  description:
    'Plays a background-plane visual effect above the background and behind characters.',
  inspectGap: (args) => inspectProceduralEffectGap(parseEffectArgs(args)?.name),
  execute(ctx, args, raw, line) {
    const parsed = parseEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'backEffect', raw, 'Missing effect name argument')
      return
    }

    const handle = ctx.stage?.playEffect?.({
      name: parsed.name,
      x: parsed.x,
      y: parsed.y,
      flipX: parsed.flipX,
      flipY: parsed.flipY,
      scale: parsed.scale,
      background: true,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('backEffect', handle, parsed.name)
    }
  },
})
