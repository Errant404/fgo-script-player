import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { DEFAULT_SUB_CAMERA_CHANNEL } from '../renderer/layers/SubCamera.ts'
import { parseBlurArgs, parseBlurOffArgs } from './blur.ts'
import { inspectBlurGap } from './utils/gapInspectors.ts'
import {
  parseChannelPrefix as parseSharedChannelPrefix,
  parseCoordPair,
  parseNonNegativeFloat,
} from './utils/parseArgs.ts'

function parseChannelPrefix(args: string[]): { channel: string; rest: string[] } {
  return parseSharedChannelPrefix(args, DEFAULT_SUB_CAMERA_CHANNEL)
}

/**
 * Parses `[subCameraMove <#ch> <durationSec> <x,y> <scale>]`.
 */
export function parseSubCameraMoveArgs(args: string[]) {
  const { channel, rest } = parseChannelPrefix(args)
  const durationSec = parseNonNegativeFloat(rest[0])
  const coords = parseCoordPair(rest[1])
  const scale = Number.parseFloat(rest[2] ?? '')
  if (durationSec === null || !coords || !Number.isFinite(scale) || scale <= 0) {
    return null
  }
  return { channel, durationSec, x: coords.x, y: coords.y, scale }
}

/**
 * Parses `[subCameraMoveEase <#ch> <x,y> <durationSec> <easing> <scale>]`.
 */
export function parseSubCameraMoveEaseArgs(args: string[]) {
  const { channel, rest } = parseChannelPrefix(args)
  const coords = parseCoordPair(rest[0])
  const durationSec = parseNonNegativeFloat(rest[1])
  const easing = rest[2]?.trim()
  const scale = Number.parseFloat(rest[3] ?? '')
  if (!coords || durationSec === null || !easing || !Number.isFinite(scale) || scale <= 0) {
    return null
  }
  return { channel, x: coords.x, y: coords.y, durationSec, easing, scale }
}

/**
 * Parses `[subCameraRoll <#ch> <angleDeg> [pivotX,pivotY]]`.
 */
export function parseSubCameraRollArgs(args: string[]) {
  const { channel, rest } = parseChannelPrefix(args)
  const angleDeg = Number.parseFloat(rest[0] ?? '')
  if (!Number.isFinite(angleDeg)) return null
  const pivot = rest[1] !== undefined ? parseCoordPair(rest[1]) : { x: 0, y: 0 }
  if (!pivot) return null
  return { channel, angleDeg, pivotX: pivot.x, pivotY: pivot.y }
}

/**
 * Parses `[subCameraRollMove <#ch> <durationSec> <angleDeg>]`.
 */
export function parseSubCameraRollMoveArgs(args: string[]) {
  const { channel, rest } = parseChannelPrefix(args)
  const durationSec = parseNonNegativeFloat(rest[0])
  const angleDeg = Number.parseFloat(rest[1] ?? '')
  if (durationSec === null || !Number.isFinite(angleDeg)) return null
  return { channel, durationSec, angleDeg }
}

/**
 * Parses `[subStretchout <#ch> <target> <durationSec> <scale>]`.
 */
export function parseSubStretchoutArgs(args: string[]) {
  const { channel, rest } = parseChannelPrefix(args)
  const target = rest[0]?.trim().toLowerCase()
  const durationSec = parseNonNegativeFloat(rest[1])
  const scale = Number.parseFloat(rest[2] ?? '')
  if (!target || durationSec === null || !Number.isFinite(scale) || scale <= 0) {
    return null
  }
  return { channel, target, durationSec, scale }
}

function executeSubBlur(
  name: 'subBlur' | 'subBlur2',
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
): void {
  const { channel, rest } = parseChannelPrefix(args)
  const parsed = parseBlurArgs(rest)
  if (!parsed) {
    ctx.recordGap(line, name, raw, `Invalid [${name}] arguments: ${raw}`)
    return
  }
  const handle = ctx.stage?.setSubBlur?.({
    channel,
    type: parsed.type,
    durationSec: parsed.durationSec,
    strength: parsed.strength,
    maxDepth: parsed.maxDepth,
    instant: ctx.instant,
  })
  if (handle) {
    ctx.registerWait('subBlur', handle, channel)
  }
}

function executeSubBlurOff(
  name: 'subBlurOff' | 'subBlur2Off',
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
): void {
  const { channel, rest } = parseChannelPrefix(args)
  const parsed = parseBlurOffArgs(rest)
  if (!parsed) {
    ctx.recordGap(line, name, raw, `Invalid [${name}] arguments: ${raw}`)
    return
  }
  const handle = ctx.stage?.clearSubBlur?.(
    channel,
    parsed.durationSec,
    ctx.instant,
  )
  if (handle) {
    ctx.registerWait('subBlur', handle, channel)
  }
}

