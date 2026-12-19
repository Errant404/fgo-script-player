import { registerCommand } from '../core/registry.ts'

export type ParsedWtResult =
  | { ok: true; durationSec: number }
  | { ok: false; reason: string }

/**
 * Parses `[wt <seconds>]` duration argument.
 *
 * Accepts standard integers/floats (`0.4`, `1`, `3.0`), trailing-dot floats (`1.`, `0.`),
 * and comma-decimal typos observed in 6 JP scripts (`0,3`, `0,2`, `1,5`, `1,0`).
 * Applies no upper duration clamp.
 */
export function parseWtDuration(args: string[]): ParsedWtResult {
  const raw = args[0]?.trim()
  if (!raw) {
    return { ok: false, reason: 'Missing required duration argument (<seconds>)' }
  }

  const normalized = /^-?\d+,\d+$/.test(raw) ? raw.replace(',', '.') : raw
  const sec = Number(normalized)
  if (!Number.isFinite(sec)) {
    return { ok: false, reason: `Invalid duration "${raw}"` }
  }

  return { ok: true, durationSec: Math.max(0, sec) }
}

/**
 * Command: `[wt <seconds>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,506 / 8,897 JP scripts (95.6%), 419,971 total occurrences
 *   (412,122 standalone lines + 7,849 inline occurrences inside dialogue lines).
 * - **Case**: Strictly lowercase `wt` across all 419,971 hits.
 * - **Arity**: Strictly 1 argument (`[wt <seconds>]`) across all 419,971 hits.
 * - **Duration range**: `0.0` (`JP/0300012210:L1405`, `JP/9400090611:L235`) through `131.0s`
 *   (`JP/9408880110:L200`); minimum positive value `0.01s` (`JP/0100070320:L648`).
 *   Exact script durations are honored with zero artificial upper caps.
 * - **Numeric edge cases**:
 *   - Trailing-dot floats (3 hits): `[wt 1.]` (`JP/0400050721:L456`, `JP/9404910120:L107`),
 *     `[wt 0.]` (`JP/9400090611:L235`).
 *   - Comma-decimal typos (6 hits): `[wt 0,3]` (`JP/0100041310:L309`), `[wt 0,2]`
 *     (`JP/0200020331:L66`, `JP/0200040711:L1843`), `[wt 1,5]` (`JP/9408802450:L588`,
 *     `JP/9408807410:L588`), `[wt 1,0]` (`JP/9413850010:L161`).
 * - **Inline occurrences**: 7,849 hits embedded in dialogue lines (e.g. `JP/0100070620:L246`,
 *   `JP/0100061951:L79`, `JP/0100052231:L44`).
 *
 * ## Semantics
 * - Suspends script execution for exact wall-clock `<seconds>` before advancing to the next
 *   command (used to pace fades, character entrances/exits, SE playback, and dramatic beats).
 * - Registers an active `'wt'` wait handle so both rollback/seek (`AbortSignal`) and user
 *   skip (`settleAllWaits`) clear the timer immediately without dangling handles.
 * - During seek / fast-forward (`ctx.instant === true`) or when `durationSec <= 0`, resolves
 *   synchronously in `0ms`.
 * - Does not mutate `dialogue.commitId`, so post-dialogue `[wt]` pauses never retrigger
 *   typewriter reveal.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L38,L40,L49` (Part 1 Fuyuki — `[wt 0.4]`, `[wt 0.1]`, `[wt 0.5]`)
 * - `JP/0200010110:L54` & `JP/0200010111:L126` (Part 1.5 Shinjuku — `[wt 0.3]`, `[wt 1.5]`)
 * - `JP/0300000110:L54` (Part 2 Lostbelt Prologue — `[wt 1.0]`)
 * - `JP/0400000110:L56` (Ordeal Call Prologue — `[wt 3.0]`)
 * - `JP/9400040110:L116` & `JP/9400040111:L21` (Event — `[wt 1]`, `[wt 0.6]`)
 * - `JP/0100070620:L246` (Part 1 Babylonia — multiple inline `[wt 0.4]` in one dialogue line)
 */
async function executeTimedWait(
  commandName: 'wt' | 'twt',
  ctx: Parameters<Parameters<typeof registerCommand>[0]['execute']>[0],
  args: string[],
  raw: string,
  line: number,
): Promise<void> {
  const parsed = parseWtDuration(args)
  if (!parsed.ok) {
    ctx.recordGap(line, commandName, raw, parsed.reason)
    return
  }

  if (ctx.instant || parsed.durationSec <= 0 || ctx.signal.aborted) {
    return
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  let resolveWait!: () => void

  const promise = new Promise<void>((resolve) => {
    resolveWait = () => {
      if (settled) return
      settled = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      resolve()
    }
    timer = setTimeout(resolveWait, parsed.durationSec * 1000)
  })

  ctx.registerWait(commandName, { promise, settleNow: resolveWait })
  await ctx.awaitWait(commandName, undefined, undefined, ctx.signal)
}

export const wtCommand = registerCommand({
  name: 'wt',
  description: 'Pauses script execution for the specified wall-clock duration in seconds.',
  execute(ctx, args, raw, line) {
    return executeTimedWait('wt', ctx, args, raw, line)
  },
})

/**
 * Command: `[twt <seconds>]` (Text Wait)
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 198 inline occurrences across `03*`, `04*`, `05*`, `94*`
 *   (e.g. `JP/0300040341:L374` `……[twt 0.5]……[twt 0.5]……[twt 0.5]……[twt 0.5][charaFace A 3]は？`,
 *   `JP/9415450410:L56` `[twt 4.0]` / `[twt 4.5]`).
 * - **Arity**: 100% 1-argument float (`0.1` to `7.2`).
 * - **Semantics**: Timed pause before continuing inline dialogue/commands;
 *   resolved synchronously in `0ms` during seek/instant mode.
 */
export const twtCommand = registerCommand({
  name: 'twt',
  description: 'Pauses inline text/script execution for the specified duration in seconds.',
  execute(ctx, args, raw, line) {
    return executeTimedWait('twt', ctx, args, raw, line)
  },
})
