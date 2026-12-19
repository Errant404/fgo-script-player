import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState, CommandContext } from '../core/types.ts'
import { parseCharaChangeArgs } from './charaChange.ts'
import { replaceCharacterSlotDefinition } from './charaSet.ts'
import { parseImageSetArgs } from './imageSet.ts'
import { loadSlotTexture } from './utils/slotTexture.ts'

function registerImageVariantSlot(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  commandName: 'verticalImageSet' | 'horizontalImageSet',
): void {
  const parsed = parseImageSetArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Expected at least 2 arguments: <slot> <imageName> [displayMode]`,
    )
    return
  }

  const slotState: CharacterSlotState = {
    slot: parsed.slot,
    charaGraphId: parsed.imageName,
    basePosition: parsed.basePosition,
    baseName: '',
    visible: false,
    alpha: 0,
    face: 0,
    depth: 0,
    scale: 1,
    isImage: true,
    ...(parsed.x !== undefined ? { x: parsed.x } : {}),
    ...(parsed.y !== undefined ? { y: parsed.y } : {}),
  }

  replaceCharacterSlotDefinition(ctx, slotState)
  const settled = { promise: Promise.resolve(), settleNow: () => {} }
  ctx.registerWait(commandName, settled, parsed.slot)
  ctx.registerWait('imageSet', settled, parsed.slot)
}

/**
 * Command: `[verticalImageSet <slot> <imageName> <displayMode>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 38 / 8,897 JP scripts, 66 total occurrences (100% standalone,
 *   100% 3-arg across `02*` x5, `03*` x25, `91*` x1, `94*` x35).
 * - **Asset URL**: `Image/<imageName>/<imageName>.png` (verified HTTP 200 on
 *   `cut041_mrm`, `scene86900`, `back68500`).
 * - **Examples**:
 *   - `JP/0200031531:L10` (`[verticalImageSet E cut041_mrm 1]`)
 *   - `JP/0300000810:L1667` (`[verticalImageSet A cut056_met1 1]`)
 *   - `JP/0300060110:L21` (`[verticalImageSet I scene86900 1]`)
 */
export const verticalImageSetCommand = registerCommand({
  name: 'verticalImageSet',
  description: 'Registers a tall/vertical scrolling image overlay in a character slot (deferred texture load).',
  collectPreload(args, c) {
    const parsed = parseImageSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, { charaGraphId: parsed.imageName, isImage: true })
    }
  },
  execute(ctx, args, raw, line) {
    registerImageVariantSlot(ctx, args, raw, line, 'verticalImageSet')
  },
})

/**
 * Command: `[horizontalImageSet <slot> <imageName> <displayMode>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5 / 8,897 JP scripts, 22 total occurrences (100% standalone,
 *   100% 3-arg across `03*` x5, `94*` x17).
 * - **Asset URL**: `Image/<imageName>/<imageName>.png` (verified HTTP 200 on
 *   `cut056_met3`, `scene88101`).
 * - **Examples**:
 *   - `JP/0300000810:L1669` (`[horizontalImageSet H cut056_met3 1]`)
 *   - `JP/0300062230:L25` (`[horizontalImageSet K scene88101 2]`)
 *   - `JP/9401192210:L1095` (`[horizontalImageSet G cut015_seraph 1]`)
 */
export const horizontalImageSetCommand = registerCommand({
  name: 'horizontalImageSet',
  description: 'Registers a wide/horizontal panning image overlay in a character slot (deferred texture load).',
  collectPreload(args, c) {
    const parsed = parseImageSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, { charaGraphId: parsed.imageName, isImage: true })
    }
  },
  execute(ctx, args, raw, line) {
    registerImageVariantSlot(ctx, args, raw, line, 'horizontalImageSet')
  },
})

/**
 * Command: `[equipSet <slot> <equipId> <basePosition> [baseName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 32 / 8,897 JP scripts, 69 total occurrences (100% standalone,
 *   3-arg x14 + 4-arg x55 across `03*` x1, `04*` x3, `91*` x4, `94*` x61).
 * - **Wait sync**: 17 `[wait equipSet <slot>]` occurrences (e.g. `JP/9140120231:L514`,
 *   `JP/9400280110:L576`).
 * - **Asset URL**: `CharaGraph/<equipId>/<equipId>a.png` (verified HTTP 200 on
 *   `9402180`, `9400780`, `9807080`).
 * - **Examples**:
 *   - `JP/0300130940:L20` (`[equipSet L 9402180 2 若返りの霊薬]`)
 *   - `JP/0400050521:L27` (`[equipSet E 9400780 2 モナ・リザ]`)
 *   - `JP/9130350141:L17` (`[equipSet H 9807080 1 バレンタイン礼装]`)
 *   - `JP/9400280110:L575` (`[equipSet H 9400780 2]`)
 */
