import { registerCommand } from '../core/registry.ts'
import type {
  CharacterChangeTransition,
  CommandContext,
} from '../core/types.ts'
import { loadSlotTexture } from './utils/slotTexture.ts'

export interface ParsedCharaChangeArgs {
  slot: string
  charaGraphId: string
  face: number
  transition: CharacterChangeTransition
  durationSec: number
  continueSilhouette?: boolean
}

/**
 * Parses `[charaChange <slot> <charaGraphId> <faceId> <transition> <durationSec>]` arguments.
 *
 * Normalizes corpus transition spellings (`fade`, `Fade`, `normal`, `nomal` typo, `blink`).
 */
export function parseCharaChangeArgs(
  args: string[],
): { ok: true; value: ParsedCharaChangeArgs } | { ok: false; reason: string } {
  const slot = args[0]?.trim()
  const charaGraphId = args[1]?.trim()
  if (!slot || !charaGraphId) {
    return {
      ok: false,
      reason:
        'Expected 5 arguments: <slot> <charaGraphId> <faceId> <fade|normal|blink> <durationSec>',
    }
  }

  const parsedFace = Number.parseInt(args[2] ?? '0', 10)
  const face = Number.isFinite(parsedFace) && parsedFace >= 0 ? parsedFace : 0

  const rawTransition = (args[3] ?? 'normal').trim().toLowerCase()
  let transition: CharacterChangeTransition
  if (rawTransition === 'fade') {
    transition = 'fade'
  } else if (rawTransition === 'blink') {
    transition = 'blink'
  } else if (rawTransition === 'normal' || rawTransition === 'nomal') {
    transition = 'normal'
  } else {
    return {
      ok: false,
      reason: `Unknown charaChange transition: ${args[3]}`,
    }
  }

  const rawDur = (args[4] ?? '0').trim().replace(',', '.')
  const parsedDur = Number.parseFloat(rawDur)
  const durationSec = Number.isFinite(parsedDur) ? Math.max(0, parsedDur) : 0

  return {
    ok: true,
    value: {
      slot,
      charaGraphId,
      face,
      transition,
      durationSec,
    },
  }
}

/**
 * Command: `[charaChange <slot> <charaGraphId> <faceId> <transition> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 368 / 8,897 JP scripts (4.1%), 591 total occurrences
 *   (583 standalone + 8 inline; 100% exact case `charaChange`; 100% 5-arg form).
 * - **Eras**: 6 eras — Part 1 (`01*`: 35), Part 1.5 (`02*`: 6), Part 2 (`03*`: 34),
 *   Ordeal Call (`04*`: 31), Interludes (`91*`: 34), Events (`94*`: 228).
 * - **Parameters**:
 *   - `<slot>` (`arg0`): registered character slot key.
 *   - `<charaGraphId>` (`arg1`): replacement CharaFigure asset ID.
 *   - `<faceId>` (`arg2`): 0-indexed initial expression ID (`0` x288, `5` x57,
 *     `1` x50, `2` x33, `7` x29, ..., up to `30+`).
 *   - `<transition>` (`arg3`): `fade` (366) + `Fade` (2), `normal` (204) +
 *     `nomal` typo (13), `blink` (6).
 *   - `<durationSec>` (`arg4`): `0`..`3.0+`s (`0.1` x176, `0` x152, `1.0` x71,
 *     `0.4` x58, `0.5` x38, `0.7` x36, `2` x3, `3` x1).
 *
 * ## Semantics
 * 1. Updates `state.characters[slot]` with the new `charaGraphId` and `face`,
 *    preserving position `(x, y)`, `depth`, `scale`, `shadow`, and `visible`.
 * 2. When the slot is visible on stage, strictly preloads `*_merged.png`
 *    (fallback `*.png`) and `svtScript` BEFORE mutating the stage sprite, then
 *    delegates to `stage.changeCharacter(...)`:
 *    - `fade`: smooth crossfade from outgoing portrait to incoming portrait over `durationSec`.
 *    - `blink`: alternating visibility flicker between outgoing and incoming portraits.
 *    - `normal` / `durationSec <= 0` / `ctx.instant`: immediate swap with zero delay.
 * 3. Registers its `WaitHandle` on `('charaChange', handle, slot)` for `[wait charaChange <slot>]`.
 * 4. When the slot is hidden, updates runtime state without eagerly fetching textures or forcing visibility.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100021430:L207` — `[charaChange F 98017000 1 fade 3]` (Part 1 Septem, first appearance)
 * - `JP/0200010910:L959` — `[charaChange G 6026000 1 fade 0.7]` (Part 1.5 Shinjuku)
 * - `JP/0300012330:L1064` — `[charaChange D 5035002 5 fade 1.0]` (Part 2 LB1)
 * - `JP/0400020840:L191` — `[charaChange C 1098267100 2 normal 0.1]` (Ordeal Call I)
 * - `JP/9110190130:L572` — `[charaChange E 98006200 0 blink 1.3]` (Interlude, `blink` transition)
 * - `JP/9170060221:L388` — inline `[charaChange B 98105300 0 normal 0][wait charaChange B]` (Interlude)
 * - `JP/9400311811:L765` — `[charaChange E 11001001 0 fade 1.0]` (Event)
 */
