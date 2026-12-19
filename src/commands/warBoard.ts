import { registerCommand } from '../core/registry.ts'
import type { CommandContext, WarBoardCameraMove } from '../core/types.ts'
import { charaFadeinCommand } from './charaFadein.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedWarCharaFadeinArgs {
  slot: string
  durationToken: string
  positionToken: string
  pieceRef: string
}

export interface ParsedWarEffectPieceArgs {
  slot: string
  effectName: string
  pieceRef: string
}

/**
 * Parses `[warCharaFadein <slot> <durationSec> <x,y> <pieceRef>]`
 * (100% 4-arg across all 125 JP corpus hits).
 */
export function parseWarCharaFadeinArgs(
  args: string[],
): ParsedWarCharaFadeinArgs | null {
  if (args.length < 4) return null
  const slot = (args[0] ?? '').trim()
  const durationToken = (args[1] ?? '').trim()
  const positionToken = (args[2] ?? '').trim()
  const pieceRef = (args[3] ?? '').trim()
  if (
    !slot ||
    parseNonNegativeFloat(durationToken) === null ||
    !positionToken ||
    !pieceRef
  ) {
    return null
  }
  return { slot, durationToken, positionToken, pieceRef }
}

/**
 * Parses `[warEffectPiece <slot> <effectName> <pieceRef>]`
 * (100% 3-arg across all 140 JP corpus hits; `effectName` is `flash`).
 */
export function parseWarEffectPieceArgs(
  args: string[],
): ParsedWarEffectPieceArgs | null {
  if (args.length < 3) return null
  const slot = (args[0] ?? '').trim()
  const effectName = (args[1] ?? '').trim()
  const pieceRef = (args[2] ?? '').trim()
  if (!slot || !effectName || !pieceRef) return null
  return { slot, effectName, pieceRef }
}

/**
 * Parses `[warMoveCameraPiece <waitFlag> <durationSec> <scale> <easing> <pieceRef>]`
 * (100% 5-arg across all 101 JP corpus hits) and
 * `[warMoveCameraPos <waitFlag> <durationSec> <scale> <easing> <x,y>]`
 * (100% 5-arg across all 9 JP corpus hits).
 */
export function parseWarMoveCameraArgs(
  args: string[],
  mode: 'piece' | 'pos',
): WarBoardCameraMove | null {
  if (args.length < 5) return null
  const waitFlag = Number.parseInt(args[0] ?? '', 10)
  const durationSec = parseNonNegativeFloat(args[1])
  const scale = parseNonNegativeFloat(args[2])
  const easing = (args[3] ?? '').trim()
  const target = (args[4] ?? '').trim()
  if (
    !Number.isFinite(waitFlag) ||
    durationSec === null ||
    scale === null ||
    scale <= 0 ||
    !easing ||
    !target
  ) {
    return null
  }
  if (mode === 'piece') {
    return {
      mode: 'piece',
      waitFlag,
      durationSec,
      scale,
      easing,
      pieceRef: target,
    }
  }
  const [rawX, rawY] = target.split(',')
  const x = Number.parseFloat(rawX ?? '')
  const y = Number.parseFloat(rawY ?? '')
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return {
    mode: 'pos',
    waitFlag,
    durationSec,
    scale,
    easing,
    x,
    y,
  }
}

