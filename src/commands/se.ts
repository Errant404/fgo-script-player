import { registerCommand } from '../core/registry.ts'

export interface ParsedSeArgs {
  seId: string
  fadeSec: number
  volume: number
}

const PURE_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/

/**
 * Parses `[se <seId> [fadeSec] [volume]]` arguments.
 *
 * Returns `null` if `<seId>` is missing or is a pure numeric token
 * (script typos such as `[se 1.0]` at `JP/0300011040:L986` or `[se 0.4]` at
 * `JP/9406490540:L621`).
 */
export function parseSeArgs(args: string[]): ParsedSeArgs | null {
  const seId = args[0]?.trim()
  if (!seId || PURE_NUMBER_RE.test(seId)) {
    return null
  }

  let fadeSec = 0
  if (args.length >= 2) {
    const parsedFade = Number.parseFloat(args[1])
    if (Number.isFinite(parsedFade) && parsedFade > 0) {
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

  return { seId, fadeSec, volume }
}

/**
 * Command: `[se <seId> [fadeSec] [volume]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 7,754 / 8,897 JP scripts (87.2%), 76,359 total occurrences
 *   (75,052 standalone + 1,307 inline inside dialogue lines).
 * - **Arities**:
 *   - 1-arg `[se <seId>]` (73,180 hits) — immediate playback (`fadeSec = 0`, `volume = 1.0`).
 *   - 2-arg `[se <seId> <fadeSec>]` (2,213 hits) — fade-in over `fadeSec` seconds (`volume = 1.0`).
 *   - 3-arg `[se <seId> <fadeSec> <volume>]` (966 hits) — fade-in over `fadeSec` to target `volume`
 *     (including `volume = 0` silent pre-start followed by `[seVolume]` and `volume > 1.0` up to `1.5`).
 * - **Atlas Academy SE Prefix Routing**:
 *   - Year-prefixed `21_*`, `23_*`, `24_*` -> `Audio/SE_<YY>/<seId>.mp3`
 *   - Battle prefixes `ba*`, `bac*`, `bas*` -> `Audio/Battle/<seId>.mp3`
 *   - Resident prefixes `ar*`, `co*`, `su*`, `wo*` -> `Audio/ResidentSE/<seId>.mp3`
 *   - Standard prefixes `ad*`, `ade*`, `adm*` (and default) -> `Audio/SE/<seId>.mp3`
 * - **Malformed Typos**: 2 hits with numeric-only token (`[se 1.0]` `JP/0300011040:L986`,
 *   `[se 0.4]` `JP/9406490540:L621`) — gracefully recorded as gaps.
 *
 * ## Semantics
 * Plays a one-shot sound effect instance routed through the Web Audio SE bus
 * (`MediaElementAudioSourceNode -> GainNode -> seBus -> seAnalyser -> masterGain -> masterAnalyser`).
 * Multiple `[se]` calls (including repeated calls for the same `<seId>`) overlap
 * concurrently without cancelling each other, and all active instances are silenced
 * by `[soundStopAll]` or `[seStop]`.
 *
 * Execution registers the instance's completion `WaitHandle` on the `"se"` wait
 * channel keyed by `<seId>` so `[wait se <seId>]` awaits playback end cleanly.
 * During seek/fast-forward (`ctx.instant === true`), historical one-shot SE cues
 * are skipped so jumping to a later step does not burst past sound effects.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L60` — `[se ad1]` followed by `[wait se ad1]` (Part 1 Fuyuki Prologue, `Audio/SE/ad1.mp3`)
 * - `JP/0100000011:L570` — `[se bac8]` (Part 1 Battle SE, `Audio/Battle/bac8.mp3`)
 * - `JP/0100061031:L353-L354` — `[se ad54]` + `[se ad54 0.5]` (overlapping 1-arg & 2-arg fade)
 * - `JP/0200011811:L1431` — inline `[se ade25]` inside dialogue line (Part 1.5 Shinjuku)
 * - `JP/0300021640:L205-L206` — `[se ad702]` + `[se ad702 0 0.3]` (Part 2 LB2 overlapping 3-arg)
 * - `JP/0400052410:L1064` — `[se 23_ad1304]` (Ordeal Call year-prefixed `Audio/SE_23/23_ad1304.mp3`)
 * - `JP/9404650710:L710` — `[se co9]` (Event resident SE `Audio/ResidentSE/co9.mp3`)
 */
export const seCommand = registerCommand({
  name: 'se',
  description: 'Plays a sound effect instance routed through the Web Audio SE bus.',
  async execute(ctx, args, raw, line) {
    const parsed = parseSeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'se',
        raw,
        `Invalid or missing [se] identifier "${args[0] ?? ''}"`,
      )
      return
    }

    const shouldLoop = ctx.hasLaterSeStop?.(parsed.seId, line) ?? false

    // Skip historical one-shot SE cues while fast-forwarding/seeking, while
    // still synchronizing looping SEs (those paired with a later [seStop]).
    if (ctx.instant && !shouldLoop) {
      return
    }

    const url = ctx.loader.getSeUrl(ctx.region, parsed.seId)
    const handle = await ctx.audio.playSe(parsed.seId, url, {
      fadeSec: parsed.fadeSec,
      volume: parsed.volume,
      ...(shouldLoop ? { loop: true } : {}),
      instant: ctx.instant,
    })

    ctx.registerWait('se', handle, parsed.seId)
  },
})
