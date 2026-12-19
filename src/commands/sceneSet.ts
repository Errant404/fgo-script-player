import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState } from '../core/types.ts'
import { replaceCharacterSlotDefinition } from './charaSet.ts'
import { type ImageBasePosition, parseImageSetArgs } from './imageSet.ts'

export interface ParsedSceneSetArgs {
  slot: string
  bgId: string
  basePosition: ImageBasePosition
  x?: number
  y?: number
}

/**
 * Parses `[sceneSet <slot> <bgId> [displayMode] [scaleFlag]]` arguments.
 *
 * Reuses `parseImageSetArgs` and maps `imageName -> bgId`.
 * Returns `null` when fewer than 2 required arguments (`slot`, `bgId`) are given.
 */
export function parseSceneSetArgs(args: string[]): ParsedSceneSetArgs | null {
  const parsed = parseImageSetArgs(args)
  if (!parsed) {
    return null
  }
  return {
    slot: parsed.slot,
    bgId: parsed.imageName,
    basePosition: parsed.basePosition,
    ...(parsed.x !== undefined ? { x: parsed.x } : {}),
    ...(parsed.y !== undefined ? { y: parsed.y } : {}),
  }
}

/**
 * Command: `[sceneSet <slot> <bgId> <displayMode> [scaleFlag]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 3,152 / 8,897 JP scripts (35.4%), 16,975 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase `sceneSet`) across 5 eras
 *   (`03*` x382, `04*` x513, `05*` x45, `91*` x102, `94*` x2,110).
 * - **Arities**:
 *   - 3-arg `[sceneSet <slot> <bgId> <displayMode>]`: 16,786 hits
 *     (`displayMode` `'1'` x16,973, `'0'` x2).
 *   - 4-arg `[sceneSet <slot> <bgId> <displayMode> 1]`: 189 hits
 *     (e.g. `JP/0300090850:L16` `[sceneSet G 120901 1 1]`).
 *
 * ## Semantics
 * - Registers a `Back/` background asset into the shared character slot table
 *   (`state.characters[slot]` with `isImage: true, isScene: true`) so
 *   subsequent `[charaFadein]`, `[charaFadeTime]`, `[charaFadeout]`,
 *   `[charaMove]`, `[charaScale]`, `[charaDepth]`, `[charaPut]`,
 *   `[charaFilter]`, and `[charaShake]` commands operate seamlessly on layered
 *   background panels, split-screens, and pan/zoom backdrops.
 * - Deferred texture loading: performs zero eager network fetches at
 *   `[sceneSet]` time and loads directly from `getBackgroundUrl(region, bgId)`
 *   (zero spurious `Image/` 404s) when displayed.
 * - Registers a settled `'sceneSet'` wait handle keyed by `slot`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300030711:L232` (`[sceneSet I 67200 1]` — Part 2 LB3, first appearance)
 * - `JP/0300090850:L16` (`[sceneSet G 120901 1 1]` — Part 2 LB6, 4-arg)
 * - `JP/0400020110` (Ordeal Call layered backdrop)
 * - `JP/0500010130` (Part 2 Finale layered backdrop)
 * - `JP/9120530230` (Interlude layered backdrop)
 * - `JP/9406880420` (Event layered backdrop)
 */
export const sceneSetCommand = registerCommand({
  name: 'sceneSet',
  description:
    'Registers a Back/ background image in a character slot for layered display and animation.',
  collectPreload(args, c) {
    const parsed = parseSceneSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, {
        charaGraphId: parsed.bgId,
        isImage: true,
        isScene: true,
      })
    }
  },
  execute(ctx, args, raw, line) {
    const parsed = parseSceneSetArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'sceneSet',
        raw,
        'Expected at least 2 arguments: <slot> <bgId> [displayMode]',
      )
      return
    }

    const slotState: CharacterSlotState = {
      slot: parsed.slot,
      charaGraphId: parsed.bgId,
      basePosition: parsed.basePosition,
      baseName: '',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
      isImage: true,
      isScene: true,
      ...(parsed.x !== undefined ? { x: parsed.x } : {}),
      ...(parsed.y !== undefined ? { y: parsed.y } : {}),
    }

    replaceCharacterSlotDefinition(ctx, slotState)
    ctx.registerWait(
      'sceneSet',
      { promise: Promise.resolve(), settleNow: () => {} },
      parsed.slot,
    )
  },
})
