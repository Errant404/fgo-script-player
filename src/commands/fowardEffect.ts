import { registerCommand } from '../core/registry.ts'
import { parseEffectArgs } from './effect.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'

/**
 * Command: `[fowardEffect <effectName> [x,y | posIndex] [H|V|F | scale]]`
 * (Exact FGO command spelling without the first `r`.)
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,320 / 8,897 JP scripts (26.1%), 5,232 total occurrences
 *   (5,199 standalone + 33 inline dialogue occurrences).
 * - **Case**: Strictly camelCase `fowardEffect` across all 5,232 hits.
 * - **Arity** (identical parameter grammar to `[effect]`):
 *   - 1-arg `[fowardEffect <name>]`: 3,911 hits — centered at `(0, 0)`.
 *   - 2-arg `[fowardEffect <name> <x,y>]` or `[fowardEffect <name> <0|1|2>]`: 1,068 hits —
 *     Unity stage offset (`+X` right, `+Y` up) or 3-slot position index (`0=-256`, `1=0`, `2=256`).
 *   - 3-arg `[fowardEffect <name> <x,y> <flip>]`: 253 hits (`H` x173, `V` x60, `F` x20).
 * - **Top effect names**: `bit_talk_14` (584), `bit_talk_quickmove` (561), `bit_talk_35` (224),
 *   `bit_talk_41_fs` (111), `bit_talk_impactlanding` (104), `bit_talk_noise_gr` (102),
 *   `bit_talk_explosion_triple02` (92), `bit_talk_blow02` (85), `bit_talk_smoke_pon` (65),
 *   `bit_talk_13` (64), `bit_talk_41` (51), `bit_talk_v_slash01` (45), `bit_talk_h_slash01_fs` (45).
 * - **Companion commands**: `[wait fowardEffect]` (342 hits), `[fowardEffectStop]` (896 hits),
 *   `[fowardEffectDestroy]` (1,034 hits).
 *
 * ## Semantics
 * Plays a foreground visual effect via `EffectOverlay.foregroundContainer`, mounted in
 * `effectLayer` ABOVE characters, communication holograms, and wipes (below flash/fade):
 * - Looping foreground effects (`sepia`, `speedlines`, `snow`, `rain`, `aura`, `noise`,
 *   `blood_stay`) persist until `[fowardEffectStop]` / `[fowardEffectDestroy]` or stage reset,
 *   and appear immediately on seek/rollback (`ctx.instant`).
 * - One-shot foreground effects (`slash`, `impact`, `explosion`, `burst`) animate on the
 *   PixiJS ticker, auto-clean on completion, register `('fowardEffect', handle, name)` for
 *   `[wait fowardEffect]`, and snap cleanly during `ctx.instant` fast-forward.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1405` (Part 1 Fuyuki — first appearance `[fowardEffect bit_chapterstart00]`)
 * - `JP/0100000841:L40` (Part 1 Fuyuki — 2-arg posIndex `[fowardEffect bit_talk_36 1]`)
 * - `JP/0200011010:L63` (Part 1.5 Shinjuku — `[fowardEffect bit_talk_quickmove]`)
 * - `JP/0300021031:L24` (Part 2 LB2 — 3-arg flipped `[fowardEffect bit_talk_42 0,0 H]`)
 * - `JP/0400020131:L131` (Ordeal Call I — `[fowardEffect bit_talk_ichimon01wh 0,-50]`)
 * - `JP/9400210411:L113` (Event — `[fowardEffect bit_talk_14]`)
 */
export const fowardEffectCommand = registerCommand({
  name: 'fowardEffect',
  description:
    'Plays a foreground visual particle or screen effect above characters and wipes.',
  inspectGap: (args) => inspectProceduralEffectGap(parseEffectArgs(args)?.name),
  execute(ctx, args, raw, line) {
    const parsed = parseEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'fowardEffect', raw, 'Missing effect name argument')
      return
    }

    const handle = ctx.stage?.playEffect?.({
      name: parsed.name,
      x: parsed.x,
      y: parsed.y,
      flipX: parsed.flipX,
      flipY: parsed.flipY,
      scale: parsed.scale,
      foreground: true,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('fowardEffect', handle, parsed.name)
    }
  },
})