export const equipSetCommand = registerCommand({
  name: 'equipSet',
  description: 'Registers a Craft Essence portrait in a character slot (deferred CharaGraph texture load).',
  collectPreload(args, c) {
    const parsed = parseImageSetArgs(args)
    if (parsed) {
      c.slots.set(parsed.slot, {
        charaGraphId: parsed.imageName,
        isImage: true,
        isEquip: true,
      })
    }
  },
  execute(ctx, args, raw, line) {
    const parsed = parseImageSetArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'equipSet',
        raw,
        'Expected at least 2 arguments: <slot> <equipId> [basePosition] [baseName]',
      )
      return
    }

    const baseName = args.slice(3).join(' ').trim()
    const slotState: CharacterSlotState = {
      slot: parsed.slot,
      charaGraphId: parsed.imageName,
      basePosition: parsed.basePosition,
      baseName,
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
      isImage: true,
      isEquip: true,
      ...(parsed.x !== undefined ? { x: parsed.x } : {}),
      ...(parsed.y !== undefined ? { y: parsed.y } : {}),
    }

    replaceCharacterSlotDefinition(ctx, slotState)
    ctx.registerWait(
      'equipSet',
      { promise: Promise.resolve(), settleNow: () => {} },
      parsed.slot,
    )
  },
})

/**
 * Command: `[imageChange <slot> <imageName> <transition> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 24 / 8,897 JP scripts, 176 total occurrences (172 standalone + 4 inline,
 *   100% 4-arg across `04*` x1, `94*` x175).
 * - **Transitions**: `normal` (170), `fade` (6); normalized identically to `[charaChange]`.
 * - **Wait sync**: `[wait imageChange <slot>]` (1 hit).
 * - **Examples**:
 *   - `JP/0400031260:L1133` (`[imageChange E cut543_ntco02 normal 0.1]`)
 *   - `JP/9401500830:L414` (`[imageChange E cut034_nro01 normal 0.1]`)
 *   - `JP/9401500830:L992` (`[imageChange D cut034_ntc06 fade 0.4]`)
 */
export const imageChangeCommand = registerCommand({
  name: 'imageChange',
  description: 'Swaps an image slot to a replacement Image texture with normal, fade, or blink transition.',
  async execute(ctx, args, raw, line) {
    const slotArg = args[0]?.trim()
    const imageNameArg = args[1]?.trim()
    const transitionArg = args[2]?.trim() ?? 'normal'
    const durationArg = args[3]?.trim() ?? '0'
    if (!slotArg || !imageNameArg) {
      ctx.recordGap(
        line,
        'imageChange',
        raw,
        'Expected 4 arguments: <slot> <imageName> <normal|fade|blink> <durationSec>',
      )
      return
    }

    const parsed = parseCharaChangeArgs([
      slotArg,
      imageNameArg,
      '0',
      transitionArg,
      durationArg,
    ])
    if (!parsed.ok) {
      ctx.recordGap(line, 'imageChange', raw, parsed.reason)
      return
    }

    const { slot, charaGraphId: imageName, transition, durationSec } = parsed.value
    const existing = ctx.getState().characters[slot]
    if (!existing) {
      ctx.recordGap(line, 'imageChange', raw, `Unknown image slot "${slot}"`)
      return
    }

    const updatedSlot: CharacterSlotState = {
      ...existing,
      charaGraphId: imageName,
      face: 0,
      isImage: true,
      isEquip: false,
    }
    ctx.setCharacterSlot(slot, updatedSlot)

    if (!ctx.stage?.changeCharacter || !existing.visible) {
      return
    }

    const { texture, aborted } = await loadSlotTexture(
      ctx,
      updatedSlot,
      'imageChange',
      raw,
      line,
    )
    if (aborted || !texture) {
      return
    }

    const handle = ctx.stage.changeCharacter({
      slot,
      charaGraphId: imageName,
      texture,
      svtScript: null,
      face: 0,
      transition,
      durationSec,
      instant: ctx.instant,
    })

    ctx.registerWait('imageChange', handle, slot)
  },
})
