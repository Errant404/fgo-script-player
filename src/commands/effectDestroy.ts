import { registerCommand } from '../core/registry.ts'
import { parseEffectStopArgs } from './effectStop.ts'

export interface ParsedCharaEffectDestroyArgs {
  slot: string
  name?: string
}

const NUMERIC_TOKEN_RE = /^-?\d+(?:\.\d+)?$/

/**
 * Parses arguments for `[charaEffectDestroy <slot> [effectName]]` and
 * `[charaBackEffectDestroy <slot> [effectName]]`:
 * - 1-arg `<slot>`: destroys all active effects on `<slot>` in that plane.
 * - 2-arg `<slot> <effectName>`: destroys `<effectName>` on `<slot>`.
 * - 3/4-arg copy-pasted offset/flip trails (e.g. `[charaEffectDestroy S bit_talk_impactlanding 0,-150]`):
 *   resolves cleanly to `(slot = args[0], name = args[1])`.
 * - Handles the corpus typo `[charaEffectDestroy X 0 bit_talk_magical_pon]` (`JP/0400021020:L1072`)
 *   where a stray numeric token precedes the effect name.
 */
export function parseCharaEffectDestroyArgs(
  args: string[],
): ParsedCharaEffectDestroyArgs | null {
  const slot = args[0]?.trim()
  if (!slot) {
    return null
  }
  const second = args[1]?.trim()
  if (!second) {
    return { slot }
  }
  if (NUMERIC_TOKEN_RE.test(second) && args[2]?.trim()) {
    return { slot, name: args[2].trim() }
  }
  return { slot, name: second }
}

/**
 * Command: `[effectDestroy [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,470 / 8,897 JP scripts (16.5%), 2,740 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase) across 5 eras
 *   (`03*` x301, `04*` x324, `05*` x43, `91*` x112, `94*` x1,960).
 * - **Arities**:
 *   - 0-arg `[effectDestroy]` (219 hits, e.g. `JP/0300060211:L72`): destroys all active effects.
 *   - 1-arg `[effectDestroy <name>]` (2,502 hits, e.g. `JP/0300020310:L1389`): destroys `<name>`.
 *   - 2-arg (11 hits) / 3-arg (8 hits): trailing copy-pasted position/flip tokens ignored.
 *
 * ## Semantics
 * Immediately removes and destroys matching active stage effects via
 * `ctx.stage?.destroyEffect?.(name)` and settles any pending `'effect'` wait handle.
 */
export const effectDestroyCommand = registerCommand({
  name: 'effectDestroy',
  description:
    'Immediately destroys a named active stage effect (or all active effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.destroyEffect?.(name)
  },
})

/**
 * Command: `[charaEffectDestroy <slot> [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,470 / 8,897 JP scripts (16.5%), 4,976 total occurrences
 *   (4,973 standalone + 3 inline, 100% exact camelCase) across 5 eras
 *   (`03*` x180, `04*` x676, `05*` x156, `91*` x99, `94*` x3,865).
 * - **Arities**:
 *   - 1-arg `[charaEffectDestroy <slot>]` (338 hits, e.g. `JP/0300040340:L185`).
 *   - 2-arg `[charaEffectDestroy <slot> <name>]` (4,615 hits, e.g. `JP/0300040630:L864`).
 *   - 3-arg (18 hits) / 4-arg (5 hits): trailing offset/flip tokens (plus `JP/0400021020:L1072`).
 *
 * ## Semantics
 * Immediately destroys matching normal-plane character-slot effects on `<slot>`
 * while preserving other slots, unslotted stage effects, foreground effects, and
 * background-plane character effects.
 */
export const charaEffectDestroyCommand = registerCommand({
  name: 'charaEffectDestroy',
  description:
    'Immediately destroys a named visual effect (or all normal-plane effects) attached to a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaEffectDestroyArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaEffectDestroy',
        raw,
        `Missing [charaEffectDestroy] slot argument: ${raw}`,
      )
      return
    }
    ctx.stage?.destroyEffect?.(parsed.name, false, parsed.slot, false)
  },
})

/**
 * Command: `[fowardEffectDestroy [effectName]]`
 * (Exact FGO command spelling without the first `r`.)
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 686 / 8,897 JP scripts (7.7%), 1,034 total occurrences
 *   (1,032 standalone + 2 inline, 100% exact camelCase) across 5 eras
 *   (`03*` x64, `04*` x129, `05*` x23, `91*` x41, `94*` x777).
 * - **Arities**:
 *   - 0-arg `[fowardEffectDestroy]` (89 hits, e.g. `JP/0400042240:L351`).
 *   - 1-arg `[fowardEffectDestroy <name>]` (937 hits, e.g. `JP/0300051640:L48`).
 *   - 2-arg (6 hits) / 3-arg (2 hits): trailing copy-pasted position/flip tokens ignored.
 *
 * ## Semantics
 * Immediately destroys matching foreground-plane effects on `EffectOverlay.foregroundContainer`
 * without affecting normal-plane or background-plane effects.
 */
export const fowardEffectDestroyCommand = registerCommand({
  name: 'fowardEffectDestroy',
  description:
    'Immediately destroys a named active foreground effect (or all foreground effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.destroyEffect?.(name, true)
  },
})

/**
 * Command: `[backEffectDestroy [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 80 / 8,897 JP scripts (0.9%), 116 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase) across 5 eras
 *   (`03*` x12, `04*` x18, `05*` x5, `91*` x3, `94*` x78).
 * - **Arities**:
 *   - 0-arg `[backEffectDestroy]` (4 hits, e.g. `JP/0400042110:L773`).
 *   - 1-arg `[backEffectDestroy <name>]` (112 hits, e.g. `JP/0300060720:L1753`).
 *
 * ## Semantics
 * Immediately destroys matching background-plane effects on `EffectOverlay.backgroundContainer`
 * without affecting normal-plane or foreground-plane effects.
 */
export const backEffectDestroyCommand = registerCommand({
  name: 'backEffectDestroy',
  description:
    'Immediately destroys a named active background-plane effect (or all background effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.destroyEffect?.(name, false, undefined, true)
  },
})

/**
 * Command: `[charaBackEffectDestroy <slot> [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 83 / 8,897 JP scripts (0.9%), 126 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase) across 3 eras
 *   (`04*` x10, `91*` x3, `94*` x113).
 * - **Arities**:
 *   - 1-arg `[charaBackEffectDestroy <slot>]` (18 hits, e.g. `JP/9404020610:L603`).
 *   - 2-arg `[charaBackEffectDestroy <slot> <name>]` (108 hits, e.g. `JP/0400030820:L848`).
 *
 * ## Semantics
 * Immediately destroys matching background-plane character-slot effects on `<slot>`
 * while preserving normal-plane character effects on `<slot>`, other slots, and
 * foreground-plane effects.
 */
export const charaBackEffectDestroyCommand = registerCommand({
  name: 'charaBackEffectDestroy',
  description:
    'Immediately destroys a named background-plane effect (or all background effects) attached to a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaEffectDestroyArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaBackEffectDestroy',
        raw,
        `Missing [charaBackEffectDestroy] slot argument: ${raw}`,
      )
      return
    }
    ctx.stage?.destroyEffect?.(parsed.name, false, parsed.slot, true)
  },
})
