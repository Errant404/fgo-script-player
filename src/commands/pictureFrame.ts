import { STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { getImageUrl } from '../core/loader.ts'
import { registerCommand } from '../core/registry.ts'
import type {
  CommandContext,
  CommandPreloadCollector,
} from '../core/types.ts'

export function collectPictureFramePreload(
  args: string[],
  c: CommandPreloadCollector,
): void {
  const parsed = parsePictureFrameArgs(args)
  if (!parsed.imageName) return
  const resolved = c.fullScreen
    ? (c.loader.resolveFullScreenImageName?.(c.region, parsed.imageName) ??
      (parsed.imageName === 'cut063_cinema'
        ? 'cut063_cinema_fs'
        : parsed.imageName === 'cut258_scope'
          ? 'cut258_scope_fs'
          : null) ??
      parsed.imageName)
    : parsed.imageName
  const url = c.loader.getImageUrl
    ? c.loader.getImageUrl(c.region, resolved)
    : getImageUrl(c.region, resolved)
  c.addTexture(url)
}

export interface ParsedPictureFrameArgs {
  imageName: string | null
  forceFullScreenSize: boolean
}

/**
 * Shared execution helper for `[pictureFrame]` and `[pictureFrameTop]`,
 * differing only in `top` z-layer mounting on `OverlayLayer`.
 */
export async function executePictureFrame(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  options: { commandName: 'pictureFrame' | 'pictureFrameTop'; top: boolean },
): Promise<void> {
  const parsed = parsePictureFrameArgs(args)
  if (!parsed.imageName) {
    ctx.stage?.setPictureFrame?.(null)
    return
  }

  const isFullScreen =
    (ctx.stage?.logicalWidth ?? STAGE_WIDTH_STANDARD) > STAGE_WIDTH_STANDARD
  // Resolve dedicated 21:9 `_fs` variant from asset_storage.json (fallback covers known `_fs` frames).
  const fullScreenVariant = isFullScreen
    ? (ctx.loader.resolveFullScreenImageName?.(ctx.region, parsed.imageName) ??
      (parsed.imageName === 'cut063_cinema'
        ? 'cut063_cinema_fs'
        : parsed.imageName === 'cut258_scope'
          ? 'cut258_scope_fs'
          : null))
    : null
  const isFullScreenAsset = fullScreenVariant !== null
  const fetchImageName = fullScreenVariant ?? parsed.imageName

  const url = ctx.loader.getImageUrl
    ? ctx.loader.getImageUrl(ctx.region, fetchImageName)
    : getImageUrl(ctx.region, fetchImageName)

  try {
    const texture = await ctx.loader.loadTexture(url, ctx.signal)
    if (ctx.signal.aborted) return
    ctx.stage?.setPictureFrame?.({
      imageName: parsed.imageName,
      texture,
      forceFullScreenSize: parsed.forceFullScreenSize,
      ...(isFullScreenAsset ? { isFullScreenAsset: true } : {}),
      ...(options.top ? { top: true } : {}),
    })
  } catch (err) {
    if (ctx.signal.aborted) return
    ctx.recordGap(
      line,
      options.commandName,
      raw,
      `Failed to load [${options.commandName}] "${parsed.imageName}": ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * Parses `[pictureFrame [imageName] [forceFullScreenSize]]` arguments:
 * - 0-arg `[pictureFrame]` (1,698 hits) -> `{ imageName: null, forceFullScreenSize: false }` (clears frame)
 * - 1-arg `[pictureFrame <imageName>]` (1,653 hits) -> displays `<imageName>` covering stage
 * - 2-arg `[pictureFrame <imageName> forceFullScreenSize]` (130 hits) -> stretches `<imageName>` edge-to-edge
 */
export function parsePictureFrameArgs(args: string[]): ParsedPictureFrameArgs {
  const imageName = args[0]?.trim() || null
  if (!imageName) {
    return { imageName: null, forceFullScreenSize: false }
  }
  const flag = (args[1] ?? '').trim().toLowerCase()
  const forceFullScreenSize = flag === 'forcefullscreensize' || flag === '1' || flag === 'true'
  return { imageName, forceFullScreenSize }
}

/**
 * Command: `[pictureFrame [imageName] [forceFullScreenSize]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,465 / 8,897 JP scripts (16.5%), 3,482 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `pictureFrame`) across 6 eras
 *   (`02*` x4, `03*` x671, `04*` x267, `05*` x28, `91*` x217, `94*` x2,295).
 * - **Arities**:
 *   - 0-arg `[pictureFrame]` (1,698 hits) — clears active picture frame overlay.
 *   - 1-arg `[pictureFrame <imageName>]` (1,653 hits: `cut063_cinema` x1,442,
 *     `cut170_gameframe_bright` x102, `cut170_gameframe_dark` x32, `cut049_frame01` x18,
 *     `cut131_frame` x11, etc.).
 *   - 2-arg `[pictureFrame <imageName> forceFullScreenSize]` (130 hits: `cut297_frame17` x56,
 *     `cut297_frame16` x54, `cut297_frame15` x20; plus 1 hit `[pictureFrame cut049_frame01 1]`).
 * - **Asset URL**: `https://static.atlasacademy.io/${region}/Image/${imageName}/${imageName}.png`.
 *
 * ## Semantics
 * Loads and mounts a full-stage border/letterbox overlay sprite on `OverlayLayer`
 * (above characters and effects, below flash/mask/fade and DOM `DialogueBox`).
 * Calling 0-arg `[pictureFrame]` cleanly hides and clears the overlay, and
 * `clear()` / rollback resets it deterministically.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200040140:L530,L725` (`[pictureFrame cut049_frame01]` -> `[pictureFrame]` — Part 1.5 Salem, first appearance)
 * - `JP/0300040510:L55,L201` (`[pictureFrame cut063_cinema]` -> `[pictureFrame]` — Part 2 LB4 cinema letterbox)
 * - `JP/0400020110` (`[pictureFrame cut063_cinema]` — Ordeal Call)
 * - `JP/9404770310:L10` (`[pictureFrame cut170_gameframe_bright]` — Event game frame)
 * - `JP/9406220610:L77` (`[pictureFrame cut297_frame17 forceFullScreenSize]` — Event 2-arg full-screen frame)
 */
export const pictureFrameCommand = registerCommand({
  name: 'pictureFrame',
  description:
    'Displays or clears a full-stage image frame / cinematic letterbox overlay via Atlas Academy Image CDN.',
  collectPreload: collectPictureFramePreload,
  async execute(ctx, args, raw, line) {
    await executePictureFrame(ctx, args, raw, line, {
      commandName: 'pictureFrame',
      top: false,
    })
  },
})
