import { registerCommand } from '../core/registry.ts'
import { parseEffectStopArgs } from './effectStop.ts'

/**
 * Command: `[fowardEffectStop [effectName]]`
 * (Exact FGO command spelling without the first `r`.)
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 634 / 8,897 JP scripts (7.1%), 896 total occurrences
 *   (893 standalone + 3 inline dialogue occurrences).
 * - **Case**: Strictly camelCase `fowardEffectStop` across all 896 hits.
 * - **Arity**:
 *   - 1-arg `[fowardEffectStop <name>]`: 853 hits (95.2%) — stops the named
 *     foreground effect while leaving other foreground effects and normal
 *     `[effect]` instances untouched.
 *   - 0-arg `[fowardEffectStop]`: 17 hits (1.9%) — stops all active foreground
 *     effects while preserving normal `[effect]` instances (e.g. `JP/0100052231:L449`).
 *   - 2-arg (25 hits) / 3-arg (1 hit): trailing copy-pasted position or flip
 *     tokens from `[fowardEffect]` (e.g. `JP/0200030921:L80`, `JP/0300052630:L601`);
 *     only `args[0]` identifies the effect.
 *
 * ## Semantics
 * Calls `stage.stopEffect(name, true)` to stop the named foreground effect (or
 * all foreground effects when `effectName` is omitted) on
 * `EffectOverlay.foregroundContainer`. Normal `[effect]` instances on
 * `EffectOverlay.container` remain unaffected. Any pending `'fowardEffect'`
 * wait handle for a stopped instance resolves immediately; stopping an inactive
 * effect is a safe no-op; seek/rollback replays deterministically.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000841:L51` (Part 1 Fuyuki — first appearance `[fowardEffectStop bit_talk_36]`)
 * - `JP/0100052231:L449` (Part 1 America — 0-arg `[fowardEffectStop]`)
 * - `JP/0200031541:L141` (Part 1.5 Shimousa — `[fowardEffectStop bit_talk_41]`)
 * - `JP/0300021720:L121` (Part 2 LB2 — `[fowardEffectStop bit_talk_noise]`)
 * - `JP/0400032530:L221` (Ordeal Call II — `[fowardEffectStop bit_talk_06_b3]`)
 * - `JP/9400211510:L40` (Event — `[fowardEffectStop bit_talk_41]`)
 */
export const fowardEffectStopCommand = registerCommand({
  name: 'fowardEffectStop',
  description:
    'Stops a named active foreground effect (or all foreground effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.stopEffect?.(name, true)
  },
})
