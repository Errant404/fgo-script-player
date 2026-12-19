import { registerCommand } from '../core/registry.ts'
import type { CharacterRollAxis, CommandContext } from '../core/types.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedCharaRollArgs {
  slot: string
  angleDeg: number
  pivotX: number
  pivotY: number
}

export interface ParsedCharaRollMoveArgs {
  slot: string
  durationSec: number
  angleDeg: number
  pivotX: number
  pivotY: number
}

export interface ParsedCharaRollAxisArgs {
  slot: string
  axis: CharacterRollAxis
  angleDeg: number
  durationSec: number
  loop: boolean
}

function parseSignedFloat(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim().replace(',', '.')
  if (!trimmed) return null
  const val = Number.parseFloat(trimmed)
  return Number.isFinite(val) ? val : null
}

function parsePivotArgs(
  tokenA: string | undefined,
  tokenB?: string | undefined,
): { pivotX: number; pivotY: number } {
  if (!tokenA) return { pivotX: 0, pivotY: 0 }
  const trimmed = tokenA.trim()
  if (!trimmed || trimmed.toLowerCase() === 'center') {
    return { pivotX: 0, pivotY: 0 }
  }
  if (trimmed.includes(',')) {
    const [rawX, rawY] = trimmed.split(',')
    const px = parseSignedFloat(rawX) ?? 0
    const py = parseSignedFloat(rawY) ?? 0
    return { pivotX: px, pivotY: py }
  }
  // 4-arg space-separated pivot form (e.g. `JP/9110380110:L1723 [charaRoll M 20 0 0]`)
  const px = parseSignedFloat(trimmed) ?? 0
  const py = parseSignedFloat(tokenB) ?? 0
  return { pivotX: px, pivotY: py }
}

/**
 * Parses `[charaRoll <slot> <angleDeg> [pivotX,pivotY|center] [pivotY]]`.
 */
export function parseCharaRollArgs(args: string[]): ParsedCharaRollArgs | null {
  const slot = args[0]?.trim()
  const angleDeg = parseSignedFloat(args[1])
  if (!slot || angleDeg === null) {
    return null
  }
  const { pivotX, pivotY } = parsePivotArgs(args[2], args[3])
  return { slot, angleDeg, pivotX, pivotY }
}

/**
 * Parses `[charaRollMove <slot> <durationSec> <angleDeg> [pivotX,pivotY]]`
 * and `[charaRollMoveEx <slot> <durationSec> <angleDeg> [pivotX,pivotY]]`.
 */
export function parseCharaRollMoveArgs(
  args: string[],
): ParsedCharaRollMoveArgs | null {
  const slot = args[0]?.trim()
  const durationSec = parseNonNegativeFloat(args[1])
  const angleDeg = parseSignedFloat(args[2])
  if (!slot || durationSec === null || angleDeg === null) {
    return null
  }
  const { pivotX, pivotY } = parsePivotArgs(args[3], args[4])
  return { slot, durationSec, angleDeg, pivotX, pivotY }
}

/**
 * Parses `[charaRollAxis <slot> <x|y|z> <angleDeg> <durationSec> [pivotFlag] [loop] [extra]]`.
 */
export function parseCharaRollAxisArgs(
  args: string[],
): ParsedCharaRollAxisArgs | null {
  const slot = args[0]?.trim()
  const rawAxis = args[1]?.trim().toLowerCase()
  if (!slot || (rawAxis !== 'x' && rawAxis !== 'y' && rawAxis !== 'z')) {
    return null
  }
  const angleDeg = parseSignedFloat(args[2])
  const durationSec = parseNonNegativeFloat(args[3])
  if (angleDeg === null || durationSec === null) {
    return null
  }
  const loop = args[5]?.trim() === '1'
  return {
    slot,
    axis: rawAxis,
    angleDeg,
    durationSec,
    loop,
  }
}

