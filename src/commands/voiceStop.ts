import { registerCommand } from '../core/registry.ts'

export interface ParsedVoiceStopArgs {
  voiceId?: string
  fadeOutSec: number
}

/**
 * Parses arguments for `[voiceStop [voiceId] [fadeOutSec]]`:
 * - 0-arg `[voiceStop]`: stops any active voice immediately (`fadeOutSec = 0`).
 * - 1-arg `[voiceStop <voiceId>]` (e.g. `JP/0100071240:L16`, `JP/9400643210:L17`):
 *   stops `<voiceId>` immediately (`fadeOutSec = 0`).
 * - 2-arg `[voiceStop <voiceId> <fadeOutSec>]` (e.g. `JP/0100071420:L7` `[voiceStop NP_100100_1 0]`):
 *   stops `<voiceId>` with the specified fade-out duration in seconds (`>= 0`).
 * - Returns `null` if an explicit `<fadeOutSec>` token is non-numeric.
 */
export function parseVoiceStopArgs(args: string[]): ParsedVoiceStopArgs | null {
  const voiceId = args[0]?.trim() || undefined
  const rawFade = args[1]?.trim()

  if (rawFade !== undefined && rawFade.length > 0) {
    const parsed = Number.parseFloat(rawFade.replace(',', '.'))
    if (!Number.isFinite(parsed)) {
      return null
    }
    return voiceId !== undefined
      ? { voiceId, fadeOutSec: Math.max(0, parsed) }
      : { fadeOutSec: Math.max(0, parsed) }
  }

  return voiceId !== undefined ? { voiceId, fadeOutSec: 0 } : { fadeOutSec: 0 }
}

/**
 * Command: `[voiceStop [voiceId] [fadeOutSec]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 6 / 8,897 JP scripts, 6 total occurrences (100% standalone,
 *   100% exact case `voiceStop`) across Part 1 Babylonia (`01*` x5) and Events (`94*` x1).
 * - **Arities**:
 *   - 2-arg `[voiceStop <voiceId> <fadeOutSec>]`: 4 hits (`JP/0100071420:L7`,
 *     `JP/0100071440:L7`, `JP/0100071450:L7`, `JP/0100071460:L7` — all `[voiceStop NP_100100_1 0]`).
 *   - 1-arg `[voiceStop <voiceId>]`: 2 hits (`JP/0100071240:L16`, `JP/9400643210:L17` —
 *     both `[voiceStop NP_502300_1]`).
 * - **All 6 / 6 Real JP Script Occurrences**:
 *   - `JP/0100071240:L16` (`[voice NP_502300_1]` -> `[voiceStop NP_502300_1]`, Part 1 Babylonia, first appearance)
 *   - `JP/0100071420:L7` (`[voice NP_100100_1]` -> `[voiceStop NP_100100_1 0]`, Part 1 Babylonia)
 *   - `JP/0100071440:L7` (`[voice NP_100100_1]` -> `[voiceStop NP_100100_1 0]`, Part 1 Babylonia)
 *   - `JP/0100071450:L7` (`[voice NP_100100_1]` -> `[voiceStop NP_100100_1 0]`, Part 1 Babylonia)
 *   - `JP/0100071460:L7` (`[voice NP_100100_1]` -> `[voiceStop NP_100100_1 0]`, Part 1 Babylonia)
 *   - `JP/9400643210:L17` (`[voice NP_502300_1]` -> `[voiceStop NP_502300_1]`, Prisma Illya Event)
 *
 * ## Semantics
 * Stops the active character voice track on `AudioEngine` (`voiceBus -> voiceAnalyser`):
 * - When `<voiceId>` is provided and a different voice track is currently active,
 *   leaves the non-matching voice untouched.
 * - Otherwise calls `ctx.audio.stopVoice(ctx.instant ? 0 : fadeOutSec)` to immediately
 *   silence (or linearly fade out) the active voice track and resolve any pending
 *   `('voice', ...)` wait handle so `[wait voice]` never deadlocks.
 * - Idempotent no-op when no voice is active; preserves BGM and SE tracks;
 *   deterministic under seek/rollback.
 */
export const voiceStopCommand = registerCommand({
  name: 'voiceStop',
  description:
    'Stops the active character voice line (immediately or with an optional fade-out).',
  execute(ctx, args, raw, line) {
    const parsed = parseVoiceStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'voiceStop',
        raw,
        `Invalid [voiceStop] fade duration argument: ${raw}`,
      )
      return
    }

    const activeVoiceId = ctx.audio.getTelemetry().voiceId ?? null
    if (
      parsed.voiceId !== undefined &&
      activeVoiceId !== null &&
      activeVoiceId !== parsed.voiceId
    ) {
      return
    }

    ctx.audio.stopVoice(ctx.instant ? 0 : parsed.fadeOutSec)
  },
})
