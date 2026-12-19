import { registerCommand } from '../core/registry.ts'
import { parseBgmStopArgs } from './bgmStop.ts'

/**
 * Command: `[bgmStopEnd <bgmId> <fadeOutSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,016 / 8,897 JP scripts (11.4%), 1,025 total occurrences
 *   (100% standalone, 0 inline) across 4 eras
 *   (`04*` x214, `05*` x13, `91*` x24, `94*` x765).
 * - **Case & Arity**: 100% exact case `bgmStopEnd`, 100% 2-arg
 *   `[bgmStopEnd <bgmId> <fadeOutSec>]` (0-arg / 1-arg handled defensively
 *   via `parseBgmStopArgs` as immediate stop).
 * - **Fade duration range**: `0.1s` to `7.0s` (all 1,025 hits positive,
 *   0 non-numeric values; no artificial duration cap is imposed).
 * - **Placement**: End-of-script BGM fade-out preceding `[end]` (1,009 hits
 *   within 20 lines of `[end]`; 16 hits slightly earlier before closing
 *   transitions/waits).
 *
 * ## Semantics
 * - Stops or linearly fades out the active Web Audio BGM channel via
 *   `ctx.audio.stopBgm(effectiveFadeSec)` regardless of whether `<bgmId>`
 *   matches the currently active track name.
 * - Snaps `effectiveFadeSec` to `0` during `ctx.instant` seek/rollback so
 *   historical fade-outs complete immediately.
 * - Registers a `"bgm"` wait handle for positive live fade-outs so `[wait bgm]`
 *   can await completion without deadlocking.
 * - Records a non-fatal gap when an explicit duration argument is non-numeric.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400020110:L745` (`[bgmStopEnd BGM_EVENT_80 0.4]` — Ordeal Call II, first appearance)
 * - `JP/0400031610:L105` (`[bgmStopEnd BGM_BATTLE_107 0.4]` — Ordeal Call II)
 * - `JP/0500010730:L207` (`[bgmStopEnd BGM_BATTLE_195 0.4]` — Part 2 Finale)
 * - `JP/9120530220:L140` (`[bgmStopEnd BGM_BATTLE_139 0.4]` — Interlude)
 * - `JP/9408802410:L1974` (`[bgmStopEnd BGM_MAP_42 6.0]` — Event long fade-out)
 */
export const bgmStopEndCommand = registerCommand({
  name: 'bgmStopEnd',
  description:
    'Stops or fades out the active background music at the end of a script.',
  execute(ctx, args, raw, line) {
    const parsed = parseBgmStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'bgmStopEnd',
        raw,
        `Invalid bgmStopEnd duration: ${args[1]}`,
      )
      return
    }

    const effectiveFadeSec = ctx.instant ? 0 : parsed.fadeSec
    ctx.audio.stopBgm(effectiveFadeSec)

    if (effectiveFadeSec > 0) {
      let timer: ReturnType<typeof setTimeout> | null = null
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
        resolveFn()
      }
      timer = setTimeout(finish, Math.ceil(effectiveFadeSec * 1000))
      ctx.registerWait(
        'bgm',
        { promise, settleNow: finish },
        parsed.name ?? undefined,
      )
    }
  },
})
