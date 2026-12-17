import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaFadeoutArgs {
  slot: string
  durationSec: number
}

/**
 * Parses `[charaFadeout <slot> <durationSec>]` arguments.
 *
 * Returns `null` when `<slot>` is missing or `<durationSec>` is non-numeric / negative.
 * A defensive 1-arg form (`[charaFadeout <slot>]`) defaults to `durationSec = 0`.
 */
export function parseCharaFadeoutArgs(args: string[]): ParsedCharaFadeoutArgs | null {
  if (args.length < 1) {
    return null
  }
  const slot = args[0]
  if (!slot) {
    return null
  }
  if (args.length === 1) {
    return { slot, durationSec: 0 }
  }
  const rawDuration = args[1]
  const durationSec = Number(rawDuration)
  if (!rawDuration || !Number.isFinite(durationSec) || durationSec < 0) {
    return null
  }
  return { slot, durationSec }
}

/**
 * Command: `[charaFadeout]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,612 / 8,897 JP scripts (96.8%), 283,134 total occurrences
 *   (282,862 standalone + 272 inline inside dialogue lines).
 * - **Syntax**: Strictly 2 arguments (`[charaFadeout <slot> <durationSec>]`)
 *   in 100% of corpus occurrences (0 single-arg, 0 three-arg forms).
 * - **`<slot>`**: Exact string key matching a slot registered by `[charaSet]`
 *   (29 distinct keys across the corpus: `A`–`Z`, `?`, `Ā`, `C195`).
 * - **`<durationSec>`**: Non-negative float in seconds (0 non-numeric values),
 *   ranging from `0` (`JP/0100000011:L119`, 7,259 hits) up to `4.0`
 *   (`JP/0200011811:L634`). Most common values: `0.1` (240,711), `0.4` (14,836),
 *   `0` (7,259), `0.5` (4,669), `0.2` (4,541), `1.0` (2,461). No duration cap.
 * - **Inline occurrences**: 272 hits embedded mid-dialogue (e.g.
 *   `JP/0100052231:L37`, `JP/0100080111:L139`).
 *
 * ## Semantics
 * - Marks `state.characters[slot]` as hidden (`visible: false`, `alpha: 0`)
 *   while preserving all other slot metadata (`charaGraphId`, `basePosition`,
 *   `baseName`, `face`, `depth`, `scale`) and leaving other slots untouched.
 * - Starts a PixiJS v8 alpha fade-out via `stage.fadeOutCharacter(...)` and
 *   registers the returned `WaitHandle` on the `'charaFade'` wait channel with
 *   target `slot` so `[wait charaFade]` / `[wait charaFade <slot>]` synchronize
 *   cleanly.
 * - During `?step=N` seek/rollback (`ctx.instant === true`) or when
 *   `durationSec <= 0`, snaps alpha immediately to `0` without animating.
 * - Calling `[charaFadeout]` on an already-hidden slot is a clean idempotent
 *   no-op; calling it on an unregistered slot records a non-fatal gap without
 *   creating a ghost slot.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L37` & `L119` (Part 1 Fuyuki — `[charaFadeout C 0.4]` and instant `[charaFadeout A 0]`)
 * - `JP/0100080111:L139` (Part 1 Solomon — inline `[charaFadeout D 0]` inside dialogue)
 * - `JP/0200010110:L70` & `JP/0200011811:L634` (Part 1.5 Shinjuku — `0.1s` and max `4.0s` fade-out)
 * - `JP/0300000110:L115` (Part 2 Lostbelt Prologue — `[charaFadeout B 0.1]`)
 * - `JP/0400000110:L101` (Ordeal Call Prologue — `[charaFadeout C 0.1]`)
 * - `JP/9400040110:L57` (Event — `[charaFadeout B 0.1]`)
 */
export const charaFadeoutCommand = registerCommand({
  name: 'charaFadeout',
  description: 'Fades out and hides a registered character slot over the given duration.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaFadeoutArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaFadeout',
        raw,
        'Expected 2 arguments: <slot> <non-negative durationSec>',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaFadeout',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    const fromAlpha = existing.visible ? (existing.alpha > 0 ? existing.alpha : 1) : existing.alpha
    const instant = ctx.instant || parsed.durationSec <= 0

    if (ctx.stage?.fadeOutCharacter) {
      const handle = ctx.stage.fadeOutCharacter({
        slot: parsed.slot,
        fromAlpha,
        durationSec: parsed.durationSec,
        instant,
      })
      if (!instant && fromAlpha > 0) {
        ctx.registerWait('charaFade', handle, parsed.slot)
      }
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...existing,
      visible: false,
      alpha: 0,
    })
  },
})
