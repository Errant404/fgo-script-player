import { registerCommand } from '../core/registry.ts'
import { parseNonNegativeFloat } from './parseArgs.ts'

export interface ParsedCameraMoveEaseArgs {
  x: number
  y: number
  durationSec: number
  easing: string
  scale?: number
}

export interface ParsedCameraRollArgs {
  angleDeg: number
  x?: number
  y?: number
}

export interface ParsedCameraRollMoveArgs {
  durationSec: number
  angleDeg: number
}

function parseXYPair(token: string | undefined): { x: number; y: number } | null {
  if (!token) return null
  const parts = token.split(',')
  if (parts.length < 2) return null
  const x = Number.parseFloat(parts[0])
  const y = Number.parseFloat(parts[1])
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * Parses `[cameraMoveEase <x,y> <durationSec> <easeType> [scale]]`:
 * - 4-arg (980/981 JP hits): `[cameraMoveEase -100,0 1.5 easeOutSine 1.2]`
 * - 3-arg (1/981 JP hit): `JP/9413850111:L137` `[cameraMoveEase 0,-60 1.2 easeInCubic]`
 *   (omitted scale preserves the current camera zoom).
 */
export function parseCameraMoveEaseArgs(
  args: string[],
): ParsedCameraMoveEaseArgs | null {
  if (args.length < 3) return null
  const coords = parseXYPair(args[0])
  if (!coords) return null
  const durationSec = parseNonNegativeFloat(args[1])
  if (durationSec === null) return null
  const easing = (args[2] ?? '').trim()
  if (!easing) return null

  let scale: number | undefined
  if (args[3] !== undefined) {
    const parsedScale = Number.parseFloat(args[3].replace(',', '.'))
    if (!Number.isFinite(parsedScale) || parsedScale <= 0) return null
    scale = parsedScale
  }

  return scale !== undefined
    ? { x: coords.x, y: coords.y, durationSec, easing, scale }
    : { x: coords.x, y: coords.y, durationSec, easing }
}

/**
 * Parses `[cameraRoll <angleDeg> [x,y]]`:
 * - 1-arg (9/10 JP hits): `[cameraRoll 0]`, `[cameraRoll 2]`
 * - 2-arg (1/10 JP hit): `JP/0300132310:L934` `[cameraRoll 10 0,0]`
 */
export function parseCameraRollArgs(args: string[]): ParsedCameraRollArgs | null {
  if (args.length < 1) return null
  const angleDeg = Number.parseFloat((args[0] ?? '').replace(',', '.'))
  if (!Number.isFinite(angleDeg)) return null
  if (args[1] !== undefined) {
    const coords = parseXYPair(args[1])
    if (!coords) return null
    return { angleDeg, x: coords.x, y: coords.y }
  }
  return { angleDeg }
}

/**
 * Parses `[cameraRollMove <durationSec> <angleDeg>]`:
 * - 2-arg (36/36 JP hits): `[cameraRollMove 0.3 -359]`, `[cameraRollMove 0.2 10]`
 */
export function parseCameraRollMoveArgs(
  args: string[],
): ParsedCameraRollMoveArgs | null {
  if (args.length < 2) return null
  const durationSec = parseNonNegativeFloat(args[0])
  if (durationSec === null) return null
  const angleDeg = Number.parseFloat((args[1] ?? '').replace(',', '.'))
  if (!Number.isFinite(angleDeg)) return null
  return { durationSec, angleDeg }
}

/**
 * Command: `[cameraMoveEase <x,y> <durationSec> <easeType> [scale]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 471 / 8,897 JP scripts (5.3%), 981 total occurrences
 *   (970 standalone + 11 inline; 100% exact case `cameraMoveEase`) across 4 eras
 *   (`04*` x167, `05*` x5, `91*` x41, `94*` x768).
 * - **Arities**: 4-arg (980 hits) and 3-arg omitted-scale (1 hit:
 *   `JP/9413850111:L137`).
 * - **Easing curves**: 23 standard Robert Penner / Unity iTween curves
 *   (`easeOutSine` x344, `easeOutCubic` x187, `easeOutQuart` x131,
 *   `easeOutQuint` x71, `easeOutQuad` x69, `easeOutExpo` x38,
 *   `easeInOutSine` x29, `easeInOutQuad` x26, `easeInOutBack` x15,
 *   `easeOutCirc` x14, `easeInOutQuint` x12, `easeInSine` x8, `easeInQuad` x7,
 *   `easeOutBack` x6, `easeOutElastic` x6, `easeInOutCubic` x3,
 *   `easeInExpo` x3, `easeInQuart` x3, `easeInCubic` x3, `easeInBack` x2,
 *   `easeInQuint` x2, `easeInOutQuart` x1, `easeInOutBounce` x1) — evaluated
 *   in `src/renderer/tween.ts`.
 * - **Wait synchronization**: Registers on `'camera'` wait channel for all 110
 *   `[wait camera]` pairings.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400030310:L273` (`[cameraMoveEase -100,0 1.5 easeOutSine 1.2]` — Ordeal Call II, first appearance)
 * - `JP/0400030930:L359` (`[cameraMoveEase 50,0 0.5 easeOutQuart 1.2]` — Ordeal Call II)
 * - `JP/9110470120:L186` (`[cameraMoveEase 0,-10 0.2 easeOutSine 1.2]` — Interlude)
 * - `JP/9408691510:L515` (`[cameraMoveEase 0,-35 5.0 easeOutCirc 1.1]` — Event)
 * - `JP/9413850111:L137` (`[cameraMoveEase 0,-60 1.2 easeInCubic]` — Event, 3-arg omitted scale)
 */
export const cameraMoveEaseCommand = registerCommand({
  name: 'cameraMoveEase',
  description:
    'Pans and zooms the stage camera to (x, y) and optional scale over durationSec using a named Robert Penner easing curve.',
  execute(ctx, args, raw, line) {
    const parsed = parseCameraMoveEaseArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cameraMoveEase',
        raw,
        `Invalid arguments for [cameraMoveEase]: ${raw}`,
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

/**
 * Command: `[cameraRoll <angleDeg> [x,y]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 9 / 8,897 JP scripts (0.1%), 10 total occurrences (100%
 *   standalone, 100% exact case `cameraRoll`) across `03*` (5) and `94*` (5).
 * - **Arities**: 1-arg `[cameraRoll <angleDeg>]` (9 hits) and 2-arg
 *   `[cameraRoll <angleDeg> <x,y>]` (1 hit: `JP/0300132310:L934 [cameraRoll 10 0,0]`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300010231:L87` (`[cameraRoll 0]` — Part 2 LB1, first appearance)
 * - `JP/0300052651:L401` (`[cameraRoll 2]` — Part 2 LB5.2)
 * - `JP/0300132310:L934` (`[cameraRoll 10 0,0]` — Part 2 LB7, 2-arg form)
 * - `JP/9401191410:L68` (`[cameraRoll 0]` — Event)
 */
export const cameraRollCommand = registerCommand({
  name: 'cameraRoll',
  description:
    'Immediately sets the stage camera Z-axis roll rotation (degrees) and optional (x, y) offset.',
  execute(ctx, args, raw, line) {
    const parsed = parseCameraRollArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cameraRoll',
        raw,
        `Invalid arguments for [cameraRoll]: ${raw}`,
      )
      return
    }

    ctx.stage?.rollCamera?.({
      ...parsed,
      durationSec: 0,
      instant: true,
    })
  },
})

/**
 * Command: `[cameraRollMove <durationSec> <angleDeg>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 16 / 8,897 JP scripts (0.2%), 36 total occurrences (100%
 *   standalone, 100% exact case `cameraRollMove`, 100% 2-arg) across ALL 5 eras
 *   (`02*` x4, `03*` x5, `04*` x12, `91*` x1, `94*` x14).
 * - **Interpolation**: Linearly interpolates angle in degrees without wrapping,
 *   so full-spin choreography like `[cameraRollMove 0.3 -359]` rotates a full
 *   359 degrees cleanly.
 * - **Wait synchronization**: Registers on `'cameraRoll'` wait channel (matching
 *   all 9 `[wait cameraRoll]` occurrences in the JP corpus).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200021310:L91` (`[cameraRollMove 0.3 -359]` — Part 1.5 Agartha, first appearance)
 * - `JP/0300010231:L77` (`[cameraRollMove 0.2 10]` — Part 2 LB1)
 * - `JP/9401191410:L60` (`[cameraRollMove 0.4 30]` — Event)
 */
export const cameraRollMoveCommand = registerCommand({
  name: 'cameraRollMove',
  description:
    'Smoothly tweens the stage camera Z-axis roll rotation to angleDeg over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseCameraRollMoveArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cameraRollMove',
        raw,
        `Invalid arguments for [cameraRollMove]: ${raw}`,
      )
      return
    }

    const handle = ctx.stage?.rollCamera?.({
      angleDeg: parsed.angleDeg,
      durationSec: parsed.durationSec,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('cameraRoll', handle)
    }
  },
})