/**
 * Command: `[subCameraMove <#ch> <durationSec> <x,y> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 78 / 8,897 JP scripts, 185 total occurrences (100% standalone,
 *   100% 4-arg across `03*` x11, `04*` x35, `05*` x8, `94*` x131; `#A`..`#D`).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0300130250:L613` (`[subCameraMove #A 1.0 55,-20 1.1]`)
 *   - `JP/0300131561:L175` (`[subCameraMove #A 5.0 0,-100 1.1]`)
 */
export const subCameraMoveCommand = registerCommand({
  name: 'subCameraMove',
  description: 'Pans and zooms the camera inside a sub-camera channel.',
  execute(ctx, args, raw, line) {
    const parsed = parseSubCameraMoveArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subCameraMove', raw, `Invalid [subCameraMove] arguments: ${raw}`)
      return
    }
    const handle = ctx.stage?.moveSubCamera?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subCamera', handle)
    }
  },
})

/**
 * Command: `[subCameraMoveEase <#ch> <x,y> <durationSec> <easing> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 61 / 8,897 JP scripts, 128 total occurrences (123 standalone +
 *   5 inline, 100% 5-arg across `04*` x11, `05*` x1, `91*` x4, `94*` x112;
 *   standard Robert Penner easings `easeOutQuart`/`easeOutQuad`/`easeOutSine`/
 *   `easeOutExpo`/`easeOutCubic`/`easeInOutSine`/`easeOutQuint`).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0400030930:L360` (`[subCameraMoveEase #C 50,0 0.5 easeOutQuart 1.2]`)
 */
export const subCameraMoveEaseCommand = registerCommand({
  name: 'subCameraMoveEase',
  description: 'Pans and zooms a sub-camera channel with a named easing curve.',
  execute(ctx, args, raw, line) {
    const parsed = parseSubCameraMoveEaseArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subCameraMoveEase', raw, `Invalid [subCameraMoveEase] arguments: ${raw}`)
      return
    }
    const handle = ctx.stage?.moveSubCamera?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subCamera', handle)
    }
  },
})

/**
 * Command: `[subCameraHome <#ch> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 19 / 8,897 JP scripts, 22 total occurrences (100% standalone,
 *   100% 2-arg across `03*` x4, `04*` x8, `94*` x10).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0300130250:L627` (`[subCameraHome #A 1.0]`)
 */
export const subCameraHomeCommand = registerCommand({
  name: 'subCameraHome',
  description: 'Resets a sub-camera channel pan, zoom, and roll to neutral over durationSec.',
  execute(ctx, args, raw, line) {
    const { channel, rest } = parseChannelPrefix(args)
    const durationSec = parseNonNegativeFloat(rest[0])
    if (durationSec === null) {
      ctx.recordGap(line, 'subCameraHome', raw, `Invalid [subCameraHome] arguments: ${raw}`)
      return
    }
    const handle = ctx.stage?.homeSubCamera?.(channel, durationSec, ctx.instant)
    if (handle) {
      ctx.registerWait('subCamera', handle)
    }
  },
})

/**
 * Command: `[subCameraRoll <#ch> <angleDeg> [pivotX,pivotY]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 119 / 8,897 JP scripts, 220 total occurrences (100% standalone,
 *   3-arg x210 + 2-arg x10 across `03*` x18, `04*` x33, `05*` x9, `94*` x160).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0300130520:L771` (`[subCameraRoll #A 22 0,0]`)
 *   - `JP/0400074210:L2114` (`[subCameraRoll #A 30]`)
 */
export const subCameraRollCommand = registerCommand({
  name: 'subCameraRoll',
  description: 'Applies an immediate roll angle (with optional pivot) to a sub-camera channel.',
  execute(ctx, args, raw, line) {
    const parsed = parseSubCameraRollArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subCameraRoll', raw, `Invalid [subCameraRoll] arguments: ${raw}`)
      return
    }
    ctx.stage?.rollSubCamera?.(parsed)
  },
})

/**
 * Command: `[subCameraRollMove <#ch> <durationSec> <angleDeg>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts (`JP/0300131561:L174,L256,L337,L416`,
 *   `JP/9409950930:L631,L635`), 6 total occurrences (100% standalone, 100% 3-arg).
 */
export const subCameraRollMoveCommand = registerCommand({
  name: 'subCameraRollMove',
  description: 'Smoothly tweens the roll angle of a sub-camera channel over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseSubCameraRollMoveArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subCameraRollMove', raw, `Invalid [subCameraRollMove] arguments: ${raw}`)
      return
    }
    const handle = ctx.stage?.rollMoveSubCamera?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subCamera', handle)
    }
  },
})

