import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[enableFullScreen]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,230 / 8,897 JP scripts (47.5%), 4,233 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase `enableFullScreen`,
 *   100% 0-arg) across 5 eras (`03*` x607, `04*` x533, `05*` x45, `91*` x202,
 *   `94*` x2,843).
 * - Introduced in Part 2 (`JP/0300070010:L6`) when FGO expanded its story
 *   stage from 16:9 (`1024x576`) to 21:9 widescreen (`1344x576`).
 * - Placed at the top of the script header right alongside `[soundStopAll]`.
 *
 * ## Semantics
 * - Enables widescreen 21:9 stage layout via `ctx.setFullScreen(true)`, which
 *   updates `RuntimeState.fullScreen = true` and resizes `PixiStage` (and all
 *   managed `StageLayer` instances) from `STAGE_WIDTH_STANDARD` (`1024`) to
 *   `STAGE_WIDTH_FULLSCREEN` (`1344`) at `STAGE_HEIGHT` (`576`).
 * - Resets back to `false` (`1024x576`) on script reload / reset so standard
 *   16:9 scripts never inherit widescreen width from a previously loaded script.
 * - Deterministic across `prevStep()` / `seekToStep()` replay.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300070010:L6` (Part 2 LB5.5 Heian-kyo — first `[enableFullScreen]` in FGO)
 * - `JP/0400000110:L7` (Ordeal Call Prologue)
 * - `JP/0500010130:L5` (Part 2 Finale)
 * - `JP/9110360110:L5` (Interlude)
 * - `JP/9406880420:L5` (Event)
 */
export const enableFullScreenCommand = registerCommand({
  name: 'enableFullScreen',
  description:
    'Enables 21:9 widescreen stage layout (1344x576) for the current script.',
  collectPreload(_args, c) {
    c.fullScreen = true
  },
  execute(ctx) {
    ctx.setFullScreen(true)
  },
})
