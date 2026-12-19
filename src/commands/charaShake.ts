import { registerCommand } from '../core/registry.ts'
import { MIN_SHAKE_CYCLE_SEC } from '../renderer/CameraController.ts'

export type ParsedCharaShakeResult =
  | {
      ok: true
      slot: string
      cycleSec: number
      xAmp: number
      yAmp: number
      durationSec: number
    }
  | { ok: false; reason: string }

/**
 * Parses `[charaShake <slot> <cycleSec> <xAmp> <yAmp> <durationSec>]` arguments.
 *
 * - `cycleSec <= 0` (observed in `JP/9110070111:L30` `[charaShake B 0 3 3 0.3]`)
 *   falls back to a 0.05s oscillation interval to avoid division by zero.
 * - `durationSec === 0` indicates an indefinite shake until `[charaShakeStop <slot>]`,
 *   `[charaFadeout <slot>]`, or script reset.
 * - No upper duration or amplitude cap is applied.
 */
export function parseCharaShakeArgs(args: string[]): ParsedCharaShakeResult {
  if (args.length < 5) {
    return {
      ok: false,
      reason:
        'Missing required arguments (<slot> <cycleSec> <xAmp> <yAmp> <durationSec>)',
    }
  }

  const slot = args[0]?.trim()
  if (!slot) {
    return { ok: false, reason: 'Missing character slot argument' }
  }

  const cycleSec = Number(args[1].replace(',', '.'))
  const xAmp = Number(args[2].replace(',', '.'))
  const yAmp = Number(args[3].replace(',', '.'))
  const durationSec = Number(args[4].replace(',', '.'))

  if (
    !Number.isFinite(cycleSec) ||
    !Number.isFinite(xAmp) ||
    !Number.isFinite(yAmp) ||
    !Number.isFinite(durationSec)
  ) {
    return {
      ok: false,
      reason: `Invalid numeric arguments in [charaShake ${args.join(' ')}]`,
    }
  }

  return {
    ok: true,
    slot,
    cycleSec: cycleSec > 0 ? cycleSec : MIN_SHAKE_CYCLE_SEC,
    xAmp: Math.abs(xAmp),
    yAmp: Math.abs(yAmp),
    durationSec: Math.max(0, durationSec),
  }
}

/**
 * Command: `[charaShake <slot> <cycleSec> <xAmp> <yAmp> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 3,619 / 8,897 JP scripts (40.7%), 11,909 total occurrences
 *   (11,203 standalone lines + 706 inline occurrences inside dialogue lines).
 * - **Case**: Strictly exact case `charaShake` across all 11,909 hits.
 * - **Arity**: Strictly 5 arguments across all 11,909 hits.
 * - **Durations**:
 *   - Finite (`durationSec > 0`): 10,910 hits, up to `99.0s` (`JP/9400450310:L357`),
 *     with zero artificial duration caps.
 *   - Indefinite (`durationSec === 0`): 999 hits (oscillates continuously until
 *     `[charaShakeStop <slot>]`, `[charaFadeout <slot>]`, or script reset, e.g.
 *     `JP/0100061610:L257`, `JP/0100070420:L179`).
 * - **Cycle & Amplitude**: `cycleSec` from `0.01s` (`JP/0100070420:L179`) plus 2 rare
 *   `0` cycle hits (`JP/9110070111:L30`, `JP/9110070121:L29`); amplitudes up to `90px`
 *   (`JP/0300000810:L572` `[charaShake C 0.025 60 90 0]`), supporting X-only, Y-only,
 *   and 2D oscillation.
 *
 * ## Semantics
 * - Oscillates ONLY the targeted character slot's sprite in `CharacterLayer` while
 *   keeping background, other character slots, and UI completely stationary.
 * - Composes additively with `[charaMove]` and restores exact `(x, y)` rest position
 *   on completion, `[charaShakeStop]`, `[charaFadeout]`, or seek/rollback.
 * - Registers a `('charaShake', handle, slot)` wait handle for `[wait charaShake]`.
 * - Unknown/unregistered slot keys record a non-fatal gap without crashing.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000410:L21` (Part 1 Fuyuki — `[charaShake F 0.05 10 0 0.5]`, first appearance)
 * - `JP/0100000611:L137` (Part 1 Fuyuki — `[charaShake A 0.05 10 0 0.5]` horizontal shock)
 * - `JP/0200010311:L122` (Part 1.5 Shinjuku — `[charaShake B 0.05 4 4 0.7]` 2D tremble)
 * - `JP/0300000110:L358` (Part 2 Prologue — `[charaShake A 0.2 0 2 1.0]` vertical shiver)
 * - `JP/0400020121:L233` (Ordeal Call I — `[charaShake D 0.02 3 2 0.6]` rapid shake)
 * - `JP/9400120210:L285` (Event — `[charaShake G 0.1 5 5 3]` long 3s shake)
 * - `JP/0100061610:L257` (Part 1 Camelot — inline indefinite `[charaShake G 0.05 3 3 0]`)
 */
export const charaShakeCommand = registerCommand({
  name: 'charaShake',
  description:
    'Oscillates a single character slot sprite in X/Y without moving the background or other slots.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaShakeArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'charaShake', raw, parsed.reason)
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaShake',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    if (ctx.stage?.shakeCharacter) {
      const handle = ctx.stage.shakeCharacter({
        slot: parsed.slot,
        cycleSec: parsed.cycleSec,
        xAmp: parsed.xAmp,
        yAmp: parsed.yAmp,
        durationSec: parsed.durationSec,
        instant: ctx.instant,
      })
      ctx.registerWait('charaShake', handle, parsed.slot)
    }
  },
})
