import { registerCommand } from '../core/registry.ts'
import { DEFAULT_SUB_CAMERA_CHANNEL } from '../renderer/layers/SubCamera.ts'
import { type FsSide, resolveFsOffsetX } from './charaFSPositions.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'
import { isChannelToken, parseCoordPair } from './subCameraCore.ts'

/**
 * Normalizes corpus easing names, correcting observed JP script typos:
 * - `easeOutCibic` (2 hits), `easeOutQubic` (3 hits) -> `easeOutCubic`
 * - `easeinCibic` (1 hit) -> `easeInCubic`
 */
export function normalizeSubRenderEasing(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  const lower = trimmed.toLowerCase()
  if (lower === 'easeoutcibic' || lower === 'easeoutqubic') return 'easeOutCubic'
  if (lower === 'easeincibic' || lower === 'easeinqubic') return 'easeInCubic'
  return trimmed
}

export interface ParsedSubRenderMoveArgs {
  channel: string
  x: number
  y: number
  durationSec: number
  easing?: string
}

export function parseSubRenderMoveArgs(
  args: string[],
  hasEasing: boolean,
): ParsedSubRenderMoveArgs | null {
  if (args.length < 2) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  let coords = parseCoordPair(args[idx])
  let durIdx = idx + 1
  if (!coords && args.length >= idx + 3) {
    // Space-separated `<x> <y> <durationSec>` observed in JP/9415920210:L759,L778.
    const x = Number.parseFloat(args[idx] ?? '')
    const y = Number.parseFloat(args[idx + 1] ?? '')
    if (Number.isFinite(x) && Number.isFinite(y)) {
      coords = { x, y }
      durIdx = idx + 2
    }
  }
  const durationSec = parseNonNegativeFloat(args[durIdx])
  if (!coords || durationSec === null) return null
  const easing = hasEasing
    ? normalizeSubRenderEasing(args[durIdx + 1])
    : normalizeSubRenderEasing(args[durIdx + 1])
  return {
    channel,
    x: coords.x,
    y: coords.y,
    durationSec,
    ...(easing ? { easing } : {}),
  }
}

export interface ParsedSubRenderMoveScaleArgs {
  channel: string
  scale: number
  durationSec: number
  easing?: string
}

export function parseSubRenderMoveScaleArgs(
  args: string[],
): ParsedSubRenderMoveScaleArgs | null {
  if (args.length < 2) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  const scale = parseNonNegativeFloat(args[idx])
  const durationSec = parseNonNegativeFloat(args[idx + 1])
  if (scale === null || durationSec === null) return null
  const easing = normalizeSubRenderEasing(args[idx + 2])
  return {
    channel,
    scale,
    durationSec,
    ...(easing ? { easing } : {}),
  }
}

export interface ParsedSubRenderShakeArgs {
  channel: string
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
}

export function parseSubRenderShakeArgs(
  args: string[],
): ParsedSubRenderShakeArgs | null {
  if (args.length < 4) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  const cycleSec = parseNonNegativeFloat(args[idx])
  const xAmp = parseNonNegativeFloat(args[idx + 1])
  const yAmp = parseNonNegativeFloat(args[idx + 2])
  const durationSec = parseNonNegativeFloat(args[idx + 3])
  if (
    cycleSec === null ||
    xAmp === null ||
    yAmp === null ||
    durationSec === null
  ) {
    return null
  }
  return { channel, cycleSec, xAmp, yAmp, durationSec }
}

function registerSubRenderMoveVariant(
  name: string,
  description: string,
  fsSide: FsSide | null,
  hasEasing: boolean,
): void {
  registerCommand({
    name,
    description,
    execute(ctx, args, raw, line) {
      const parsed = parseSubRenderMoveArgs(args, hasEasing)
      if (!parsed) {
        ctx.recordGap(line, name, raw, `Invalid arguments for [${name}]: ${raw}`)
        return
      }
      const fsOffset = fsSide ? resolveFsOffsetX(ctx, fsSide) : 0
      const handle = ctx.stage?.moveSubRender?.({
        channel: parsed.channel,
        x: parsed.x + fsOffset,
        y: parsed.y,
        durationSec: parsed.durationSec,
        easing: parsed.easing,
        instant: ctx.instant,
      })
      if (handle) {
        ctx.registerWait('subRenderMove', handle)
        if (name !== 'subRenderMove') {
          ctx.registerWait(name, handle)
        }
        ctx.registerWait('subCamera', handle)
      }
    },
  })
}

function registerSubRenderMoveScaleVariant(
  name: string,
  description: string,
): void {
  registerCommand({
    name,
    description,
    execute(ctx, args, raw, line) {
      const parsed = parseSubRenderMoveScaleArgs(args)
      if (!parsed) {
        ctx.recordGap(line, name, raw, `Invalid arguments for [${name}]: ${raw}`)
        return
      }
      const handle = ctx.stage?.moveSubRenderScale?.({
        channel: parsed.channel,
        scale: parsed.scale,
        durationSec: parsed.durationSec,
        easing: parsed.easing,
        instant: ctx.instant,
      })
      if (handle) {
        ctx.registerWait('subRenderMoveScale', handle)
        if (name !== 'subRenderMoveScale') {
          ctx.registerWait(name, handle)
        }
        ctx.registerWait('subCamera', handle)
      }
    },
  })
}

