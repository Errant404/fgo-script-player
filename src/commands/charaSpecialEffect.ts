import { POSITION_LIST } from '../core/positions.ts'
import { registerCommand } from '../core/registry.ts'
import type { CharacterSpecialEffectMode } from '../core/types.ts'

// Default duration when 2-arg/3-arg `[charaSpecialEffect]` omits an explicit duration token.
const DEFAULT_SPECIAL_EFFECT_DURATION_SEC = 1.0

export interface ParsedCharaSpecialEffectArgs {
  slot: string
  effectType: string
  mode: CharacterSpecialEffectMode
  durationSec: number
}

const APPEAR_EFFECT_TYPES = new Set([
  'appearance',
  'appearanceReverse',
  'wipeTimeRe',
])

const FLASH_EFFECT_TYPES = new Set(['flash'])

/**
 * Classifies an FGO `[charaSpecialEffect]` subtype into its visibility lifecycle:
 * - `'appear'` (`appearance`, `appearanceReverse`, `wipeTimeRe`): materializes character (`visible = true`, `alpha: 0 -> 1`).
 * - `'flash'` (`flash`): luminous in-place flash pulse preserving visibility.
 * - `'erase'` (`enemyErasure`, `darkEnemyErasure`, `flashErasure`, `erasure`, `erasureReverse`, `wipeTime`, `wipe`):
 *   dissolves/wipes out character and hides it (`visible = false`, `alpha = 0`) on completion.
 */
export function classifyCharaSpecialEffectMode(
  effectType: string,
): CharacterSpecialEffectMode {
  if (APPEAR_EFFECT_TYPES.has(effectType)) return 'appear'
  if (FLASH_EFFECT_TYPES.has(effectType)) return 'flash'
  return 'erase'
}

function parseDurationToken(token: string | undefined): number | null {
  if (!token) return null
  const parsed = Number.parseFloat(token.replace(',', '.'))
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null
}

/**
 * Parses `[charaSpecialEffect]` arguments across all corpus-observed arities:
 * - 4-arg standard: `[charaSpecialEffect <slot> <effectType> <param> <durationSec>]` (4,126 hits)
 * - 2-arg / 3-arg omitted duration: `[charaSpecialEffect <slot> <effectType> [param]]` (93 hits) -> `1.0s`
 * - 5-arg shifted form: `[charaSpecialEffect <slot> <effectType> 0 <param2> <durationSec>]` (31 hits, e.g. `JP/9400240111:L115`)
 * - 6-arg / 7-arg extended `wipeTime` / `appearanceReverse`: `[charaSpecialEffect C wipeTime 0 1.5 0 0.2]` (77 hits) -> duration in `args[3]`
 */
export function parseCharaSpecialEffectArgs(
  args: string[],
): ParsedCharaSpecialEffectArgs | null {
  const slot = args[0]?.trim()
  const effectType = args[1]?.trim()
  if (!slot || !effectType) {
    return null
  }

  const mode = classifyCharaSpecialEffectMode(effectType)
  let durationSec = DEFAULT_SPECIAL_EFFECT_DURATION_SEC

  const d3 = parseDurationToken(args[3])
  const d4 = parseDurationToken(args[4])
  if (args.length === 5 && d4 !== null && d4 > 0 && effectType !== 'wipeTime') {
    // 5-arg shifted form e.g. `[charaSpecialEffect D flashErasure 0 0 1]` or `[charaSpecialEffect E enemyErasure 0 1 2]`
    durationSec = d4
  } else if (d3 !== null) {
    durationSec = d3
  }

  return { slot, effectType, mode, durationSec }
}

