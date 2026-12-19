import { registerCommand } from '../core/registry.ts'

/**
 * Parses the voice cue ID for `[voice <voiceId>]`.
 */
export function parseVoiceArgs(args: string[]): string | null {
  const voiceId = args[0]?.trim()
  return voiceId && voiceId.length > 0 ? voiceId : null
}

/**
 * Command: `[voice <voiceId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 117 / 8,897 JP scripts (1.3%), 242 total occurrences
 *   (192 standalone lines + 50 inline dialogue occurrences, e.g. `JP/9401610110:L758`).
 * - **Case**: Strictly lowercase `voice` across all 242 hits.
 * - **Arity**: Strictly 1 argument (`[voice <voiceId>]`) across all 242 hits.
 * - **Atlas Academy Audio Bank Routing** (empirically verified against `static.atlasacademy.io`):
 *   - `NP_<svtId>_<idx>` (14 hits, e.g. `NP_700900_1`): `Audio/NoblePhantasm_<svtId>/<voiceId>.mp3`
 *   - `<svtId>_<form>_B<...>` (battle cues, e.g. `701100_0_B100`): `Audio/Servants_<svtId>/<form>_<cue>.mp3`
 *   - `<svtId>_<form>_M|X|S<...>` (MyRoom/story/event/summon cues, e.g. `9010011_0_M610`,
 *     `700900_0_S010`, `304300_0_X030`): `Audio/ChrVoice_<svtId>/<form>_<cue>.mp3`
 * - **Companion commands**: `[wait voice]` / `[wait voice <voiceId>]` (100 hits),
 *   `[soundStopAll]`, `[soundStopAllFade]`.
 *
 * ## Semantics
 * Plays a single-channel character voice clip via `AudioEngine.playVoice` routed
 * through `voiceBus -> voiceAnalyser -> masterGain`, replacing any previously active
 * voice line and registering `('voice', handle, voiceId)` for `[wait voice]`.
 * During seek/rollback (`ctx.instant === true`), stops any active voice and skips
 * one-shot playback cleanly.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100021140:L18` (Part 1 Septem — first appearance `[voice 701100_0_B100]`)
 * - `JP/0100030450:L65` (Part 1 Okeanos — `ChrVoice` summon cue `[voice 700900_0_S010]`)
 * - `JP/0200010210:L52` (Part 1.5 Shinjuku — `[voice 1100500_0_B040]`)
 * - `JP/0300012130:L81` (Part 2 LB1 — `NoblePhantasm` cue `[voice NP_700900_1]`)
 * - `JP/0400074710:L380` (Ordeal Call — `[voice 302800_0_B030]`)
 * - `JP/9401532110:L24` (Event — `ChrVoice` MyRoom cue `[voice 402600_0_M830]`)
 */
export const voiceCommand = registerCommand({
  name: 'voice',
  description: 'Plays a character voice line on the Web Audio voice bus.',
  async execute(ctx, args, raw, line) {
    const voiceId = parseVoiceArgs(args)
    if (!voiceId) {
      ctx.recordGap(line, 'voice', raw, 'Missing voice ID argument')
      return
    }

    const url = ctx.loader.getVoiceUrl?.(ctx.region, voiceId)
    if (!url) {
      ctx.recordGap(line, 'voice', raw, 'AssetLoader does not support getVoiceUrl')
      return
    }
    const fallbackUrl = ctx.loader.getVoiceFallbackUrl?.(ctx.region, voiceId) ?? null

    const handle = await ctx.audio.playVoice(voiceId, url, {
      instant: ctx.instant,
      fallbackUrl,
    })
    if (handle) {
      ctx.registerWait('voice', handle, voiceId)
    }
  },
})
