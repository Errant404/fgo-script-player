import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[messageOff]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,881 / 8,897 JP scripts (99.8%), 93,243 total occurrences.
 * - **Syntax**: Strictly 0 arguments (`[messageOff]`), 100% exact case, 100% standalone
 *   on its own line (0 parameterized forms, 0 inline dialogue occurrences).
 * - **No `[messageOn]` counterpart**: FGO scripts do not have a `[messageOn]` command;
 *   the dialogue box automatically becomes visible again when the next dialogue block
 *   commits via `[k]`.
 * - **Typical following commands**: `[charaFadeout]` (21,335), `[fadeout]` (11,622),
 *   `[charaTalk]` (11,589), `[wt]` (9,405), `[se]` (7,858), `[bgmStop]` (5,142),
 *   `[wipeout]` (4,929), `[scene]` (481).
 *
 * ## Semantics
 * 1. Immediately hides the active dialogue box (`dialogue.visible = false`) and clears
 *    any uncommitted pending speaker/text buffer.
 * 2. Emits the state change immediately during live playback so the dialogue box
 *    disappears before subsequent `[fadeout]` / `[wait fade]` / `[wt]` transitions run.
 * 3. Preserves `dialogue.commitId` and `history` unchanged; the next `[k]` commit
 *    re-opens the dialogue box, and rollback (`prevStep` / `seekToStep`) deterministically
 *    restores the prior visible dialogue state.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L66` (Part 1 Fuyuki Prologue — closing `[messageOff]` before `[fadeout black 0.5]` + `[end]`)
 * - `JP/0200010710:L36` (Part 1.5 Shinjuku — mid-script `[messageOff]` before `[fadeout black 1.5]` + `[scene 38600]`)
 * - `JP/0300000110:L50` (Part 2 Lostbelt Prologue — mid-script `[messageOff]` before `[fadeout black 1.0]` + `[wait fade]`)
 * - `JP/0400020650:L106` (Ordeal Call — mid-script `[messageOff]` before `[fadeout black 1.0]` + `[bgm]` + `[wait fade]`)
 * - `JP/9120060110:L26` (Interlude — mid-script `[messageOff]` before `[fadeout black 1.0]` + `[scene 29100]`)
 */
export const messageOffCommand = registerCommand({
  name: 'messageOff',
  description: 'Hides the dialogue box until the next dialogue commit.',
  execute(ctx) {
    ctx.clearPendingDialogue()
    ctx.setDialogueVisible(false)
  },
})
