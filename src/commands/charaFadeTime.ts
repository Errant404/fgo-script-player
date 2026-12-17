import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaFadeTimeArgs {
  slot: string
  durationSec: number
  targetAlpha: number
}

/**
 * Parses `[charaFadeTime <slot> <durationSec> <targetAlpha>]` arguments.
 *
 * Returns `null` when `<slot>` is missing, `<durationSec>` is non-numeric /
 * negative, or `<targetAlpha>` is non-numeric / negative. Target alphas above
 * `1` (2 outlier hits across the JP corpus: `1.2` and `10`) are clamped to `1`.
 */
export function parseCharaFadeTimeArgs(
  args: string[],
): ParsedCharaFadeTimeArgs | null {
  if (args.length < 3) {
    return null
  }
  const slot = args[0]
  const rawDuration = args[1]
  const rawAlpha = args[2]
  if (!slot || !rawDuration || !rawAlpha) {
    return null
  }
  const durationSec = Number(rawDuration)
  const rawTargetAlpha = Number(rawAlpha)
  if (
    !Number.isFinite(durationSec) ||
    durationSec < 0 ||
    !Number.isFinite(rawTargetAlpha) ||
    rawTargetAlpha < 0
  ) {
    return null
  }
  return {
    slot,
    durationSec,
    targetAlpha: Math.min(1, rawTargetAlpha),
  }
}

/**
 * Command: `[charaFadeTime]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,456 / 8,897 JP scripts (27.6%), 7,108 total occurrences
 *   (6,939 standalone + 169 inline inside dialogue lines) across all 7 eras
 *   (`01*` x19, `02*` x48, `03*` x331, `04*` x283, `05*` x24, `91*` x147, `94*` x1,604).
 * - **Syntax**: 100% exact case `charaFadeTime`, 100% 3-argument form
 *   `[charaFadeTime <slot> <durationSec> <targetAlpha>]`.
 * - **`<slot>`**: Exact string key matching a slot registered by `[charaSet]`
 *   (`A`–`Z`).
 * - **`<durationSec>`**: Non-negative float in seconds (`0` to `20.0`, no
 *   artificial duration cap).
 * - **`<targetAlpha>`**: Target sprite opacity in `[0, 1]` (most common: `0.5`
 *   x2,700, `1.0` x991, `0.7` x983, `0.6` x829, `0.0` x533, `0.8` x309, `0.4`
 *   x303; 2 outlier values `1.2` at `JP/9414720610:L2280` and `10` at
 *   `JP/9414470630:L478` are clamped to `1`).
 * - **Preceding state patterns**: Used both to fade in a hidden/placed slot
 *   directly to translucent opacity (after `[charaPut]` x3,931, `[charaFadeout]`
 *   x949, or `[charaSet]` x927) and to ramp an already-visible sprite's opacity
 *   up, down, or to `0` (after `[charaFadeTime]` x817 or `[charaFadein]` x484).
 * - **Wait synchronization**: Paired with `[wt <sec>]` and `[wait charaFade <slot>]`
 *   (17 hits across the corpus).
 *
 * ## Semantics
 * - When `targetAlpha <= 0`: fades the slot linearly from its current alpha to
 *   `0` via `stage.fadeOutCharacter(...)`, hides the sprite on completion
 *   (`visible: false`, `alpha: 0`), and registers the `WaitHandle` on the
 *   `'charaFade'` wait channel with target `slot`.
 * - When `targetAlpha > 0`: resolves `(x, y)` from the slot's current position
 *   or `basePosition`, preloads the slot's CharaFigure texture and `svtScript`
 *   metadata before mutating state, updates `state.characters[slot]` to
 *   `{ visible: true, alpha: targetAlpha, x, y }`, and animates alpha linearly
 *   from its current opacity to `targetAlpha` via `stage.fadeInCharacter(...)`
 *   with `preserveMotion: true` so concurrent move/shake animations are kept
 *   intact. Registers the `WaitHandle` on `'charaFade'`.
 * - During `?step=N` seek/rollback (`ctx.instant === true`) or when
 *   `durationSec <= 0`, snaps alpha immediately to `targetAlpha` without
 *   running a ticker tween.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100062211:L123` (Part 1 Camelot — first occurrence, `[charaFadeTime C 0 0.5]`)
 * - `JP/0100070240:L207,L209` (Part 1 Babylonia — `[charaPut E 0,0]` -> `[charaFadeTime E 0.4 0.6]` -> `[charaFadeTime E 0.4 0]`)
 * - `JP/0100071910:L389` (Part 1 Babylonia — `[charaFadeTime H 0.7 0.7]` directly after `[charaSet]`)
 * - `JP/0200010311:L340-L345` (Part 1.5 Shinjuku — `[charaFadeTime A 0.05 0.5]` -> `0.75`)
 * - `JP/0200040110:L199` (Part 1.5 Salem — inline `[charaFadeTime H 2.0 0.4]` inside dialogue)
 * - `JP/0300000110:L200` (Part 2 Lostbelt Prologue — `[charaFadeTime E 0.7 0.5]`)
 * - `JP/0400020010:L531-L540` (Ordeal Call I — pulsing `0.4` <-> `0` alpha)
 * - `JP/9110300110:L615` (Interlude — `[charaFadeTime E 1.0 0.4]`)
 * - `JP/9400566310:L532` (Event — `[charaFadeTime E 0 0.65]`)
 */
