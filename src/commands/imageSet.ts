import {
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../core/constants.ts'
import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState } from '../core/types.ts'
import { replaceCharacterSlotDefinition } from './charaSet.ts'

export type ImageBasePosition = 0 | 1 | 2

export interface ParsedImageSetArgs {
  slot: string
  imageName: string
  basePosition: ImageBasePosition
  fullScreenScale: boolean
  x?: number
  y?: number
}

/**
 * Parses `[imageSet <slot> <imageName> [displayMode] [scaleFlag]]` arguments.
 *
 * Returns `null` when fewer than 2 required arguments (`slot`, `imageName`) are given.
 */
export function parseImageSetArgs(args: string[]): ParsedImageSetArgs | null {
  if (args.length < 2) {
    return null
  }
  const slot = args[0]?.trim()
  const imageName = args[1]?.trim()
  if (!slot || !imageName) {
    return null
  }

  const rawMode = args[2]?.trim()
  let basePosition: ImageBasePosition = 1
  let x: number | undefined
  let y: number | undefined

  if (rawMode === '0') {
    basePosition = 0
  } else if (rawMode === '1') {
    basePosition = 1
  } else if (rawMode === '2') {
    basePosition = 2
  } else if (rawMode && rawMode.includes(',')) {
    const [rawX, rawY] = rawMode.split(',')
    const parsedX = Number.parseFloat(rawX)
    const parsedY = Number.parseFloat(rawY)
    if (Number.isFinite(parsedX) && Number.isFinite(parsedY)) {
      x = parsedX
      y = parsedY
    }
  }

  const fullScreenScale = args[3]?.trim() === '1'
  return { slot, imageName, basePosition, fullScreenScale, x, y }
}

/**
 * Command: `[imageSet]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,714 / 8,897 JP scripts (30.5%), 7,675 total occurrences
 *   across all 7 eras (`01*`: 16, `02*`: 48, `03*`: 392, `04*`: 242, `05*`: 19,
 *   `91*`: 181, `94*`: 1,816).
 * - **Placement**: 100% standalone (7,675 / 7,675), 100% exact case `imageSet`.
 * - **Arities**:
 *   - 3-arg `[imageSet <slot> <imageName> <displayMode>]` (6,004 hits):
 *     `displayMode` is `'1'` (7,619), `'2'` (46), `'0'` (6), or `'0,0'` (4 hits,
 *     e.g. `JP/0100082111:L25`).
 *   - 4-arg `[imageSet <slot> <imageName> <displayMode> 1]` (1,671 hits, e.g.
 *     `JP/0300071440:L15` `[imageSet M cut225_adm1 1 1]` for 2048x2048 HD CG assets).
 * - **Asset prefixes**: `cut*` (4,524), `back*` (2,646), `black*` (427),
 *   `scene*` (28), `talk*` (5), and numeric background IDs (`38000`, `37220`, etc.).
 * - **Slot interoperability**: Registers into the shared character slot table
 *   (`state.characters[slot]` with `isImage: true`) so subsequent `[charaFadein]`,
 *   `[charaFadeout]`, `[charaScale]`, `[charaDepth]`, `[charaMove]`, `[charaPut]`,
 *   `[charaFilter]`, and `[charaShake]` commands operate seamlessly on CG overlays.
 * - **Texture loading**: Deferred until a display command renders the slot (zero
 *   eager network fetches). Resolves `Image/<name>/<name>.png` with `Back/` fallback
 *   for `back*` and numeric IDs, renders the full texture without CharaFigure
 *   face-sheet cropping, and bypasses `[charaTalk]` dimming.
 * - **Wait sync**: Registers a settled `'imageSet'` wait handle keyed by `slot`
 *   so `[wait imageSet <slot>]` (e.g. `JP/0100062811:L13`) completes cleanly.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060420:L318` (`[imageSet G cut003_desert 1]` — Part 1 Camelot, first appearance)
 * - `JP/0100072010:L358` (`[imageSet H cut005_data 1]` + `[charaFadein H 0.1 1]` — Part 1 Babylonia)
 * - `JP/0200020310` (`[imageSet D back10000 1]` — Part 1.5 Agartha)
 * - `JP/0300071440` (`[imageSet M cut225_adm1 1 1]` — Part 2 LB5.5, 4-arg 2048x2048 HD CG)
 * - `JP/0400010110` — Ordeal Call CG overlay
 * - `JP/9400280410` — Event CG overlay
 */
export const imageSetCommand = registerCommand({
  name: 'imageSet',
  description:
    'Registers a CG/image overlay in a character slot (deferred texture load, full-image rendering).',
  collectPreload(args, c) {
    const parsed = parseImageSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, {
        charaGraphId: parsed.imageName,
        isImage: true,
      })
    }
  },
  execute(ctx, args, raw, line) {
    const parsed = parseImageSetArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'imageSet',
        raw,
        'Expected at least 2 arguments: <slot> <imageName> [displayMode]',
      )
      return
    }

    const scale =
      parsed.fullScreenScale && ctx.getState().fullScreen
        ? STAGE_WIDTH_FULLSCREEN / STAGE_WIDTH_STANDARD
        : 1

    const slotState: CharacterSlotState = {
      slot: parsed.slot,
      charaGraphId: parsed.imageName,
      basePosition: parsed.basePosition,
      baseName: '',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale,
      isImage: true,
      ...(parsed.x !== undefined ? { x: parsed.x } : {}),
      ...(parsed.y !== undefined ? { y: parsed.y } : {}),
    }

    replaceCharacterSlotDefinition(ctx, slotState)
    ctx.registerWait(
      'imageSet',
      { promise: Promise.resolve(), settleNow: () => {} },
      parsed.slot,
    )
  },
})
