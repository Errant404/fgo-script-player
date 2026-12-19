import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[communicationCharaClear]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 665 / 8,897 JP scripts (7.5%), 1,729 total occurrences
 *   (100% standalone, 0 inline occurrences, 100% exact case `communicationCharaClear`,
 *   100% 0-argument form `[communicationCharaClear]`).
 * - **Wait pairing**: 1,712 / 1,729 occurrences (99.0%) are immediately followed by
 *   `[wait communicationChara]` (e.g. `JP/0100000111:L263-L264`, `JP/9130190121:L27-L28`).
 * - **Related commands**: `[communicationChara]` (312 hits), `[communicationCharaLoop]` (1,424),
 *   `[communicationCharaFace]` (878), `[communicationCharaStop]` (7).
 *
 * ## Semantics
 * - Clears any active hologram communication portrait on the PixiJS v8 `CommunicationLayer`
 *   via `stage.clearCommunicationChara()`, destroying the portrait sprite, scanline overlay,
 *   and composited `RenderTexture` with zero residual alpha or geometry.
 * - Settles any in-flight `'communicationChara'` `WaitHandle` so a subsequent
 *   `[wait communicationChara]` resolves cleanly without deadlocking.
 * - Idempotent no-op when no communication hologram is currently active; deterministic
 *   under seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000111:L263` (Part 1 Fuyuki — first appearance in FGO, clears Dr. Roman hologram)
 * - `JP/0100011420:L21` (Part 1 Orleans — clears Dr. Roman hologram from `L15`)
 * - `JP/0100020410:L21` (Part 1 Septem — clears Dr. Roman hologram from `L16`)
 * - `JP/9130190121:L27` (Interlude — clears Dr. Roman hologram from `L22`)
 * - `JP/9400310410:L24` (Event — clears Dr. Roman hologram from `L16`)
 */
export const communicationCharaClearCommand = registerCommand({
  name: 'communicationCharaClear',
  description: 'Clears the active hologram communication character portrait from the stage.',
  execute(ctx) {
    ctx.stage?.clearCommunicationChara?.()
  },
})
