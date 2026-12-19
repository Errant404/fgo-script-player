import { registerCommand } from '../core/registry.ts'

export interface ParsedBgmArgs {
  name: string
  fadeSec: number
  volume: number
}

/**
 * Parses `[bgm]` positional arguments:
 * - 1-arg: `[bgm <name>]` -> `fadeSec = 0`, `volume = 1.0`
 * - 2-arg: `[bgm <name> <fadeSec>]` -> `fadeSec = parseFloat(arg1)`, `volume = 1.0`
 * - 3-arg: `[bgm <name> <fadeSec> <volume>]` -> `fadeSec = parseFloat(arg1)`, `volume = parseFloat(arg2)`
 *
 * Handles trailing-dot floats such as `0.` (`Number.parseFloat('0.') === 0`),
 * zero volume (`0`, `0.0`, `0.`), and boosted volumes (`> 1.0`, up to `2.0`).
 * Never clamps `fadeSec` to an artificial ceiling or invents a non-zero default.
 */
export function parseBgmArgs(args: string[]): ParsedBgmArgs | null {
  const name = args[0]?.trim()
  if (!name) {
    return null
  }

  let fadeSec = 0
  if (args.length >= 2) {
    const parsedFade = Number.parseFloat(args[1])
    if (Number.isFinite(parsedFade) && parsedFade >= 0) {
      fadeSec = parsedFade
    }
  }

  let volume = 1.0
  if (args.length >= 3) {
    const parsedVol = Number.parseFloat(args[2])
    if (Number.isFinite(parsedVol) && parsedVol >= 0) {
      volume = parsedVol
    }
  }

  return { name, fadeSec, volume }
}

/**
 * Command: `[bgm]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,769 / 8,897 JP scripts (98.6%), 44,754 active occurrences,
 *   639 unique `BGM_*` track identifiers (100% lowercase `bgm`, 100% `BGM_*` names).
 * - **Distinct related commands** (implemented separately): `[bgmStop]` (32,437 hits)
 *   and `[bgmStopEnd]` (1,025 hits).
 * - **Parameter forms**:
 *   - 1-arg `[bgm <name>]` (75 hits): starts immediately (`fadeSec = 0`, `volume = 1.0`).
 *   - 2-arg `[bgm <name> <fadeSec>]` (32,346 hits): fades in over `fadeSec` seconds to `volume = 1.0`.
 *   - 3-arg `[bgm <name> <fadeSec> <volume>]` (12,333 hits): fades over `fadeSec` seconds to `volume`.
 * - **Edge cases**:
 *   - Trailing-dot float literals (`0.`): `JP/0100071230:L301` (`[bgm BGM_EVENT_3 0.]`),
 *     `JP/0300011110:L110` (`[bgm BGM_EVENT_81 3.0 0.]`).
 *   - Long fade durations up to `6.5s`: `JP/0300062610:L768` (`[bgm BGM_EVENT_98 6.5]`).
 *   - Silent start / volume ducking (`volume = 0`): `JP/0300121340:L3481` (`[bgm BGM_EVENT_146 1.0 0]`).
 *   - Boosted volume (`volume > 1.0`, up to `2.0`): `JP/0400042420:L1854` (`[bgm BGM_BATTLE_275 0.1 1.2]`),
 *     `JP/9414471210:L1936` (`[bgm BGM_BATTLE_174 0.7 2.0]`).
 *   - Same-BGM live volume ramp (11,972 consecutive same-track hits): when `<name>` is already
 *     playing, smoothly ramps `GainNode` to the new target volume over `fadeSec` without restarting
 *     playback from `0:00` or issuing duplicate HTTP requests.
 *   - Inline dialogue invocation (1,715 hits): e.g. `JP/0100060120:L61`, `JP/0300030620:L31`.
 *
 * ## Semantics
 * 1. If the requested `BGM_*` track is already active, ramps its Web Audio `GainNode` from
 *    the current gain to `volume` over `fadeSec` seconds (or snaps immediately when `instant`
 *    is set during seek/rollback or `fadeSec <= 0`).
 * 2. Otherwise, stops any previous active BGM, streams the new track via HTTP Range (`<audio loop>`
 *    routed through `MediaElementAudioSourceNode -> GainNode -> AnalyserNode -> bgmBus`), waits
 *    for media readiness (`canplay`, settling cleanly on error), and ramps `GainNode` from `0` to
 *    `volume` over `fadeSec` seconds.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L4` (`[bgm BGM_EVENT_2 0.1]` — Part 1 Fuyuki Prologue, standard 2-arg)
 * - `JP/0200010210:L5` (`[bgm BGM_EVENT_48 0.1]` — Part 1.5 Shinjuku, standard 2-arg)
 * - `JP/0300012220:L12` (`[bgm BGM_EVENT_24]` — Part 2 Lostbelt 1, 1-arg immediate start)
 * - `JP/0300030620:L31` (`[bgm BGM_EVENT_79 0.1 0.8]` — Part 2 Lostbelt 3, inline dialogue 3-arg)
 * - `JP/0400030310:L42` & `L52` (`[bgm BGM_EVENT_11 1.0 0.5]` -> `[bgm BGM_EVENT_11 1.0 1.0]` — Ordeal Call, same-BGM live GainNode ramp)
 * - `JP/9400771410:L6` (`[bgm BGM_EVENT_7 0.1 0.5]` — Event, 3-arg ducked start)
 */
export const bgmCommand = registerCommand({
  name: 'bgm',
  description: 'Plays or ramps looping background music via streaming Web Audio.',
  collectPreload(args, c) {
    const parsed = parseBgmArgs(args)
    if (parsed) c.addBgm(parsed.name)
  },
  async execute(ctx, args, raw, line) {
    const parsed = parseBgmArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'bgm', raw, 'Missing BGM track name')
      return
    }

    await ctx.audio.playBgm(parsed.name, parsed.fadeSec, parsed.volume, {
      instant: ctx.instant,
      region: ctx.region,
    })
  },
})
