import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

export interface ParsedMaskoutArgs {
  color: number
  toAlpha: number
  durationSec: number
  valid: boolean
}

export function parseMaskoutArgs(args: string[]): ParsedMaskoutArgs {
  const parsedColor = parseFadeColor(args[0])
  if (!parsedColor.valid) {
    return { color: 0x000000, toAlpha: 1, durationSec: 0, valid: false }
  }

  const rawDur = args[1] !== undefined ? Number.parseFloat(args[1]) : 0
  if (args[1] !== undefined && !Number.isFinite(rawDur)) {
    return { color: parsedColor.rgb, toAlpha: parsedColor.alpha, durationSec: 0, valid: false }
  }

  return {
    color: parsedColor.rgb,
    toAlpha: parsedColor.alpha,
    durationSec: Math.max(0, rawDur),
    valid: true,
  }
}

/**
 * Command: `[maskout <color> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 240 / 8,897 JP scripts, 393 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `maskout`).
 * - **Chapter / Era Distribution**:
 *   - `01*` Part 1: 30 hits (first appearance `JP/0100062110:L115` `[maskout black 2.0]`, Camelot)
 *   - `02*` Part 1.5: 16 hits (e.g. `JP/0200010210`)
 *   - `03*` Part 2: 7 hits
 *   - `04*` Ordeal Call: 14 hits
 *   - `05*` Part 2 Finale: 8 hits
 *   - `91*` Interludes: 6 hits
 *   - `94*` Events: 312 hits
 * - **Syntax**: 100% 2-arg `[maskout <color> <durationSec>]` (393 / 393 hits).
 * - **Colors**: `black` (285 hits, `0x000000`), `white` (108 hits, `0xffffff`);
 *   6-digit/8-digit hex also accepted via shared `parseFadeColor`.
 * - **Duration**: `0`..`4.0s` (no artificial upper cap; `0` snaps immediately).
 * - **Companion**: 378 / 393 hits are immediately followed by `[wait mask]`.
 *
 * ## Semantics
 * Fades the full-stage PixiJS v8 mask overlay from transparent (`0`) up to opaque
 * (`toAlpha`, default `1`) tinted with `color` over `durationSec` seconds on the
 * independent mask layer (never clobbering `[fadein]`/`[fadeout]`).
 * Registers the returned `WaitHandle` on the `'mask'` wait channel so `[wait mask]`
 * blocks until completion during live playback and snaps cleanly to `toAlpha`
 * when `ctx.instant` is true during `?step=N` seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100062110:L115` (`[maskout black 2.0]` + `[wait mask]` — Part 1 Camelot, first appearance)
 * - `JP/0100062711:L470` (`[maskout white 2.0]` + `[wait mask]` — Part 1 Camelot, white maskout)
 * - `JP/0200040240:L66` (`[maskout white 1.0]` + `[wait mask]` — Part 1.5 Salem)
 * - `JP/0300011720:L80` (`[maskout black 1.0]` + `[wait mask]` — Part 2 Lostbelt 1)
 * - `JP/0400021730:L405` (`[maskout black 1.0]` + `[wait mask]` — Ordeal Call II)
 * - `JP/9400311510:L186` (`[maskout black 2.0]` + `[wait mask]` — Event)
 */
export const maskoutCommand = registerCommand({
  name: 'maskout',
  description: 'Covers the stage by fading the full-stage mask overlay to opaque.',
  execute(ctx, args, raw, line) {
    const parsed = parseMaskoutArgs(args)
    if (!parsed.valid) {
      ctx.recordGap(line, 'maskout', raw, `Invalid maskout arguments: ${raw}`)
      return
    }

    if (ctx.stage?.startMask) {
      const handle = ctx.stage.startMask({
        color: parsed.color,
        fromAlpha: 0,
        toAlpha: parsed.toAlpha,
        durationSec: parsed.durationSec,
        instant: ctx.instant,
      })
      ctx.registerWait('mask', handle)
    }
  },
})
