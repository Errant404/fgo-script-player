import { registerCommand } from '../core/registry.ts'

export interface ParsedCueSeArgs {
  cueSheet: string
  cueName: string
  fadeSec: number
  volume: number
}

/**
 * Parses arguments for `[cueSe <cueSheet> <cueName> [volume | fadeSec volume]]`:
 * - 2-arg `[cueSe <cueSheet> <cueName>]`: immediate playback (`fadeSec = 0`, `volume = 1.0`).
 * - 3-arg `[cueSe <cueSheet> <cueName> <volume>]` (e.g. `JP/0300120421:L149`
 *   `[cueSe SE_21 21_ad1079 0]` followed by `[seVolume 21_ad1079 1.0 0.5]`,
 *   `JP/0300120721:L66` `[cueSe SE_21 21_ad1134 0.7]`): immediate playback at `<volume>`.
 * - 4-arg `[cueSe <cueSheet> <cueName> <fadeSec> <volume>]` (e.g. `JP/0300130520:L54`
 *   `[cueSe SE_21 21_ad1079 1.5 0.3]`, `JP/0300130541:L148` `[cueSe Battle bac208 0 0.5]`):
 *   fade-in over `<fadeSec>` seconds to target `<volume>`.
 * - Returns `null` if `<cueSheet>` or `<cueName>` is missing.
 */
export function parseCueSeArgs(args: string[]): ParsedCueSeArgs | null {
  const cueSheet = args[0]?.trim()
  const cueName = args[1]?.trim()
  if (!cueSheet || !cueName) {
    return null
  }

  let fadeSec = 0
  let volume = 1.0

  if (args.length === 3) {
    const parsedVol = Number.parseFloat(args[2].replace(',', '.'))
    if (Number.isFinite(parsedVol) && parsedVol >= 0) {
      volume = parsedVol
    }
  } else if (args.length >= 4) {
    const parsedFade = Number.parseFloat(args[2].replace(',', '.'))
    const parsedVol = Number.parseFloat(args[3].replace(',', '.'))
    if (Number.isFinite(parsedFade) && parsedFade > 0) {
      fadeSec = parsedFade
    }
    if (Number.isFinite(parsedVol) && parsedVol >= 0) {
      volume = parsedVol
    }
  }

  return { cueSheet, cueName, fadeSec, volume }
}

/**
 * Command: `[cueSe <cueSheet> <cueName> [volume | fadeSec volume]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 3,511 / 8,897 JP scripts (39.5%), 20,271 total occurrences
 *   (19,950 standalone + 321 inline inside dialogue lines) across 5 eras
 *   (`03*` x545, `04*` x461, `05*` x42, `91*` x126, `94*` x2,337).
 * - **Case**: Strictly camelCase `cueSe` across all 20,271 hits.
 * - **Arities**:
 *   - 2-arg `[cueSe <cueSheet> <cueName>]`: 16,843 hits (83.1%) — `fadeSec = 0, volume = 1.0`.
 *   - 3-arg `[cueSe <cueSheet> <cueName> <volume>]`: 1,215 hits (6.0%) — immediate at `<volume>`.
 *   - 4-arg `[cueSe <cueSheet> <cueName> <fadeSec> <volume>]`: 2,213 hits (10.9%) — fade-in to `<volume>`.
 * - **Cue Sheets (466 unique sheets)** — Atlas Academy CDN URL
 *   `https://static.atlasacademy.io/${region}/Audio/${cueSheet}/${cueName}.mp3`
 *   (empirically verified HTTP 200 across `SE_21`..`SE_26`, `Battle`, `Servants_*`, `NoblePhantasm_*`):
 *   - `SE_21` (4,087), `SE_22` (3,051), `SE_24` (2,828), `SE_23` (2,618),
 *     `Battle` (2,069), `SE_25` (1,759), `SE_26` (880), `Servants_*` (400+ sheets),
 *     `NoblePhantasm_*`.
 *
 * ## Semantics
 * Plays the CRI Atom cue-sheet sound effect routed through the Web Audio SE bus
 * (`MediaElementAudioSourceNode -> GainNode -> seBus -> seAnalyser -> masterGain`),
 * keyed by `<cueName>` so companion `[seVolume <cueName>]`, `[seStop <cueName>]`,
 * `[soundStopAll]`, `[soundStopAllFade]`, and `[wait se <cueName>]` control it
 * seamlessly. Skips historical one-shot cues during `ctx.instant` seek while
 * preserving cues paired with a later `[seStop]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300010420:L89` (Part 2 LB1 — `[cueSe Battle bac434]`)
 * - `JP/0300080120:L172` (Part 2 LB6 — `[cueSe SE_21 21_ad1063]`)
 * - `JP/0300120421:L149` (Part 2 LB7 — 3-arg `[cueSe SE_21 21_ad1079 0]` + `[seVolume 21_ad1079 1.0 0.5]`)
 * - `JP/0300130520:L54` (Part 2 LB7 — 4-arg `[cueSe SE_21 21_ad1079 1.5 0.3]`)
 * - `JP/0400030220:L870` (Ordeal Call II — `[cueSe SE_24 24_ad1351]`)
 * - `JP/0400050010:L365` (Ordeal Call — `[cueSe SE_25 25_ad1458]`)
 * - `JP/9414470020:L1029` (Event — `[cueSe Servants_9944860 m95301]`)
 */
export const cueSeCommand = registerCommand({
  name: 'cueSe',
  description:
    'Plays a CRI Atom cue-sheet sound effect routed through the Web Audio SE bus.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCueSeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSe',
        raw,
        `Missing [cueSe] cueSheet or cueName argument: ${raw}`,
      )
      return
    }

    const shouldLoop = ctx.hasLaterSeStop?.(parsed.cueName, line) ?? false
    if (ctx.instant && !shouldLoop) {
      return
    }

    const url = ctx.loader.getCueSeUrl
      ? ctx.loader.getCueSeUrl(ctx.region, parsed.cueSheet, parsed.cueName)
      : `https://static.atlasacademy.io/${ctx.region}/Audio/${encodeURIComponent(parsed.cueSheet)}/${encodeURIComponent(parsed.cueName)}.mp3`

    const handle = await ctx.audio.playSe(parsed.cueName, url, {
      fadeSec: parsed.fadeSec,
      volume: parsed.volume,
      ...(shouldLoop ? { loop: true } : {}),
      instant: ctx.instant,
    })

    ctx.registerWait('se', handle, parsed.cueName)
  },
})
