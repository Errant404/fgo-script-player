import type { Texture } from 'pixi.js'
import { registerCommand } from '../core/registry.ts'
import { DEFAULT_SUB_CAMERA_CHANNEL } from '../renderer/layers/SubCamera.ts'
import { resolveFsOffsetX } from './charaFSPositions.ts'
import {
  isChannelToken,
  parseCoordPair,
  parseNonNegativeFloat,
} from './utils/parseArgs.ts'
export { isChannelToken, parseCoordPair }

export interface ParsedCharaLayerArgs {
  slot: string
  plane: 'normal' | 'sub'
  channel: string
}

export interface ParsedSubCameraFilterArgs {
  channel: string
  filterType: string
  maskName: string | null
  edgeWidth: number
  edgeColor: [number, number, number, number]
  edgeType: number
}

export interface ParsedSubRenderFadeInArgs {
  channel: string
  durationSec: number
  x: number
  y: number
}

export interface ParsedSubRenderFadeOutArgs {
  channel: string
  durationSec: number
  x?: number
  y?: number
}

const NORMAL_PLANE_TOKENS = new Set([
  'normal',
  'main',
  'nomal',
  'nnormal',
  'noral',
  'noraml',
  'snormal',
])

function parseRgbaCsv(
  token: string | undefined,
): [number, number, number, number] | null {
  if (!token || !token.includes(',')) return null
  const parts = token.split(',').map((s) => Number.parseFloat(s.trim()))
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null
  const r = Math.max(0, Math.min(255, parts[0])) / 255
  const g = Math.max(0, Math.min(255, parts[1])) / 255
  const b = Math.max(0, Math.min(255, parts[2])) / 255
  const a =
    parts.length >= 4 ? Math.max(0, Math.min(255, parts[3])) / 255 : 1
  return [r, g, b, a]
}

/**
 * Parses `[charaLayer <slot> <plane> [channel]]` (35,912 JP corpus hits:
 * 2-arg x14,622 + 3-arg x21,290; handles corpus typos `NORMAL`, `main`,
 * `nomal`, `nnormal`, `noral`, `noraml`, `snormal`, and 3rd-arg `normal`).
 */
export function parseCharaLayerArgs(
  args: string[],
): ParsedCharaLayerArgs | null {
  if (args.length < 2) return null
  const slot = (args[0] ?? '').trim()
  const rawPlane = (args[1] ?? '').trim().toLowerCase()
  const rawThird = (args[2] ?? '').trim()
  if (!slot || !rawPlane) return null

  if (NORMAL_PLANE_TOKENS.has(rawPlane) || rawThird.toLowerCase() === 'normal') {
    return { slot, plane: 'normal', channel: DEFAULT_SUB_CAMERA_CHANNEL }
  }
  if (rawPlane === 'sub') {
    const channel = rawThird ? rawThird.toUpperCase() : DEFAULT_SUB_CAMERA_CHANNEL
    return { slot, plane: 'sub', channel }
  }
  return null
}

/**
 * Parses `[subCameraFilter [#channel] <filterType> [maskName] [edgeWidth] [r,g,b,a] [edgeType]]`
 * (8,158 JP corpus hits across 1..6 arg forms, including legacy channel-less
 * `[subCameraFilter mask cut359_mask02]` and compound `&` filters like
 * `mask&gray`, `maskEdge&gray`, `mask&darkred`).
 */
export function parseSubCameraFilterArgs(
  args: string[],
): ParsedSubCameraFilterArgs | null {
  if (args.length < 1) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  const filterType = (args[idx] ?? '').trim()
  if (!filterType) return null

  const maskName = args[idx + 1] ? args[idx + 1].trim() : null
  const parsedEdgeWidth =
    args[idx + 2] !== undefined ? parseNonNegativeFloat(args[idx + 2]) : 0
  const edgeWidth = parsedEdgeWidth ?? 0
  const edgeColor = parseRgbaCsv(args[idx + 3]) ?? [1, 1, 1, 1]
  const parsedEdgeType =
    args[idx + 4] !== undefined ? Number.parseInt(args[idx + 4], 10) : 0
  const edgeType = Number.isFinite(parsedEdgeType) ? parsedEdgeType : 0

  return {
    channel,
    filterType,
    maskName,
    edgeWidth,
    edgeColor,
    edgeType,
  }
}

