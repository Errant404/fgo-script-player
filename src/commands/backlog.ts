import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[backlogStart]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 40 / 8,897 JP scripts (0.4%), 160 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase) across 3 eras:
 *   `04*` (7 scripts), `05*` (3 scripts), `94*` (30 scripts).
 * - **Arguments**: Strictly 0 arguments (`[backlogStart]`) across all 160 hits.
 * - **Pairing**: 160 `[backlogStart]` matched 1-to-1 with 160 `[backlogEnd]`
 *   (0 unclosed, 0 nested; 1 to 23 `[k]` dialogue blocks per pair).
 *
 * ## Semantics
 * Enters backlog-only recording mode for silent history injection (typically
 * right after a full-screen visual-novel text effect, movie `[criMovie]`/`[wt]`,
 * or `[wait touch]` where the player already saw the text visually on screen).
 * While active, `＠speaker` + dialogue text + `[k]` blocks append directly into
 * `state.history` (visible in `HistoryDrawer`) without displaying the dialogue
 * box or pausing execution at `[k]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400040110:L1965-L1971` (Ordeal Call III — after `[wait touch]` + `bit_talk_visualnovel_text02`)
 * - `JP/0400041630:L504-L530` (Ordeal Call III — 5-block XX Alter narration after `[wt 43.0]`)
 * - `JP/0400042510:L76-L82` (Ordeal Call III — single-block narration after `[wait touch]`)
 * - `JP/0500010010` / `JP/0400050811:L1791-L1795` (Mash monologue injected into backlog)
 * - `JP/9408880110:L104-L110` (Event — after `[label _branchEnd]`)
 * - `JP/9410120110:L82-L90` (Event — after `[wt 3.5]`)
 */
export const backlogStartCommand = registerCommand({
  name: 'backlogStart',
  description:
    'Enters backlog-only recording mode so subsequent dialogue blocks append to history without displaying or pausing.',
  execute(ctx) {
    ctx.setBacklogOnly?.(true)
  },
})

/**
 * Command: `[backlogEnd]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 40 / 8,897 JP scripts (0.4%), 160 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 0-arg).
 *
 * ## Semantics
 * Exits backlog-only recording mode and resumes normal visible dialogue box
 * rendering and `[k]` step pauses.
 */
export const backlogEndCommand = registerCommand({
  name: 'backlogEnd',
  description:
    'Exits backlog-only recording mode and resumes normal dialogue display and [k] pauses.',
  execute(ctx) {
    ctx.setBacklogOnly?.(false)
  },
})
