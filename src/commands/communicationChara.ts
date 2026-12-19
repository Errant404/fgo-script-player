import { registerCommand } from '../core/registry.ts'

export interface ParsedCommunicationCharaArgs {
  charaGraphId: string
  positionIndex: number
  effectType: number
  variant: number
  face: number
}

/**
 * Parses arguments for `[communicationChara <charaGraphId> <posIndex> <effectType> <variant> <faceId>]`.
 *
 * - `charaGraphId`: character figure asset ID (string, e.g. `98003003` Dr. Roman, `98111500` Da Vinci)
 * - `positionIndex`: stage slot index `0` (left `-256`), `1` (center `0`), `2` (right `+256`)
 * - `effectType`: hologram transmission frame type (`5` standard Chaldea hologram, `0` alternate)
 * - `variant`: transmission mode variant (`0` or `1`)
 * - `face`: initial 0-indexed expression ID (`0`..`7`)
 */
export function parseCommunicationCharaArgs(
  args: string[],
): ParsedCommunicationCharaArgs | null {
  const charaGraphId = args[0]?.trim()
  if (!charaGraphId) {
    return null
  }
  // JP corpus defaults: center slot (1), Chaldea hologram frame (5), variant 0, neutral face 0.
  const positionIndex = Number.parseInt(args[1] ?? '1', 10)
  const effectType = Number.parseInt(args[2] ?? '5', 10)
  const variant = Number.parseInt(args[3] ?? '0', 10)
  const face = Number.parseInt(args[4] ?? '0', 10)

  return {
    charaGraphId,
    positionIndex: Number.isFinite(positionIndex) ? positionIndex : 1,
    effectType: Number.isFinite(effectType) ? effectType : 5,
    variant: Number.isFinite(variant) ? variant : 0,
    face: Number.isFinite(face) && face >= 0 ? face : 0,
  }
}

/**
 * Command: `[communicationChara <charaGraphId> <posIndex> <effectType> <variant> <faceId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 270 / 8,897 JP scripts (3.0%), 312 total occurrences
 *   (100% standalone, 0 inline occurrences, 100% lowercase `communicationChara`, 100% 5-arg form).
 * - **Parameters**:
 *   - `charaGraphId` (`arg0`, 4 unique IDs): `98003003` (Dr. Roman, 298 hits),
 *     `98111500` (Da Vinci, 11 hits), `98105900` (2 hits), `98108400` (1 hit).
 *   - `posIndex` (`arg1`): `1` (center, 290 hits), `0` (left, 21 hits), `2` (right, 1 hit).
 *   - `effectType` (`arg2`): `5` (Chaldea hologram frame, 311 hits), `0` (1 hit).
 *   - `variant` (`arg3`): `0` (310 hits), `1` (2 hits).
 *   - `faceId` (`arg4`): `0`..`7` (`0` x118, `2` x60, `5` x53, `4` x37, `1` x26, `3` x17, `7` x1).
 * - **Related commands**: `[communicationCharaLoop]` (1,424), `[communicationCharaFace]` (878),
 *   `[communicationCharaClear]` (1,729), `[communicationCharaStop]` (7), and
 *   `[wait communicationChara]` (1,718).
 *
 * ## Semantics
 * Preloads the target character figure (`*_merged.png` fallback to `*.png`) and `svtScript`
 * face coordinates strictly before mounting, then projects a cyan hologram transmission
 * portrait with animated scanlines on the PixiJS v8 `CommunicationLayer`. Registers the
 * opening projection `WaitHandle` on the `'communicationChara'` wait channel and snaps
 * cleanly during `ctx.instant` seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000111:L55` — `[communicationChara 98003003 0 5 0 2]` (Part 1 Fuyuki, Dr. Roman left)
 * - `JP/0100000211:L223` — `[communicationChara 98003003 1 5 0 0]` (Part 1 Fuyuki, Dr. Roman center)
 * - `JP/0100000331:L42` — `[communicationChara 98003003 1 5 0 4]` (Part 1 Fuyuki, face 4)
 * - `JP/0100000621:L89` — `[communicationChara 98003003 2 5 0 0]` (Part 1 Fuyuki, Dr. Roman right)
 * - `JP/9110050110:L24` — `[communicationChara 98003003 1 5 0 0]` (Interlude)
 * - `JP/9400040110:L30` — `[communicationChara 98003003 1 5 0 0]` (Event)
 */
export const communicationCharaCommand = registerCommand({
  name: 'communicationChara',
  description: 'Displays a hologram communication character portrait on the PixiJS v8 stage.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: Chaldea communication hologram uses procedural scanline shader instead of Unity communication prefab',
  collectPreload(args, c) {
    const parsed = parseCommunicationCharaArgs(args)
    if (parsed) c.addCharaFigure(parsed.charaGraphId)
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseCommunicationCharaArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'communicationChara', raw, 'Missing communicationChara arguments')
      return
    }

    if (!ctx.stage?.showCommunicationChara) {
      return
    }

    const mergedUrl = ctx.loader.getCharaFigureMergedUrl
      ? ctx.loader.getCharaFigureMergedUrl(ctx.region, parsed.charaGraphId)
      : `https://static.atlasacademy.io/${ctx.region}/CharaFigure/${parsed.charaGraphId}/${parsed.charaGraphId}_merged.png`
    const fallbackUrl = ctx.loader.getCharaFigureUrl
      ? ctx.loader.getCharaFigureUrl(ctx.region, parsed.charaGraphId)
      : `https://static.atlasacademy.io/${ctx.region}/CharaFigure/${parsed.charaGraphId}/${parsed.charaGraphId}.png`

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
        ? await ctx.loader.loadSvtScript(ctx.region, parsed.charaGraphId, ctx.signal)
        : null

    let texture: import('pixi.js').Texture
    let svtScript: import('../core/types.ts').SvtScriptMeta | null = null
    try {
      const [loadedTex, loadedMeta] = await Promise.all([loadFigure(), loadMeta()])
      texture = loadedTex
      svtScript = loadedMeta
    } catch (err) {
      if (ctx.signal.aborted) return
      ctx.recordGap(
        line,
        'communicationChara',
        raw,
        `Failed to load communicationChara texture ${parsed.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
      )
      return
    }

    if (ctx.signal.aborted) return

    const handle = ctx.stage.showCommunicationChara({
      charaGraphId: parsed.charaGraphId,
      texture,
      svtScript,
      positionIndex: parsed.positionIndex,
      effectType: parsed.effectType,
      variant: parsed.variant,
      face: parsed.face,
      instant: ctx.instant,
    })

    ctx.registerWait('communicationChara', handle)
  },
})