/**
 * Parses `[subRenderFadein[#Variant] [#channel] <durationSec> <x,y>]`
 * (2-arg legacy channel-less form + 3-arg multi-channel `#A..#D` form).
 */
export function parseSubRenderFadeInArgs(
  args: string[],
): ParsedSubRenderFadeInArgs | null {
  if (args.length < 2) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  let durationSec = parseNonNegativeFloat(args[idx])
  let coords = parseCoordPair(args[idx + 1])
  if (durationSec === null || !coords) {
    // Swapped `<x,y> <durationSec>` order observed in JP/9408690310:L588 (`[subRenderFadein #C 0,0 0]`).
    const swappedCoords = parseCoordPair(args[idx])
    const swappedDur = parseNonNegativeFloat(args[idx + 1])
    if (swappedCoords && swappedDur !== null) {
      coords = swappedCoords
      durationSec = swappedDur
    }
  }
  if (durationSec === null || !coords) return null
  return {
    channel,
    durationSec,
    x: coords.x,
    y: coords.y,
  }
}

/**
 * Parses `[subRenderFadeout [#channel] <durationSec> [x,y]]`
 * (1-arg legacy channel-less, 2-arg `#channel duration`, 3-arg with optional `x,y`).
 */
export function parseSubRenderFadeOutArgs(
  args: string[],
): ParsedSubRenderFadeOutArgs | null {
  if (args.length < 1) return null
  let idx = 0
  let channel = DEFAULT_SUB_CAMERA_CHANNEL
  if (isChannelToken(args[0])) {
    channel = args[0].toUpperCase()
    idx = 1
  }
  const durationSec = parseNonNegativeFloat(args[idx])
  if (durationSec === null) return null
  const coords =
    args[idx + 1] !== undefined ? parseCoordPair(args[idx + 1]) : null
  return {
    channel,
    durationSec,
    x: coords?.x,
    y: coords?.y,
  }
}

function registerSubRenderFadeInVariant(
  name: string,
  description: string,
  fsDirection: 'L' | 'R' | null,
): void {
  registerCommand({
    name,
    description,
    execute(ctx, args, raw, line) {
      const parsed = parseSubRenderFadeInArgs(args)
      if (!parsed) {
        ctx.recordGap(line, name, raw, `Invalid arguments for [${name}]: ${raw}`)
        return
      }
      const fsOffset = fsDirection ? resolveFsOffsetX(ctx, fsDirection) : 0
      const handle = ctx.stage?.fadeInSubRender?.({
        channel: parsed.channel,
        durationSec: parsed.durationSec,
        x: parsed.x + fsOffset,
        y: parsed.y,
        instant: ctx.instant,
      })
      if (handle) {
        ctx.registerWait('subCamera', handle)
      }
    },
  })
}

/**
 * Command: `[subCameraOn [count]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,967 / 8,897 JP scripts (22.1%), 3,643 occurrences
 *   (100% standalone; 0-arg x141 legacy 1-channel + 1-arg `1|2|3|4` x3,502)
 *   across all 5 modern eras (`03*` x140, `04*` x689, `05*` x85, `91*` x79, `94*` x2,650).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300121450:L435` (`[subCameraOn]` — Part 2 LB6.5 Traum, first appearance)
 * - `JP/0300130010:L255` (`[subCameraOn 3]` — Part 2 LB7 dual split-screen)
 */
export const subCameraOnCommand = registerCommand({
  name: 'subCameraOn',
  description: 'Enables 1..4 independent sub-camera compositing channels.',
  execute(ctx, args) {
    const parsed = args[0] !== undefined ? Number.parseInt(args[0], 10) : 1
    const count = Number.isFinite(parsed) && parsed > 0 ? parsed : 1
    ctx.stage?.setSubCameraOn?.(count)
  },
})

