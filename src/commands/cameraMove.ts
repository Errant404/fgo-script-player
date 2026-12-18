import { registerCommand } from '../core/registry.ts'

export interface ParsedCameraMoveArgs {
  durationSec: number
  x: number
  y: number
  scale?: number
}

/**
 * Parses `[cameraMove <durationSec> <x,y> [scale]]` arguments across all
 * corpus-observed forms:
 * - Standard 3-arg (6,537 hits): `[cameraMove 0 0,-100 1.5]`, `[cameraMove 0.4 0,5 1.0]`
 * - 2-arg comma-joined `x,y,scale` typo (2 hits): `JP/0300010230:L681` `[cameraMove 0.1 0,30,1.4]`
 * - 2-arg omitted scale (4 hits): `JP/9409960110:L226` `[cameraMove 0.4 0,10]` (preserves current scale)
 */
export function parseCameraMoveArgs(args: string[]): ParsedCameraMoveArgs | null {
  if (args.length < 2) {
    return null
  }
  const parsedDur = Number.parseFloat((args[0] ?? '').replace(',', '.'))
  if (!Number.isFinite(parsedDur)) {
    return null
  }
  const durationSec = Math.max(0, parsedDur)

  const coordParts = (args[1] ?? '').split(',')
  let x: number
  let y: number
  if (coordParts.length >= 2) {
    x = Number.parseFloat(coordParts[0])
    y = Number.parseFloat(coordParts[1])
  } else if (args.length >= 3) {
    // 16 JP corpus hits omit `,0` in arg1 (e.g. `JP/9110530110:L53` `[cameraMove 0 0 1.01]`,
    // `JP/9403660520:L408` `[cameraMove 0.5 1 1.2]`).
    x = Number.parseFloat(coordParts[0])
    y = 0
  } else {
    return null
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null
  }

  let scale: number | undefined
  if (args[2] !== undefined) {
    const parsedScale = Number.parseFloat(args[2].replace(',', '.'))
    if (Number.isFinite(parsedScale) && parsedScale > 0) {
      scale = parsedScale
    }
  } else if (coordParts.length >= 3) {
    const parsedScale = Number.parseFloat(coordParts[2])
    if (Number.isFinite(parsedScale) && parsedScale > 0) {
      scale = parsedScale
    }
  }

  return scale !== undefined ? { durationSec, x, y, scale } : { durationSec, x, y }
}

/**
 * Command: `[cameraMove <durationSec> <x,y> [scale]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,586 / 8,897 JP scripts (29.1%), 6,543 total occurrences
 *   (6,530 standalone + 13 inline inside dialogue lines) across all 7 eras
 *   (`01*` x46, `02*` x51, `03*` x467, `04*` x306, `05*` x29, `91*` x176, `94*` x1,511).
 * - **Arities**: 3-arg (6,537 hits) and 2-arg (6 hits: 2 comma-joined `x,y,scale`
 *   typos + 4 omitted-scale pan-only calls).
 * - **Ranges**: Duration `0s` to `80.0s` (no artificial upper cap); zoom scale
 *   `0.5` to `4.5`.
 * - **Wait synchronization**: Registers on `'camera'` wait channel for all 819
 *   `[wait camera]` occurrences in the JP corpus.
 * - **Seek / rollback**: When `ctx.instant` is true (or `durationSec === 0`),
 *   snaps directly to target `(x, y, scale)` without running a ticker tween.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060110:L372` (`[cameraMove 0 0,-100 1.5]` — Part 1 Camelot, first appearance)
 * - `JP/0200010110:L148` (`[cameraMove 1.5 0,-30 1.15]` — Part 1.5 Shinjuku)
 * - `JP/0300010230:L681` (`[cameraMove 0.1 0,30,1.4]` — Part 2 LB1, 2-arg comma typo)
 * - `JP/0400000110:L52` (`[cameraMove 1.0 0,0 1.05]` — Ordeal Call Prologue)
 * - `JP/9415882110:L30,L40` (`[cameraMove 0.4 0,5 1.0]` -> `[cameraMove 0.5 0,0 1.0]` — Event)
 */
export const cameraMoveCommand = registerCommand({
  name: 'cameraMove',
  description:
    'Pans and zooms the stage camera (background and character layers) to (x, y) and scale over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseCameraMoveArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cameraMove',
        raw,
        `Invalid arguments for [cameraMove]: ${raw}`,
      )
      return
    }

    const handle = ctx.stage?.moveCamera?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('camera', handle)
    }
  },
})
