import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import type {
  CharacterFadeTimeLoopStep,
  CharacterRelativeLoopKeyframe,
  CommandContext,
} from '../core/types.ts'
import { parseNonNegativeFloat, parseNonNegativeInt } from './utils/parseArgs.ts'

export interface ParsedCharaAttackArgs {
  slot: string
  attackType: string
  dx: number
  dy: number
  durationSec: number
}

export interface ParsedCharaRelativeLoopMoveArgs {
  slot: string
  keyframes: CharacterRelativeLoopKeyframe[]
  loopCount: number
  easing?: string
}

export interface ParsedCharaFadeTimeLoopArgs {
  slot: string
  steps: CharacterFadeTimeLoopStep[]
  loopCount: number
}

function parseOffsetPair(token: string | undefined): { dx: number; dy: number } | null {
  if (!token || !token.includes(',')) return null
  const [rawX, rawY] = token.split(',')
  const dx = Number.parseFloat(rawX.trim())
  const dy = Number.parseFloat(rawY.trim())
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  return { dx, dy }
}

/**
 * Parses `[charaAttack <slot> <type> <dx,dy> <durationSec>]`.
 */
export function parseCharaAttackArgs(args: string[]): ParsedCharaAttackArgs | null {
  if (args.length < 4) return null
  const slot = args[0]?.trim()
  const attackType = args[1]?.trim().toLowerCase()
  const offset = parseOffsetPair(args[2])
  const durationSec = parseNonNegativeFloat(args[3])
  if (!slot || !attackType || !offset || durationSec === null) {
    return null
  }
  return {
    slot,
    attackType,
    dx: offset.dx,
    dy: offset.dy,
    durationSec,
  }
}

/**
 * Parses `[charaRelativeLoopMove <slot> <N> <dx1,dy1>.. <dur1>.. <loopCount>]`
 * and `[charaRelativeLoopMoveEase <slot> <N> <dx1,dy1>.. <dur1>.. <loopCount> <easing>]`.
 */
export function parseCharaRelativeLoopMoveArgs(
  args: string[],
  requireEasing: boolean,
): ParsedCharaRelativeLoopMoveArgs | null {
  const slot = args[0]?.trim()
  const count = parseNonNegativeInt(args[1])
  if (!slot || count === null || count < 1) return null

  const minKeyframesEnd = 2 + count
  if (args.length < minKeyframesEnd + 1 + (requireEasing ? 1 : 0)) return null

  const offsets: Array<{ dx: number; dy: number }> = []
  for (let i = 0; i < count; i++) {
    const offset = parseOffsetPair(args[2 + i])
    if (!offset) return null
    offsets.push(offset)
  }

  const fullMinArgs = 2 + count * 2 + 1 + (requireEasing ? 1 : 0)
  if (args.length >= fullMinArgs) {
    const keyframes: CharacterRelativeLoopKeyframe[] = []
    for (let i = 0; i < count; i++) {
      const durationSec = parseNonNegativeFloat(args[2 + count + i])
      if (durationSec === null) return null
      keyframes.push({ dx: offsets[i].dx, dy: offsets[i].dy, durationSec })
    }

    const loopCount = parseNonNegativeInt(args[2 + count * 2])
    if (loopCount === null) return null

    const easing = requireEasing
      ? args[2 + count * 2 + 1]?.trim() || undefined
      : undefined
    if (requireEasing && !easing) return null

    return easing
      ? { slot, keyframes, loopCount, easing }
      : { slot, keyframes, loopCount }
  }

  // Fallback for truncated trailing durations/loopCount in JP/9415910111:L468,L471
  // (e.g. `[charaRelativeLoopMove A 3 0,-2 0,2 0,0 0.2 0.8]`): repeat last duration
  // for remaining keyframes and default loopCount to 0 (continuous loop).
  if (requireEasing) return null
  const durations: number[] = []
  for (let i = minKeyframesEnd; i < args.length; i++) {
    const d = parseNonNegativeFloat(args[i])
    if (d === null) return null
    durations.push(d)
  }
  if (durations.length === 0) return null
  const lastDuration = durations[durations.length - 1]
  const keyframes = offsets.map((offset, i) => ({
    dx: offset.dx,
    dy: offset.dy,
    durationSec: durations[i] ?? lastDuration,
  }))
  return { slot, keyframes, loopCount: 0 }
}

