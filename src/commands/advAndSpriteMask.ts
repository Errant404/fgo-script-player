import { registerCommand } from '../core/registry.ts'
import type {
  AdvCutsceneState,
  CommandContext,
  SpriteMaskMode,
} from '../core/types.ts'

function getOrCreateAdvState(ctx: CommandContext): AdvCutsceneState {
  const existing = ctx.getState().adv
  if (existing) {
    return {
      ...existing,
      hiddenActors: [...existing.hiddenActors],
      animators: { ...existing.animators },
    }
  }
  return {
    active: true,
    sceneId: null,
    soundBank: null,
    rootObject: null,
    hiddenActors: [],
    animators: {},
  }
}

/**
 * Commands: 7 `adv*` 3D cutscene directives (`[advSet]`, `[advSoundSet]`, `[advPrepare]`,
 * `[advActorShow]`, `[advActorHide]`, `[advPlayAnimator]`, `[advRelease]`).
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1 / 8,897 JP scripts (`JP/9405240111`), 18 command hits + 5
 *   `[wait advPlayAnimator マシュ]` hits (100% standalone, 100% exact camelCase):
 *   - `[advSet 1000000]` (L191)
 *   - `[advSoundSet CampaignVoice_800100]` (L192)
 *   - `[advPrepare RootObject]` (L194)
 *   - `[advActorHide タブレット]` (L195, L219)
 *   - `[advActorShow タブレット]` (L215)
 *   - `[advPlayAnimator <actor> <animId>]` (10 hits: `マシュ`/`カメラ`/`マスター` `001`..`005`)
 *   - `[advRelease]` (L260)
 */
export const advSetCommand = registerCommand({
  name: 'advSet',
  description: 'Initializes 3D ADV cutscene state with the requested scene ID.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const state = getOrCreateAdvState(ctx)
    state.active = true
    state.sceneId = args[0]?.trim() ?? null
    ctx.setAdvState?.(state)
  },
})

export const advSoundSetCommand = registerCommand({
  name: 'advSoundSet',
  description: 'Registers the voice/sound bank name for an active 3D ADV cutscene.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const state = getOrCreateAdvState(ctx)
    state.soundBank = args[0]?.trim() ?? null
    ctx.setAdvState?.(state)
  },
})

export const advPrepareCommand = registerCommand({
  name: 'advPrepare',
  description: 'Prepares the root object hierarchy for an active 3D ADV cutscene.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const state = getOrCreateAdvState(ctx)
    state.rootObject = args[0]?.trim() ?? null
    ctx.setAdvState?.(state)
  },
})

export const advActorShowCommand = registerCommand({
  name: 'advActorShow',
  description: 'Marks a named 3D ADV actor visible.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const actor = args[0]?.trim()
    if (!actor) return
    const state = getOrCreateAdvState(ctx)
    state.hiddenActors = state.hiddenActors.filter((a) => a !== actor)
    ctx.setAdvState?.(state)
  },
})

export const advActorHideCommand = registerCommand({
  name: 'advActorHide',
  description: 'Marks a named 3D ADV actor hidden.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const actor = args[0]?.trim()
    if (!actor) return
    const state = getOrCreateAdvState(ctx)
    if (!state.hiddenActors.includes(actor)) {
      state.hiddenActors.push(actor)
    }
    ctx.setAdvState?.(state)
  },
})

export const advPlayAnimatorCommand = registerCommand({
  name: 'advPlayAnimator',
  description: 'Triggers an animator clip on a 3D ADV actor and registers its wait handle.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx, args) {
    const actor = args[0]?.trim()
    const clip = args[1]?.trim() ?? ''
    if (!actor) return
    const state = getOrCreateAdvState(ctx)
    state.animators[actor] = clip
    ctx.setAdvState?.(state)
    ctx.registerWait(
      'advPlayAnimator',
      { promise: Promise.resolve(), settleNow: () => {} },
      actor,
    )
  },
})

export const advReleaseCommand = registerCommand({
  name: 'advRelease',
  description: 'Releases and clears active 3D ADV cutscene state.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: 3D ADV cutscene scene/animator rendering is not implemented',
  execute(ctx) {
    ctx.setAdvState?.(null)
  },
})

/**
 * Commands: `[spriteMaskSet <maskId>]`, `[charaMask <slot> <inside|outside|none>]`,
 * and `[spriteMaskOff]`.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts (`JP/9404491020`, `JP/9406040420`), 5 total hits:
 *   - `[spriteMaskSet 0001]` (`JP/9404491020:L43`, `JP/9406040420:L37`)
 *   - `[charaMask E inside]` (`JP/9404491020:L518`)
 *   - `[charaMask F outside]` (`JP/9404491020:L519`)
 *   - `[spriteMaskOff]` (`JP/9404491020:L533`)
 */
export const spriteMaskSetCommand = registerCommand({
  name: 'spriteMaskSet',
  description: 'Configures the active split-screen sprite mask ID.',
  gapLevel: 'degraded',
  gapReason: 'Degraded: uses hardcoded 50% split mask rectangle instead of texture asset',
  execute(ctx, args, raw, line) {
    const maskId = args[0]?.trim()
    if (!maskId) {
      ctx.recordGap(line, 'spriteMaskSet', raw, 'Missing required <maskId> argument')
      return
    }
    ctx.stage?.setSpriteMask?.(maskId)
  },
})

export const charaMaskCommand = registerCommand({
  name: 'charaMask',
  description: 'Applies an inside/outside split clip mask to a character slot.',
  inspectGap(args) {
    const rawMode = (args[1] ?? '').trim().toLowerCase()
    if (rawMode === 'inside' || rawMode === 'outside') {
      return {
        level: 'degraded',
        reason: 'Degraded: uses hardcoded 50% split clip rectangle mask',
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const rawMode = (args[1] ?? '').trim().toLowerCase()
    if (!slot || (rawMode !== 'inside' && rawMode !== 'outside' && rawMode !== 'none')) {
      ctx.recordGap(
        line,
        'charaMask',
        raw,
        `Invalid [charaMask] arguments (expected <slot> <inside|outside|none>): ${raw}`,
      )
      return
    }
    ctx.stage?.setCharaMask?.(slot, rawMode as SpriteMaskMode)
  },
})

export const spriteMaskOffCommand = registerCommand({
  name: 'spriteMaskOff',
  description: 'Detaches and destroys all active sprite clip masks.',
  execute(ctx) {
    ctx.stage?.clearSpriteMask?.()
  },
})
