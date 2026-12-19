import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[wipeOff]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 492 / 8,897 JP scripts (5.5%), 637 total occurrences.
 * - **Syntax**: Strictly 0 arguments (`[wipeOff]`), 100% standalone on its own line
 *   (0 parameterized forms, 0 inline occurrences).
 * - **Preceding wipe state**:
 *   - Paired after `[wipeFilter ...]`: 599 hits (`cinema` 497, `circleIn` 59, `openEye` 28,
 *     `moya` 4, `downToUp` 3, `verBlind` 3, `rightToLeft`/`moza`/`noiseUzumaki`/`upToDown`/`cutVer` 1 each).
 *   - After `[wipeout ...]` / `[wipein ...]`: 24 hits (clears residual or held wipe overlay).
 *   - Without a preceding wipe command: 14 hits (idempotent no-op reset).
 *
 * ## Semantics
 * Immediately removes and hides any active wipe overlay on the PixiJS v8 `effectLayer`
 * (`stage.clearWipe()`), resetting `RuntimeState.wipe` to `{ active: false, pattern: null,
 * range: 0, softness: 0 }`. Safe no-op when no wipe overlay is active.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L39` — `[wipeOff]` clearing `[wipeFilter circleIn 0.6 1]` from `L14` (Part 1 Fuyuki)
 * - `JP/0100060820:L50` — `[wipeOff]` clearing `[wipeFilter cinema 0.5 0]` (Part 1 Camelot)
 * - `JP/0200020310:L46` — `[wipeOff]` clearing `[wipeFilter downToUp 0.4 1.0]` from `L18` (Part 1.5 Agartha)
 * - `JP/0300000610:L57` — `[wipeOff]` clearing `[wipeFilter cinema 0.5 0]` from `L21` (Part 2 Lostbelt Prologue)
 * - `JP/0400020820:L64` — `[wipeOff]` clearing `[wipeFilter rightToLeft 0.28 0.4]` from `L47` (Ordeal Call I)
 * - `JP/9400610810:L45` — `[wipeOff]` clearing `[wipeFilter cinema 0.5 0]` from `L14` (Event)
 */
export const wipeOffCommand = registerCommand({
  name: 'wipeOff',
  description: 'Immediately clears any active wipe overlay on the PixiJS v8 effect layer.',
  execute(ctx) {
    ctx.stage?.clearWipe?.()
  },
})