/**
 * Parses `[charaFadeTimeLoop <slot> <N> <dur1> <alpha1> ... <durN> <alphaN> <loopCount>]`.
 */
export function parseCharaFadeTimeLoopArgs(
  args: string[],
): ParsedCharaFadeTimeLoopArgs | null {
  const slot = args[0]?.trim()
  const count = parseNonNegativeInt(args[1])
  if (!slot || count === null || count < 1) return null

  const expectedArgs = 2 + count * 2 + 1
  if (args.length < expectedArgs) return null

  const steps: CharacterFadeTimeLoopStep[] = []
  for (let i = 0; i < count; i++) {
    const durationSec = parseNonNegativeFloat(args[2 + i * 2])
    const alpha = parseNonNegativeFloat(args[2 + i * 2 + 1])
    if (durationSec === null || alpha === null) return null
    steps.push({ durationSec, alpha: Math.min(1, alpha) })
  }

  const loopCount = parseNonNegativeInt(args[2 + count * 2])
  if (loopCount === null) return null

  return { slot, steps, loopCount }
}

function executeCharaRelativeLoopMove(
  commandName: 'charaRelativeLoopMove' | 'charaRelativeLoopMoveEase',
  requireEasing: boolean,
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
): void {
  const parsed = parseCharaRelativeLoopMoveArgs(args, requireEasing)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      requireEasing
        ? 'Expected: <slot> <N> <dx,dy>... <dur>... <loopCount> <easing>'
        : 'Expected: <slot> <N> <dx,dy>... <dur>... <loopCount>',
    )
    return
  }

  if (ctx.stage?.startCharacterRelativeLoopMove) {
    const handle = ctx.stage.startCharacterRelativeLoopMove({
      slot: parsed.slot,
      keyframes: parsed.keyframes,
      loopCount: parsed.loopCount,
      easing: parsed.easing,
      instant: ctx.instant,
    })
    if (!ctx.instant && parsed.loopCount > 0) {
      ctx.registerWait(commandName, handle, parsed.slot)
      ctx.registerWait('charaMove', handle, parsed.slot)
    }
  }
}

/**
 * Character attack lunge and looping motion/alpha commands:
 * - `[charaAttack <slot> <normal> <dx,dy> <durationSec>]`
 * - `[charaRelativeLoopMove <slot> <N> <dx,dy>... <dur>... <loopCount>]`
 * - `[charaRelativeLoopMoveEase <slot> <N> <dx,dy>... <dur>... <loopCount> <easing>]`
 * - `[charaRelativeLoopMoveStop <slot>]`
 * - `[charaFadeTimeLoop <slot> <N> <dur1> <alpha1> ... <loopCount>]`
 * - `[charaFadeTimeLoopStop <slot>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned — 6 commands, 636 total hits)
 * - `[charaAttack]`: **74 scripts / 136 hits** (129 standalone + 7 inline, 100% 4-arg
 *   across `01*`/`02*`/`03*`/`91*`/`94*`; `<type>` is `normal` x134 / `NORMAL` x2).
 *   Executes a relative round-trip lunge from current `(x, y)` to `(x + dx, y + dy)`
 *   and back to `(x, y)` over `durationSec`.
 * - `[charaRelativeLoopMove]`: **69 scripts / 199 hits** (190 standalone + 9 inline across
 *   `04*`/`05*`/`94*`; `N` from 1..14, `loopCount = 0` infinite or `> 0` finite).
 * - `[charaRelativeLoopMoveEase]`: **9 scripts / 22 hits** (`94*`; `N` from 1..6 + trailing
 *   Robert Penner `<easing>` curve evaluated via `src/renderer/Tween.ts`).
 * - `[charaRelativeLoopMoveStop]`: **37 scripts / 117 hits** (100% 1-arg across `04*`/`05*`/`94*`).
 * - `[charaFadeTimeLoop]`: **9 scripts / 155 hits** (`94*`, 100% 7-arg `N=2` pairs of
 *   `<dur> <alpha>` + `<loopCount>` `0|1|2`, paired with **53 `[wait charaFadeTimeLoop <slot>]`** hits).
 * - `[charaFadeTimeLoopStop]`: **3 scripts / 7 hits** (`94*`, 100% 1-arg `<slot>`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100051210:L567` — `[charaAttack D normal 250,0 0.25]` (Part 1 America)
 * - `JP/0400050321:L253,L415` — `[charaRelativeLoopMove D 2 0,-4 0,0 0.6 0.6 0]` + `Stop` (OC IV)
 * - `JP/0500010010:L1097` — `[charaRelativeLoopMove A 3 0,4 0,-4 0,0 0.2 0.4 0.2 10]` (Finale)
 * - `JP/9415561420:L391` — `[charaRelativeLoopMoveEase H 2 0,6 0,-6 0.4 0.4 4 easeOutSine]` (Event)
 * - `JP/9416090130:L2114,L2253` — `[charaFadeTimeLoop O 2 0.5 0 0.5 1.0 2]` + `Stop` (Event)
 */
