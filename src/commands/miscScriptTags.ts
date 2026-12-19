import {
  type DialogueFontSize,
  parseFontSizeDirective,
} from '../core/dialogueText.ts'
import { registerCommand } from '../core/registry.ts'
import { endCommand } from './end.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

const DEFAULT_MASTER_NAME = '藤丸'

const FONT_SIZE_BASE_PX: Record<DialogueFontSize, number> = {
  'x-small': 16,
  small: 20,
  normal: 24,
  large: 36,
  'x-large': 45,
}

const HALF_WIDTH_RATIO = 0.55

/**
 * Estimates rendered pixel width of a player name at the requested FGO font size
 * for `[masterNameWidth <fontSize> <maxWidthPx> <lessLabel> <overLabel>]`.
 */
export function estimateMasterNameWidthPx(
  name: string,
  fontSize: DialogueFontSize,
): number {
  const unitPx = FONT_SIZE_BASE_PX[fontSize]
  let total = 0
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0
    total += code <= 0x7f ? unitPx * HALF_WIDTH_RATIO : unitPx
  }
  return total
}

/**
 * Command: `[q]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 7 / 8,897 JP scripts, 7 total occurrences across `04*` and `94*`:
 *   - 2 standalone lines: `JP/0400070420:L696`, `JP/9404300611:L272`.
 *   - 5 inline dialogue-end occurrences: `JP/0400070720:L1230`, `JP/9404490820:L1027`,
 *     `JP/9413890540:L952`, `JP/9413930120:L322`, `JP/9416090120:L1811`.
 * - **Arity**: 100% 0-arg `[q]`.
 *
 * ## Semantics
 * Non-pausing dialogue commit (quick advance): commits the pending dialogue buffer
 * into `state.dialogue` and `state.history` without calling `ctx.requestPause('k')`,
 * allowing the script to immediately interrupt or continue into the following command.
 */
export const qCommand = registerCommand({
  name: 'q',
  description: 'Commits pending dialogue without pausing for user click.',
  execute(ctx, _args, _raw, line) {
    ctx.commitDialogue(line)
  },
})

/**
 * Command: `[questMessageOverwrite <questId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts, 2 total occurrences (100% standalone, 1-arg):
 *   - `JP/9404650110:L155` (`[questMessageOverwrite 80278]`)
 *   - `JP/9407360810:L638` (`[questMessageOverwrite 80384]`)
 *
 * ## Semantics
 * Native client directive instructing the quest-start banner overlay (`bit_queststart*`)
 * to load dynamic quest metadata text. Registered as an explicit no-op in the standalone
 * web script player.
 */
export const questMessageOverwriteCommand = registerCommand({
  name: 'questMessageOverwrite',
  description: 'Native quest-start banner text overwrite directive (no-op in web player).',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: native battle quest-start banner overwrite is not implemented',
  execute() {
    // Explicit no-op: no native battle quest-start banner engine in web player.
  },
})

/**
 * Command: `[masterNameWidth <fontSize> <maxWidthPx> <lessLabel> <overLabel>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 1 occurrence (standalone, 4-arg):
 *   - `JP/0300131040:L59` (`[masterNameWidth large 339 _Name339Less _Name339Over]`, Part 2 LB7).
 *
 * ## Semantics
 * Estimates the player's Master name width at `<fontSize>` and jumps via
 * `ctx.jumpToNextLabel` to `<lessLabel>` when `estimatedWidth <= maxWidthPx`,
 * or `<overLabel>` when `estimatedWidth > maxWidthPx`.
 */
export const masterNameWidthCommand = registerCommand({
  name: 'masterNameWidth',
  description: 'Branches to <lessLabel> or <overLabel> based on rendered Master name width.',
  gapLevel: 'degraded',
  gapReason: `Degraded: estimates width using hardcoded "${DEFAULT_MASTER_NAME}" and heuristic ratio`,
  execute(ctx, args, raw, line) {
    const rawSize = args[0]
    const maxWidthPx = parseNonNegativeFloat(args[1])
    const lessLabel = args[2]?.trim()
    const overLabel = args[3]?.trim()
    if (!rawSize || maxWidthPx === null || !lessLabel || !overLabel) {
      ctx.recordGap(
        line,
        'masterNameWidth',
        raw,
        `Invalid [masterNameWidth] arguments: ${raw}`,
        'unparsed',
      )
      return
    }

    const { fontSize } = parseFontSizeDirective([rawSize])
    const widthPx = estimateMasterNameWidthPx(DEFAULT_MASTER_NAME, fontSize)
    const targetLabel = widthPx <= maxWidthPx ? lessLabel : overLabel
    if (!ctx.jumpToNextLabel(targetLabel)) {
      ctx.recordGap(
        line,
        'masterNameWidth',
        raw,
        `Target [label ${targetLabel}] not found for [masterNameWidth]`,
      )
    }
  },
})

/**
 * Command: `[interruption]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 1 occurrence (standalone, 0-arg):
 *   - `JP/0400070720:L1252` (Ordeal Call IV quest-start cancellation branch).
 *
 * ## Semantics
 * Aborts/terminates script playback early when the player cancels out of a confirmation
 * prompt, delegating directly to `[end]` cleanup and terminal pause semantics.
 */
export const interruptionCommand = registerCommand({
  name: 'interruption',
  description: 'Terminates script playback early on quest-cancel branch.',
  execute(ctx, _args, raw, line) {
    return endCommand.execute(ctx, [], raw, line)
  },
})

/**
 * Command: `[r]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * Inline line-break tag handled natively by `parseDialogueTokens` (`{ kind: 'br' }`)
 * and kept in dialogue text by `INLINE_TEXT_ONLY_COMMANDS` in `src/core/parser.ts`.
 * Registered here as a safe no-op fallback if dispatched as a standalone command node.
 */
export const rCommand = registerCommand({
  name: 'r',
  description: 'Dialogue line-break directive (handled in dialogueText parser; standalone no-op fallback).',
  execute() {
    // Handled in dialogueText.ts when inside dialogue lines.
  },
})
