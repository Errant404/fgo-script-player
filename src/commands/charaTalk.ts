import { registerCommand } from '../core/registry.ts'
import type { CharacterTalkState } from '../core/types.ts'

export type ParsedCharaTalkArgs =
  | { kind: 'mode'; enabled: boolean }
  | { kind: 'depth'; depthEnabled: boolean }
  | { kind: 'slots'; slots: string[] }

/**
 * Parses `[charaTalk <arg0> [unusedTrailingArg]]` arguments:
 * - Mode toggles (case-insensitive to cover rare script variants like `On`, `Off`, `DepthOff`, `DepthOn`):
 *   - `on` / `off` -> enables or disables speaker-focus dimming
 *   - `depthOn` / `depthOff` -> enables or disables z-order promotion for active speakers
 * - Slot selection:
 *   - Single slot key (`A`–`Z`, `?`, `Ā`, `C195`) or comma-separated multi-slot list (`A,B`, `H,I,G`, up to 12 slots)
 *   - Rare trailing numeric arguments (`[charaTalk F 1.2]`, `[charaTalk M 0]`) are ignored cleanly.
 */
export function parseCharaTalkArgs(args: string[]): ParsedCharaTalkArgs | null {
  const raw = args[0]?.trim()
  if (!raw) {
    return null
  }

  const lower = raw.toLowerCase()
  if (lower === 'on') {
    return { kind: 'mode', enabled: true }
  }
  if (lower === 'off') {
    return { kind: 'mode', enabled: false }
  }
  if (lower === 'depthon' || lower === 'dpthon' || lower === 'deothon' || lower === 'depthn') {
    return { kind: 'depth', depthEnabled: true }
  }
  if (lower === 'depthoff' || lower === 'deothoff' || lower === 'dephtoff') {
    return { kind: 'depth', depthEnabled: false }
  }

  const slots = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

  if (slots.length === 0) {
    return null
  }
  return { kind: 'slots', slots }
}

