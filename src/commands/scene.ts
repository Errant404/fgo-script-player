import { registerCommand } from '../core/registry.ts'

export const FULLSCREEN_IMAGE_DEVICE_WIDTH_FLAG = 'FULLSCREEN_IMAGE_DEVICE_WIDTH'

export interface ParsedSceneArgs {
  bgId: string
  durationSec: number
  fullWidth: boolean
}

/**
 * Parses arguments for `[scene <bgId> [durationSec] [FULLSCREEN_IMAGE_DEVICE_WIDTH]]`.
 *
 * Supported parameter forms across the JP script corpus:
 * - 1-arg: `[scene <bgId>]` -> instant switch (`durationSec = 0`, `fullWidth = false`)
 * - 2-arg numeric: `[scene <bgId> <durationSec>]` -> GPU crossfade over `durationSec` seconds
 * - 2-arg flag: `[scene <bgId> FULLSCREEN_IMAGE_DEVICE_WIDTH]` -> instant switch with `fullWidth = true`
 * - 3-arg: `[scene <bgId> <durationSec> FULLSCREEN_IMAGE_DEVICE_WIDTH]` -> crossfade with `fullWidth = true`
 */
export function parseSceneArgs(args: string[]): ParsedSceneArgs | null {
  const bgId = args[0]?.trim()
  if (!bgId) {
    return null
  }

  let durationSec = 0
  let fullWidth = false

  for (let i = 1; i < args.length; i += 1) {
    const token = args[i]?.trim()
    if (!token) continue
    if (token === FULLSCREEN_IMAGE_DEVICE_WIDTH_FLAG) {
      fullWidth = true
      continue
    }
    const parsed = Number.parseFloat(token)
    if (Number.isFinite(parsed)) {
      durationSec = Math.max(0, parsed)
    }
  }

  return { bgId, durationSec, fullWidth }
}

/**
 * Command: `[scene]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,788 / 8,897 JP scripts (98.8%), 33,238 total occurrences
 *   (33,203 standalone lines + 35 inline occurrences inside dialogue lines).
 * - **Parameter forms**:
 *   - 1-arg `[scene <bgId>]`: 29,832 hits — instant background switch (`durationSec = 0`).
 *   - 2-arg numeric `[scene <bgId> <durationSec>]`: 3,374 hits — asynchronous GPU crossfade
 *     over `durationSec` seconds (`0.0` to `10.0s`, no artificial duration cap).
 *   - 2-arg flag `[scene <bgId> FULLSCREEN_IMAGE_DEVICE_WIDTH]`: 1 hit
 *     (`JP/0300100420:L470`, `[scene 124404 FULLSCREEN_IMAGE_DEVICE_WIDTH]`) — instant switch
 *     scaled to full stage width.
 *   - 3-arg `[scene <bgId> <durationSec> FULLSCREEN_IMAGE_DEVICE_WIDTH]`: 31 hits — crossfade
 *     scaled to full stage width.
 * - **Background ID formats**:
 *   - 5-digit IDs (18,458 hits), including `10000` (solid black, 4,864 hits) and `10001`
 *     (solid white, 786 hits).
 *   - 6-digit IDs (14,723 hits), e.g. `110100`, `124400`, `180600`.
 *   - 8-digit date-stamped IDs (57 hits), e.g. `20160201`, `20170401`.
 *   - All resolve to `https://static.atlasacademy.io/<region>/Back/back<bgId>.png`.
 *
 * ## Semantics
 * 1. Awaits strict texture readiness (`loader.loadTexture`) before mutating the stage so
 *    frame 0 of any swap or crossfade always has a decoded GPU texture.
 * 2. Hands the texture to the PixiJS v8 `backgroundLayer` (`stage.setBackground`):
 *    - When `instant` (seek/rollback) or `durationSec <= 0`, swaps immediately.
 *    - When `durationSec > 0`, keeps the outgoing background `Sprite` at `alpha = 1`
 *      underneath and tweens the incoming `Sprite` linearly from `alpha = 0` to `1` on
 *      the PixiJS ticker, then removes and destroys the outgoing `Sprite`.
 * 3. Registers the transition `WaitHandle` on the `'scene'` wait channel so `[wait scene]`
 *    (206 JP corpus hits) awaits completion while `[scene]` itself runs non-blocking.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L5` — `[scene 10110]` (Part 1 Fuyuki Prologue, 1-arg instant 5-digit BG)
 * - `JP/0100000311:L132` — `[scene 10210 1.5]` (Part 1 Fuyuki, 1.5s crossfade from `10200`)
 * - `JP/0200030111:L10,L21` — `[scene 46101]` -> `[scene 46100 2.0]` (Part 1.5 Shimousa, 2.0s crossfade)
 * - `JP/0300000110:L65,L85` — `[scene 10401]` -> `[scene 10400 2.0]` (Part 2 Lostbelt Prologue, 2.0s crossfade)
 * - `JP/0300091321:L237` — `[scene 124400 0.5 FULLSCREEN_IMAGE_DEVICE_WIDTH]` (Part 2, 3-arg full-width crossfade)
 * - `JP/0300100420:L470` — `[scene 124404 FULLSCREEN_IMAGE_DEVICE_WIDTH]` (Part 2, 2-arg full-width instant)
 * - `JP/0400000110:L46,L61` — `[scene 110100]` -> `[scene 180600 1.5]` (Ordeal Call, 6-digit BG 1.5s crossfade)
 * - `JP/9400240110:L21,L60` — `[scene 10000]` -> `[scene 22000 1.0]` (Event, black to BG 1.0s crossfade)
 * - `JP/9140250120:L204` — inline `[scene 20170401 0.5]` (8-digit date-stamped BG inline in dialogue)
 */
export const sceneCommand = registerCommand({
  name: 'scene',
  description: 'Displays or crossfades the stage background texture on the PixiJS v8 background layer.',
  collectPreload(args, c) {
    const parsed = parseSceneArgs(args)
    if (parsed) {
      c.addTexture(c.loader.getBackgroundUrl(c.region, parsed.bgId))
    }
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseSceneArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'scene', raw, 'Missing background ID argument')
      return
    }

    if (!ctx.stage) {
      return
    }

    const url = ctx.loader.getBackgroundUrl(ctx.region, parsed.bgId)
    const texture = await ctx.loader.loadTexture(url, ctx.signal)
    if (ctx.signal.aborted) {
      return
    }

    const handle = ctx.stage.setBackground({
      bgId: parsed.bgId,
      texture,
      durationSec: parsed.durationSec,
      fullWidth: parsed.fullWidth,
      instant: ctx.instant,
    })

    ctx.registerWait('scene', handle)
  },
})
