import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { charaSetCommand } from './charaSet.ts'
import { imageSetCommand } from './imageSet.ts'
import { sceneCommand } from './scene.ts'

/**
 * Selects the gender-appropriate Master asset ID (`male` default, `female` when
 * `ctx.masterGender === 'female'`).
 */
export function selectMasterAsset(
  ctx: Pick<CommandContext, 'masterGender'>,
  maleAsset: string,
  femaleAsset: string,
): string {
  return ctx.masterGender === 'female' ? femaleAsset : maleAsset
}

/**
 * Command: `[masterSet <slot> <maleGraphId> <femaleGraphId> <basePos> [baseName...]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 118 / 8,897 JP scripts (1.3%), 177 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `masterSet`, 100% 4-arg) across 5 eras
 *   (`03*`: 5, `04*`: 32, `05*`: 14, `91*`: 9, `94*`: 117).
 * - **Semantics**: Selects `<maleGraphId>` or `<femaleGraphId>` from `ctx.masterGender`
 *   and delegates directly to `[charaSet]`, preserving full slot state, face compositing,
 *   and `prevStep()` / `seekToStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300012310:L860` (`[masterSet E 1098128700 1098128710 0]` — Part 2 LB1, first appearance)
 * - `JP/0300130430:L33` (`[masterSet N 1098253400 1098253430 1]` — Part 2 LB7)
 * - `JP/0400020110` — Ordeal Call I Master sprite
 * - `JP/0500010320` — Part 2 Finale Master sprite
 * - `JP/9110330110` — Interlude Master sprite
 */
export const masterSetCommand = registerCommand({
  name: 'masterSet',
  description:
    'Registers a gender-appropriate Master character portrait slot by delegating to [charaSet].',
  async execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const maleGraphId = args[1]?.trim()
    const femaleGraphId = args[2]?.trim()
    if (!slot || !maleGraphId || !femaleGraphId || args.length < 4) {
      ctx.recordGap(
        line,
        'masterSet',
        raw,
        'Expected at least 4 arguments: <slot> <maleGraphId> <femaleGraphId> <basePos>',
      )
      return
    }
    const graphId = selectMasterAsset(ctx, maleGraphId, femaleGraphId)
    await charaSetCommand.execute(ctx, [slot, graphId, ...args.slice(3)], raw, line)
  },
})

/**
 * Command: `[masterScene <maleBgId> <femaleBgId> [durationSec] [FULLSCREEN_IMAGE_DEVICE_WIDTH]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 37 / 8,897 JP scripts (0.4%), 83 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `masterScene`) across 5 eras
 *   (`01*`: 2, `03*`: 3, `04*`: 42, `05*`: 3, `94*`: 33).
 * - **Arities**: 2-arg instant swap (30 hits, e.g. `JP/0400051110:L85`) and 3-arg
 *   timed GPU crossfade (53 hits, e.g. `JP/0100082211:L790` `2.0s`).
 * - **Semantics**: Selects `<maleBgId>` or `<femaleBgId>` from `ctx.masterGender`
 *   and delegates directly to `[scene]`, preserving strict texture readiness, GPU
 *   crossfade, `'scene'` wait handle, and instant seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100082211:L790` (`[masterScene 37103 37113 2.0]` — Part 1 Solomon, first appearance)
 * - `JP/0300041920:L567` (`[masterScene 77100 77101 0.1]` — Part 2 LB4)
 * - `JP/0400051110:L85` (`[masterScene 246806 246804]` — Ordeal Call IV, 2-arg instant)
 */
export const masterSceneCommand = registerCommand({
  name: 'masterScene',
  description:
    'Displays a gender-appropriate Master background CG by delegating to [scene].',
  async execute(ctx, args, raw, line) {
    const maleBgId = args[0]?.trim()
    const femaleBgId = args[1]?.trim()
    if (!maleBgId || !femaleBgId) {
      ctx.recordGap(
        line,
        'masterScene',
        raw,
        'Expected at least 2 arguments: <maleBgId> <femaleBgId> [durationSec]',
      )
      return
    }
    const bgId = selectMasterAsset(ctx, maleBgId, femaleBgId)
    await sceneCommand.execute(ctx, [bgId, ...args.slice(2)], raw, line)
  },
})

/**
 * Command: `[masterImageSet <slot> <maleImage> <femaleImage> [displayMode] [scaleFlag]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 26 / 8,897 JP scripts (0.3%), 35 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `masterImageSet`, 100% 4-arg) across 5 eras
 *   (`01*`: 3, `03*`: 2, `04*`: 11, `05*`: 2, `94*`: 17).
 * - **Semantics**: Selects `<maleImage>` or `<femaleImage>` from `ctx.masterGender`
 *   and delegates directly to `[imageSet]`, registering the gender-specific CG/image
 *   slot with deferred texture load and `'imageSet'` wait handle.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100082211:L896` (`[masterImageSet E 37100 37110 1]` — Part 1 Solomon, first appearance)
 * - `JP/0300121420:L41` (`[masterImageSet X cut349_emperor_m cut349_emperor_w 1]` — Part 2 LB7)
 * - `JP/0300130110:L18` (`[masterImageSet J cut396_costume_m cut396_costume_w 1]` — Part 2 LB7)
 */
export const masterImageSetCommand = registerCommand({
  name: 'masterImageSet',
  description:
    'Registers a gender-appropriate Master CG/image slot by delegating to [imageSet].',
  async execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const maleImage = args[1]?.trim()
    const femaleImage = args[2]?.trim()
    if (!slot || !maleImage || !femaleImage) {
      ctx.recordGap(
        line,
        'masterImageSet',
        raw,
        'Expected at least 3 arguments: <slot> <maleImage> <femaleImage> [displayMode]',
      )
      return
    }
    const imageName = selectMasterAsset(ctx, maleImage, femaleImage)
    await imageSetCommand.execute(ctx, [slot, imageName, ...args.slice(3)], raw, line)
  },
})
