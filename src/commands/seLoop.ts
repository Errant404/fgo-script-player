import { registerCommand } from '../core/registry.ts'
import { parseSeArgs } from './se.ts'

/**
 * Command: `[seLoop <seId> [fadeInSec] [volume]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 119 / 8,897 JP scripts, 183 total occurrences
 *   (182 standalone + 1 inline inside dialogue at `JP/9190020120:L392`; 100% exact case `seLoop`).
 * - **Chapter / Era Distribution**:
 *   - `01*` Part 1: 76 hits (first appearance `JP/0100051630:L360` `[seLoop ad84]`, E Pluribus Unum)
 *   - `02*` Part 1.5: 50 hits (e.g. `JP/0200010910:L39` `[seLoop ad311]`, Shinjuku)
 *   - `03*` Part 2: 6 hits (e.g. `JP/0300000310:L595` `[seLoop ad9]`, Part 2 Prologue)
 *   - `91*` Interludes: 21 hits (e.g. `JP/9111010110:L165` `[seLoop ad95]`)
 *   - `94*` Events: 30 hits (e.g. `JP/9400110110:L13` `[seLoop ad11]`)
 * - **Parameter Forms**:
 *   - 1-arg `[seLoop <seId>]` (183 / 183 hits in JP corpus) — starts continuous looping playback
 *     at default gain (`fadeInSec = 0`, `volume = 1.0`).
 *   - Optional 2-arg `[seLoop <seId> <fadeInSec>]` and 3-arg `[seLoop <seId> <fadeInSec> <volume>]`
 *     are also accepted via `parseSeArgs` for symmetry with `[se]`.
 * - **SE Prefix Routing**:
 *   - Standard SE (`ad*` x179, `ade*` x1) -> `Audio/SE/<seId>.mp3`
 *   - Battle SE (`bac*` x3, e.g. `JP/0100052231:L907` `[seLoop bac8]`, `L909` `[seLoop bac9]`) ->
 *     `Audio/Battle/<seId>.mp3`
 * - **Companion Commands**:
 *   - Commonly paired with `[seStop <seId> [fadeSec]]` (150 hits), `[seVolume <seId> <dur> <vol>]`
 *     (87 hits), and `[soundStopAll]` (12 hits).
 *   - Some scripts re-issue `[seLoop <seId>]` for an already-playing loop without an intervening
 *     `[seStop]` (e.g. `JP/0100080111:L781,L803,L823` `[seLoop ad14]`); stopping any existing
 *     instance of the same `<seId>` first prevents duplicate stacked loops.
 *
 * ## Semantics
 * - Starts a continuously looping sound effect on the Web Audio SE bus (`loop: true`) that
 *   persists across dialogue steps until explicitly halted by `[seStop]`, `[soundStopAll]`,
 *   or `[soundStopAllFade]`.
 * - Unlike one-shot `[se]`, `[seLoop]` is NOT skipped during seek/fast-forward (`ctx.instant === true`)
 *   so seeking into an active loop window restores the looping ambient SE (and any subsequent
 *   `[seStop]` / `[soundStopAll]` during the same seek cleanly silences it).
 * - Registers the returned `WaitHandle` on the `'se'` wait channel keyed by `<seId>`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100051630:L360` — `[seLoop ad84]` (Part 1 E Pluribus Unum — first appearance in FGO)
 * - `JP/0100052231:L907-L909` — `[seLoop bac8]` + `[seLoop bac9]` (Part 1 concurrent Battle SE loops)
 * - `JP/0200010910:L39` — `[seLoop ad311]` (Part 1.5 Shinjuku ambient loop + `[seStop ad311]`)
 * - `JP/0300000310:L595` — `[seLoop ad9]` (Part 2 Prologue Chaldea alert loop + `[seStop ad9 0.5]`)
 * - `JP/9111010110:L165` — `[seLoop ad95]` (Interlude ambient loop)
 * - `JP/9190020120:L392` — inline `[seLoop ad14]` inside dialogue line (Interlude)
 * - `JP/9400110110:L13` — `[seLoop ad11]` (Event loop + `[seStop ad11]`)
 */
export const seLoopCommand = registerCommand({
  name: 'seLoop',
  description: 'Plays a continuously looping sound effect on the Web Audio SE bus until stopped.',
  async execute(ctx, args, raw, line) {
    const parsed = parseSeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'seLoop',
        raw,
        `Invalid or missing [seLoop] identifier "${args[0] ?? ''}"`,
      )
      return
    }

    // Deduplicate if the same looping SE is re-triggered without an intervening [seStop]
    // (e.g. JP/0100080111:L781,L803,L823).
    if (ctx.audio.getTelemetry().activeSeIds.includes(parsed.seId)) {
      ctx.audio.stopSe(parsed.seId, 0)
    }

    const url = ctx.loader.getSeUrl(ctx.region, parsed.seId)
    const handle = await ctx.audio.playSe(parsed.seId, url, {
      fadeSec: parsed.fadeSec,
      volume: parsed.volume,
      loop: true,
      instant: ctx.instant,
    })

    ctx.registerWait('se', handle, parsed.seId)
  },
})
