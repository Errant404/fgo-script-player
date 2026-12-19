import { registerCommand } from '../core/registry.ts'

export interface ParsedBgmStopArgs {
  name: string | null
  fadeSec: number
}

/**
 * Parses `[bgmStop]` positional arguments:
 * - 0-arg (defensive fallback): stops active BGM immediately (`fadeSec = 0`).
 * - 1-arg `[bgmStop <name>]`: stops active BGM immediately (`fadeSec = 0`).
 * - 2-arg `[bgmStop <name> <fadeSec>]`: fades out active BGM over `fadeSec` seconds.
 *
 * Returns `null` only when `args[1]` is explicitly present but non-numeric.
 * Never clamps `fadeSec` to an artificial ceiling or invents a non-zero default.
 */
export function parseBgmStopArgs(args: string[]): ParsedBgmStopArgs | null {
  const name = args[0]?.trim() || null
  if (args.length < 2) {
    return { name, fadeSec: 0 }
  }

  const parsedFade = Number.parseFloat(args[1])
  if (!Number.isFinite(parsedFade)) {
    return null
  }
  return { name, fadeSec: Math.max(0, parsedFade) }
}

/**
 * Command: `[bgmStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,657 / 8,897 JP scripts (97.3%), 32,437 active occurrences
 *   (31,875 standalone lines + 562 inline dialogue occurrences).
 * - **Distinct related command** (implemented separately): `[bgmStopEnd]` (1,025 hits).
 * - **Parameter forms**:
 *   - 2-arg `[bgmStop <bgmId> <fadeSec>]` (32,428 hits): linear fade-out over `fadeSec` seconds.
 *   - 1-arg `[bgmStop <bgmId>]` (9 hits, e.g. `JP/9400040220:L42`): immediate stop (`fadeSec = 0`).
 *   - 0-arg / 3+-arg: 0 corpus hits (0-arg handled defensively as immediate stop).
 * - **Duration range**: `0` (`JP/0400070420:L947`, 3 hits) to `10.0` (`JP/0200011811:L709`);
 *   0 non-numeric values; no artificial duration cap is imposed.
 * - **Mismatched BGM ID invariant**: 489 occurrences pass a `<bgmId>` that differs from the
 *   currently playing track (including the very first occurrence `JP/0100000010:L68`
 *   `[bgmStop BGM_EVENT_3 0.4]` while `BGM_EVENT_2` is playing). Because FGO uses a single
 *   active BGM channel, `[bgmStop]` always stops the currently playing BGM regardless of
 *   whether `<bgmId>` matches its name.
 *
 * ## Semantics
 * - During seek/fast-forward (`ctx.instant === true`) or when `fadeSec <= 0`, stops the active
 *   BGM immediately (`GainNode` snapped to `0`, `<audio>` paused/reset, nodes disconnected).
 * - During live playback with `fadeSec > 0`, linearly ramps the active track's Web Audio
 *   `GainNode` from its current gain to `0` over `fadeSec` seconds, then tears down the
 *   `<audio>` element and Web Audio nodes. Calling `[bgm]` before fade-out finishes starts
 *   the new track cleanly while the previous track finishes fading out; `[soundStopAll]` or
 *   seek immediately flushes any in-flight fade-out track.
 * - Registers a `"bgm"` wait handle for positive live fade-outs so `[wait bgm]` can await
 *   completion without deadlocking.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L68` (Part 1 Fuyuki Prologue — `[bgmStop BGM_EVENT_3 0.4]`, mismatched ID while `BGM_EVENT_2` plays)
 * - `JP/0100060210:L63` (Part 1 Camelot — inline `[bgmStop BGM_EVENT_11 0.7]` inside dialogue)
 * - `JP/0200010111:L20` (Part 1.5 Shinjuku — `[bgmStop BGM_EVENT_3 1.5]`, 1.5s fade-out)
 * - `JP/0200011811:L709` (Part 1.5 Shinjuku — `[bgmStop BGM_EVENT_2 10.0]`, longest fade-out in JP corpus)
 * - `JP/0300000210:L40` (Part 2 Lostbelt Prologue — `[bgmStop BGM_EVENT_11 1.0]`, 1.0s fade-out)
 * - `JP/0400000110:L66` (Ordeal Call Prologue — `[bgmStop BGM_BATTLE_177 2.0]`, 2.0s fade-out)
 * - `JP/0400070420:L947` (Ordeal Call — `[bgmStop BGM_EVENT_251 0]`, explicit zero-second immediate stop)
 * - `JP/9400040220:L42` (Event — `[bgmStop BGM_EVENT_2]`, 1-arg immediate stop)
 */
export const bgmStopCommand = registerCommand({
  name: 'bgmStop',
  description: 'Stops or fades out the currently playing background music.',
  execute(ctx, args, raw, line) {
    const parsed = parseBgmStopArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'bgmStop', raw, `Invalid bgmStop duration: ${args[1]}`)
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
      ctx.registerWait('bgm', { promise, settleNow: finish }, parsed.name ?? undefined)
    }
  },
})