function executeWarMoveCamera(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  mode: 'piece' | 'pos',
  commandName: 'warMoveCameraPiece' | 'warMoveCameraPos',
): void {
  const parsed = parseWarMoveCameraArgs(args, mode)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Invalid arguments for [${commandName}]: ${raw}`,
    )
    return
  }
  ctx.updateWarBoard?.((prev) => ({
    ...prev,
    lastCameraMove: parsed,
  }))
}

/**
 * Command: `[warBoardTalkScreen]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 104 / 8,897 JP scripts (1.2%), 104 occurrences
 *   (100% standalone, 0 inline, 100% 0-arg, all in Grail Front `940870*`).
 * - **Semantics**: Marks the active script as a Grail Front (`WarBoard`)
 *   battle-map dialogue overlay.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700110:L4` (`[warBoardTalkScreen]` — Grail Front tutorial Ptolemy intro)
 * - `JP/9408700910:L4` (`[warBoardTalkScreen]` — Grail Front climax board talk)
 */
export const warBoardTalkScreenCommand = registerCommand({
  name: 'warBoardTalkScreen',
  description: 'Enables Grail Front (WarBoard) battle-map dialogue overlay mode.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only Grail Front WarBoard map overlay',
  execute(ctx) {
    ctx.stage?.startFade?.({
      color: 0x000000,
      fromAlpha: 0,
      toAlpha: 0,
      durationSec: 0,
      instant: true,
    })
    ctx.updateWarBoard?.((prev) => ({
      ...prev,
      talkScreen: true,
    }))
  },
})

/**
 * Command: `[warCharaFadein <slot> <durationSec> <x,y> <pieceRef>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 86 / 8,897 JP scripts (1.0%), 125 occurrences
 *   (100% standalone, 0 inline, 100% 4-arg, all in Grail Front `940870*`).
 * - **Parameters**: First 3 args (`<slot> <durationSec> <x,y>`) match
 *   `[charaFadein]` verbatim (`-250,0`, `-300,0`, `0,-25`, `0,0`, `250,0`);
 *   4th arg `<pieceRef>` (`<forceId>,<groupId>,<pieceIndex>`, e.g. `0,0,3`)
 *   binds the speaker portrait to a board piece.
 * - **Semantics**: Records the board piece binding in `warBoard.pieceBindings`
 *   and delegates character fade-in directly to `[charaFadein]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700110:L25` (`[warCharaFadein A 0.1 250,0 0,0,3]` — Ptolemy right-side fade-in)
 * - `JP/9408700112:L18` (`[warCharaFadein A 0.1 250,0 0,0,3]` — choice-branch tutorial repeat)
 */
export const warCharaFadeinCommand = registerCommand({
  name: 'warCharaFadein',
  description:
    'Fades in a Grail Front speaker portrait bound to a board piece reference.',
  execute(ctx, args, raw, line) {
    const parsed = parseWarCharaFadeinArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'warCharaFadein',
        raw,
        `Invalid arguments for [warCharaFadein]: ${raw}`,
      )
      return
    }
    ctx.updateWarBoard?.((prev) => ({
      ...prev,
      pieceBindings: {
        ...prev.pieceBindings,
        [parsed.slot]: parsed.pieceRef,
      },
    }))
    return charaFadeinCommand.execute(
      ctx,
      [parsed.slot, parsed.durationToken, parsed.positionToken],
      raw,
      line,
    )
  },
})

/**
 * Command: `[warEffectPiece <slot> <effectName> <pieceRef>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 91 / 8,897 JP scripts (1.0%), 140 occurrences
 *   (100% standalone, 0 inline, 100% 3-arg, `effectName` is 100% `flash`).
 * - **Semantics**: Activates a highlight effect on the referenced Grail Front
 *   board piece until cleared by `[warEffectOff <slot>]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700110:L21` (`[warEffectPiece A flash 0,0,3]`)
 * - `JP/9408700119:L34` (`[warEffectPiece B flash 1,0,1]`)
 */
export const warEffectPieceCommand = registerCommand({
  name: 'warEffectPiece',
  description: 'Highlights a Grail Front board piece associated with a slot.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only Grail Front board piece flash highlight',
  execute(ctx, args, raw, line) {
    const parsed = parseWarEffectPieceArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'warEffectPiece',
        raw,
        `Invalid arguments for [warEffectPiece]: ${raw}`,
      )
      return
    }
    ctx.updateWarBoard?.((prev) => ({
      ...prev,
      activePieceEffects: {
        ...prev.activePieceEffects,
        [parsed.slot]: parsed,
      },
    }))
  },
})

