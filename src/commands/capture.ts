import { registerCommand } from '../core/registry.ts'

/**
 * Screen-capture and stage special-effect command family (`[capture]`,
 * `[captureRelease]`, `[specialEffect]`).
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned — 50 total hits across 5 eras)
 * - **`[capture]`**: 28 scripts / 31 hits (100% standalone, 100% 0-arg, 100% exact case
 *   across `01*` x8, `03*` x3, `04*` x3, `91*` x2, `94*` x15). Snapshots the current
 *   PixiJS v8 rendered stage into an offscreen GPU `RenderTexture` for subsequent
 *   `[specialEffect cutting]` or mirror-break transitions.
 * - **`[specialEffect <effectType>]`**: 11 scripts / 13 hits (100% standalone, 100% 1-arg
 *   `cutting`, 100% exact case across `01*` x8, `91*` x1, `94*` x4). Always immediately
 *   follows `[capture]` and slices the captured screen diagonally into two halves that
 *   slide apart while revealing the updated scene underneath. Registers its `WaitHandle`
 *   on `'specialEffect'` for `[wait specialEffect]` (10 hits in JP corpus).
 * - **`[captureRelease]`**: 6 scripts / 6 hits (100% standalone, 100% 0-arg, 100% exact
 *   case across `01*` x1, `94*` x5). Releases and destroys the captured `RenderTexture`
 *   and tears down any active screen-capture overlay.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100021431:L147-L153` (`[capture]` + `[specialEffect cutting]` + `[wait specialEffect]` — Part 1 Septem, first appearance)
 * - `JP/0100062811:L148-L154` (`[capture]` + `[specialEffect cutting]` + `[wait specialEffect]` + `[captureRelease]` — Part 1 Camelot)
 * - `JP/0300090570:L328` (`[capture]` + `[effect bit_talk_mirror_break]` — Part 2 LB6)
 * - `JP/0400042050:L450` (`[capture]` — Ordeal Call III)
 * - `JP/9110120111:L40-L41` (`[capture]` + `[specialEffect cutting]` — Interlude)
 * - `JP/9402080010:L280-L286` (`[capture]` + `[specialEffect cutting]` + `[wait specialEffect]` + `[captureRelease]` — Event)
 */
export const captureCommand = registerCommand({
  name: 'capture',
  description:
    'Snapshots the current PixiJS v8 stage into an offscreen RenderTexture for screen-capture effects.',
  execute(ctx) {
    ctx.stage?.captureStage?.()
  },
})

export const captureReleaseCommand = registerCommand({
  name: 'captureRelease',
  description: 'Releases and destroys the captured stage RenderTexture.',
  execute(ctx) {
    ctx.stage?.releaseCapture?.()
  },
})

export const specialEffectCommand = registerCommand({
  name: 'specialEffect',
  description:
    'Plays a full-screen stage special effect (e.g. diagonal screen-slice cutting) over the captured stage.',
  execute(ctx, args, raw, line) {
    const effectType = args[0]?.trim()
    if (!effectType) {
      ctx.recordGap(
        line,
        'specialEffect',
        raw,
        'Missing required <effectType> argument for [specialEffect]',
      )
      return
    }

    if (ctx.stage?.playStageSpecialEffect) {
      const handle = ctx.stage.playStageSpecialEffect(effectType, ctx.instant)
      ctx.registerWait('specialEffect', handle)
    }
  },
})