export interface CharaSwapOptions {
  commandName: 'charaChange' | 'charaCrossFade'
  waitChannel: 'charaChange' | 'charaCrossFade'
  slot: string
  charaGraphId: string
  face: number
  transition: CharacterChangeTransition
  durationSec: number
  continueSilhouette?: boolean
}

/**
 * Shared execution helper for `[charaChange]` and `[charaCrossFade]`.
 * Updates runtime slot state, preloads the replacement texture + `svtScript`
 * via `loadSlotTexture` (only when visible), delegates to `stage.changeCharacter`,
 * and registers the returned `WaitHandle` on `waitChannel`.
 */
export async function executeCharaSwap(
  ctx: CommandContext,
  options: CharaSwapOptions,
  raw: string,
  line: number,
): Promise<void> {
  const {
    commandName,
    waitChannel,
    slot,
    charaGraphId,
    face,
    transition,
    durationSec,
    continueSilhouette = false,
  } = options
  const existing = ctx.getState().characters[slot]
  if (!existing) {
    ctx.recordGap(line, commandName, raw, `Unknown character slot "${slot}"`)
    return
  }

  const nextSlotState = {
    ...existing,
    charaGraphId,
    face,
  }
  // Update runtime state immediately; keep hidden slots hidden without eager network fetches.
  ctx.setCharacterSlot(slot, nextSlotState)

  if (!ctx.stage?.changeCharacter || !existing.visible) {
    ctx.stage?.setCharacterFace?.(slot, face)
    return
  }

  const loaded = await loadSlotTexture(ctx, nextSlotState, commandName, raw, line)
  if (loaded.aborted || !loaded.texture) return

  const handle = ctx.stage.changeCharacter({
    slot,
    charaGraphId,
    texture: loaded.texture,
    svtScript: loaded.svtScript,
    face,
    transition,
    durationSec,
    instant: ctx.instant,
    continueSilhouette,
  })
  ctx.registerWait(waitChannel, handle, slot)
}

export const charaChangeCommand = registerCommand({
  name: 'charaChange',
  description:
    'Swaps a registered character slot to a new CharaFigure asset and face expression with fade, normal, or blink transition.',
  collectPreload(args, c) {
    const parsed = parseCharaChangeArgs(args)
    if (!parsed.ok) return
    const prev = c.slots.get(parsed.value.slot)
    c.slots.set(parsed.value.slot, {
      ...prev,
      charaGraphId: parsed.value.charaGraphId,
    })
    c.addSlot(parsed.value.slot)
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaChangeArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'charaChange', raw, parsed.reason)
      return
    }

    await executeCharaSwap(
      ctx,
      {
        commandName: 'charaChange',
        waitChannel: 'charaChange',
        ...parsed.value,
      },
      raw,
      line,
    )
  },
})
