import { registerCommand } from '../core/registry.ts'
import { executeSlotFadeIn } from './charaFadein.ts'

/**
 * Command: `[overlayFadein]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 671 / 8,897 JP scripts (7.5%), 1,716 occurrences
 *   (1,714 standalone + 2 inline inside dialogue lines) across 5 eras
 *   (`03*`: 100, `04*`: 117, `05*`: 11, `91*`: 20, `94*`: 423).
 * - **Case**: 100% exact camelCase `overlayFadein`.
 * - **Arities**:
 *   - 3-arg `[overlayFadein <slot> <durationSec> <posIndex|x,y>]` (1,714 hits):
 *     explicit `x,y` Unity offsets (1,674 hits — e.g. `0,-200` full-screen CGs,
 *     `0,-738` / `0,738` and `0,-800` / `0,800` letterbox bars) or slot position
 *     index `0..2` (40 hits).
 *   - 2-arg `[overlayFadein <slot> <durationSec>]` (2 hits, e.g.
 *     `JP/0300060710:L190`, `JP/9414720720:L1158`): reuses the slot's current
 *     `(x, y)` or `basePosition`.
 * - **Slot producers**: `[imageSet]` (1,063 hits, e.g. `back10000` black letterbox
 *   bars or `cut*` overlays), `[sceneSet]` (503 hits), and `[charaSet]` (149 hits).
 * - **Duration**: `0` (instant snap) to `8.0s`. Runs asynchronously without
 *   blocking unless `[wait charaFade]` or `[wt]` follows.
 * - **Layering & Camera Independence**:
 *   - Renders onto `CharacterLayer.overlayContainer` (`characterOverlayLayer`),
 *     mounted in `PixiStage` above `characterLayer` and normal `effectOverlay.container`,
 *     below `wipe` and `fadeLayer`, and **outside `CameraController`** so letterbox
 *     bars and overlay CGs stay pinned to screen edges during `[cameraMove]`, `[shake]`,
 *     and `[cameraFilter]`.
 *   - Because the sprite remains registered in `CharacterLayer`'s shared slot table,
 *     subsequent `[charaFadeout]` (1,609 hits), `[charaMove]` (1,033), `[charaFace]` (288),
 *     `[charaScale]` (90), `[charaDepth]` (80), and `[charaShake]` (24) operate
 *     seamlessly on overlay slots. Calling `[charaFadein]` on the same slot reparents
 *     it back to `characterLayer`.
 * - **Seek / rollback**: When `ctx.instant` is true, snaps alpha directly to `1`
 *   without running a ticker tween.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300060620:L497` (`[overlayFadein D 1.5 0,-200]` — Part 2 LB6, timed full-screen overlay)
 * - `JP/0300060710:L190` (`[overlayFadein P 2.0]` — Part 2 LB6, 2-arg omitted position)
 * - `JP/0400020541:L212-L213` (`[overlayFadein H 0.1 0,-736]` + `[overlayFadein I 0.1 0,736]` — Ordeal Call I letterbox bars pinned over `[cameraMove]`)
 * - `JP/0500010111:L86-L87` (`[overlayFadein J 0.1 0,-738]` + `[overlayFadein K 0.1 0,738]` — Part 2 Finale letterbox pair)
 * - `JP/9110380110:L208-L209` (`[overlayFadein J 0 0,-738]` + `[overlayFadein K 0 0,738]` — Interlude instant letterbox bars)
 * - `JP/9405420421:L484` (`[overlayFadein H 1.0 0,-200]` — Event 1.0s fade-in over scene)
 * - `JP/9406640210:L1372` (inline `[overlayFadein F 0.4 -10,-90]` inside dialogue line)
 */
export const overlayFadeinCommand = registerCommand({
  name: 'overlayFadein',
  description:
    'Fades a registered character/image slot onto the camera-independent characterOverlayLayer.',
  collectPreload(args, c) {
    c.addSlot(args[0])
  },
  async execute(ctx, args, raw, line) {
    await executeSlotFadeIn(ctx, args, raw, line, {
      commandName: 'overlayFadein',
      overlay: true,
    })
  },
})
