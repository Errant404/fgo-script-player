import { registerCommand } from '../core/registry.ts'

export type ParsedMessageSpeedForcedNormalResult =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: string }

/**
 * Parses `[messageSpeedForcedNormal <on|off>]` argument.
 *
 * Accepts `on` / `true` (forced normal speed enabled) and `off` / `false`
 * (restores default user speed preference), case-insensitively.
 */
export function parseMessageSpeedForcedNormalArg(
  args: string[],
): ParsedMessageSpeedForcedNormalResult {
  const raw = args[0]?.trim()
  if (!raw) {
    return { ok: false, reason: 'Missing required flag argument (on|off)' }
  }
  const lower = raw.toLowerCase()
  if (lower === 'on' || lower === 'true') {
    return { ok: true, enabled: true }
  }
  if (lower === 'off' || lower === 'false') {
    return { ok: true, enabled: false }
  }
  return {
    ok: false,
    reason: `Unexpected [messageSpeedForcedNormal] flag "${raw}"`,
  }
}

export type ParsedTapSkipResult =
  | { ok: true; label: string | null; dontResetPress: boolean }
  | { ok: false; reason: string }

/**
 * Parses `[tapSkip [label] [dontResetPress]]` arguments.
 *
 * - 0 args (`[tapSkip]`): disarms any active tap-skip target (`label: null`).
 * - 1 arg (`[tapSkip <label>]`): arms tap-to-skip jump to `<label>`.
 * - 2 args (`[tapSkip <label> dontResetPress]`): arms tap-to-skip jump to
 *   `<label>` while preserving held press state across consecutive segments.
 */
export function parseTapSkipArgs(args: string[]): ParsedTapSkipResult {
  if (args.length === 0) {
    return { ok: true, label: null, dontResetPress: false }
  }

  const label = args[0]?.trim()
  if (!label) {
    return { ok: true, label: null, dontResetPress: false }
  }

  let dontResetPress = false
  if (args.length >= 2) {
    const flag = args[1]?.trim() ?? ''
    if (flag.toLowerCase() === 'dontresetpress') {
      dontResetPress = true
    } else if (flag !== '') {
      return {
        ok: false,
        reason: `Unexpected [tapSkip] option "${flag}" (expected dontResetPress)`,
      }
    }
  }

  return { ok: true, label, dontResetPress }
}

/**
 * Command: `[messageSpeedForcedNormal <on|off>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 31 / 8,897 JP scripts (0.3%), 68 total occurrences (100%
 *   standalone, 0 inline; 100% exact case `messageSpeedForcedNormal`; 100%
 *   1-argument form) across 4 eras (`03*` x5, `04*` x3, `91*` x2, `94*` x21).
 * - **Parameter values**:
 *   - `on` (34 hits): forces normal typewriter reveal pacing so timed dramatic
 *     dialogue (often paired with `[speed <cps>]` or `[s <cps>]`) is not
 *     overridden by user instant-text preferences.
 *   - `off` (34 hits): clears forced-normal speed and restores default pacing.
 *
 * ## Semantics
 * - Updates `RuntimeState.dialogue.messageSpeedForcedNormal` (defaults to
 *   `false`, resets to `false` on script reload/seek, and is restored
 *   deterministically on `prevStep()`/`seekToStep()` rollback).
 * - Never blocks seek/rollback snapping (`instantReveal: true` still settles
 *   text immediately on seek).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300011720:L443,L447` (Part 2 LB1 — `[messageSpeedForcedNormal on]`
 *   around `[speed 32]...[speed -]` -> `[messageSpeedForcedNormal off]`)
 * - `JP/0400052811:L609,L615` (Ordeal Call IV — `[messageSpeedForcedNormal on]`
 *   around `[s 0]` dialogue -> `[messageSpeedForcedNormal off]`)
 * - `JP/9120200210:L438,L442` (Interlude — paired with `[speed 300]`/`[speed 100]`)
 * - `JP/9404190511:L400,L406` (Event — paired with `[speed 10000]`)
 */
export const messageSpeedForcedNormalCommand = registerCommand({
  name: 'messageSpeedForcedNormal',
  description:
    'Forces normal dialogue typewriter speed (`on`) or restores default pacing (`off`).',
  execute(ctx, args, raw, line) {
    const parsed = parseMessageSpeedForcedNormalArg(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'messageSpeedForcedNormal', raw, parsed.reason)
      return
    }
    ctx.setMessageSpeedForcedNormal?.(parsed.enabled)
  },
})

/**
 * Command: `[tapSkip [label] [dontResetPress]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 23 / 8,897 JP scripts (0.3%), 397 total occurrences (100%
 *   standalone, 0 inline; 100% exact case `tapSkip`) across 2 eras
 *   (`02*` x1, `94*` x22).
 * - **Arities**:
 *   - 0-arg `[tapSkip]` (1 hit: `JP/9404190110:L822`) — disarms tap-to-skip.
 *   - 1-arg `[tapSkip <label>]` (12 hits, e.g. `JP/0200030010:L1089`
 *     `[tapSkip test_skip]`, `JP/9403010131:L566` `[tapSkip stop_tapSkip]`) —
 *     arms tap-to-skip targeting `<label>` with press reset.
 *   - 2-arg `[tapSkip <label> dontResetPress]` (384 hits, e.g.
 *     `JP/9413890120:L619` `[tapSkip stop_tapSkip1 dontResetPress]`) — arms
 *     tap-to-skip targeting `<label>` without resetting held press state across
 *     consecutive `[wt ...]` segments.
 *
 * ## Semantics
 * - Updates `RuntimeState.tapSkip` (`{ active, label, dontResetPress }`).
 * - During unobstructed sequential playback, execution falls through to the
 *   following commands and automatically disarms when `[label <label>]` is
 *   reached (or when 0-arg `[tapSkip]` executes).
 * - When the user taps/advances while a subsequent wait (such as `[wt 0.5]`)
 *   is in flight, `ScriptRuntime.triggerTapSkip()` settles the active wait,
 *   jumps directly to `[label <label>]`, and disarms `tapSkip`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200030010:L1089` (Part 1.5 Shimousa — `[tapSkip test_skip]` -> `[label test_skip]`)
 * - `JP/9403010131:L566` (Event Oniland — `[tapSkip stop_tapSkip]` -> `[label stop_tapSkip]`)
 * - `JP/9404190110:L820,L822` (Event — `[tapSkip stop_tapSkip]` + 0-arg `[tapSkip]` disarm)
 * - `JP/9413890120:L619` (Event — `[tapSkip stop_tapSkip1 dontResetPress]` -> `[wt 0.5]` -> `[label stop_tapSkip1]`)
 */
export const tapSkipCommand = registerCommand({
  name: 'tapSkip',
  description:
    'Arms a tap-to-skip jump target label (`[tapSkip <label> [dontResetPress]]`) or disarms (`[tapSkip]`).',
  execute(ctx, args, raw, line) {
    const parsed = parseTapSkipArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'tapSkip', raw, parsed.reason)
      return
    }
    ctx.setTapSkip?.(parsed.label, parsed.dontResetPress)
  },
})
