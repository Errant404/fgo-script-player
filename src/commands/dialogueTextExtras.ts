import { registerCommand } from '../core/registry.ts'
import type {
  DialogueVerticalPosition,
  DialogueWindowMode,
} from '../core/types.ts'

/**
 * Parses `[messageAlign [top|bottom]]` arguments.
 * - 0-arg `[messageAlign]` (9 hits): resets vertical position to `'bottom'`.
 * - 1-arg `[messageAlign bottom|top]` (44 hits: `bottom` x30, `top` x14).
 */
export function parseMessageAlignArgs(
  args: string[],
): DialogueVerticalPosition | null {
  if (args.length === 0) return 'bottom'
  const raw = (args[0] ?? '').trim().toLowerCase()
  if (raw === 'top' || raw === 'bottom') return raw
  return null
}

/**
 * Parses `[messageChange [cinema|cinemaWithBase]]` arguments.
 * - 0-arg `[messageChange]` (24 hits): resets window mode to `'normal'`.
 * - 1-arg: `'cinema'` (17 hits) or `'cinemaWithBase'` (14 hits).
 */
export function parseMessageChangeArgs(
  args: string[],
): DialogueWindowMode | null {
  if (args.length === 0) return 'normal'
  const raw = (args[0] ?? '').trim()
  if (raw === 'cinema' || raw === 'cinemaWithBase') return raw
  if (raw.toLowerCase() === 'normal') return 'normal'
  return null
}

/**
 * Parses `[talkNameBack [imageName]]` arguments.
 * - 0-arg `[talkNameBack]` (12 hits): resets nameplate background to `null`.
 * - 1-arg `[talkNameBack img_talk_namebg02]` (26 hits): sets custom nameplate background.
 */
export function parseTalkNameBackArgs(args: string[]): string | null {
  if (args.length === 0) return null
  const name = (args[0] ?? '').trim()
  return name || null
}

/**
 * Parses `[autoAndBackLog <true|false>]` arguments (53 hits: `false` x30, `true` x23).
 */
export function parseAutoAndBackLogArgs(args: string[]): boolean | null {
  const raw = (args[0] ?? '').trim().toLowerCase()
  if (raw === 'true' || raw === 'on' || raw === '1') return true
  if (raw === 'false' || raw === 'off' || raw === '0') return false
  return null
}

/**
 * Command: `[messageAlign [top|bottom]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 22 / 8,897 JP scripts (0.2%), 53 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `messageAlign`) across `04*` (1)
 *   and `94*` (52).
 * - **Forms**: `bottom` (30), `top` (14), 0-arg reset (9).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1219` (`[messageAlign bottom]` — Ordeal Call IV, first appearance)
 * - `JP/9409330221:L1363` (`[messageAlign]` — Event, 0-arg reset)
 */
export const messageAlignCommand = registerCommand({
  name: 'messageAlign',
  description:
    'Positions the dialogue panel vertically at the top or bottom of the stage (0-arg resets to bottom).',
  execute(ctx, args, raw, line) {
    const align = parseMessageAlignArgs(args)
    if (!align) {
      ctx.recordGap(
        line,
        'messageAlign',
        raw,
        `Invalid alignment for [messageAlign]: ${raw}`,
      )
      return
    }
    ctx.setDialogueAlign?.(align)
  },
})

/**
 * Command: `[messageChange [cinema|cinemaWithBase]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 23 / 8,897 JP scripts (0.3%), 55 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `messageChange`) across
 *   `04*` (1), `91*` (2), `94*` (52).
 * - **Forms**: 0-arg reset to normal (24), `cinema` (17), `cinemaWithBase` (14).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1216` (`[messageChange cinema]` — Ordeal Call IV, first appearance)
 * - `JP/9130510110:L337,L364` (`[messageChange cinema]` -> `[messageChange]` — Interlude)
 */
export const messageChangeCommand = registerCommand({
  name: 'messageChange',
  description:
    'Switches the dialogue window style between normal, borderless cinema subtitles, and cinemaWithBase.',
  execute(ctx, args, raw, line) {
    const mode = parseMessageChangeArgs(args)
    if (!mode) {
      ctx.recordGap(
        line,
        'messageChange',
        raw,
        `Invalid window mode for [messageChange]: ${raw}`,
      )
      return
    }
    ctx.setDialogueWindowMode?.(mode)
  },
})

/**
 * Command: `[talkNameBack [imageName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 22 / 8,897 JP scripts (0.2%), 38 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `talkNameBack`) across
 *   `02*` (33) and `94*` (5).
 * - **Forms**: 1-arg `img_talk_namebg02` (26), 0-arg reset (12).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200040140:L531,L726` (`[talkNameBack img_talk_namebg02]` -> `[talkNameBack]` — Part 1.5 Salem, first appearance)
 */
export const talkNameBackCommand = registerCommand({
  name: 'talkNameBack',
  description:
    'Sets or clears a custom speaker nameplate background style (e.g. img_talk_namebg02).',
  inspectGap(args) {
    if (parseTalkNameBackArgs(args)) {
      return {
        level: 'degraded',
        reason: 'Degraded: [talkNameBack] styles nameplate with CSS gradient instead of Unity image asset',
      }
    }
    return null
  },
  execute(ctx, args) {
    ctx.setTalkNameBack?.(parseTalkNameBackArgs(args))
  },
})

/**
 * Command: `[autoAndBackLog <true|false>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 22 / 8,897 JP scripts (0.2%), 53 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `autoAndBackLog`, 100% 1-arg)
 *   across `04*` (1) and `94*` (52): `false` (30), `true` (23).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1217` (`[autoAndBackLog false]` — Ordeal Call IV, first appearance)
 * - `JP/9409330210:L1175` (`[autoAndBackLog false]` — Event)
 */
export const autoAndBackLogCommand = registerCommand({
  name: 'autoAndBackLog',
  description:
    'Enables or disables the Auto-play and Backlog/History controls during cinematic sequences.',
  execute(ctx, args, raw, line) {
    const enabled = parseAutoAndBackLogArgs(args)
    if (enabled === null) {
      ctx.recordGap(
        line,
        'autoAndBackLog',
        raw,
        `Invalid boolean argument for [autoAndBackLog]: ${raw}`,
      )
      return
    }
    ctx.setAutoAndBackLogEnabled?.(enabled)
  },
})
