import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[fadein <color> [durationSec] [extra]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,791 / 8,897 JP scripts (98.8%), 28,209 total occurrences
 *   (28,202 standalone + 7 inline inside dialogue lines).
 * - **Arities**:
 *   - 2-arg `[fadein <color> <durationSec>]` (28,197 hits) — standard form.
 *   - 3-arg `[fadein <color> <durationSec> <extra>]` (9 hits):
 *     - `<extra>` = `1` (3 hits) or `1.0` (5 hits) — extra numeric argument, safely accepted.
 *     - `<extra>` = `withFrameFadein` (1 hit, `JP/9405240111:L264`) — sets `withFrameFade: true`.
 *   - 1-arg `[fadein <color>]` (3 hits):
 *     - Valid color with omitted duration (`[fadein black]`, 2 hits: `JP/0100011050:L19`,
 *       `JP/9400450220:L19`) -> `durationSec = 0` (immediate reveal; no synthetic non-zero default).
 *     - Unrecognized color token (`[fadein D]`, 1 hit: `JP/9120010220:L31`, script typo)
 *       -> graceful no-op with gap recorded.
 * - **Color Formats**:
 *   - `black` (22,539 hits) -> `0x000000`, `fromAlpha = 1.0`.
 *   - `white` (5,521 hits) -> `0xffffff`, `fromAlpha = 1.0`.
 *   - 6-digit hex `RRGGBB` (145 hits, e.g. `800000`, `FAFAD2`, `C6001C`, `ff0000`) -> `fromAlpha = 1.0`.
 *   - 8-digit hex `RRGGBBAA` (3 hits: `FF000080` in `JP/0500010220:L380`, `L410` -> `fromAlpha = 0x80/255`;
 *     `FF000000` in `JP/9415801021:L543` -> `fromAlpha = 0.0`).
 * - **Duration Range**: `0.0s` (90 hits, e.g. `JP/0100000011:L577`) up to `6.0s`
 *   (`JP/0400070620:L1007`), with no artificial upper cap.
 *
 * ## Semantics
 * Reveals the stage by tweening the top-most PixiJS v8 fade overlay (`fadeLayer`)
 * from `fromAlpha` (color alpha, `1.0` for opaque colors) down to `0` (transparent)
 * over `durationSec` seconds on the PixiJS ticker.
 *
 * Execution is non-blocking: the returned `WaitHandle` is registered on the `"fade"`
 * wait channel so a subsequent `[wait fade]` awaits completion and seek/skip settles
 * it immediately. During seek/fast-forward (`ctx.instant === true`) or when
 * `durationSec <= 0`, the overlay snaps directly to `alpha = 0`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L12` — `[fadein black 1]` (Part 1 Fuyuki Prologue opening reveal)
 * - `JP/0100011050:L19` — `[fadein black]` (Part 1 Orleans 1-arg immediate reveal)
 * - `JP/0200030941:L57` — `[fadein white 2.0]` (Part 1.5 Shimousa slow white reveal)
 * - `JP/0300031320:L144` — `[fadein 800000 1.0]` (Part 2 LB3 6-digit dark crimson hex)
 * - `JP/0400041650:L521` — `[fadein black 0.5 1.0]` (Ordeal Call 3-arg form)
 * - `JP/0400070810:L873` — inline `[fadein black 0.5]` inside dialogue text
 * - `JP/0500010220:L380` — `[fadein FF000080 0.2]` (8-digit RGBA semi-transparent red)
 * - `JP/9405240111:L264` — `[fadein white 1.0 withFrameFadein]` (Event 3-arg frame fade flag)
 */
export const fadeinCommand = registerCommand({
  name: 'fadein',
  description: 'Fades the PixiJS v8 stage overlay from a color down to transparent.',
  inspectGap(args) {
    if (args[2] === 'withFrameFadein') {
      return {
        level: 'unimplemented',
        reason: 'Unimplemented: withFrameFadein is not supported on web FadeLayer',
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsedColor = parseFadeColor(args[0])
    if (!parsedColor.valid) {
      ctx.recordGap(
        line,
        'fadein',
        raw,
        `Unrecognized fadein color token "${args[0] ?? ''}"`,
      )
      return
    }

    let durationSec = 0
    if (args.length >= 2) {
      const parsedDuration = Number.parseFloat(args[1])
      if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
        durationSec = parsedDuration
      }
    }

    const withFrameFade = args[2] === 'withFrameFadein'

    if (!ctx.stage) return

    const handle = ctx.stage.startFade({
      color: parsedColor.rgb,
      fromAlpha: parsedColor.alpha,
      toAlpha: 0,
      durationSec,
      instant: ctx.instant,
      withFrameFade,
    })

    ctx.registerWait('fade', handle)
  },
})
