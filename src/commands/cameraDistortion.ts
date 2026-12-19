import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedDistortionStartArgs {
  durationSec: number
  centerX: number
  centerY: number
  strength: number
  scale: number
  angleDeg: number
}

export interface ParsedStretchArgs {
  target: string
  durationSec: number
  scale: number
}

/**
 * Parses `[distortionstart <durationSec> <centerX> <centerY> <strength> <scale> <angleDeg>]`
 * (100% 6-arg across all 123 JP corpus hits).
 */
export function parseDistortionStartArgs(
  args: string[],
): ParsedDistortionStartArgs | null {
  if (args.length < 6) return null
  const durationSec = parseNonNegativeFloat(args[0])
  const centerX = Number.parseFloat((args[1] ?? '').replace(',', '.'))
  const centerY = Number.parseFloat((args[2] ?? '').replace(',', '.'))
  // Signed float strength supports negative/concave swirl (e.g. JP/9408691110:L816 `-3.0`).
  const strength = Number.parseFloat((args[3] ?? '').replace(',', '.'))
  const scale = parseNonNegativeFloat(args[4])
  const angleDeg = Number.parseFloat((args[5] ?? '').replace(',', '.'))
  if (
    durationSec === null ||
    !Number.isFinite(centerX) ||
    !Number.isFinite(centerY) ||
    !Number.isFinite(strength) ||
    scale === null ||
    !Number.isFinite(angleDeg)
  ) {
    return null
  }
  return { durationSec, centerX, centerY, strength, scale, angleDeg }
}

/**
 * Parses `[stretchin <target> <durationSec> <scale>]` and
 * `[stretchout <target> <durationSec> <scale>]` (100% 3-arg in JP corpus).
 */
export function parseStretchArgs(args: string[]): ParsedStretchArgs | null {
  if (args.length < 3) return null
  const target = (args[0] ?? '').trim()
  const durationSec = parseNonNegativeFloat(args[1])
  const scale = parseNonNegativeFloat(args[2])
  if (!target || durationSec === null || scale === null || scale <= 0) {
    return null
  }
  return { target, durationSec, scale }
}

function executeStretch(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  commandName: 'stretchin' | 'stretchout',
): void {
  const parsed = parseStretchArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Invalid arguments for [${commandName}]: ${raw}`,
    )
    return
  }

  const handle = ctx.stage?.setStretch?.({
    durationSec: parsed.durationSec,
    scale: parsed.scale,
    instant: ctx.instant,
  })
  if (handle) {
    ctx.registerWait('stretch', handle)
  }
}

/**
 * Command: `[distortionstart <durationSec> <centerX> <centerY> <strength> <scale> <angleDeg>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 49 / 8,897 JP scripts (0.6%), 123 total occurrences
 *   (100% standalone, 0 inline, 100% lowercase `distortionstart`, 100% 6-arg)
 *   across 4 eras (`03*` x10, `04*` x3, `91*` x5, `94*` x105).
 * - **Wait synchronization**: Registers on `'distortion'` wait channel for all
 *   21 `[wait distortion]` occurrences.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300040710:L517` (`[distortionstart 3.5 0.5 0.5 0.4 0.4 10.0]` — Part 2 LB4, first appearance)
 * - `JP/0300070540:L865` (`[distortionstart 2.5 0.5 0.5 1.0 1.0 100.0]` — Part 2 Heian-kyo)
 */
export const distortionStartCommand = registerCommand({
  name: 'distortionstart',
  description:
    'Starts a radial swirl distortion shader on the stage camera over durationSec.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [distortionstart] uses custom procedural swirl approximation instead of Unity distortion shader',
  execute(ctx, args, raw, line) {
    const parsed = parseDistortionStartArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'distortionstart',
        raw,
        `Invalid arguments for [distortionstart]: ${raw}`,
      )
      return
    }

    const handle = ctx.stage?.startDistortion?.({
      ...parsed,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('distortion', handle)
    }
  },
})

/**
 * Command: `[distortionstop <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 39 / 8,897 JP scripts (0.4%), 47 total occurrences
 *   (100% standalone, 0 inline, 100% lowercase `distortionstop`, 100% 1-arg)
 *   across `03*` (9), `04*` (2), `94*` (36).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300040710:L523` (`[distortionstop 0.1]` — Part 2 LB4, first appearance)
 * - `JP/0300070540:L869` (`[distortionstop 2.5]` — Part 2 Heian-kyo)
 */
export const distortionStopCommand = registerCommand({
  name: 'distortionstop',
  description:
    'Smoothly fades out and removes the active camera distortion shader over durationSec.',
  execute(ctx, args, raw, line) {
    const durationSec =
      args.length === 0 ? 0 : parseNonNegativeFloat(args[0])
    if (durationSec === null) {
      ctx.recordGap(
        line,
        'distortionstop',
        raw,
        `Invalid duration for [distortionstop]: ${raw}`,
      )
      return
    }

    const handle = ctx.stage?.stopDistortion?.(durationSec, ctx.instant)
    if (handle) {
      ctx.registerWait('distortion', handle)
    }
  },
})

/**
 * Command: `[stretchin <target> <durationSec> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8 / 8,897 JP scripts (0.1%), 10 total occurrences
 *   (100% standalone, 100% lowercase `stretchin`, 100% 3-arg) across
 *   `02*` (2), `04*` (2), `94*` (6).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200030620:L1127,L1158` (`[stretchin full 0.1 1.4]` -> `[stretchin full 0.1 1.0]` — Shimousa, first appearance)
 * - `JP/9400211611:L51` (`[stretchin full 0 1.0]` — Event Kara no Kyoukai)
 */
export const stretchInCommand = registerCommand({
  name: 'stretchin',
  description:
    'Tweens stage camera stretch zoom to target scale over durationSec.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [stretchin] approximates Unity lens stretch with uniform camera scaling',
  execute(ctx, args, raw, line) {
    executeStretch(ctx, args, raw, line, 'stretchin')
  },
})

/**
 * Command: `[stretchout <target> <durationSec> <scale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8 / 8,897 JP scripts (0.1%), 9 total occurrences
 *   (100% standalone, 100% lowercase `stretchout`, 100% 3-arg) across
 *   `04*` (1) and `94*` (8).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400041750:L349` (`[stretchout full 3.0 3.0]` — Ordeal Call III, first appearance)
 * - `JP/9400211611:L46` (`[stretchout full 0.5 5.0]` — Event Kara no Kyoukai)
 */
export const stretchOutCommand = registerCommand({
  name: 'stretchout',
  description:
    'Tweens stage camera outward stretch zoom to target scale over durationSec.',
  gapLevel: 'degraded',
  gapReason:
    'Degraded: [stretchout] approximates Unity lens stretch with uniform camera scaling',
  execute(ctx, args, raw, line) {
    executeStretch(ctx, args, raw, line, 'stretchout')
  },
})
