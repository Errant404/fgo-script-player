import type { Texture } from 'pixi.js'
import { ATLAS_STATIC_BASE } from '../../core/constants.ts'
import type {
  CharacterSlotState,
  CommandContext,
  SvtScriptMeta,
} from '../../core/types.ts'

export interface LoadedSlotTexture {
  texture: Texture | null
  svtScript: SvtScriptMeta | null
  aborted: boolean
}

/**
 * Shared texture + `mstSvtScript` preloader for character, `[imageSet]`, and
 * `[sceneSet]` slots (used by `[charaFadein]`, `[charaFadeTime]`, etc.).
 *
 * Dispatch order:
 * 1. `slotState.isScene`: loads `Back/back{bgId}.png` via `getBackgroundUrl`
 *    directly (avoiding spurious `Image/` 404s).
 * 2. `slotState.isImage`: loads `Image/{id}/{id}.png` with optional fallback URL.
 * 3. Default `CharaFigure`: loads `{id}_merged.png` (falling back to `{id}.png`)
 *    in parallel with `mstSvtScript` expression metadata.
 */
export async function loadSlotTexture(
  ctx: CommandContext,
  slotState: CharacterSlotState,
  commandName: string,
  raw: string,
  line: number,
): Promise<LoadedSlotTexture> {
  if (slotState.isScene) {
    const bgUrl = ctx.loader.getBackgroundUrl(ctx.region, slotState.charaGraphId)
    try {
      const texture = await ctx.loader.loadTexture(bgUrl, ctx.signal)
      return { texture, svtScript: null, aborted: ctx.signal.aborted }
    } catch (err) {
      if (ctx.signal.aborted) {
        return { texture: null, svtScript: null, aborted: true }
      }
      ctx.recordGap(
        line,
        commandName,
        raw,
        `Failed to load sceneSet texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
      )
      return { texture: null, svtScript: null, aborted: false }
    }
  }

  if (slotState.isEquip) {
    const encodedId = encodeURIComponent(slotState.charaGraphId)
    const equipUrl = ctx.loader.getEquipGraphUrl
      ? ctx.loader.getEquipGraphUrl(ctx.region, slotState.charaGraphId)
      : `${ATLAS_STATIC_BASE}/${ctx.region}/CharaGraph/${encodedId}/${encodedId}a.png`
    try {
      const texture = await ctx.loader.loadTexture(equipUrl, ctx.signal)
      return { texture, svtScript: null, aborted: ctx.signal.aborted }
    } catch (err) {
      if (ctx.signal.aborted) {
        return { texture: null, svtScript: null, aborted: true }
      }
      ctx.recordGap(
        line,
        commandName,
        raw,
        `Failed to load equipSet texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
      )
      return { texture: null, svtScript: null, aborted: false }
    }
  }

  if (slotState.isImage) {
    const encodedId = encodeURIComponent(slotState.charaGraphId)
    const imageUrl = ctx.loader.getImageUrl
      ? ctx.loader.getImageUrl(ctx.region, slotState.charaGraphId)
      : `${ATLAS_STATIC_BASE}/${ctx.region}/Image/${encodedId}/${encodedId}.png`
    const fallbackUrl = ctx.loader.getImageFallbackUrl
      ? ctx.loader.getImageFallbackUrl(ctx.region, slotState.charaGraphId)
      : null

    try {
      const texture = await ctx.loader.loadTexture(imageUrl, ctx.signal)
      return { texture, svtScript: null, aborted: ctx.signal.aborted }
    } catch (imgErr) {
      if (ctx.signal.aborted) {
        return { texture: null, svtScript: null, aborted: true }
      }
      if (fallbackUrl) {
        try {
          const texture = await ctx.loader.loadTexture(fallbackUrl, ctx.signal)
          return { texture, svtScript: null, aborted: ctx.signal.aborted }
        } catch (fbErr) {
          if (ctx.signal.aborted) {
            return { texture: null, svtScript: null, aborted: true }
          }
          ctx.recordGap(
            line,
            commandName,
            raw,
            `Failed to load image texture ${slotState.charaGraphId}: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`,
          )
        }
      } else {
        ctx.recordGap(
          line,
          commandName,
          raw,
          `Failed to load image texture ${slotState.charaGraphId}: ${imgErr instanceof Error ? imgErr.message : String(imgErr)}`,
        )
      }
      return { texture: null, svtScript: null, aborted: false }
    }
  }

  const mergedUrl = ctx.loader.getCharaFigureMergedUrl
    ? ctx.loader.getCharaFigureMergedUrl(ctx.region, slotState.charaGraphId)
    : `${ATLAS_STATIC_BASE}/${ctx.region}/CharaFigure/${slotState.charaGraphId}/${slotState.charaGraphId}_merged.png`
  const fallbackUrl = ctx.loader.getCharaFigureUrl
    ? ctx.loader.getCharaFigureUrl(ctx.region, slotState.charaGraphId)
    : `${ATLAS_STATIC_BASE}/${ctx.region}/CharaFigure/${slotState.charaGraphId}/${slotState.charaGraphId}.png`

  const loadFigure = async () => {
    try {
      return await ctx.loader.loadTexture(mergedUrl, ctx.signal)
    } catch (mergedErr) {
      if (ctx.signal.aborted) throw mergedErr
      return await ctx.loader.loadTexture(fallbackUrl, ctx.signal)
    }
  }

  const loadMeta = async () =>
    ctx.loader.loadSvtScript
      ? await ctx.loader.loadSvtScript(
          ctx.region,
          slotState.charaGraphId,
          ctx.signal,
        )
      : null

  try {
    const [texture, svtScript] = await Promise.all([loadFigure(), loadMeta()])
    return { texture, svtScript, aborted: ctx.signal.aborted }
  } catch (err) {
    if (ctx.signal.aborted) {
      return { texture: null, svtScript: null, aborted: true }
    }
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Failed to load CharaFigure texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
    )
    return { texture: null, svtScript: null, aborted: false }
  }
}
