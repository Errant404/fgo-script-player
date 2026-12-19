import { registerCommand } from '../core/registry.ts'

export interface ParsedCommunicationCharaLoopArgs {
  charaGraphId: string
  positionIndex: number
  x?: number
  y?: number
  effectType: number
  variant: number
  face: number
}

/**
 * Parses arguments for `[communicationCharaLoop <charaGraphId> <pos> <effectType> <variant> <faceId>]`.
 *
 * - `charaGraphId`: character figure asset ID (`98003003` Dr. Roman, `98111500` Da Vinci, etc.)
 * - `pos`: either a slot index (`0` left `-256`, `1` center `0`, `2` right `+256`) or an explicit
 *   `x,y` coordinate pair (e.g. `-256,0`, `0,-50` in Unity Y-up coordinates)
 * - `effectType`: hologram transmission frame type (`5` standard Chaldea hologram, `0`/`1` alternate)
 * - `variant`: transmission mode variant (`0`, `2`, `10`)
 * - `face`: initial 0-indexed expression ID (`0`..`10`)
 */
export function parseCommunicationCharaLoopArgs(
  args: string[],
): ParsedCommunicationCharaLoopArgs | null {
  const charaGraphId = args[0]?.trim()
  if (!charaGraphId) {
    return null
  }

  // JP corpus defaults: center slot (1), Chaldea hologram frame (5), variant 0, neutral face 0.
  const posRaw = (args[1] ?? '1').trim()
  let positionIndex = 1
  let x: number | undefined
  let y: number | undefined

  if (posRaw.includes(',')) {
    const [rawX, rawY] = posRaw.split(',')
    const parsedX = Number.parseFloat(rawX ?? '0')
    const parsedY = Number.parseFloat(rawY ?? '0')
    x = Number.isFinite(parsedX) ? parsedX : 0
    y = Number.isFinite(parsedY) ? parsedY : 0
  } else {
    const parsedPos = Number.parseInt(posRaw, 10)
    positionIndex = Number.isFinite(parsedPos) ? parsedPos : 1
  }

  const effectType = Number.parseInt(args[2] ?? '5', 10)
  const variant = Number.parseInt(args[3] ?? '0', 10)
  const face = Number.parseInt(args[4] ?? '0', 10)

  return {
    charaGraphId,
    positionIndex,
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    effectType: Number.isFinite(effectType) ? effectType : 5,
    variant: Number.isFinite(variant) ? variant : 0,
    face: Number.isFinite(face) && face >= 0 ? face : 0,
  }
}

/**
 * Command: `[communicationCharaLoop <charaGraphId> <pos> <effectType> <variant> <faceId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 563 / 8,897 JP scripts (6.3%), 1,424 total occurrences
 *   (100% standalone, 0 inline occurrences, 100% exact case `communicationCharaLoop`,
 *   100% 5-argument form).
 * - **Parameters**:
 *   - `charaGraphId` (`arg0`, 5 unique IDs): `98003003` (Dr. Roman, 1,364 hits),
 *     `98111500` (Da Vinci, 42 hits), `98108400` (11 hits), `98105900` (5 hits), `98107200` (2 hits).
 *   - `pos` (`arg1`): slot index `1` (1,272), `0` (126), `2` (21), plus explicit `x,y` coordinates
 *     `-256,0` (2) and `0,-50` (3).
 *   - `effectType` (`arg2`): `5` (1,411), `0` (9), `1` (4).
 *   - `variant` (`arg3`): `0` (1,421), `2` (2), `10` (1).
 *   - `faceId` (`arg4`): `0`..`10` (`2` x405, `5` x327, `0` x303, `4` x178, `1` x100, `3` x98,
 *     `10` x5, `6` x4, `7` x2, `8` x2).
 * - **Wait pairing**: Only 4 / 1,424 occurrences are followed by `[wait communicationChara]`
 *   because `[communicationCharaLoop]` enters the steady-state hologram scanline loop directly
 *   without playing the opening aperture reveal animation.
 *
 * ## Semantics
 * Preloads the target character figure (`*_merged.png` fallback to `*.png`) and `svtScript`
 * face coordinates strictly before mounting, then mounts the cyan hologram transmission portrait
 * directly in steady-state (`skipIntro: true`, `alpha = 0.88`, `scale = 1`, `transitioning = false`)
 * with continuous CRT scanline animation on `CommunicationLayer`. Registers the settled
 * `WaitHandle` on `'communicationChara'` and resets deterministically on seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000211:L243` (Part 1 Fuyuki — first appearance in FGO)
 * - `JP/0100020420:L12` — `[communicationCharaLoop 98003003 0 5 0 0]` (Part 1 Septem, left `pos=0`)
 * - `JP/0100000630:L14` — `[communicationCharaLoop 98003003 2 5 0 0]` (Part 1 Fuyuki, right `pos=2`)
 * - `JP/9120010131:L10` — `[communicationCharaLoop 98003003 1 5 0 3]` (Interlude, center `pos=1`, face 3)
 * - `JP/9400280210:L11` — `[communicationCharaLoop 98003003 1 5 0 0]` (Event, center `pos=1`)
 * - `JP/9400311110:L14` — `[communicationCharaLoop 98003003 2 5 0 0]` (Event, right `pos=2`)
 */
export const communicationCharaLoopCommand = registerCommand({
  name: 'communicationCharaLoop',
  description:
    'Displays a hologram communication character portrait directly in steady-state scanline loop mode.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: Chaldea communication hologram uses procedural scanline shader instead of Unity communication prefab',
  collectPreload(args, c) {
    const parsed = parseCommunicationCharaLoopArgs(args)
    if (parsed) c.addCharaFigure(parsed.charaGraphId)
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseCommunicationCharaLoopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'communicationCharaLoop',
        raw,
        'Missing communicationCharaLoop arguments',
      )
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
        'communicationCharaLoop',
        raw,
        `Failed to load communicationCharaLoop texture ${parsed.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
      )
      return
    }

    if (ctx.signal.aborted) return

    const handle = ctx.stage.showCommunicationChara({
      charaGraphId: parsed.charaGraphId,
      texture,
      svtScript,
      positionIndex: parsed.positionIndex,
      ...(parsed.x !== undefined ? { x: parsed.x } : {}),
      ...(parsed.y !== undefined ? { y: parsed.y } : {}),
      effectType: parsed.effectType,
      variant: parsed.variant,
      face: parsed.face,
      skipIntro: true,
      instant: ctx.instant,
    })

    ctx.registerWait('communicationChara', handle)
  },
})
