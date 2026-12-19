import { registerCommand } from '../core/registry.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedTVoiceArgs {
  cueSheet: string
  cueName: string
  volume?: number
}

/**
 * Parses arguments for `[tVoice <cueSheet> <cueName> [volume]]`.
 * Returns `null` if `<cueSheet>` or `<cueName>` is missing, or if an explicit
 * `<volume>` token is negative or non-numeric.
 */
export function parseTVoiceArgs(args: string[]): ParsedTVoiceArgs | null {
  const cueSheet = args[0]?.trim()
  const cueName = args[1]?.trim()
  if (!cueSheet || !cueName) {
    return null
  }

  if (args.length >= 3) {
    const volume = parseNonNegativeFloat(args[2])
    if (volume === null) {
      return null
    }
    return { cueSheet, cueName, volume }
  }

  return { cueSheet, cueName }
}

/**
 * Command: `[tVoice <cueSheet> <cueName> [volume]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 56 / 8,897 JP scripts (0.6%), 302 total occurrences
 *   (301 standalone lines + 1 inline occurrence at `JP/0400032610:L620`).
 * - **Case**: Strictly camelCase `tVoice` across all 302 hits.
 * - **Eras**: Ordeal Call (`04*`: 4 scripts), Part 2 Finale (`05*`: 4),
 *   Events (`94*`: 48).
 * - **Arities**:
 *   - 2-arg `[tVoice <cueSheet> <cueName>]` (301 hits): e.g.
 *     `[tVoice ChrVoice_1100200 0_T010]`.
 *   - 3-arg `[tVoice <cueSheet> <cueName> <volume>]` (1 hit):
 *     `JP/0400052540:L2146` `[tVoice ChrVoice_7100100 0_T010 0.4]`.
 * - **Audio Bank & Atlas Academy CDN URL** (empirically verified HTTP 206):
 *   100% of cue sheets use `ChrVoice_<svtId>` and map directly to
 *   `https://static.atlasacademy.io/${region}/Audio/${cueSheet}/${cueName}.mp3`
 *   via `AssetLoader.getCueSeUrl`.
 * - **Companion commands**: `[wait tVoice]` (296 hits in JP corpus),
 *   `[voiceStop]`, `[soundStopAll]`, `[soundStopAllFade]`.
 *
 * ## Semantics
 * Plays a single-channel story talk voice clip via `AudioEngine.playVoice`
 * routed through `voiceBus -> voiceAnalyser -> masterGain`, replacing any
 * previously active voice line and registering the returned wait handle on
 * both `'tVoice'` (for `[wait tVoice]`) and `'voice'` (for `[wait voice]`).
 * During seek/rollback (`ctx.instant === true`), stops any active voice and
 * skips one-shot playback cleanly.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400032540:L915` (Ordeal Call II — first appearance `[tVoice ChrVoice_1100200 0_T010]`)
 * - `JP/0400032610:L620` (Ordeal Call II — inline `[line 6][tVoice ChrVoice_1100300 0_T010]負けんじゃないわよ。[wait tVoice]`)
 * - `JP/0400052540:L2146` (Ordeal Call — 3-arg volume `[tVoice ChrVoice_7100100 0_T010 0.4]`)
 * - `JP/0500010010:L324` (Part 2 Finale — `[tVoice ChrVoice_9800300 0_T010]`)
 * - `JP/0500010211:L1419` (Part 2 Finale — `[tVoice ChrVoice_500900 0_T010]`)
 * - `JP/9401190010:L583` (Event — `[tVoice ChrVoice_2300100 0_T010]`)
 */
export const tVoiceCommand = registerCommand({
  name: 'tVoice',
  description: 'Plays a story talk voice clip on the Web Audio voice bus.',
  async execute(ctx, args, raw, line) {
    const parsed = parseTVoiceArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'tVoice', raw, 'Invalid or missing tVoice arguments')
      return
    }

    const url = ctx.loader.getCueSeUrl?.(
      ctx.region,
      parsed.cueSheet,
      parsed.cueName,
    )
    if (!url) {
      ctx.recordGap(
        line,
        'tVoice',
        raw,
        'AssetLoader does not support getCueSeUrl',
      )
      return
    }

    const voiceKey = `${parsed.cueSheet}/${parsed.cueName}`
    const handle = await ctx.audio.playVoice(voiceKey, url, {
      ...(parsed.volume !== undefined ? { volume: parsed.volume } : {}),
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('tVoice', handle, parsed.cueName)
      ctx.registerWait('voice', handle, voiceKey)
      // Companion `[wait voice <svtId>_<cueName>]` (e.g. JP/0400052910:L338-L339)
      if (parsed.cueSheet.startsWith('ChrVoice_')) {
        const legacyVoiceId = `${parsed.cueSheet.slice('ChrVoice_'.length)}_${parsed.cueName}`
        ctx.registerWait('voice', handle, legacyVoiceId)
      }
    }
  },
})
