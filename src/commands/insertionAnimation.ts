import { ATLAS_STATIC_BASE } from '../core/constants.ts'
import { registerCommand } from '../core/registry.ts'
import type { CommandContext, CommandHandler } from '../core/types.ts'
import { type FsSide, resolveFsOffsetX } from './charaFSPositions.ts'
import { parseCoordPair } from './utils/parseArgs.ts'

function registerInsertionSet(
  commandName: string,
  side?: FsSide,
): CommandHandler {
  return registerCommand({
    name: commandName,
    description: `Configures stage coordinates for an insertion cut-in animation${side ? ` (fullscreen-${side} offset)` : ''}.`,
    execute(ctx, args, raw, line) {
      const name = args[0]?.trim()
      if (!name) {
        ctx.recordGap(
          line,
          commandName,
          raw,
          `Missing required <animName> argument for [${commandName}]`,
        )
        return
      }
      const coords = parseCoordPair(args[1]) ?? { x: 0, y: 0 }
      const offsetX = side ? resolveFsOffsetX(ctx, side) : 0
      ctx.stage?.setInsertionAnimation?.(name, coords.x + offsetX, coords.y)
    },
  })
}

/**
 * Commands: `[insertionAnimationSet]`, `[insertionAnimationSetFSSideL]`,
 * `[insertionAnimationSetFSSideR]`, `[insertionAnimationStart]`, `[insertionAnimationEnd]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 13 / 8,897 JP scripts (`04*` x1 + `94*` x12), 48 command hits +
 *   32 `[wait insertionAnimationStart/End <animName>]` hits (100% standalone, 100% exact camelCase):
 *   - `[insertionAnimationSet <animName> <x,y>]`: 5 scripts / 7 hits (`ac_fude_h_open_close_LtoR`,
 *     `ac_fude_h_open_close_RtoL`, `ac_fude_v_open_close_UtoD`, e.g. `JP/9409150211:L62`, `JP/9409150630:L177-L178`).
 *   - `[insertionAnimationSetFSSideL <animName> <x,y>]`: 5 scripts / 5 hits (`ac_fude_triangle_slide_L`,
 *     e.g. `JP/9409150211:L570`, `JP/9409150421:L81`).
 *   - `[insertionAnimationSetFSSideR <animName> <x,y>]`: 4 scripts / 4 hits (`ac_fude_triangle_slide_R`,
 *     e.g. `JP/0400074810:L4113`, `JP/9409150130:L199`).
 *   - `[insertionAnimationStart <animName> <imageName>]`: 13 scripts / 16 hits (100% 2-arg;
 *     `imageName` loads `Image/<imageName>/<imageName>.png`, verified HTTP 200 on `cut529_*`,
 *     `cut530_*`, `cut531_*`, `cut536_*`).
 *   - `[insertionAnimationEnd <animName>]`: 13 scripts / 16 hits (100% 1-arg).
 * - **Wait sync**: Every `Start`/`End` is paired with `[wait insertionAnimationStart <animName>]`
 *   (16 hits) or `[wait insertionAnimationEnd <animName>]` (16 hits).
 */
export const insertionAnimationSetCommand = registerInsertionSet(
  'insertionAnimationSet',
)

export const insertionAnimationSetFSSideLCommand = registerInsertionSet(
  'insertionAnimationSetFSSideL',
  'L',
)

export const insertionAnimationSetFSSideRCommand = registerInsertionSet(
  'insertionAnimationSetFSSideR',
  'R',
)

async function loadInsertionImage(
  ctx: CommandContext,
  imageName: string,
  raw: string,
  line: number,
) {
  const encoded = encodeURIComponent(imageName)
  const imageUrl = ctx.loader.getImageUrl
    ? ctx.loader.getImageUrl(ctx.region, imageName)
    : `${ATLAS_STATIC_BASE}/${ctx.region}/Image/${encoded}/${encoded}.png`
  try {
    return await ctx.loader.loadTexture(imageUrl, ctx.signal)
  } catch (err) {
    if (!ctx.signal.aborted) {
      ctx.recordGap(
        line,
        'insertionAnimationStart',
        raw,
        `Failed to load insertion animation texture ${imageName}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    return null
  }
}

export const insertionAnimationStartCommand = registerCommand({
  name: 'insertionAnimationStart',
  description: 'Loads a cut-in image and starts the configured insertion animation.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: uses linear clip/slide PixiJS approximation instead of Unity InsertionAnimations brush prefab',
  collectPreload(args, c) {
    const imageName = args[1]?.trim()
    if (imageName && c.loader.getImageUrl) {
      c.addTexture(c.loader.getImageUrl(c.region, imageName))
    }
  },
  async execute(ctx, args, raw, line) {
    const name = args[0]?.trim()
    const imageName = args[1]?.trim()
    if (!name || !imageName) {
      ctx.recordGap(
        line,
        'insertionAnimationStart',
        raw,
        'Expected 2 arguments: <animName> <imageName>',
      )
      return
    }

    if (!ctx.stage?.startInsertionAnimation) {
      return
    }

    const texture = await loadInsertionImage(ctx, imageName, raw, line)
    if (!texture || ctx.signal.aborted) {
      return
    }

    const handle = ctx.stage.startInsertionAnimation({
      name,
      imageName,
      texture,
      instant: ctx.instant,
    })
    ctx.registerWait('insertionAnimationStart', handle, name)
  },
})

export const insertionAnimationEndCommand = registerCommand({
  name: 'insertionAnimationEnd',
  description: 'Plays the closing animation and tears down an active insertion animation.',
  execute(ctx, args, raw, line) {
    const name = args[0]?.trim()
    if (!name) {
      ctx.recordGap(
        line,
        'insertionAnimationEnd',
        raw,
        'Missing required <animName> argument for [insertionAnimationEnd]',
      )
      return
    }

    if (!ctx.stage?.endInsertionAnimation) {
      return
    }

    const handle = ctx.stage.endInsertionAnimation({
      name,
      instant: ctx.instant,
    })
    ctx.registerWait('insertionAnimationEnd', handle, name)
  },
})
