import { registerCommand } from '../core/registry.ts'

export interface ParsedCameraHomeArgs {
  durationSec: number
}

/**
 * Parses `[cameraHome [durationSec]]` arguments:
 * - 0-arg `[cameraHome]` (9 hits, e.g. `JP/0100062331:L30`, `JP/0400070211:L215`):
 *   snaps immediately to home (`durationSec = 0`).
 * - 1-arg `[cameraHome <durationSec>]` (1,508 hits, `0`..`60.0s`):
 *   smoothly returns camera to `(x = 0, y = 0, scale = 1.0)` over `durationSec` seconds.
 */
export function parseCameraHomeArgs(args: string[]): ParsedCameraHomeArgs | null {
  if (args.length === 0) {
    return { durationSec: 0 }
  }
  const parsed = Number.parseFloat((args[0] ?? '').replace(',', '.'))
  if (!Number.isFinite(parsed)) {
    return null
  }
  return { durationSec: Math.max(0, parsed) }
}

/**
 * Command: `[cameraHome [durationSec]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,112 / 8,897 JP scripts (12.5%), 1,517 total occurrences
 *   (1,516 standalone + 1 inline; 100% exact case `cameraHome`) across all 7 eras
 *   (`01*` x27, `02*` x27, `03*` x220, `04*` x188, `05*` x8, `91*` x122, `94*` x925).
 * - **Arities**:
 *   - 1-arg `[cameraHome <durationSec>]` (1,508 hits, duration `0`..`60.0s`; no artificial upper cap).
 *   - 0-arg `[cameraHome]` (9 hits, e.g. `JP/0100062331:L30`, `JP/0400070211:L215`,
 *     `JP/9415281230:L528`) — immediate snap (`durationSec = 0`).
 * - **Wait synchronization**: Registers the returned `WaitHandle` on the `'camera'` wait
 *   channel for all 224 `[wait camera]` pairings following `[cameraHome]`.
 *
 * ## Semantics
 * Linearly returns the stage camera (background and character layers) from its current
 * pan/zoom back to the neutral home transform `(x = 0, y = 0, scale = 1.0)` over
 * `durationSec` seconds. When `ctx.instant` is true (or `durationSec === 0`), snaps
 * immediately to home.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060210:L91` (`[cameraHome 1.0]` — Part 1 Camelot, first appearance in FGO)
 * - `JP/0100062331:L30` (`[cameraHome]` — Part 1 Camelot, 0-arg immediate snap)
 * - `JP/0200010621:L125` (`[cameraHome 0.5]` — Part 1.5 Shinjuku)
 * - `JP/0300010720:L84` (`[cameraHome 0.7]` — Part 2 LB1)
 * - `JP/0400020310:L170` (`[cameraHome 0.5]` — Ordeal Call I)
 * - `JP/9400280210:L110` (`[cameraHome 1.0]` — Event)
 */
export const cameraHomeCommand = registerCommand({
  name: 'cameraHome',
  description:
    'Returns the stage camera (background and character layers) to neutral home (0, 0, scale 1.0) over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseCameraHomeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cameraHome',
        raw,
        `Invalid duration for [cameraHome]: ${raw}`,
      )
      return
    }

    const handle = ctx.stage?.moveCamera?.({
      x: 0,
      y: 0,
      scale: 1,
      durationSec: parsed.durationSec,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('camera', handle)
    }
  },
})
