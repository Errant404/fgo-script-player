import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[fadeout]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,783 / 8,897 JP scripts (98.7%), 28,126 total occurrences
 *   (28,115 standalone lines + 11 inline dialogue occurrences).
 * - **Syntax**:
 *   - 2-arg standard (28,117 hits): `[fadeout <color> <durationSec>]`
 *   - 3-arg numeric target alpha (8 hits): `[fadeout <color> <durationSec> <targetAlpha>]`
 *     (all 8 corpus hits pass `1.0`, e.g. `JP/0400041650:L513`).
 *   - 3-arg frame-fade flag (1 hit): `[fadeout <color> <durationSec> withFrameFadeout]`
 *     (`JP/9405240111:L185`).
 *   - 1-arg defensive fallback (0 corpus hits): `[fadeout <color>]` -> `durationSec = 0`.
 * - **Color forms (70 distinct tokens)**:
 *   - Named: `black` (22,421 hits), `white` (5,569 hits).
 *   - 6-digit hex `RRGGBB` (67 distinct values, 133 hits; e.g. `FAFAD2`, `C6001C`,
 *     `FF4300`, `ff0000`, `dc143c`, `ffd700`) -> opaque target alpha `1.0`.
 *   - 8-digit hex `RRGGBBAA` (1 distinct value, 3 hits: `FF000080` -> `rgb = 0xFF0000`,
 *     `targetAlpha = 0x80 / 255 ≈ 0.502`).
 * - **Duration**:
 *   - Range: `0` (`JP/0100030520:L350`) to `7.0` (`JP/9408501940:L1124`); 0 non-numeric values.
 *   - `0` snaps immediately to the target color/alpha with no tween.
 *   - No artificial upper bound or non-zero default duration is imposed.
 *
 * ## Semantics
 * Starts a linear fade on the PixiJS v8 top-most `fadeLayer` overlay from
 * transparent (`alpha = 0`) to `targetAlpha` tinted with `color` over `durationSec`.
 * Execution is non-blocking and registers its `WaitHandle` on the `"fade"` wait
 * channel so a subsequent `[wait fade]` blocks until the tween completes (while
 * concurrent `[bgmStop]`, `[se]`, or dialogue can run in parallel). During seek /
 * fast-forward (`ctx.instant === true`), the overlay snaps immediately to `targetAlpha`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L40` (Part 1 Fuyuki Prologue — `[fadeout black 1]`)
 * - `JP/0100030520:L350` (Part 1 Okeanos — `[fadeout black 0]`, instant snap)
 * - `JP/0200011210:L55` (Part 1.5 Shinjuku — `[fadeout white 1.0]`)
 * - `JP/0300040610:L964` (Part 2 LB4 Yuga Kshetra — `[fadeout dc143c 1.2]`, 6-digit crimson hex)
 * - `JP/0300091810:L1270` (Part 2 LB6 Avalon le Fae — inline `[fadeout black 0.2]` in dialogue)
 * - `JP/0400041650:L513` (Ordeal Call — `[fadeout black 0.1 1.0]`, 3-arg target alpha)
 * - `JP/0500010220:L367` (Part 2 Finale — `[fadeout FF000080 0.2]`, 8-digit RGBA translucent crimson)
 * - `JP/9405240111:L185` (Event — `[fadeout white 1.0 withFrameFadeout]`, 3-arg frame fade flag)
 * - `JP/9408501940:L1124` (Event — `[fadeout black 7.0]`, longest duration in JP corpus)
 */
export const fadeoutCommand = registerCommand({
  name: 'fadeout',
  description: 'Fades the PixiJS v8 stage overlay out to a target color and alpha.',
  inspectGap(args) {
    if (args[2]?.trim() === 'withFrameFadeout') {
      return {
        level: 'unimplemented',
        reason: 'Unimplemented: withFrameFadeout is not supported on web FadeLayer',
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsedColor = parseFadeColor(args[0])
    if (!parsedColor.valid) {
      ctx.recordGap(line, 'fadeout', raw, `Invalid fadeout color: ${args[0] ?? '(missing)'}`)
      return
    }

    let durationSec = 0
    if (args[1] !== undefined) {
      const parsedDuration = Number.parseFloat(args[1])
      if (!Number.isFinite(parsedDuration)) {
        ctx.recordGap(line, 'fadeout', raw, `Invalid fadeout duration: ${args[1]}`)
        return
      }
      durationSec = Math.max(0, parsedDuration)
    }

    let toAlpha = parsedColor.alpha
    let withFrameFade = false
    if (args[2] !== undefined) {
      const arg3 = args[2].trim()
      if (arg3 === 'withFrameFadeout') {
        withFrameFade = true
      } else {
        const parsedAlpha = Number.parseFloat(arg3)
        if (Number.isFinite(parsedAlpha)) {
          toAlpha = Math.max(0, Math.min(1, parsedAlpha))
        } else {
          ctx.recordGap(line, 'fadeout', raw, `Unrecognized fadeout modifier: ${arg3}`)
        }
      }
    }

    if (!ctx.stage) return

    const handle = ctx.stage.startFade({
      color: parsedColor.rgb,
      fromAlpha: 0,
      toAlpha,
      durationSec,
      instant: ctx.instant,
      withFrameFade,
    })

    ctx.registerWait('fade', handle)
  },
})
