import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

/**
 * Parses `[selectionCentering <true|false>]`.
 */
export function parseSelectionCenteringArgs(args: string[]): boolean | null {
  const token = args[0]?.trim().toLowerCase()
  if (token === 'true') return true
  if (token === 'false') return false
  return null
}

/**
 * Command: `[enableWaitLoadAssetWhenResume]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 681 / 8,897 JP scripts (7.7%), 681 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 0-arg across 4 eras:
 *   `04*` x64, `05*` x44, `91*` x9, `94*` x564; first seen `JP/0400060010:L8`).
 *
 * ## Semantics
 * Script header directive instructing the client to wait for deferred asset
 * loads before resuming playback. Because `ScriptRuntime` and `AssetLoader`
 * already strictly await asset readiness before advancing, this directive is a
 * clean documented no-op.
 */
export const enableWaitLoadAssetWhenResumeCommand = registerCommand({
  name: 'enableWaitLoadAssetWhenResume',
  description:
    'Script header directive ensuring asset loads settle before playback resumes.',
  execute() {
    // Asset loading is already strictly awaited before step advancement.
  },
})

/**
 * Command: `[page]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 10 / 8,897 JP scripts (0.1%), 47 total occurrences
 *   (100% standalone, 0 inline, 100% exact lowercase, 100% 0-arg across `91*` x29
 *   and `94*` x18; first seen `JP/9125010150:L580`).
 *
 * ## Semantics
 * Resets the pending speaker and dialogue text buffer (`ctx.clearPendingDialogue()`)
 * so the immediately following speaker-less narration lines begin a fresh page
 * without inheriting any prior speaker name.
 */
export const pageCommand = registerCommand({
  name: 'page',
  description:
    'Clears pending speaker and dialogue buffer to start a fresh narration page.',
  execute(ctx) {
    ctx.clearPendingDialogue()
  },
})

/**
 * Command: `[selectionCentering <true|false>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 2 total occurrences (`JP/9416091440:L96`
 *   `[selectionCentering true]` and `L694` `[selectionCentering false]`, 100%
 *   standalone, 100% 1-arg).
 *
 * ## Semantics
 * Validates the boolean choice-centering toggle directive (`true` / `false`)
 * and records a non-fatal gap on invalid arguments.
 */
export const selectionCenteringCommand = registerCommand({
  name: 'selectionCentering',
  description: 'Toggles centered alignment for subsequent choice menus.',
  execute(ctx, args, raw, line) {
    const parsed = parseSelectionCenteringArgs(args)
    if (parsed === null) {
      ctx.recordGap(
        line,
        'selectionCentering',
        raw,
        `Expected [selectionCentering true|false]: ${raw}`,
      )
      return
    }
    ctx.setSelectionCentered?.(parsed)
  },
})

/**
 * Command: `[jingle <bgmName>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 1 total occurrence (`JP/0100082211:L922`
 *   `[jingle BGM_ENDING_1]`, Part 1 Solomon Finale — verified HTTP 200 `audio/mpeg`
 *   at `Audio/Bgm/BGM_ENDING_1/BGM_ENDING_1.mp3`).
 *
 * ## Semantics
 * Plays the named BGM jingle track via `ctx.audio.playBgm(bgmName, 0, 1.0, ...)`.
 */
export const jingleCommand = registerCommand({
  name: 'jingle',
  description: 'Plays a one-shot BGM jingle track (e.g. BGM_ENDING_1).',
  async execute(ctx, args, raw, line) {
    const bgmName = args[0]?.trim()
    if (!bgmName) {
      ctx.recordGap(line, 'jingle', raw, `Missing [jingle] track name: ${raw}`)
      return
    }
    await ctx.audio.playBgm(bgmName, 0, 1.0, {
      instant: ctx.instant,
      region: ctx.region,
    })
  },
})

/**
 * Command: `[endFade <color>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts, 1 total occurrence (`JP/0100082211:L931`
 *   `[endFade white]`, Part 1 Solomon Finale immediately preceding `[end]`).
 *
 * ## Semantics
 * Parses `<color>` via `parseFadeColor` (`src/core/color.ts`) and holds the
 * stage fade curtain opaque at that color as the script terminates.
 */
export const endFadeCommand = registerCommand({
  name: 'endFade',
  description: 'Sets the terminal fade curtain color immediately before [end].',
  execute(ctx, args, raw, line) {
    const parsed = parseFadeColor(args[0])
    if (!parsed.valid) {
      ctx.recordGap(
        line,
        'endFade',
        raw,
        `Invalid [endFade] color argument: ${raw}`,
      )
      return
    }
    ctx.stage?.startFade?.({
      color: parsed.rgb,
      toAlpha: 1,
      durationSec: 0,
      instant: true,
    })
  },
})