/**
 * SubCamera Phase 2 (`cmd/subRenderMotion`, 15 commands, 9,054 JP corpus hits across
 * `03*`/`04*`/`05*`/`91*`/`94*` in 8,897 JP scripts):
 * - `[subRenderMove]` (1,614), `FSL` (253), `FSR` (326), `FSSideL` (280), `FSSideR` (441)
 * - `[subRenderMoveEase]` (1,641), `FSL` (189), `FSR` (227), `FSSideL` (200), `FSSideR` (295)
 * - `[subRenderScale]` (3,224), `[subRenderMoveScale]` (125), `[subRenderMoveScaleEase]` (130)
 * - `[subRenderShake]` (96), `[subRenderShakeStop]` (13)
 * - 11 0-arg `[wait subRenderMove*]` / `[wait subRenderMoveScale]` hits
 */
registerSubRenderMoveVariant(
  'subRenderMove',
  'Smoothly translates a sub-camera render plane to (x, y) over durationSec.',
  null,
  false,
)
registerSubRenderMoveVariant(
  'subRenderMoveFSL',
  'Translates a sub-camera render plane relative to the widescreen left offset.',
  'L',
  false,
)
registerSubRenderMoveVariant(
  'subRenderMoveFSR',
  'Translates a sub-camera render plane relative to the widescreen right offset.',
  'R',
  false,
)
registerSubRenderMoveVariant(
  'subRenderMoveFSSideL',
  'Translates a sub-camera render plane relative to the widescreen left side.',
  'L',
  false,
)
registerSubRenderMoveVariant(
  'subRenderMoveFSSideR',
  'Translates a sub-camera render plane relative to the widescreen right side.',
  'R',
  false,
)

registerSubRenderMoveVariant(
  'subRenderMoveEase',
  'Translates a sub-camera render plane to (x, y) using a named easing curve.',
  null,
  true,
)
registerSubRenderMoveVariant(
  'subRenderMoveEaseFSL',
  'Translates a sub-camera render plane (widescreen left offset) with easing.',
  'L',
  true,
)
registerSubRenderMoveVariant(
  'subRenderMoveEaseFSR',
  'Translates a sub-camera render plane (widescreen right offset) with easing.',
  'R',
  true,
)
registerSubRenderMoveVariant(
  'subRenderMoveEaseFSSideL',
  'Translates a sub-camera render plane (widescreen left side) with easing.',
  'L',
  true,
)
registerSubRenderMoveVariant(
  'subRenderMoveEaseFSSideR',
  'Translates a sub-camera render plane (widescreen right side) with easing.',
  'R',
  true,
)

export const subRenderScaleCommand = registerCommand({
  name: 'subRenderScale',
  description: 'Immediately sets the scale factor of a sub-camera render plane.',
  execute(ctx, args, raw, line) {
    if (args.length < 1) {
      ctx.recordGap(line, 'subRenderScale', raw, `Invalid arguments: ${raw}`)
      return
    }
    let idx = 0
    let channel = DEFAULT_SUB_CAMERA_CHANNEL
    if (isChannelToken(args[0])) {
      channel = args[0].toUpperCase()
      idx = 1
    }
    const scale = parseNonNegativeFloat(args[idx])
    if (scale === null || scale <= 0) {
      ctx.recordGap(line, 'subRenderScale', raw, `Invalid scale for [subRenderScale]: ${raw}`)
      return
    }
    ctx.stage?.setSubRenderScale?.(channel, scale)
  },
})

registerSubRenderMoveScaleVariant(
  'subRenderMoveScale',
  'Smoothly animates a sub-camera render plane scale over durationSec.',
)
registerSubRenderMoveScaleVariant(
  'subRenderMoveScaleEase',
  'Animates a sub-camera render plane scale over durationSec with a named easing curve.',
)

export const subRenderShakeCommand = registerCommand({
  name: 'subRenderShake',
  description: 'Shakes a sub-camera render plane with (cycleSec, xAmp, yAmp, durationSec).',
  execute(ctx, args, raw, line) {
    const parsed = parseSubRenderShakeArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'subRenderShake', raw, `Invalid arguments for [subRenderShake]: ${raw}`)
      return
    }
    const handle = ctx.stage?.startSubRenderShake?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subRenderShake', handle)
      ctx.registerWait('subCamera', handle)
    }
  },
})

export const subRenderShakeStopCommand = registerCommand({
  name: 'subRenderShakeStop',
  description: 'Stops any active shake on a sub-camera render plane and resets offset to 0.',
  execute(ctx, args) {
    const channel = isChannelToken(args[0])
      ? args[0].toUpperCase()
      : DEFAULT_SUB_CAMERA_CHANNEL
    ctx.stage?.stopSubRenderShake?.(channel)
  },
})
