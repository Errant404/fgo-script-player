import { parseFadeColor, parseHexRgba } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'
import type { CharacterFilterSpec } from '../core/types.ts'

export interface ParsedCharaFilterArgs {
  slot: string
  filter: CharacterFilterSpec
}

/**
 * Parses `[charaFilter <slot> <filterType> [colorHex]]` arguments.
 *
 * Recognizes all corpus-observed filter types (`silhouette`, `normal`, `NORMAL`,
 * `nnormal` typo) as well as standard visual filters (`sepia`, `gray`/`grey`,
 * `inversion`/`invert`, `none`).
 */
export function parseCharaFilterArgs(
  args: string[],
): { ok: true; value: ParsedCharaFilterArgs } | { ok: false; reason: string } {
  const slot = args[0]?.trim()
  const rawType = args[1]?.trim().toLowerCase()
  if (!slot || !rawType) {
    return {
      ok: false,
      reason: 'Expected at least 2 arguments: <slot> <filterType> [colorHex]',
    }
  }

  if (rawType === 'normal' || rawType === 'nnormal' || rawType === 'none') {
    return {
      ok: true,
      value: { slot, filter: { type: 'normal' } },
    }
  }

  if (rawType === 'silhouette') {
    let color = 0x000000
    if (args[2] !== undefined) {
      const parsedColor = parseFadeColor(args[2])
      // Also accept 7-digit hex typos observed in 5 JP scripts (e.g. `0000080`, `00000FF`).
      const hexFallback = parsedColor.valid ? null : parseHexRgba(args[2], true)
      if (!parsedColor.valid && !hexFallback) {
        return {
          ok: false,
          reason: `Invalid charaFilter silhouette color: ${args[2]}`,
        }
      }
      color = parsedColor.valid ? parsedColor.rgb : hexFallback!.rgb
    }
    return {
      ok: true,
      value: { slot, filter: { type: 'silhouette', color } },
    }
  }

  if (rawType === 'sepia') {
    return { ok: true, value: { slot, filter: { type: 'sepia' } } }
  }
  if (rawType === 'gray' || rawType === 'grey') {
    return { ok: true, value: { slot, filter: { type: 'gray' } } }
  }
  if (rawType === 'inversion' || rawType === 'invert') {
    return { ok: true, value: { slot, filter: { type: 'inversion' } } }
  }

  return {
    ok: false,
    reason: `Unknown charaFilter type: ${args[1]}`,
  }
}

/**
 * Command: `[charaFilter <slot> <filterType> [colorHex]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,493 / 8,897 JP scripts (16.8%), 3,120 total occurrences
 *   (3,119 standalone + 1 inline at `JP/9404011711:L264`; 100% exact case `charaFilter`).
 * - **Eras**: All 7 eras — Part 1 (`01*`: 22), Part 1.5 (`02*`: 57),
 *   Part 2 (`03*`: 219), Ordeal Call (`04*`: 143), Part 2 Finale (`05*`: 10),
 *   Interludes (`91*`: 144), Events (`94*`: 898).
 * - **Arities**: 3-arg `[charaFilter <slot> <type> <colorHex>]` (2,997 hits),
 *   2-arg `[charaFilter <slot> <type>]` (123 hits).
 * - **Filter types**:
 *   - `silhouette` (2,851 hits, 161 distinct hex colors): `00000080` (2,063),
 *     `FFFFFF80` (197), `000000FF` (61), `00000000` (50), `FFFFFFFF` (47),
 *     `EDEDED80` (43), `FF000080` (28), `F8F8FFFF` (27), plus tinted silhouettes.
 *   - `normal` (265 hits) + `NORMAL` (1 hit: `JP/9403502511:L269`) + `nnormal`
 *     typo (3 hits: `JP/9408360120:L463-465`): clears filter back to normal
 *     rendering (ignoring optional trailing color arg such as `00000080`).
 *
 * ## Semantics
 * Applies a PixiJS v8 `ColorMatrixFilter` on the target slot's sprite in
 * `CharacterLayer`:
 * - `silhouette`: replaces every non-transparent pixel's RGB with the parsed
 *   hex color while preserving original sprite alpha (so `00000080` and
 *   `00000000` render as solid black silhouettes, `FFFFFF80` renders as a solid
 *   white silhouette, and `FF000080` renders as a solid red silhouette).
 * - `normal`: removes the active `ColorMatrixFilter`, destroying it cleanly and
 *   restoring normal `[charaTalk]` highlight/dim rendering.
 * - May be invoked before `[charaFadein]` (pre-configuring the slot) or after
 *   `[charaFadein]` (updating the live sprite immediately).
 * - Deterministic seek and rollback replay `[charaFilter]` in exact order.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100030410:L68` — `[charaFilter F silhouette 00000080]` (Part 1 Okeanos, first appearance)
 * - `JP/0100040250:L119,L199` — `[charaFilter F silhouette 00000080]` -> `[charaFilter F normal 00000080]` (Part 1 London)
 * - `JP/0200011620:L153` — `[charaFilter G silhouette 00000080]` (Part 1.5 Shinjuku)
 * - `JP/0300010210:L140` — `[charaFilter ... silhouette ...]` (Part 2 LB1)
 * - `JP/9403502511:L269` — `[charaFilter B NORMAL FFFFFF00]` (Event, uppercase `NORMAL`)
 * - `JP/9404011711:L264` — inline `[charaFilter F silhouette 00000080]` mid-dialogue (Event)
 */
export const charaFilterCommand = registerCommand({
  name: 'charaFilter',
  description:
    'Applies or clears a PixiJS v8 ColorMatrixFilter (such as colored silhouette) on a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaFilterArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'charaFilter', raw, parsed.reason)
      return
    }

    const { slot, filter } = parsed.value
    const normalizedFilter = filter.type === 'normal' ? null : filter

    const existing = ctx.getState().characters[slot]
    if (existing) {
      ctx.setCharacterSlot(slot, {
        ...existing,
        filter: normalizedFilter,
      })
    }

    ctx.stage?.setCharacterFilter?.(slot, normalizedFilter)
  },
})
