import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[communicationCharaStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 7 / 8,897 JP scripts, 7 total occurrences
 *   (100% standalone, 0 inline occurrences, 100% exact case `communicationCharaStop`,
 *   100% 0-argument form `[communicationCharaStop]`).
 * - **Wait pairing**: 6 / 7 occurrences are immediately followed by `[wait communicationChara]`
 *   (all except `JP/0100030421:L137`).
 * - **Complete JP Corpus Provenance (all 7 occurrences)**:
 *   - `JP/0100030421:L137` (Part 1 Okeanos — first appearance in FGO, Dr. Roman transmission drops)
 *   - `JP/0100040531:L95` (Part 1 London — Dr. Roman sign-off before scene fadeout)
 *   - `JP/0100051520:L64` (Part 1 E Pluribus Unum — jamming cuts Dr. Roman transmission)
 *   - `JP/9130060120:L46` (Interlude — Dr. Roman sign-off before Mash enters)
 *   - `JP/9160020110:L56` (Interlude — Dr. Roman sign-off before Hassan enters)
 *   - `JP/9400210511:L162` (Event — jamming cuts Dr. Roman transmission)
 *   - `JP/9400210810:L35` (Event — jamming cuts Dr. Roman transmission)
 *
 * ## Semantics
 * Stops and dismisses the active hologram communication portrait on `CommunicationLayer`
 * via `ctx.stage?.clearCommunicationChara?.()`, destroying the portrait sprite, scanline
 * overlay, and composited `RenderTexture` with zero residual alpha or geometry, and settling
 * any pending `'communicationChara'` `WaitHandle` so `[wait communicationChara]` never deadlocks.
 * Idempotent no-op when no hologram is active; deterministic under seek/rollback.
 */
export const communicationCharaStopCommand = registerCommand({
  name: 'communicationCharaStop',
  description: 'Stops and dismisses the active hologram communication character portrait.',
  execute(ctx) {
    ctx.stage?.clearCommunicationChara?.()
  },
})