/**
 * Command: `[subCameraOff]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,207 / 8,897 JP scripts (13.6%), 2,472 occurrences
 *   (100% standalone, 100% 0-arg across `03*`/`04*`/`05*`/`91*`/`94*`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300121450:L550` (`[subCameraOff]`)
 * - `JP/0300130010:L150` (`[subCameraOff]`)
 */
export const subCameraOffCommand = registerCommand({
  name: 'subCameraOff',
  description:
    'Disables all sub-cameras and returns assigned slots to the main character layer.',
  execute(ctx) {
    ctx.stage?.setSubCameraOff?.()
  },
})

/**
 * Command: `[charaLayer <slot> <normal|sub> [#channel]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,971 / 8,897 JP scripts (22.2%), 35,912 occurrences
 *   (100% standalone; 2-arg x14,622 + 3-arg x21,290; channels `#A` x11,361,
 *   `#B` x6,041, `#C` x2,646, `#D` x1,095, `#MASK` x131, `#NODISP` x2).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300121450:L436` (`[charaLayer D sub]`)
 * - `JP/0300130010:L256` (`[charaLayer A sub #A]`)
 * - `JP/0300121450:L552` (`[charaLayer D normal]`)
 */
export const charaLayerCommand = registerCommand({
  name: 'charaLayer',
  description:
    'Assigns a character/image/scene slot to a sub-camera channel or returns it to the main layer.',
  inspectGap(args) {
    const parsed = parseCharaLayerArgs(args)
    if (
      parsed &&
      parsed.plane === 'sub' &&
      (parsed.channel === '#MASK' || parsed.channel === '#NODISP')
    ) {
      return {
        level: 'unimplemented',
        reason: `Unimplemented: [charaLayer] channel ${parsed.channel} is not handled`,
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsed = parseCharaLayerArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaLayer',
        raw,
        `Invalid arguments for [charaLayer]: ${raw}`,
      )
      return
    }
    ctx.stage?.setCharaLayer?.(parsed.slot, parsed.plane, parsed.channel)
  },
})

/**
 * Command: `[subCameraFilter [#channel] <filterType> [maskName] [edgeWidth] [r,g,b,a] [edgeType]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,967 / 8,897 JP scripts (22.1%), 8,158 occurrences
 *   (8,155 standalone + 3 inline; `maskEdge` x5,586, `normal` x1,308,
 *   `through` x948, `mask` x131, `maskEdge&gray` x24, `gray` x23,
 *   `inversion` x17, `mask&gray` x8, `mask&darkred` x1).
 * - **Mask assets**: Loaded from `Image/<maskName>/<maskName>.png`
 *   (luminance mask: white inside window, black outside).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300121450:L451` (`[subCameraFilter mask cut359_mask02]`)
 * - `JP/0300130010:L258` (`[subCameraFilter #A maskEdge cut359_mask05 3 0,0,0,255 1]`)
 * - `JP/0300130010:L262` (`[subCameraFilter #B maskEdge cut359_mask05 3 0,0,0,255 1]`)
 */
