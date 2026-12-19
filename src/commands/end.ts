import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[end [color]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,891 / 8,897 JP scripts (99.93%), 8,918 total occurrences
 *   (100% standalone lines, 0 inline dialogue hits, strictly lowercase `end`).
 *   6 scripts omit `[end]` and terminate at EOF (e.g. `JP/9111060130`, `JP/9400090321`).
 * - **Arity / parameter forms**:
 *   - 0-arg `[end]`: 8,906 hits (standard script termination).
 *   - 1-arg `[end white]`: 10 hits (e.g. `JP/0300053041:L776`, `JP/0500010720:L725`,
 *     `JP/9406370110:L2114`) — terminal white curtain.
 *   - 1-arg `[end black]`: 2 hits (`JP/0400030110:L396`, `JP/0500010910:L937`)
 *     — terminal black curtain.
 * - **Multi-`[end]` scripts**: 26 scripts contain 2–3 `[end]` commands (e.g. choice
 *   branches that terminate early before another `[label ...]` or `？2：...`, such as
 *   `JP/0100071240:L399/L471`, `JP/0300010910:L272/L311`, `JP/0400051740:L449/L632`,
 *   `JP/9110970110:L1311/L1316`). Execution MUST halt permanently at the reached `[end]`
 *   without falling through into trailing lines or alternate branches.
 *
 * ## Semantics
 * 1. Hides active dialogue (`dialogue.visible = false`) and clears any uncommitted buffer.
 * 2. Settles any lingering active waits and stops active audio (`audio.stopAll()`,
 *    preserving prefetched lookahead BGM buffers).
 * 3. When a valid curtain color argument (`white` / `black` / hex) is present, snaps
 *    the PixiJS v8 fade overlay to that color at full opacity (instant).
 * 4. Marks the script as terminated (`requestPause('end')`): subsequent `nextStep()`
 *    calls remain at `pauseReason = 'end'` without advancing `step` or `pc`, while
 *    `prevStep()`, `seekToStep(N)`, and replay cleanly reset the ended flag.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L71` (Part 1 Fuyuki Prologue — standard `[end]` after `[soundStopAll]`)
 * - `JP/0100071240:L399` & `L471` (Part 1 Babylonia — early branch `[end]` before `[label sel02]`)
 * - `JP/0200010110:L1123` (Part 1.5 Shinjuku — standard `[end]`)
 * - `JP/0300053041:L776` (Part 2 Lostbelt 5 — `[end white]`)
 * - `JP/0400030110:L396` (Ordeal Call — `[end black]`)
 * - `JP/9406370110:L2114` (Event — `[end white]`)
 */
export const endCommand = registerCommand({
  name: 'end',
  description: 'Terminates script playback and settles active dialogue, waits, and audio.',
  execute(ctx, args) {
    ctx.setDialogueVisible(false)
    ctx.clearPendingDialogue()
    ctx.settleAllWaits()

    const audioState = ctx.audio.getTelemetry()
    if (
      audioState.bgm !== null ||
      audioState.seCount > 0 ||
      audioState.voicePlaying
    ) {
      ctx.audio.stopAll()
    }

    if (args[0]) {
      const parsed = parseFadeColor(args[0])
      if (parsed.valid && ctx.stage) {
        ctx.stage.startFade({
          color: parsed.rgb,
          toAlpha: parsed.alpha,
          durationSec: 0,
          instant: true,
        })
      }
    }

    ctx.requestPause('end')
  },
})
