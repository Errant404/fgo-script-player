import { registerCommand } from '../core/registry.ts'

export interface ParsedFlagArgs {
  key: string
  value: string
}

/**
 * Parses `[flag <key> <value>]` arguments.
 *
 * Returns `null` when either `<key>` or `<value>` is missing.
 */
export function parseFlagArgs(args: string[]): ParsedFlagArgs | null {
  const key = args[0]?.trim()
  const value = args[1]?.trim()
  if (!key || !value) {
    return null
  }
  return { key, value }
}

/**
 * Normalizes FGO flag values for `[flag]` / `[branch]` comparison:
 * - `'true'` and `'1'` normalize to `'1'`
 * - `'false'`, `'0'`, and unset (`undefined`) normalize to `'0'`
 * - Other integer/string values (`'2'`, `'3'`, `'4'`, `'5'`, etc.) compare verbatim
 */
export function normalizeFlagValue(raw: string | undefined): string {
  if (raw === undefined) return '0'
  const trimmed = raw.trim()
  const lower = trimmed.toLowerCase()
  if (lower === 'true' || lower === '1') return '1'
  if (lower === 'false' || lower === '0' || lower === '') return '0'
  return trimmed
}

/**
 * Command: `[flag <key> <value>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 245 / 8,897 JP scripts (2.8%), 1,387 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `flag`, 100% 2-arg) across all 7 eras
 *   (`01*` x10, `02*` x19, `03*` x82, `04*` x58, `05*` x3, `91*` x95, `94*` x1,120).
 * - **Values** (140 distinct flag keys):
 *   - Boolean: `true` (908), `false` (198)
 *   - Numeric: `1` (122), `2` (61), `0` (59), `3` (37), `4` (1), `5` (1)
 * - **Cross-format equivalence**: Scripts frequently assign boolean values via `[flag SEL01 true]`
 *   and test numeric values via `[branch sel01 SEL01 1]` (e.g. `JP/0100071240:L366,L374`),
 *   so `true`/`1` and `false`/`0` compare equivalent.
 *
 * ## Semantics
 * Stores `<key> = <value>` in the current `ScriptRuntime` flag table. Flags are reset
 * cleanly when replaying/seeking (`prevStep()` / `seekToStep()`), guaranteeing deterministic
 * control flow across rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100071240:L362-L370` (`[flag SEL01 false]`, `[flag SEL01 true]` — Part 1 Babylonia, first appearance)
 * - `JP/0100072051:L75-L84` (`[flag MALE false]`, `[flag MALE true]` — Part 1 Babylonia)
 * - `JP/0200030210:L455` (`[flag IsMale true]` — Part 1.5 Shimousa)
 * - `JP/0300061410:L67` (`[flag IsLoop false]` — Part 2 LB6)
 * - `JP/0400031420:L110` (`[flag SEL01 true]` — Ordeal Call II)
 */
export const flagCommand = registerCommand({
  name: 'flag',
  description: 'Sets a script runtime control-flow flag (<key> = <value>) for subsequent [branch] checks.',
  execute(ctx, args, raw, line) {
    const parsed = parseFlagArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'flag', raw, `Invalid [flag] arguments: ${raw}`)
      return
    }
    ctx.setFlag?.(parsed.key, parsed.value)
  },
})
