import { registerCommand } from '../core/registry.ts'
import { parseSoundStopAllFadeArgs } from './soundStopAllFade.ts'

/**
 * Command: `[soundStopAllEnd]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,087 / 8,897 JP scripts (12.2%), 1,094 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `soundStopAllEnd`) across 4 eras:
 *   Ordeal Call (`04*` x241), Part 2 Finale (`05*` x13), Interludes (`91*` x25),
 *   and Events (`94*` x808).
 * - **Arity**: Strictly 0-arg `[soundStopAllEnd]` across all 1,094 hits
 *   (defensively accepts an optional non-negative `<fadeSec>` via `parseSoundStopAllFadeArgs`,
 *   recording a non-fatal gap if a non-numeric argument is provided).
 * - **Placement**: Appears at the end of modern scripts right before `[end]` (often
 *   preceded by `[fadeout black 2.0]` / `[wait fade]`) to guarantee all BGM, SE,
 *   and voice channels are silenced before exiting the scenario.
 *
 * ## Semantics
 * - Calls `ctx.audio.stopAll()` immediately when 0-arg, `fadeSec <= 0`, or `ctx.instant`
 *   is true (silencing BGM, all SE tracks, and active voice, and resolving any pending
 *   audio wait handles so `[end]` never hangs).
 * - If an optional positive `fadeSec` is supplied during live playback, delegates to
 *   `ctx.audio.stopAllFade(fadeSec)` cleanly.
 * - Idempotent when all audio channels are already silent; deterministic under
 *   seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400020010:L1021` (Ordeal Call I — first appearance in FGO `[soundStopAllEnd]`)
 * - `JP/0400020111:L358` (Ordeal Call I — end-of-script `[soundStopAllEnd]` before `[end]`)
 * - `JP/0500010010` / `05*` Part 2 Finale scripts
 * - `JP/9110530131` / `91*` Interlude scripts
 * - `JP/9408360110` / `94*` Event scripts
 */
export const soundStopAllEndCommand = registerCommand({
  name: 'soundStopAllEnd',
  description:
    'Stops all active BGM, SE, and voice channels cleanly at the end of a script.',
  execute(ctx, args, raw, line) {
    const parsed = parseSoundStopAllFadeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'soundStopAllEnd',
        raw,
        `Invalid [soundStopAllEnd] duration: ${args[0]}`,
      )
      return
    }

    const effectiveFade = ctx.instant ? 0 : parsed.fadeSec
    if (effectiveFade <= 0) {
      ctx.audio.stopAll()
      return
    }

    if (ctx.audio.stopAllFade) {
      ctx.audio.stopAllFade(effectiveFade)
    } else {
      ctx.audio.stopAll()
    }
  },
})