/**
 * Command: `[subBlur <#ch> <type> <durationSec> <strength> ...]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 134 / 8,897 JP scripts, 165 total occurrences (100% standalone,
 *   100% 7-arg `lens` across `03*` x9, `04*` x30, `91*` x3, `94*` x123).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0300130010:L79` (`[subBlur #B lens 0.1 1 1 1.0 subBlur]`)
 *   - `JP/9110530131:L118` (`[subBlur #A lens 1.0 2 3 1.5 subBlur]`)
 */
export const subBlurCommand = registerCommand({
  name: 'subBlur',
  description: 'Applies a PixiJS v8 BlurFilter to a sub-camera channel content container.',
  inspectGap: (args) => inspectBlurGap(parseChannelPrefix(args).rest, 'subBlur'),
  execute(ctx, args, raw, line) {
    executeSubBlur('subBlur', ctx, args, raw, line)
  },
})

/**
 * Command: `[subBlurOff <#ch> <type> <durationSec> [ease]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 106 / 8,897 JP scripts, 131 total occurrences (100% standalone,
 *   100% 4-arg across `03*` x12, `04*` x25, `91*` x2, `94*` x92).
 */
export const subBlurOffCommand = registerCommand({
  name: 'subBlurOff',
  description: 'Fades out and destroys the BlurFilter on a sub-camera channel.',
  execute(ctx, args, raw, line) {
    executeSubBlurOff('subBlurOff', ctx, args, raw, line)
  },
})

/**
 * Command: `[subBlur2 <#ch> <type> <durationSec> <strength> ...]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 13 / 8,897 JP scripts, 16 total occurrences (15 standalone +
 *   1 inline at `JP/0500010430:L381`; 15x 7-arg `lens` + 1x 11-arg `motion` at
 *   `JP/9416090530:L2783` across `05*` x5, `94*` x11).
 */
export const subBlur2Command = registerCommand({
  name: 'subBlur2',
  description: 'Applies a secondary PixiJS v8 BlurFilter (lens or motion) to a sub-camera channel.',
  inspectGap: (args) => inspectBlurGap(parseChannelPrefix(args).rest, 'subBlur2'),
  execute(ctx, args, raw, line) {
    executeSubBlur('subBlur2', ctx, args, raw, line)
  },
})

/**
 * Command: `[subBlur2Off <#ch> <type> <durationSec> [ease]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 12 / 8,897 JP scripts, 15 total occurrences (100% standalone,
 *   100% 4-arg across `05*` x4, `94*` x11).
 */
export const subBlur2OffCommand = registerCommand({
  name: 'subBlur2Off',
  description: 'Fades out and destroys the secondary BlurFilter on a sub-camera channel.',
  execute(ctx, args, raw, line) {
    executeSubBlurOff('subBlur2Off', ctx, args, raw, line)
  },
})

/**
 * Command: `[subStretch <on|off>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8 / 8,897 JP scripts, 9 total occurrences (100% standalone,
 *   100% 1-arg across `05*` x1, `94*` x8; `on` x8, `off` x1 at `JP/9409960210:L764`).
 */
export const subStretchCommand = registerCommand({
  name: 'subStretch',
  description: 'Enables or disables sub-camera stretch scaling mode.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [subStretch] toggles linear container scaling instead of Unity lens stretch shader',
  execute(ctx, args, raw, line) {
    const token = args[0]?.trim().toLowerCase()
    if (token !== 'on' && token !== 'off') {
      ctx.recordGap(line, 'subStretch', raw, `Expected [subStretch on|off]: ${raw}`)
      return
    }
    ctx.stage?.setSubStretch?.(token === 'on')
  },
})

/**
 * Command: `[subStretchout <#ch> <target> <durationSec> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5 / 8,897 JP scripts, 10 total occurrences (100% standalone,
 *   100% 4-arg across `94*`; registers `'subStretch'` wait handle keyed by
 *   channel for `[wait subStretch #A]` x2).
 * - **Classic Real JP Script Examples**:
 *   - `JP/9409960210:L747` (`[subStretchout #A full 0.8 1.1]`)
 */
export const subStretchoutCommand = registerCommand({
  name: 'subStretchout',
  description: 'Tweens stretch scale on a sub-camera channel and registers subStretch wait.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [subStretchout] approximates Unity lens stretchout with uniform container scaling',
  execute(ctx, args, raw, line) {
    const parsed = parseSubStretchoutArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subStretchout', raw, `Invalid [subStretchout] arguments: ${raw}`)
      return
    }
    const handle = ctx.stage?.setSubStretchout?.({
      channel: parsed.channel,
      durationSec: parsed.durationSec,
      scale: parsed.scale,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subStretch', handle, parsed.channel)
    }
  },
})
