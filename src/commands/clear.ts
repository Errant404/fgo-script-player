import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[clear]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 285 / 8,897 JP scripts (3.2%), 891 total occurrences across
 *   5 eras (`03*` x26, `04*` x28, `05*` x1, `91*` x15, `94*` x215).
 * - **Syntax**: Strictly 0 arguments (`[clear]`), 100% exact case `clear`,
 *   100% standalone on its own line (0 parameterized forms, 0 inline hits).
 * - **Usage patterns**: Placed between consecutive `[k]` dialogue blocks
 *   (often between `[charaFadeout]` / `[wt 0.1]` and the next speaker's
 *   `[charaFadein]` / `＠...`) to clear the active speaker label and message
 *   text inside the dialogue box without closing the box itself (unlike
 *   `[messageOff]`, which hides the dialogue panel).
 *
 * ## Semantics
 * - Clears any uncommitted pending speaker/text buffer (`clearPendingDialogue()`).
 * - Resets `state.dialogue.speaker` and `state.dialogue.rawText` to `''` and
 *   `state.dialogue.shake` to `null` via `clearDialogueText()` while keeping
 *   `dialogue.visible`, `dialogue.commitId`, and `history` intact.
 * - Emits immediately during live playback so the dialogue text clears before
 *   any following `[wt]` or character fade transitions.
 * - Deterministic on `?step=N` seek and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300041110:L509` (Part 2 LB4 — first occurrence, between speaker swaps)
 * - `JP/0400020130:L87,L99,L111` (Ordeal Call I — rapid speaker-swap clears)
 * - `JP/0500010010:L1459` (Part 2 Finale — between Kawata and Tomarin lines)
 * - `JP/9110270110:L112` (Interlude — between two boys' dialogue blocks)
 * - `JP/9404650410:L33,L39,L45` (Event — consecutive off-screen speaker clears)
 */
export const clearCommand = registerCommand({
  name: 'clear',
  description:
    'Clears the dialogue speaker name and text buffer without hiding the dialogue box.',
  execute(ctx) {
    ctx.clearPendingDialogue()
    ctx.clearDialogueText?.()
  },
})
