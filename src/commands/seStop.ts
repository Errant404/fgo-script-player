import { registerCommand } from '../core/registry.ts'

export interface ParsedSeStopArgs {
  seId: string | undefined
  fadeSec: number
}

const STRICT_NON_NEGATIVE_FLOAT_RE = /^(?:\d+(?:[.,]\d*)?|\.\d+)$/

function parseNonNegativeFloat(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!STRICT_NON_NEGATIVE_FLOAT_RE.test(trimmed)) {
    return null
  }
  const val = Number.parseFloat(trimmed.replace(',', '.'))
  if (!Number.isFinite(val) || val < 0) {
    return null
  }
  return val
}

/**
 * Parses `[seStop]` positional arguments:
 * - 0-arg `[seStop]` (`JP/9150100120:L47`): stops all active SE instances immediately (`seId = undefined`, `fadeSec = 0`).
 * - 1-arg `[seStop <seId>]`: stops `<seId>` immediately (`fadeSec = 0`).
 * - 2-arg `[seStop <seId> <fadeSec>]`: fades out `<seId>` over `fadeSec` seconds.
 * - 3-arg cue-style `[seStop <sheet> <seId> <fadeSec>]` (e.g. `JP/9413662110:L3989` `[seStop SE_24 24_ade1024 1.5]`,
 *   `JP/9150360131:L46` `[seStop se ad39 3.5]`): when `args[1]` is non-numeric and `args[2]` is numeric,
 *   uses `args[1]` as `seId` and `args[2]` as `fadeSec`.
 * - 3-arg numeric `[seStop <seId> <fadeSec> <extra>]` (e.g. `JP/0300012220:L963` `[seStop ad555 0 1.5]`):
 *   uses `args[0]` as `seId` and `args[1]` as `fadeSec`.
 */
export function parseSeStopArgs(args: string[]): ParsedSeStopArgs | null {
  if (args.length === 0) {
    return { seId: undefined, fadeSec: 0 }
  }

  const first = args[0]?.trim()
  if (!first) {
    return { seId: undefined, fadeSec: 0 }
  }

  if (args.length === 1) {
    return { seId: first, fadeSec: 0 }
  }

  const secondNum = parseNonNegativeFloat(args[1])
  if (secondNum !== null) {
    return { seId: first, fadeSec: secondNum }
  }

  // Cue-style 3-arg form: `[seStop SE_24 24_ade1024 1.5]` or `[seStop se ad39 3.5]`
  if (args.length >= 3) {
    const thirdNum = parseNonNegativeFloat(args[2])
    const cueSeId = args[1]?.trim()
    if (cueSeId && thirdNum !== null) {
      return { seId: cueSeId, fadeSec: thirdNum }
    }
  }

  return null
}

/**
 * Command: `[seStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 6,521 / 8,897 JP scripts (73.3%), 36,199 total occurrences
 *   (100% exact case `seStop`; standalone + inline inside dialogue lines).
 * - **Parameter forms**:
 *   - 0-arg `[seStop]` (1 hit: `JP/9150100120:L47`) — immediately stops all active SEs.
 *   - 1-arg `[seStop <seId>]` (1,788 hits: e.g. `JP/0100000011:L1221`, `JP/9400040111:L32`) — immediately stops `<seId>`.
 *   - 2-arg `[seStop <seId> <fadeSec>]` (34,398 hits: `0`..`10.0s`, e.g. `JP/0300122130:L583` `[seStop 21_ade614 10.0]`) —
 *     linearly fades out `<seId>` over `fadeSec` seconds with no artificial duration cap.
 *   - 3-arg (12 hits): cue-style `[seStop SE_24 24_ade1024 1.5]` (`JP/9413662110:L3989`),
 *     `[seStop se ad39 3.5]` (`JP/9150360131:L46`), and trailing-arg `[seStop ad555 0 1.5]` (`JP/0300012220:L963`).
 * - **Inline dialogue hits**: e.g. `JP/0100060220:L243`, `JP/0100061011:L197`.
 *
 * ## Semantics
 * - Stops or linearly ramps down the `GainNode` of all active SE instances matching `<seId>`
 *   (or all active SEs when `<seId>` is omitted) over `fadeSec` seconds, without disturbing
 *   other overlapping SEs or active BGM.
 * - Non-playing `<seId>` is a clean no-op.
 * - Resolves any pending `[wait se <seId>]` handle upon teardown; during seek/fast-forward
 *   (`ctx.instant === true`), snaps fade duration to `0`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L723` (Part 1 Fuyuki — first appearance in FGO)
 * - `JP/0100020310:L31` (`[seStop ad5 3]` — Part 1 Septem, 3.0s fade-out after `L13 [se ad5]`)
 * - `JP/0200010410:L45` (`[seStop ad324 0.4]` — Part 1.5 Shinjuku, 0.4s fade-out after `L5 [se ad324]`)
 * - `JP/0300010310:L50` (`[seStop ad3 1.0]` — Part 2 LB1, 1.0s fade-out after `L39 [se ad3]`)
 * - `JP/0400020740:L66` (`[seStop ad56 0.2]` — Ordeal Call, 0.2s fade-out after `L32 [se ad56]`)
 * - `JP/9400090110:L42` (`[seStop ad9 2]` — Event, 2.0s fade-out after `L13 [se ad9]`)
 */
export const seStopCommand = registerCommand({
  name: 'seStop',
  description: 'Stops or fades out a specific active SE instance (or all active SEs).',
  execute(ctx, args, raw, line) {
    const parsed = parseSeStopArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'seStop', raw, `Invalid [seStop] arguments: ${raw}`)
      return
    }

    const effectiveFadeSec = ctx.instant ? 0 : parsed.fadeSec
    ctx.audio.stopSe(parsed.seId, effectiveFadeSec)
  },
})
