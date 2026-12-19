import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'
import { DEFAULT_BACK_CAMERA_COLOR } from '../renderer/layers/Background.ts'

export interface ParsedBackCameraColorArgs {
  rgb: number
}

/**
 * Parses arguments for `[backCameraColor [color]]`:
 * - 0-arg `[backCameraColor]` (444 / 444 JP corpus hits): resets clear color to default black (`0x000000`).
 * - 1-arg `[backCameraColor <color>]`: parses named (`black`/`white`) or hex (`RRGGBB`/`RRGGBBAA`) color
 *   via `parseFadeColor` from `src/core/color.ts`.
 * - Returns `null` on an invalid color token.
 */
export function parseBackCameraColorArgs(
  args: string[],
): ParsedBackCameraColorArgs | null {
  if (args.length === 0 || !args[0]?.trim()) {
    return { rgb: DEFAULT_BACK_CAMERA_COLOR }
  }
  const parsed = parseFadeColor(args[0])
  if (!parsed.valid) {
    return null
  }
  return { rgb: parsed.rgb }
}

/**
 * Command: `[backCameraColor [color]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 444 / 8,897 JP scripts (5.0%), 444 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 0-arg) across 3 eras:
 *   `05*` (43 scripts, first seen `JP/0500010010:L8`), `91*` (9 scripts),
 *   and `94*` (392 scripts).
 *
 * ## Semantics
 * Sets the bottom-most stage clear/backdrop color on `BackgroundLayer` and the
 * PixiJS WebGL2 renderer (`0x000000` when omitted, or the parsed color when
 * supplied). Resets cleanly back to `DEFAULT_BACK_CAMERA_COLOR` (`0x000000`) on
 * `clearSceneAndOverlays()` and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0500010010:L8` (Part 2 Finale — first `[backCameraColor]` in FGO)
 * - `JP/0500010120:L8` (Part 2 Finale — header setup after `[enableFullScreen]`)
 * - `JP/0500010130:L8` (Part 2 Finale — header setup)
 */
export const backCameraColorCommand = registerCommand({
  name: 'backCameraColor',
  description:
    'Sets or resets the stage background camera clear color (defaults to black when omitted).',
  execute(ctx, args, raw, line) {
    const parsed = parseBackCameraColorArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'backCameraColor',
        raw,
        `Invalid [backCameraColor] color argument: ${raw}`,
      )
      return
    }
    ctx.stage?.setBackCameraColor?.(parsed.rgb)
  },
})