export const subCameraFilterCommand = registerCommand({
  name: 'subCameraFilter',
  description:
    'Configures a sub-camera channel luminance mask, edge border, and color grade.',
  inspectGap(args) {
    const parsed = parseSubCameraFilterArgs(args)
    if (!parsed) return null
    if (parsed.filterType.toLowerCase().includes('through')) {
      return {
        level: 'unimplemented',
        reason: 'Unimplemented: subCameraFilter "through" passthrough mode is not implemented',
      }
    }
    if (parsed.edgeType > 1) {
      return {
        level: 'degraded',
        reason: `Degraded: subCameraFilter edgeType=${parsed.edgeType} uses flat uniform edge border`,
      }
    }
    return null
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseSubCameraFilterArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'subCameraFilter',
        raw,
        `Invalid arguments for [subCameraFilter]: ${raw}`,
      )
      return
    }

    let maskTexture: Texture | null = null
    if (
      parsed.maskName &&
      !parsed.maskName.startsWith('#') &&
      ctx.loader.getImageUrl
    ) {
      try {
        const url = ctx.loader.getImageUrl(ctx.region, parsed.maskName)
        maskTexture = await ctx.loader.loadTexture(url, ctx.signal)
      } catch {
        maskTexture = null
        if (!ctx.signal.aborted) {
          ctx.recordGap(
            line,
            'subCameraFilter',
            raw,
            `Degraded: failed to load subCamera mask texture "${parsed.maskName}"`,
            'degraded',
          )
        }
      }
    }

    ctx.stage?.setSubCameraFilter?.({
      channel: parsed.channel,
      filterType: parsed.filterType,
      maskName: parsed.maskName,
      maskTexture,
      edgeWidth: parsed.edgeWidth,
      edgeColor: parsed.edgeColor,
      edgeType: parsed.edgeType,
    })
  },
})

registerSubRenderFadeInVariant(
  'subRenderFadein',
  'Fades in a sub-camera render plane at the specified stage offset.',
  null,
)
registerSubRenderFadeInVariant(
  'subRenderFadeinFSL',
  'Fades in a sub-camera render plane anchored to the widescreen left offset.',
  'L',
)
registerSubRenderFadeInVariant(
  'subRenderFadeinFSR',
  'Fades in a sub-camera render plane anchored to the widescreen right offset.',
  'R',
)
registerSubRenderFadeInVariant(
  'subRenderFadeinFSSideL',
  'Fades in a sub-camera render plane anchored to the widescreen left side.',
  'L',
)
registerSubRenderFadeInVariant(
  'subRenderFadeinFSSideR',
  'Fades in a sub-camera render plane anchored to the widescreen right side.',
  'R',
)

/**
 * Command: `[subRenderFadeout [#channel] <durationSec> [x,y]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,872 / 8,897 JP scripts (21.0%), 9,695 occurrences
 *   (9,679 standalone + 16 inline; 1-arg x146, 2-arg x9,536, 3-arg x13).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300121520:L1264` (`[subRenderFadeout 0.3]`)
 * - `JP/0300130010:L337` (`[subRenderFadeout #A 0.3]`)
 */
export const subRenderFadeoutCommand = registerCommand({
  name: 'subRenderFadeout',
  description: 'Fades out a sub-camera render plane over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseSubRenderFadeOutArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'subRenderFadeout',
        raw,
        `Invalid arguments for [subRenderFadeout]: ${raw}`,
      )
      return
    }
    const handle = ctx.stage?.fadeOutSubRender?.({
      channel: parsed.channel,
      durationSec: parsed.durationSec,
      x: parsed.x,
      y: parsed.y,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('subCamera', handle)
    }
  },
})

/**
 * Command: `[subRenderDepth <#channel> <depth>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 885 / 8,897 JP scripts (9.9%), 3,765 occurrences
 *   (100% standalone, 100% 2-arg; `depth` in `1..10`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300130010:L53` (`[subRenderDepth #A 3]`)
 * - `JP/0300130010:L54` (`[subRenderDepth #B 2]`)
 */
export const subRenderDepthCommand = registerCommand({
  name: 'subRenderDepth',
  description: 'Sets the z-order stacking depth of a sub-camera channel.',
  execute(ctx, args, raw, line) {
    const channel = (args[0] ?? '').trim().toUpperCase()
    const depth = Number.parseInt(args[1] ?? '', 10)
    if (!isChannelToken(channel) || !Number.isFinite(depth)) {
      ctx.recordGap(
        line,
        'subRenderDepth',
        raw,
        `Invalid arguments for [subRenderDepth]: ${raw}`,
      )
      return
    }
    ctx.stage?.setSubRenderDepth?.(channel, depth)
  },
})
