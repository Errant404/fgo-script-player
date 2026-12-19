import { registerCommand } from '../core/registry.ts'
import type { CameraFilterSpec } from '../core/types.ts'

/**
 * Parses `[cameraFilter [filterType] [...params]]` arguments across all
 * JP-corpus-observed forms:
 * - 0-arg `[cameraFilter]` (3 hits, e.g. `JP/0300091610:L251`) -> `{ type: 'normal' }` (clear)
 * - 1-arg: `normal` / `none`, `gray` / `grey`, `inversion` / `invert`, `darkred`, `sepia`
 * - 7-arg: `aberration <rx> <ry> <gx> <gy> <bx> <by>` (7 hits, e.g. `JP/0400069130:L1493`)
 */
export function parseCameraFilterArgs(
  args: string[],
): { ok: true; value: CameraFilterSpec } | { ok: false; reason: string } {
  const rawType = (args[0] ?? '').trim().toLowerCase()
  if (!rawType || rawType === 'normal' || rawType === 'none') {
    return { ok: true, value: { type: 'normal' } }
  }
  if (rawType === 'gray' || rawType === 'grey') {
    return { ok: true, value: { type: 'gray' } }
  }
  if (rawType === 'sepia') {
    return { ok: true, value: { type: 'sepia' } }
  }
  if (rawType === 'inversion' || rawType === 'invert') {
    return { ok: true, value: { type: 'inversion' } }
  }
  if (rawType === 'darkred') {
    return { ok: true, value: { type: 'darkred' } }
  }
  if (rawType === 'aberration') {
    const nums = args.slice(1, 7).map((a) => Number.parseFloat(a))
    if (nums.length === 6 && nums.every((n) => Number.isFinite(n))) {
      return {
        ok: true,
        value: {
          type: 'aberration',
          offsets: [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]],
        },
      }
    }
    return { ok: true, value: { type: 'aberration' } }
  }
  return {
    ok: false,
    reason: `Unknown cameraFilter type: ${args[0]}`,
  }
}

/**
 * Command: `[cameraFilter [filterType] [...params]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 421 / 8,897 JP scripts (4.7%), 1,004 total occurrences
 *   (999 standalone + 5 inline; 100% exact case `cameraFilter`) across 6 eras
 *   (`02*` x20, `03*` x193, `04*` x149, `05*` x4, `91*` x110, `94*` x528).
 * - **Filter types & arities**:
 *   - `normal` (488 hits) + 0-arg `[cameraFilter]` (3 hits: `JP/0300091610:L251`,
 *     `JP/0400069130:L1498`, `JP/9414190110:L1498`) — clears camera filter.
 *   - `gray` (487 hits, first appearance `JP/0200021410:L291`) — monochrome grayscale.
 *   - `inversion` (13 hits, e.g. `JP/9413662080:L748`) — negative color inversion.
 *   - `aberration <rx> <ry> <gx> <gy> <bx> <by>` (7 hits, 7-arg, e.g. `JP/0400069130:L1493`,
 *     `JP/9415801030:L125`) — chromatic aberration channel offsets.
 *   - `darkred` (6 hits, e.g. `JP/0300041910:L86`, `JP/0400041810:L428`) — crimson monochrome wash.
 *   - Also accepts `sepia` and `none` for symmetry with `[charaFilter]`.
 *
 * ## Semantics
 * Applies a stage-wide PixiJS v8 `ColorMatrixFilter` across the camera targets
 * (`backgroundLayer` and `characterLayer`) via `CameraController.setFilter`, leaving
 * the dialogue box and UI crisp. Calling `[cameraFilter normal]` or `[cameraFilter]`
 * cleanly detaches and destroys the filter, and `clear()` / rollback resets it to `null`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200021410:L291,L462` (`[cameraFilter gray]` -> `[cameraFilter normal]` — Part 1.5 Agartha, first appearance)
 * - `JP/0300041910:L86` (`[cameraFilter darkred]` — Part 2 LB4 Yuga Kshetra)
 * - `JP/0400041810:L428` (`[cameraFilter darkred]` — Ordeal Call III)
 * - `JP/0400069130:L1493,L1498` (`[cameraFilter aberration 1 2 1 -2 -1 2]` -> `[cameraFilter]` — Ordeal Call)
 * - `JP/9120510130:L156` (`[cameraFilter darkred]` — Interlude)
 * - `JP/9413662080:L748` (`[cameraFilter inversion]` — Event)
 */
export const cameraFilterCommand = registerCommand({
  name: 'cameraFilter',
  description:
    'Applies or clears a stage-wide PixiJS v8 ColorMatrixFilter across background and character camera layers.',
  inspectGap(args) {
    const parsed = parseCameraFilterArgs(args)
    if (!parsed.ok) return null
    if (parsed.value.type === 'aberration') {
      return {
        level: 'degraded',
        reason: 'Degraded: [cameraFilter aberration] approximates RGB offset with contrast filter',
      }
    }
    if (parsed.value.type === 'darkred') {
      return {
        level: 'degraded',
        reason: 'Degraded: [cameraFilter darkred] uses approximate ColorMatrix wash',
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsed = parseCameraFilterArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'cameraFilter', raw, parsed.reason)
      return
    }

    const filter = parsed.value.type === 'normal' ? null : parsed.value
    ctx.stage?.setCameraFilter?.(filter)
  },
})
