import { registerCommand } from '../core/registry.ts'

export type ParsedSkipResult =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: string }

/**
 * Parses `[skip <flag>]` argument.
 *
 * Accepts `true` / `false`, plus the two JP corpus variants:
 * - `ture` (typo for `true`, 3 hits)
 * - `allFalse` (unconditional skip disable, 1 hit)
 */
export function parseSkipArg(args: string[]): ParsedSkipResult {
  const raw = args[0]?.trim()
  if (!raw) {
    return { ok: false, reason: 'Missing required flag argument (true|false)' }
  }

  const lower = raw.toLowerCase()
  if (lower === 'true' || lower === 'ture') {
    return { ok: true, enabled: true }
  }
  if (lower === 'false' || lower === 'allfalse') {
    return { ok: true, enabled: false }
  }

  return { ok: false, reason: `Unexpected [skip] flag "${raw}"` }
}

/**
 * Command: `[skip <true|false>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 485 / 8,897 JP scripts (5.5%), 1,155 total occurrences (100% standalone,
 *   0 inline occurrences; 100% exact lowercase `skip`; 100% 1-argument form).
 * - **Parameter values**:
 *   - `false`: 780 hits (disables skip button during critical story beats or before `[input]`,
 *     e.g. `JP/0100000011:L1380`, `JP/0100082211:L7`).
 *   - `true`: 371 hits (re-enables skip button, e.g. `JP/0100082211:L22`, `JP/0200030010:L1142`).
 *   - `ture`: 3 hits (typo for `true` in `JP/9407360710:L388`, `JP/9407360810:L659`,
 *     `JP/9408180210:L1057`; normalized to `true`).
 *   - `allFalse`: 1 hit (`JP/9415882110:L9`; normalized to `false`).
 *
 * ## Semantics
 * - Updates `RuntimeState.skipEnabled` (defaults to `true` at script start and resets to
 *   `true` on script reload/seek).
 * - Commonly paired with `[input selectBranch]` / `[label selectBranch]` to prevent skipping
 *   mandatory story sequences; never blocks player seek or rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1380,L1385` (Part 1 Fuyuki — `[skip false]`, first appearance in FGO)
 * - `JP/0100082211:L7,L22` (Part 1 Solomon — `[skip false]` -> `[skip true]` toggle)
 * - `JP/0200030410:L238,L242` (Part 1.5 Shimousa — `[skip false]` -> `[skip true]`)
 * - `JP/0300010210:L1668` (Part 2 LB1 — `[skip false]` after `[input selectBranch]`)
 * - `JP/0400000110:L2036` (Ordeal Call Prologue — `[skip false]` after `[input selectBranch]`)
 * - `JP/0500000010:L4` (Part 2 Finale — opening `[skip false]`)
 * - `JP/9407360710:L388` (Event — `[skip ture]` typo normalized to `true`)
 * - `JP/9415882110:L9` (Event — `[skip allFalse]` normalized to `false`)
 */
export const skipCommand = registerCommand({
  name: 'skip',
  description: 'Enables or disables script skip availability (`state.skipEnabled`).',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: UI Skip button and [skip] gating are not implemented',
  execute(ctx, args, raw, line) {
    const parsed = parseSkipArg(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'skip', raw, parsed.reason)
      return
    }
    ctx.setSkipEnabled(parsed.enabled)
  },
})
