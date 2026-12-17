import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import type { CharacterSlotState } from '../core/types.ts'

export interface ParsedCharaFadeinArgs {
  slot: string
  durationSec: number
  x: number
  y: number
}

function parsePositionToken(
  token: string,
  fallbackX: number,
  fallbackY: number,
): { x: number; y: number } {
  if (token.includes(',')) {
    const [rawX, rawY] = token.split(',')
    const x = Number.parseFloat(rawX)
    const y = Number.parseFloat(rawY)
    return {
      x: Number.isFinite(x) ? x : fallbackX,
      y: Number.isFinite(y) ? y : fallbackY,
    }
  }
  const num = Number.parseFloat(token)
  if (!Number.isFinite(num)) {
    return { x: fallbackX, y: fallbackY }
  }
  if (Number.isInteger(num) && num in POSITION_LIST) {
    return { x: POSITION_LIST[num], y: 0 }
  }
  // Rare bare X-offset typos (e.g. `270`, `-100`, `-40`).
  return { x: num, y: 0 }
}

/**
 * Parses `[charaFadein]` arguments with corpus-observed edge-case handling:
 * - Standard 3-arg: `[charaFadein <slot> <durationSec> <posIndex|x,y>]`
 * - 2-arg omitted position: `[charaFadein <slot> <durationSec>]` -> uses slot's
 *   current `(x, y)` or `basePosition` (`0`/`1`/`2`).
 * - 2-arg omitted duration typo: `[charaFadein F -200,100]` (`JP/0400052120:L509`)
 *   -> treats `args[1]` as `x,y` with `durationSec = 0`.
 * - Comma-decimal duration typo: `[charaFadein L 0,1 500,0]` (`JP/9414820220:L54`)
 *   -> normalizes `,` to `.` (`0.1`).
 * - Negative duration typo -> clamped to `0`.
 */
export function parseCharaFadeinArgs(
  args: string[],
  slotState: CharacterSlotState,
): ParsedCharaFadeinArgs {
  const slot = args[0] ?? slotState.slot
  const fallbackX =
    slotState.x ?? POSITION_LIST[slotState.basePosition] ?? 0
  const fallbackY = slotState.y ?? 0

  if (args.length === 2 && args[1]?.includes(',')) {
    const pos = parsePositionToken(args[1], fallbackX, fallbackY)
    return { slot, durationSec: 0, x: pos.x, y: pos.y }
  }

  const rawDur = (args[1] ?? '0').replace(',', '.')
  const parsedDur = Number.parseFloat(rawDur)
  const durationSec = Number.isFinite(parsedDur) ? Math.max(0, parsedDur) : 0

  const pos =
    args[2] !== undefined
      ? parsePositionToken(args[2], fallbackX, fallbackY)
      : { x: fallbackX, y: fallbackY }

  return { slot, durationSec, x: pos.x, y: pos.y }
}

/**
 * Command: `[charaFadein]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,776 / 8,897 JP scripts (98.6%), 274,562 occurrences
 *   (274,248 standalone + 314 inline inside dialogue lines).
 * - **Arities**:
 *   - 3-arg `[charaFadein <slot> <durationSec> <pos>]` (273,879 hits)
 *   - 2-arg `[charaFadein <slot> <durationSec>]` (683 hits; uses slot's `basePosition` / current offset)
 * - **Position forms**:
 *   - Slot indices (189,922 hits): `0` (left `-256,0`, 8,038), `1` (center `0,0`, 173,315),
 *     `2` (right `+256,0`, 8,497), plus extended `3..6` (69) and 3 rare bare X offsets.
 *   - Explicit `x,y` Unity offsets (83,957 hits): origin at stage horizontal center,
 *     `+X` right, `+Y` up (e.g. `-200,0`, `250,20`, `0,-151`).
 * - **Duration**: `0` (instant snap) to `9.5s` (no artificial duration cap).
 *   Executes asynchronously without blocking unless `[wait charaFade]` or `[wt]` follows.
 * - **Texture readiness**: Preloads the character's CharaFigure PNG texture before
 *   mutating stage state so frame 0 renders without flicker or pop-in.
 * - **Seek / rollback**: When `ctx.instant` is true, snaps alpha directly to `1`
 *   without running a ticker tween.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L13` (`[charaFadein C 0]` — Part 1 Fuyuki, instant center)
 * - `JP/0100052221:L130` (`[charaFadein D 0.7 -200,0]` — Part 1 E Pluribus Unum, timed x,y)
 * - `JP/0200010110:L23` (`[charaFadein A 0.4 1]` — Part 1.5 Shinjuku, timed fade-in)
 * - `JP/0300000110:L28` (`[charaFadein A 0.1 1]` — Part 2 Lostbelt Prologue)
 * - `JP/0400000110:L36` (`[charaFadein A 0.4 1]` — Ordeal Call Prologue)
 * - `JP/9400040110:L16` (`[charaFadein A 0.4 1]` — Event)
 * - `JP/0400052120:L509` (`[charaFadein F -200,100]` — 2-arg omitted duration typo)
 * - `JP/0100070441:L164` (inline `[charaFadein A 0.4 1]` inside dialogue line)
 */
