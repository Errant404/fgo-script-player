import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[k]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,881 / 8,897 JP scripts (99.8%), 566,669 total occurrences.
 * - **Syntax**: Strictly 0 arguments (`[k]`).
 *   - 566,668 standalone `[k]` lines.
 *   - 1 inline mid-line `[k]` occurrence (`JP/9408880220:L455`:
 *     `アンは前向きだなぁ。[k][charaFace P 4]……ところでボクの首、本ッ当にちゃんとついてる？`,
 *     followed by standalone `[k]` on `L456`).
 *   - 0 parameterized forms.
 * - **Dialogue block composition before `[k]`**:
 *   - Optional speaker line `＠...`: empty `＠` (narration), `＠<name>`,
 *     `＠<slot>：<name>` (27,489 hits, e.g. `＠A：？？？`), or inline color tags
 *     (`＠[51d4ff]アナウンス[-]`).
 *   - Dialogue text lines with inline formatting tags: `[r]` line breaks
 *     (375,835 blocks; 0 to 9 `[r]` tags per block, e.g. 8-line monologue at
 *     `JP/0300081180:L166-L167`), `[#kanji:ruby]` (68,509 blocks), `[line N]`
 *     (44,143 blocks), `[%1]` player name (8,049 blocks), `[&male:female]`
 *     gendered text (4,000 blocks), `[f ...]` font size (3,074 blocks),
 *     `[s ...]` / `[speed ...]` typewriter speed (367+ blocks), and `[RRGGBB]...[-]`
 *     hex colors.
 * - **Edge cases**:
 *   - Empty dialogue pause (`＠` + blank line + `[k]`, e.g. `JP/9130080210:L614-L616`):
 *     still commits and pauses for click.
 *   - Consecutive `[k]` lines (`JP/9415802130:L2473-L2474`, `L3859-L3860`):
 *     each `[k]` yields a distinct pause step.
 *   - Inline mid-line `[k]` (`JP/9408880220:L455`): commits the preceding
 *     text segment, pauses, and preserves the active speaker for the trailing
 *     segment on the same line.
 *
 * ## Semantics
 * 1. Commits the pending speaker and accumulated dialogue buffer into
 *    `state.dialogue` (`visible = true`, increments `commitId`, appends to
 *    `state.history`).
 * 2. Requests a step pause (`pauseReason = 'k'`) until the user advances
 *    via click or Next.
 * 3. During `?step=N` seek or rollback, `instantReveal` is set to `true` so
 *    the typewriter snaps directly to the full text.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L17` (Part 1 Fuyuki Prologue — colored speaker, `[line 3]`, `[r]`, ruby on L20-L21)
 * - `JP/0200010110:L33` (Part 1.5 Shinjuku — `＠A：？？？` slot-prefixed speaker + `[r]` between choices)
 * - `JP/0300000110:L32` (Part 2 Lostbelt Prologue — narration `＠`, `[%1]` player name, `[r]`)
 * - `JP/0300081180:L167` (Part 2 Lostbelt 6 — 8-line `[speed 32]` overflow monologue capped at 40% stage height)
 * - `JP/0400000110:L85` (Ordeal Call Prologue — standard named speaker `＠ネモ` + `[r]`)
 * - `JP/9408880220:L455` (Event — inline mid-line `[k]` followed by `[charaFace P 4]` and trailing text)
 * - `JP/9130080210:L616` (Interlude — empty narration `＠` followed by `[k]`)
 */
export const kCommand = registerCommand({
  name: 'k',
  description: 'Commits the pending dialogue buffer and pauses for user input.',
  execute(ctx, _args, _raw, line) {
    ctx.commitDialogue(line)
    ctx.requestPause('k')
  },
})