/**
 * Command: `[warEffectOff <slot>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 91 / 8,897 JP scripts (1.0%), 142 occurrences
 *   (100% standalone, 0 inline, 100% 1-arg).
 * - **Semantics**: Clears any active Grail Front board piece highlight for `<slot>`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700110:L34` (`[warEffectOff A]`)
 * - `JP/9408700111:L69` (`[warEffectOff A]`)
 */
export const warEffectOffCommand = registerCommand({
  name: 'warEffectOff',
  description: 'Clears the active Grail Front board piece highlight for a slot.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only Grail Front board piece highlight clear',
  execute(ctx, args, raw, line) {
    const slot = (args[0] ?? '').trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'warEffectOff',
        raw,
        `Invalid arguments for [warEffectOff]: ${raw}`,
      )
      return
    }
    ctx.updateWarBoard?.((prev) => {
      if (!(slot in prev.activePieceEffects)) return prev
      const nextEffects = { ...prev.activePieceEffects }
      delete nextEffects[slot]
      return {
        ...prev,
        activePieceEffects: nextEffects,
      }
    })
  },
})

/**
 * Command: `[warMoveCameraPiece <waitFlag> <durationSec> <scale> <easing> <pieceRef>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 64 / 8,897 JP scripts (0.7%), 101 occurrences
 *   (100% standalone, 0 inline, 100% 5-arg; `waitFlag` in `0|1`, `easing` is `easeInOutSine`).
 * - **Semantics**: Pans/zooms the Grail Front board camera onto `<pieceRef>`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700110:L18` (`[warMoveCameraPiece 0 0.5 0.8 easeInOutSine 0,0,3]`)
 * - `JP/9408700119:L31` (`[warMoveCameraPiece 0 0.5 0.8 easeInOutSine 1,0,1]`)
 */
export const warMoveCameraPieceCommand = registerCommand({
  name: 'warMoveCameraPiece',
  description: 'Moves the Grail Front board camera to focus on a board piece.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only Grail Front board camera move (does not pan/wait)',
  execute(ctx, args, raw, line) {
    executeWarMoveCamera(ctx, args, raw, line, 'piece', 'warMoveCameraPiece')
  },
})

/**
 * Command: `[warMoveCameraPos <waitFlag> <durationSec> <scale> <easing> <x,y>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 9 / 8,897 JP scripts (0.1%), 9 occurrences
 *   (100% standalone, 0 inline, 100% 5-arg; `easing` is `easeInOutSine`).
 * - **Semantics**: Pans/zooms the Grail Front board camera to explicit board `(x,y)` coordinates.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700213:L38` (`[warMoveCameraPos 0 0.9 2.0 easeInOutSine 0,0]`)
 * - `JP/9408700410:L92` (`[warMoveCameraPos 0 0.7 1.0 easeInOutSine -172,-400]`)
 */
export const warMoveCameraPosCommand = registerCommand({
  name: 'warMoveCameraPos',
  description: 'Moves the Grail Front board camera to explicit board coordinates.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only Grail Front board camera move (does not pan/wait)',
  execute(ctx, args, raw, line) {
    executeWarMoveCamera(ctx, args, raw, line, 'pos', 'warMoveCameraPos')
  },
})

/**
 * Command: `[warEventScript <scriptId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 1 occurrence
 *   (`JP/9408700112:L12` — `[warEventScript 94087003]`, standalone 1-arg).
 * - **Semantics**: Records the Grail Front sub-event script hook triggered by a
 *   battle-map dialogue branch.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9408700112:L12` (`[warEventScript 94087003]`)
 */
export const warEventScriptCommand = registerCommand({
  name: 'warEventScript',
  description: 'Records a Grail Front board sub-event script trigger.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: records Grail Front sub-event script ID without loading sub-script',
  execute(ctx, args, raw, line) {
    const scriptId = (args[0] ?? '').trim()
    if (!scriptId) {
      ctx.recordGap(
        line,
        'warEventScript',
        raw,
        `Invalid arguments for [warEventScript]: ${raw}`,
      )
      return
    }
    ctx.updateWarBoard?.((prev) => ({
      ...prev,
      eventScriptId: scriptId,
    }))
  },
})
