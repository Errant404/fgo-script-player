import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[soundStopAll]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,755 / 8,897 JP scripts (98.4%), 16,630 total occurrences.
 * - **Syntax**: Strictly 0 arguments (`[soundStopAll]`), 100% standalone on its own line
 *   (0 parameterized forms, 0 inline dialogue occurrences).
 * - **Distinct related commands** (implemented separately): `[soundStopAllEnd]` (1,094 hits)
 *   and `[soundStopAllFade <sec>]` (177 hits).
 * - **Script positions**:
 *   - Script opening (header reset before initial `[bgm]`): ~8,713 hits.
 *   - Mid-script (abrupt silence for dramatic cut or scene transition): ~415 hits.
 *   - Script ending (cleanup right before `[end]`): ~8,773 hits.
 *
 * ## Semantics
 * Immediately silences and stops all currently playing audio channels:
 * 1. Active BGM (`GainNode` ramped/snapped to `0`, `<audio>` paused & reset to `0`).
 * 2. All active SE instances (one-shot & looping).
 * 3. Active voice playback.
 *
 * Silently prefetched lookahead BGM buffers are preserved so opening
 * `[soundStopAll]` does not discard pre-buffered streaming BGM.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L3` & `L70` (Part 1 Fuyuki Prologue — opening reset & closing cleanup after `BGM_EVENT_2`)
 * - `JP/0200010920:L4` & `L135` (Part 1.5 Shinjuku — opening reset & closing cleanup after `BGM_EVENT_3`)
 * - `JP/0300000611:L5` & `L216` (Part 2 Lostbelt Prologue — opening reset & closing cleanup after `BGM_EVENT_3`)
 * - `JP/0400031310:L7` & `L220` (Ordeal Call — opening reset & closing cleanup after `BGM_EVENT_156`)
 * - `JP/9400040220:L3` & `L134` (Event — opening reset & closing cleanup after `BGM_EVENT_2`)
 */
export const soundStopAllCommand = registerCommand({
  name: 'soundStopAll',
  description: 'Immediately stops all active BGM, SE, and voice channels.',
  execute(ctx) {
    ctx.audio.stopAll()
  },
})