/**
 * Command: `[charaTalk]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,717 / 8,897 JP scripts (98.0%), 263,155 total occurrences
 *   (263,067 standalone + 88 inline inside dialogue lines; 100% exact case `charaTalk`).
 * - **Arity**: 263,150 1-arg hits + 5 2-arg hits with a trailing numeric argument
 *   (`JP/9408691911:L229` `[charaTalk F 1.2]`, `JP/9408802110:L127` `[charaTalk M 0]`,
 *   `JP/9415280810:L113` `[charaTalk B 2]`).
 * - **Parameter forms**:
 *   - Single slot (`[charaTalk A]`–`[charaTalk Z]`, plus `?` x6, `Ā` x1, `C195` x1): ~218,900 hits.
 *   - Multi-slot comma-separated list (`[charaTalk A,B]`, `[charaTalk L,N]`, up to 12 slots in
 *     `JP/9414722320:L674` `[charaTalk G,C,D,K,L,M,N,O,P,Q,R,H]`): 7,183 hits.
 *   - Focus mode toggle: `off` (13,762 + `Off` x3), `on` (11,752 + `On` x4).
 *   - Depth promotion toggle: `depthOff` (7,988 + `DepthOff` x4), `depthOn` (3,521 + `DepthOn` x2 + `depthON` x1).
 *
 * ## Semantics
 * - **Default state**: `enabled = true`, `depthEnabled = true`, `activeSlots = []`.
 * - **`[charaTalk <slot(s)>]`**: Sets `enabled = true` and highlights the listed slot(s) at full
 *   brightness (`0xffffff`) while dimming all other visible character slots (`0x808080`). When
 *   `depthEnabled` is `true`, active slot(s) receive a z-order boost (`+1000`) above non-talking
 *   characters without mutating their explicit `depth`.
 * - **`[charaTalk off]`**: Disables speaker-focus dimming (`enabled = false`, clears `activeSlots`)
 *   so all visible characters render at full brightness (`0xffffff`) at their base `depth`.
 * - **`[charaTalk on]`**: Re-enables speaker-focus mode (`enabled = true`).
 * - **`[charaTalk depthOff]` / `[charaTalk depthOn]`**: Disables or re-enables automatic z-order
 *   promotion for talking characters while preserving `enabled` and `activeSlots`.
 * - **Visibility-scoped dimming & `activeSlots` persistence (corpus-verified rules)**:
 *   - **Active slot off-stage / faded out (24,790 `[k]` steps across all 7 eras: 11,510 solo + 13,280 multi-slot)**:
 *     Scripts frequently fade out the active `[charaTalk]` slot without calling `[charaTalk off]` or switching
 *     `[charaTalk]` before remaining or newly entering characters speak (e.g. `JP/0100000011:L150-157`,
 *     `JP/0100000111:L286-295`, `JP/0300000110:L228-235`, `JP/0300000510:L620-655`). When no slot in
 *     `activeSlots` is currently visible on stage, speaker dimming must be suppressed so remaining visible
 *     characters render at full brightness (`0xffffff`).
 *   - **Preserve `activeSlots` across fadeout / `[charaSet]` / `[scene]` (538 multi-slot re-entries)**:
 *     Scripts also fade out or `[charaSet]`-redefine an active slot and re-enter it with another character
 *     without re-issuing `[charaTalk]` (e.g. `JP/0100000011:L142-147`, `JP/0100000110:L97`). Therefore
 *     `charaTalk.activeSlots` must be preserved in state rather than cleared on `[charaFadeout]`/`[charaSet]`/`[scene]`,
 *     and dimming is evaluated dynamically from live stage visibility (`CharacterLayer`).
 * - Unknown/unregistered slot keys record a non-fatal gap without crashing.
 * - Deterministic seek and rollback replay `[charaTalk]` in order and reset state on script reset.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L120` (Part 1 Fuyuki — `[charaTalk C]`, first appearance in FGO)
 * - `JP/0200011010:L23,L59,L75,L84` (Part 1.5 Shinjuku — `[charaTalk A]` -> `[charaTalk off]` -> `[charaTalk on]` -> `[charaTalk B]`)
 * - `JP/0300010310:L25,L79,L107,L110` (Part 2 Lostbelt 1 — `[charaTalk A]` -> `[charaTalk B]` -> `[charaTalk depthOff]` + `[charaTalk B]`)
 * - `JP/0400020331:L48,L62` (Ordeal Call — comma multi-slot `[charaTalk L,N]` -> `[charaTalk K,M]`)
 * - `JP/9110320130:L33,L44` (Interlude — `[charaTalk A]` -> `[charaTalk off]` for simultaneous speakers)
 * - `JP/0400040221:L380` (Ordeal Call — inline dialogue `[charaTalk H,I,G]`)
 */
export const charaTalkCommand = registerCommand({
  name: 'charaTalk',
  description: 'Controls active speaker highlight, non-speaker dimming, and z-order promotion.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaTalkArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'charaTalk', raw, 'Missing [charaTalk] target or mode')
      return
    }

    const current = ctx.getState().charaTalk
    let next: CharacterTalkState

    if (parsed.kind === 'mode') {
      next = {
        enabled: parsed.enabled,
        depthEnabled: current.depthEnabled,
        activeSlots: parsed.enabled ? [...current.activeSlots] : [],
      }
    } else if (parsed.kind === 'depth') {
      next = {
        enabled: current.enabled,
        depthEnabled: parsed.depthEnabled,
        activeSlots: [...current.activeSlots],
      }
    } else {
      const characters = ctx.getState().characters
      const validSlots: string[] = []
      for (const slot of parsed.slots) {
        if (characters[slot]) {
          validSlots.push(slot)
        } else {
          ctx.recordGap(
            line,
            'charaTalk',
            raw,
            `Unknown character slot "${slot}"`,
          )
        }
      }
      if (validSlots.length === 0) {
        return
      }
      next = {
        enabled: true,
        depthEnabled: current.depthEnabled,
        activeSlots: validSlots,
      }
    }

    ctx.setCharaTalk(next)
    ctx.stage?.setCharaTalk?.(next)
  },
})
