import { registerCommand } from '../core/registry.ts'
import {
  collectPictureFramePreload,
  executePictureFrame,
} from './pictureFrame.ts'

/**
 * Command: `[pictureFrameTop [imageName] [forceFullScreenSize]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 610 / 8,897 JP scripts (6.9%), 1,087 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase `pictureFrameTop`) across
 *   all 5 modern eras (`03*` x16, `04*` x96, `05*` x15, `91*` x12, `94*` x471).
 * - **Arities**:
 *   - 0-arg `[pictureFrameTop]` (320 hits) — clears the active picture frame.
 *   - 1-arg `[pictureFrameTop <imageName>]` (702 hits: `cut063_cinema` x587,
 *     `cut170_gameframe_bright` x65, `cut170_gameframe_dark` x34,
 *     `cut297_frame17` x28, `cut297_frame16` x27, `cut519_cinema` x16,
 *     `cut297_frame15` x10).
 *   - 2-arg `[pictureFrameTop <imageName> forceFullScreenSize]` (65 hits,
 *     100% `forceFullScreenSize`, e.g. `JP/9406220210:L512`).
 * - **Interaction with `[pictureFrame]`**: Co-occurs in 287 scripts where a
 *   frame opened by `[pictureFrameTop <imageName>]` is cleared by 0-arg
 *   `[pictureFrame]` (e.g. `JP/0300100220:L293 -> L334`) or 0-arg
 *   `[pictureFrameTop]` (`JP/0300132131:L149`). Both commands share the same
 *   single frame overlay slot in `OverlayLayer`, differing only in z-layer.
 * - **Asset URL**: `https://static.atlasacademy.io/${region}/Image/${imageName}/${imageName}.png`.
 *
 * ## Semantics
 * Loads and mounts a full-stage picture frame / cinematic letterbox overlay on
 * `fadeLayer` (above `effectLayer`, wipes, masks, and `[fadeout]`/`[fadein]`
 * curtains, while remaining below DOM UI). Calling 0-arg `[pictureFrameTop]`
 * (or 0-arg `[pictureFrame]`) cleanly hides and clears the frame, and
 * `clear()` / rollback resets it deterministically.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300100220:L293 -> L334` (`[pictureFrameTop cut063_cinema]` -> `[pictureFrame]` — Part 2 LB6.5 Traum, first appearance)
 * - `JP/0300132131:L149` (`[pictureFrameTop]` — Part 2 LB7 0-arg clear)
 * - `JP/0400020110:L57` (`[pictureFrameTop cut063_cinema]` — Ordeal Call I)
 * - `JP/0500010130:L20` (`[pictureFrameTop cut063_cinema]` — Part 2 Finale)
 * - `JP/9120530230:L166` (`[pictureFrameTop cut063_cinema]` — Interlude)
 * - `JP/9406220210:L512` (`[pictureFrameTop cut297_frame15 forceFullScreenSize]` — Event 2-arg full-screen frame)
 */
export const pictureFrameTopCommand = registerCommand({
  name: 'pictureFrameTop',
  description:
    'Displays or clears a top-most full-stage picture frame overlay above fades and wipes.',
  collectPreload: collectPictureFramePreload,
  async execute(ctx, args, raw, line) {
    await executePictureFrame(ctx, args, raw, line, {
      commandName: 'pictureFrameTop',
      top: true,
    })
  },
})