export const charaAttackCommand = registerCommand({
  name: 'charaAttack',
  description:
    'Animates a relative round-trip attack lunge `(dx, dy)` and back to rest on a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaAttackArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaAttack',
        raw,
        'Expected 4 arguments: <slot> <type> <dx,dy> <durationSec>',
      )
      return
    }

    const slotState = ctx.getState().characters[parsed.slot]
    const curX =
      slotState?.x ??
      (slotState ? (POSITION_LIST[slotState.basePosition] ?? 0) : 0)
    const curY = slotState?.y ?? 0

    if (ctx.stage?.moveCharacter) {
      const handle = ctx.stage.moveCharacter({
        slot: parsed.slot,
        toX: curX + parsed.dx,
        toY: curY + parsed.dy,
        durationSec: parsed.durationSec,
        returnToStart: true,
        instant: ctx.instant,
      })
      if (!ctx.instant && parsed.durationSec > 0) {
        ctx.registerWait('charaAttack', handle, parsed.slot)
        ctx.registerWait('charaMove', handle, parsed.slot)
      }
    }
  },
})

export const charaRelativeLoopMoveCommand = registerCommand({
  name: 'charaRelativeLoopMove',
  description:
    'Loops a sequence of relative `(dx, dy)` position keyframes on a character slot.',
  execute(ctx, args, raw, line) {
    executeCharaRelativeLoopMove('charaRelativeLoopMove', false, ctx, args, raw, line)
  },
})

export const charaRelativeLoopMoveEaseCommand = registerCommand({
  name: 'charaRelativeLoopMoveEase',
  description:
    'Loops a sequence of eased relative `(dx, dy)` position keyframes on a character slot.',
  execute(ctx, args, raw, line) {
    executeCharaRelativeLoopMove(
      'charaRelativeLoopMoveEase',
      true,
      ctx,
      args,
      raw,
      line,
    )
  },
})

export const charaRelativeLoopMoveStopCommand = registerCommand({
  name: 'charaRelativeLoopMoveStop',
  description:
    'Stops an active `[charaRelativeLoopMove]` / `[charaRelativeLoopMoveEase]` and restores rest position.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaRelativeLoopMoveStop',
        raw,
        'Missing character slot argument',
      )
      return
    }
    ctx.stage?.stopCharacterRelativeLoopMove?.(slot)
  },
})

export const charaFadeTimeLoopCommand = registerCommand({
  name: 'charaFadeTimeLoop',
  description:
    'Loops a sequence of `(durationSec, targetAlpha)` opacity keyframes on a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaFadeTimeLoopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaFadeTimeLoop',
        raw,
        'Expected: <slot> <N> <dur1> <alpha1> ... <loopCount>',
      )
      return
    }

    if (ctx.stage?.startCharacterFadeTimeLoop) {
      const handle = ctx.stage.startCharacterFadeTimeLoop({
        slot: parsed.slot,
        steps: parsed.steps,
        loopCount: parsed.loopCount,
        instant: ctx.instant,
      })
      if (!ctx.instant && parsed.loopCount > 0) {
        ctx.registerWait('charaFadeTimeLoop', handle, parsed.slot)
      }
    }
  },
})

export const charaFadeTimeLoopStopCommand = registerCommand({
  name: 'charaFadeTimeLoopStop',
  description: 'Stops an active `[charaFadeTimeLoop]` animation on a character slot.',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaFadeTimeLoopStop',
        raw,
        'Missing character slot argument',
      )
      return
    }
    ctx.stage?.stopCharacterFadeTimeLoop?.(slot)
  },
})