export const charaFadeTimeCommand = registerCommand({
  name: 'charaFadeTime',
  description:
    'Fades a registered character slot to a target opacity over the given duration.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaFadeTimeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaFadeTime',
        raw,
        'Expected 3 arguments: <slot> <non-negative durationSec> <non-negative targetAlpha>',
      )
      return
    }

    const slotState = ctx.getState().characters[parsed.slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaFadeTime',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    const instant = ctx.instant || parsed.durationSec <= 0

    if (parsed.targetAlpha <= 0) {
      const fromAlpha = slotState.visible
        ? slotState.alpha > 0
          ? slotState.alpha
          : 1
        : slotState.alpha

      if (ctx.stage?.fadeOutCharacter) {
        const handle = ctx.stage.fadeOutCharacter({
          slot: parsed.slot,
          fromAlpha,
          durationSec: parsed.durationSec,
          instant,
        })
        if (!instant && fromAlpha > 0) {
          ctx.registerWait('charaFade', handle, parsed.slot)
        }
      }

      ctx.setCharacterSlot(parsed.slot, {
        ...slotState,
        visible: false,
        alpha: 0,
      })
      return
    }

    const x = slotState.x ?? POSITION_LIST[slotState.basePosition] ?? 0
    const y = slotState.y ?? 0

    let texture: import('pixi.js').Texture | null = null
    let svtScript: import('../core/types.ts').SvtScriptMeta | null = null
    if (ctx.stage?.fadeInCharacter) {
      const mergedUrl = ctx.loader.getCharaFigureMergedUrl
        ? ctx.loader.getCharaFigureMergedUrl(ctx.region, slotState.charaGraphId)
        : `https://static.atlasacademy.io/${ctx.region}/CharaFigure/${slotState.charaGraphId}/${slotState.charaGraphId}_merged.png`
      const fallbackUrl = ctx.loader.getCharaFigureUrl
        ? ctx.loader.getCharaFigureUrl(ctx.region, slotState.charaGraphId)
        : `https://static.atlasacademy.io/${ctx.region}/CharaFigure/${slotState.charaGraphId}/${slotState.charaGraphId}.png`

      const loadFigure = async () => {
        try {
          return await ctx.loader.loadTexture(mergedUrl, ctx.signal)
        } catch (mergedErr) {
          if (ctx.signal.aborted) throw mergedErr
          return await ctx.loader.loadTexture(fallbackUrl, ctx.signal)
        }
      }

      const loadMeta = async () =>
        ctx.loader.loadSvtScript
          ? await ctx.loader.loadSvtScript(
              ctx.region,
              slotState.charaGraphId,
              ctx.signal,
            )
          : null

      try {
        const [loadedTex, loadedMeta] = await Promise.all([
          loadFigure(),
          loadMeta(),
        ])
        texture = loadedTex
        svtScript = loadedMeta
      } catch (err) {
        if (ctx.signal.aborted) return
        ctx.recordGap(
          line,
          'charaFadeTime',
          raw,
          `Failed to load CharaFigure texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      if (ctx.signal.aborted) return
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...slotState,
      visible: true,
      alpha: parsed.targetAlpha,
      x,
      y,
    })

    if (ctx.stage?.fadeInCharacter && texture) {
      const handle = ctx.stage.fadeInCharacter({
        slot: parsed.slot,
        charaGraphId: slotState.charaGraphId,
        texture,
        x,
        y,
        depth: slotState.depth,
        scale: slotState.scale,
        durationSec: parsed.durationSec,
        instant,
        face: slotState.face,
        svtScript,
        shadow: slotState.shadow,
        filter: slotState.filter ?? null,
        toAlpha: parsed.targetAlpha,
        preserveMotion: true,
      })
      if (!instant) {
        ctx.registerWait('charaFade', handle, parsed.slot)
      }
    }
  },
})