/**
 * Command: `[charaSpecialEffect <slot> <effectType> [param] [durationSec] ...]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,816 / 8,897 JP scripts (20.4%), 4,327 total occurrences
 *   (4,319 standalone + 8 inline inside dialogue lines) across all eras
 *   (`01*` x88, `02*` x68, `03*` x249, `04*` x157, `05*` x13, `91*` x211, `94*` x1,030).
 * - **Effect types (11 distinct types)**:
 *   - Appear (`visible = true`, `alpha: 0 -> 1`): `appearance` (1,110),
 *     `appearanceReverse` (277), `wipeTimeRe` (110).
 *   - Erase / Disappear (`visible = false`, `alpha: 1 -> 0` on completion):
 *     `enemyErasure` (745), `erasureReverse` (744), `flashErasure` (709),
 *     `erasure` (350), `wipeTime` (167), `darkEnemyErasure` (101), `wipe` (5).
 *   - In-place Flash (visibility preserved): `flash` (9 + 2-arg hits).
 * - **Arities**: 4-arg (4,126), 2-arg (89), 6-arg (76), 5-arg (31), 3-arg (4), 7-arg (1).
 * - **Duration**: `0s` to `9.0s` (no artificial cap). Registers
 *   `('charaSpecialEffect', handle, slot, effectType)` so both 1-arg
 *   `[wait charaSpecialEffect <slot>]` (1,569 hits) and 2-arg
 *   `[wait charaSpecialEffect <slot> <effectType>]` (37 hits) synchronize cleanly.
 * - **Seek / rollback**: When `ctx.instant` is true, snaps immediately to final
 *   visibility (`visible = false, alpha = 0` for erase types; `visible = true, alpha = 1`
 *   for appear types) so erased characters never linger behind subsequent scenes.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000410:L23` (`[charaSpecialEffect F enemyErasure 1 2]` — Part 1 Fuyuki, first appearance)
 * - `JP/0100000621:L27-L28` (`[charaSpecialEffect F/G darkEnemyErasure 0/2 3]` — Part 1 Fuyuki, Assassin & Benkei erased before Mash & Cú)
 * - `JP/0100050720:L196` (`[charaSpecialEffect F appearance 0 1.0]` — Part 1 America, stealth materialization)
 * - `JP/0200030340:L461` (`[charaSpecialEffect E appearanceReverse 1 0.7]` — Part 1.5 Shimousa)
 * - `JP/0300020730:L633` (`[charaSpecialEffect C wipeTime 0 1.5 0 0.2]` — Part 2 LB2, 6-arg wipe-out)
 * - `JP/0300032041:L114` (`[charaSpecialEffect C wipeTimeRe 1 3.5]` — Part 2 LB3, reverse wipe-in)
 * - `JP/9400090211:L230` (`[wait charaSpecialEffect F flashErasure]` — Event, 2-arg wait sync)
 */
export const charaSpecialEffectCommand = registerCommand({
  name: 'charaSpecialEffect',
  description:
    'Plays a character materialization, dissolve/erasure, wipe, or flash special effect on a registered slot.',
  async execute(ctx, args, raw, line) {
    const parsed = parseCharaSpecialEffectArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaSpecialEffect',
        raw,
        'Missing required <slot> or <effectType> argument for [charaSpecialEffect]',
      )
      return
    }

    const { slot, effectType, mode, durationSec } = parsed
    const slotState = ctx.getState().characters[slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaSpecialEffect',
        raw,
        `Unknown character slot "${slot}" (not registered via [charaSet])`,
      )
      return
    }

    // For appear effects, ensure the slot's sprite is preloaded and mounted on stage
    // before running the materialization transition.
    if (mode === 'appear' && ctx.stage?.fadeInCharacter) {
      const existingSprites = ctx.stage.getCharacterSprites?.() ?? {}
      if (!existingSprites[slot]) {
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
          const [texture, svtScript] = await Promise.all([
            loadFigure(),
            loadMeta(),
          ])
          if (ctx.signal.aborted) return
          const x = slotState.x ?? POSITION_LIST[slotState.basePosition] ?? 0
          const y = slotState.y ?? 0
          ctx.stage.fadeInCharacter({
            slot,
            charaGraphId: slotState.charaGraphId,
            texture,
            x,
            y,
            depth: slotState.depth,
            scale: slotState.scale,
            durationSec: 0,
            instant: true,
            face: slotState.face,
            svtScript,
          })
        } catch (err) {
          if (ctx.signal.aborted) return
          ctx.recordGap(
            line,
            'charaSpecialEffect',
            raw,
            `Failed to load CharaFigure texture ${slotState.charaGraphId}: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
    }

    if (mode === 'erase') {
      ctx.setCharacterSlot(slot, {
        ...slotState,
        visible: false,
        alpha: 0,
      })
    } else if (mode === 'appear') {
      ctx.setCharacterSlot(slot, {
        ...slotState,
        visible: true,
        alpha: 1,
      })
    }

    const handle = ctx.stage?.playCharacterSpecialEffect?.({
      slot,
      effectType,
      mode,
      durationSec,
      instant: ctx.instant,
    })
    if (handle) {
      ctx.registerWait('charaSpecialEffect', handle, slot, effectType)
    }
  },
})