function executeCharaRollMove(
  commandName: 'charaRollMove' | 'charaRollMoveEx',
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
): void {
  const parsed = parseCharaRollMoveArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Expected: <slot> <durationSec> <angleDeg> [pivotX,pivotY]`,
    )
    return
  }

  const instant = ctx.instant || parsed.durationSec <= 0
  if (ctx.stage?.rollCharacter) {
    const handle = ctx.stage.rollCharacter({
      slot: parsed.slot,
      angleDeg: parsed.angleDeg,
      durationSec: parsed.durationSec,
      pivotX: parsed.pivotX,
      pivotY: parsed.pivotY,
      instant,
    })
    if (!instant) {
      ctx.registerWait(commandName, handle, parsed.slot)
      ctx.registerWait('charaRoll', handle, parsed.slot)
    }
  }
}

/**
 * Character rotation commands:
 * - `[charaRoll <slot> <angleDeg> [pivotX,pivotY|center]]`
 * - `[charaRollMove <slot> <durationSec> <angleDeg> [pivotX,pivotY]]`
 * - `[charaRollMoveEx <slot> <durationSec> <angleDeg> [pivotX,pivotY]]`
 * - `[charaRollAxis <slot> <x|y|z> <angleDeg> <durationSec> [pivotFlag] [loop]]`
 * - `[charaRollAxisLoopStop <slot>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned — 5 commands, 2,370 total hits)
 * - `[charaRoll]`: **491 scripts / 1,704 hits** (100% standalone across `03*` x51,
 *   `04*` x53, `05*` x10, `91*` x22, `94*` x355; 2-arg x1,307, 3-arg x388 with
 *   `x,y` or `center` pivot, 4-arg space-separated `0 0` x9).
 * - `[charaRollMove]`: **39 scripts / 94 hits** (92 standalone + 2 inline across
 *   `03*`/`04*`/`91*`/`94*`; 3-arg x93, 4-arg x1 at `JP/9415280930:L810`).
 * - `[charaRollMoveEx]`: **61 scripts / 118 hits** (115 standalone + 3 inline across
 *   `04*`/`94*`; 3-arg x54, 4-arg x64; supports multi-turn non-wrapping spins such as
 *   `-1945`, `1440`, `-3600`).
 * - `[charaRollAxis]`: **153 scripts / 451 hits** (100% standalone across `04*` x29,
 *   `05*` x1, `94*` x123; axes `y` x371 horizontal flip, `z` x77 2D rotation/spin,
 *   `x` x3 vertical flip; arities 4..7 with `arg[5] === '1'` enabling continuous loop).
 * - `[charaRollAxisLoopStop]`: **2 scripts / 3 hits** (`JP/9415000910:L290`,
 *   `JP/9415280310:L1033-L1034`; 100% 1-arg `<slot>`).
 * - **Wait synchronization**: Registers `'charaRollMove'`, `'charaRollMoveEx'`, and
 *   `'charaRoll'` wait handles for `[wait charaRollMove <slot>]` (1 hit) and
 *   `[wait charaRollMoveEx <slot>]` (2 hits).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300020310:L1295` — `[charaRoll I -45 512,120]` (Part 2 LB2)
 * - `JP/0300030310:L40` — `[charaRollMove I 0 355]` (Part 2 LB3)
 * - `JP/0400040511:L58,L66` — `[charaRollMoveEx G 0.4 -40]` / `[charaRollMoveEx F 0.4 40]` (OC III)
 * - `JP/0400050510:L40` — `[charaRollAxis U y 180 0.1]` (OC IV Y-axis mirror flip)
 * - `JP/0400069110:L1056` — `[charaRollMoveEx O 6.5 1440 0,-200]` (multi-turn spin with pivot)
 * - `JP/9415000910:L285,L290` — `[charaRollAxis D z 360 0.5 1 1]` + `[charaRollAxisLoopStop D]`
 */
export const charaRollCommand = registerCommand({
  name: 'charaRoll',
  description: 'Sets immediate Z-axis rotation angle (degrees) and optional pivot on a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaRollArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaRoll',
        raw,
        'Expected: <slot> <angleDeg> [pivotX,pivotY|center]',
      )
      return
    }
    ctx.stage?.rollCharacter?.({
      slot: parsed.slot,
      angleDeg: parsed.angleDeg,
      durationSec: 0,
      pivotX: parsed.pivotX,
      pivotY: parsed.pivotY,
      instant: true,
    })
  },
})

export const charaRollMoveCommand = registerCommand({
  name: 'charaRollMove',
  description: 'Smoothly animates Z-axis rotation of a character slot over durationSec.',
  execute(ctx, args, raw, line) {
    executeCharaRollMove('charaRollMove', ctx, args, raw, line)
  },
})

export const charaRollMoveExCommand = registerCommand({
  name: 'charaRollMoveEx',
  description:
    'Smoothly animates non-wrapping multi-turn Z-axis rotation of a character slot over durationSec.',
  execute(ctx, args, raw, line) {
    executeCharaRollMove('charaRollMoveEx', ctx, args, raw, line)
  },
})

export const charaRollAxisCommand = registerCommand({
  name: 'charaRollAxis',
  description:
    'Rotates or flips a character slot around the x, y, or z axis with optional continuous loop.',
  inspectGap(args) {
    const parsed = parseCharaRollAxisArgs(args)
    if (parsed && (parsed.axis === 'x' || parsed.axis === 'y')) {
      return {
        level: 'degraded',
        reason: `Degraded: [charaRollAxis ${parsed.axis}] simulates 3D axis rotation using 2D scale squash`,
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsed = parseCharaRollAxisArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaRollAxis',
        raw,
        'Expected: <slot> <x|y|z> <angleDeg> <durationSec> [pivotFlag] [loop]',
      )
      return
    }
    const instant = ctx.instant || (!parsed.loop && parsed.durationSec <= 0)
    if (ctx.stage?.rollCharacterAxis) {
      const handle = ctx.stage.rollCharacterAxis({
        slot: parsed.slot,
        axis: parsed.axis,
        angleDeg: parsed.angleDeg,
        durationSec: parsed.durationSec,
        loop: parsed.loop,
        instant,
      })
      if (!instant && !parsed.loop) {
        ctx.registerWait('charaRoll', handle, parsed.slot)
      }
    }
  },
})

export const charaRollAxisLoopStopCommand = registerCommand({
  name: 'charaRollAxisLoopStop',
  description: 'Stops an active looping [charaRollAxis] rotation on a character slot.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaRollAxisLoopStop',
        raw,
        'Missing character slot argument',
      )
      return
    }
    ctx.stage?.stopCharacterRollAxisLoop?.(slot)
  },
})