export const charaFadeinCommand = registerCommand({
  name: 'charaFadein',
  description: 'Fades a registered character slot onto the PixiJS v8 characterLayer.',
  async execute(ctx, args, raw, line) {
    const slot = args[0]
    if (!slot) {
      ctx.recordGap(line, 'charaFadein', raw, 'Missing character slot argument')
      return
    }

    const slotState = ctx.getState().characters[slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaFadein',
        raw,
        `Unknown character slot "${slot}" (not registered via [charaSet])`,
      )
      return
    }

    const parsed = parseCharaFadeinArgs(args, slotState)

    // Preload texture (and svtScript face coordinates for CharaFigure slots)
    // before mutating stage state so frame 0 renders without flicker or pop-in.
    let texture: import('pixi.js').Texture | null = null
    let svtScript: import('../core/types.ts').SvtScriptMeta | null = null
    if (ctx.stage?.fadeInCharacter) {
      if (slotState.isImage) {
        const imageUrl = ctx.loader.getImageUrl
          ? ctx.loader.getImageUrl(ctx.region, slotState.charaGraphId)
          : `https://static.atlasacademy.io/${ctx.region}/Image/${encodeURIComponent(slotState.charaGraphId)}/${encodeURIComponent(slotState.charaGraphId)}.png`
        const fallbackUrl = ctx.loader.getImageFallbackUrl
          ? ctx.loader.getImageFallbackUrl(ctx.region, slotState.charaGraphId)
          : null

        try {
          texture = await ctx.loader.loadTexture(imageUrl, ctx.signal)
        } catch (imgErr) {
          if (ctx.signal.aborted) return
          if (fallbackUrl) {
            try {
              texture = await ctx.loader.loadTexture(fallbackUrl, ctx.signal)
            } catch (fbErr) {
              if (ctx.signal.aborted) return
              ctx.recordGap(
                line,
                'charaFadein',
                raw,
                `Failed to load image texture ${slotState.charaGraphId}: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`,
              )
            }
          } else {
            ctx.recordGap(
              line,
              'charaFadein',
              raw,
              `Failed to load image texture ${slotState.charaGraphId}: ${imgErr instanceof Error ? imgErr.message : String(imgErr)}`,
            )
          }
        }
      } else {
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
            'charaFadein',
            raw,
            `Failed to load CharaFigure texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
      if (ctx.signal.aborted) return
    }

    ctx.setCharacterSlot(slot, {
      ...slotState,
      visible: true,
      alpha: 1,
      x: parsed.x,
      y: parsed.y,
    })

    if (ctx.stage?.fadeInCharacter && texture) {
      const handle = ctx.stage.fadeInCharacter({
        slot,
        charaGraphId: slotState.charaGraphId,
        texture,
        x: parsed.x,
        y: parsed.y,
        depth: slotState.depth,
        scale: slotState.scale,
        durationSec: parsed.durationSec,
        instant: ctx.instant,
        face: slotState.face,
        svtScript,
        filter: slotState.filter ?? null,
        isImage: slotState.isImage ?? false,
      })
      ctx.registerWait('charaFade', handle, slot)
    }
  },
})
