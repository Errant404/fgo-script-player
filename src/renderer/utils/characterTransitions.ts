import { Sprite } from 'pixi.js'
import type {
  CharacterChangeTransition,
  CharacterSpecialEffectMode,
  CharacterTalkState,
  WaitHandle,
} from '../../core/types.ts'
import { evaluateEasing, lerp, resolvedWaitHandle } from '../Tween.ts'
import {
  CHARA_TALK_HIGHLIGHT_TINT,
  composeCharacterTexture,
  syncCharacterSprite,
  type ActiveCharaChangeTween,
  type ActiveCharaMoveTween,
  type ActiveCharaSpecialEffectTween,
  type ActiveCharaTween,
  type CharacterSlotState,
  type CharacterSpriteEntry,
} from './characterSlot.ts'

// Procedural alternation count (4 full old/new cycles) for `[charaChange ... blink]`.
export const CHARA_CHANGE_BLINK_STEPS = 8

// Procedural tint approximations for FGO `[charaSpecialEffect]` dissolve/appear shaders.
const SPECIAL_EFFECT_DARK_ERASE_TINT = 0x3b2854 // Dark violet-black dissolve for darkEnemyErasure
const SPECIAL_EFFECT_ENEMY_ERASE_TINT = 0xff8866 // Crimson-ember disintegration for enemyErasure
const SPECIAL_EFFECT_SPIRIT_ERASE_TINT = 0xc8f0ff // Cyan-white spirit dissolve for erasure/wipe
const SPECIAL_EFFECT_APPEAR_TINT = 0xfff2c2 // Luminous golden-white materialization for appearance

/** Resolves and clears any active fade tween on `entry` without snapping alpha. */
export function resolveEntryFadeTween(entry: CharacterSlotState): void {
  if (entry.tween && !entry.tween.settled) {
    entry.tween.settled = true
    entry.tween.resolve()
    entry.tween = null
  }
}

/** Resolves and clears any active move tween on `entry` (restoring rest anchor for round-trip lunges). */
export function resolveEntryMoveTween(
  entry: CharacterSlotState,
  restoreRoundTripAnchor = false,
): void {
  if (entry.moveTween && !entry.moveTween.settled) {
    if (restoreRoundTripAnchor && entry.moveTween.returnToStart) {
      entry.x = entry.moveTween.fromX
      entry.y = entry.moveTween.fromY
    }
    entry.moveTween.settled = true
    entry.moveTween.resolve()
    entry.moveTween = null
  }
}

export function finishCharacterTween(
  entry: CharacterSlotState,
  tween: ActiveCharaTween,
  onHide?: (entry: CharacterSlotState) => void,
): void {
  if (tween.settled) return
  tween.settled = true
  entry.baseAlpha = tween.toAlpha
  entry.tween = null
  if (tween.toAlpha <= 0) {
    onHide?.(entry)
  }
  tween.resolve()
}

export function finishCharacterMoveTween(
  entry: CharacterSlotState,
  moveTween: ActiveCharaMoveTween,
): void {
  if (moveTween.settled) return
  moveTween.settled = true
  entry.x = moveTween.returnToStart ? moveTween.fromX : moveTween.toX
  entry.y = moveTween.returnToStart ? moveTween.fromY : moveTween.toY
  entry.moveTween = null
  moveTween.resolve()
}

function clearSpecialEffectChannels(entry: CharacterSlotState): void {
  entry.effectTint = null
  entry.effectAlpha = 1
  entry.effectHighlight = false
}

export function cancelSpecialEffectTween(entry: CharacterSlotState): void {
  const fx = entry.specialEffectTween
  entry.specialEffectTween = null
  clearSpecialEffectChannels(entry)
  if (fx && !fx.settled) {
    fx.settled = true
    fx.resolve()
  }
}

export function applySpecialEffectState(
  entry: CharacterSlotState,
  fx: ActiveCharaSpecialEffectTween,
  progress: number,
): void {
  const t = Math.max(0, Math.min(1, progress))

  if (fx.mode === 'erase') {
    entry.effectHighlight = false
    if (fx.effectType === 'darkEnemyErasure') {
      entry.effectTint = SPECIAL_EFFECT_DARK_ERASE_TINT
      entry.effectAlpha = 1 - t
    } else if (fx.effectType === 'enemyErasure') {
      entry.effectTint = SPECIAL_EFFECT_ENEMY_ERASE_TINT
      entry.effectAlpha = 1 - t
    } else if (fx.effectType === 'flashErasure') {
      entry.effectTint = CHARA_TALK_HIGHLIGHT_TINT
      // Bright flash hold during first 30%, then dissolve to 0
      entry.effectAlpha = t < 0.3 ? 1 : 1 - (t - 0.3) / 0.7
    } else {
      entry.effectTint = SPECIAL_EFFECT_SPIRIT_ERASE_TINT
      entry.effectAlpha = 1 - t
    }
    return
  }

  if (fx.mode === 'appear') {
    entry.effectHighlight = false
    entry.effectAlpha = t
    entry.effectTint = t < 0.7 ? SPECIAL_EFFECT_APPEAR_TINT : null
    return
  }

  // mode === 'flash': highlight pulse (shadow preservation enforced by resolveEntryFinalTint)
  entry.effectTint = null
  entry.effectAlpha = 1
  const pulse = Math.sin(Math.PI * t)
  entry.effectHighlight = pulse > 0.25
}

export function finishSpecialEffectTween(
  entry: CharacterSlotState,
  fx: ActiveCharaSpecialEffectTween,
  onHide?: (entry: CharacterSlotState) => void,
): void {
  if (fx.settled) return
  fx.settled = true
  entry.specialEffectTween = null
  clearSpecialEffectChannels(entry)
  if (fx.mode === 'erase') {
    entry.baseAlpha = 0
    onHide?.(entry)
  } else if (fx.mode === 'appear') {
    entry.baseAlpha = 1
  }
  fx.resolve()
}

export function cancelChangeTween(entry: CharacterSlotState): void {
  const ch = entry.changeTween
  if (!ch) return
  finishChangeTween(entry, ch)
}

export function finishChangeTween(
  entry: CharacterSlotState,
  ch: ActiveCharaChangeTween,
): void {
  if (ch.settled) return
  ch.settled = true
  entry.changeTween = null
  if (ch.outgoingSprite.parent) {
    ch.outgoingSprite.parent.removeChild(ch.outgoingSprite)
  }
  ch.outgoingSprite.destroy()
  ch.outgoingRenderTexture?.destroy(true)
  ch.outgoingCroppedTexture?.destroy(false)
  entry.baseAlpha = ch.targetAlpha
  entry.effectAlpha = 1
  entry.hiddenByChange = false
  ch.resolve()
}

export function createEntryAlphaTween(
  entry: CharacterSlotState,
  fromAlpha: number,
  toAlpha: number,
  durationSec: number,
  getCurrent: () => CharacterSlotState | undefined,
  onHide: (e: CharacterSlotState) => void,
  onSync: (e: CharacterSlotState) => void,
): WaitHandle {
  entry.baseAlpha = fromAlpha
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })

  const tween: ActiveCharaTween = {
    slot: entry.slot,
    fromAlpha,
    toAlpha,
    durationSec,
    elapsedSec: 0,
    resolve: resolveFn,
    settled: false,
  }
  entry.tween = tween
  onSync(entry)

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.tween === tween) {
        finishCharacterTween(current, tween, onHide)
        onSync(current)
      }
    },
  }
}

export function createEntryMoveTween(
  entry: CharacterSlotState,
  toX: number,
  toY: number,
  durationSec: number,
  getCurrent: () => CharacterSlotState | undefined,
  onSync: (e: CharacterSlotState) => void,
  options?: { easing?: string; returnEasing?: string; returnToStart?: boolean },
): WaitHandle {
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })

  const moveTween: ActiveCharaMoveTween = {
    slot: entry.slot,
    fromX: entry.x,
    fromY: entry.y,
    toX,
    toY,
    durationSec,
    elapsedSec: 0,
    easing: options?.easing,
    returnEasing: options?.returnEasing,
    returnToStart: options?.returnToStart ?? false,
    resolve: resolveFn,
    settled: false,
  }
  entry.moveTween = moveTween

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.moveTween === moveTween) {
        finishCharacterMoveTween(current, moveTween)
        onSync(current)
      }
    },
  }
}

export function createEntrySpecialEffectTween(
  entry: CharacterSlotState,
  effectType: string,
  mode: CharacterSpecialEffectMode,
  durationSec: number,
  getCurrent: () => CharacterSlotState | undefined,
  onHide: (e: CharacterSlotState) => void,
  onSync: (e: CharacterSlotState) => void,
): WaitHandle {
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })

  if (mode === 'appear') {
    entry.baseAlpha = 1
  }

  const fx: ActiveCharaSpecialEffectTween = {
    slot: entry.slot,
    effectType,
    mode,
    durationSec,
    elapsedSec: 0,
    resolve: resolveFn,
    settled: false,
  }
  entry.specialEffectTween = fx
  applySpecialEffectState(entry, fx, 0)
  onSync(entry)

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.specialEffectTween === fx) {
        finishSpecialEffectTween(current, fx, onHide)
        onSync(current)
      }
    },
  }
}

export function createEntryChangeTween(
  entry: CharacterSpriteEntry,
  transition: CharacterChangeTransition,
  durationSec: number,
  fallbackParent: import('pixi.js').Container,
  renderer: import('pixi.js').Renderer | null,
  logicalWidth: number,
  talkState: CharacterTalkState,
  getCurrent: () => CharacterSpriteEntry | undefined,
  updateEntryData: (e: CharacterSlotState) => void,
  onSync: (e: CharacterSlotState) => void,
): WaitHandle {
  syncCharacterSprite(entry, logicalWidth, talkState)
  const targetAlpha = entry.baseAlpha
  const outgoingSprite = new Sprite(entry.sprite.texture)
  outgoingSprite.label = `chara:${entry.slot}:outgoing`
  outgoingSprite.anchor.copyFrom(entry.sprite.anchor)
  outgoingSprite.pivot.copyFrom(entry.sprite.pivot)
  outgoingSprite.scale.copyFrom(entry.sprite.scale)
  outgoingSprite.x = entry.sprite.x
  outgoingSprite.y = entry.sprite.y
  outgoingSprite.rotation = entry.sprite.rotation
  outgoingSprite.tint = entry.sprite.tint
  outgoingSprite.filters = entry.sprite.filters ? [...entry.sprite.filters] : null
  outgoingSprite.zIndex = entry.sprite.zIndex
  outgoingSprite.alpha = entry.sprite.alpha
  ;(entry.sprite.parent ?? fallbackParent).addChild(outgoingSprite)

  // Transfer ownership of outgoing GPU textures so composeCharacterTexture allocates fresh targets.
  const outgoingRenderTexture = entry.renderTexture
  const outgoingCroppedTexture = entry.croppedTexture
  entry.renderTexture = null
  entry.croppedTexture = null

  updateEntryData(entry)
  composeCharacterTexture(entry, renderer)

  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })

  const changeTween: ActiveCharaChangeTween = {
    slot: entry.slot,
    transition,
    targetAlpha,
    durationSec,
    elapsedSec: 0,
    outgoingSprite,
    outgoingRenderTexture,
    outgoingCroppedTexture,
    resolve: resolveFn,
    settled: false,
  }
  entry.changeTween = changeTween
  entry.effectAlpha = transition === 'fade' ? 0 : 1
  entry.hiddenByChange = transition === 'blink'
  outgoingSprite.visible = true
  syncCharacterSprite(entry, logicalWidth, talkState)

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.changeTween === changeTween) {
        finishChangeTween(current, changeTween)
        onSync(current)
      }
    },
  }
}

export { resolvedWaitHandle }

/**
 * Steps all non-looping transitions (fade, move, scale, roll, specialEffect, charaChange)
 * on `entry`, mutating only orthogonal state channels. Returns `true` if state changed.
 */
export function stepEntryTransitions(
  entry: CharacterSlotState,
  dtSec: number,
  onHide: (entry: CharacterSlotState) => void,
): boolean {
  let dirty = false

  const tween = entry.tween
  if (tween && !tween.settled) {
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    entry.baseAlpha = lerp(tween.fromAlpha, tween.toAlpha, progress)
    if (progress >= 1) {
      finishCharacterTween(entry, tween, onHide)
    }
    dirty = true
  }

  const moveTween = entry.moveTween
  if (moveTween && !moveTween.settled) {
    moveTween.elapsedSec += dtSec
    const rawProgress = Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
    // Round-trip lunge (`[charaMoveReturn]` / `[charaMoveReturnEase]`):
    // outbound 0..0.5 -> peak at 0.5 -> return 0.5..1.0.
    let eased: number
    if (moveTween.returnToStart) {
      if (rawProgress <= 0.5) {
        eased = evaluateEasing(moveTween.easing, rawProgress * 2)
      } else if (moveTween.returnEasing) {
        eased = 1 - evaluateEasing(moveTween.returnEasing, (rawProgress - 0.5) * 2)
      } else {
        eased = evaluateEasing(moveTween.easing, (1 - rawProgress) * 2)
      }
    } else {
      eased = evaluateEasing(moveTween.easing, rawProgress)
    }
    entry.x = lerp(moveTween.fromX, moveTween.toX, eased)
    entry.y = lerp(moveTween.fromY, moveTween.toY, eased)
    if (rawProgress >= 1) {
      finishCharacterMoveTween(entry, moveTween)
    }
    dirty = true
  }

  if (entry.scaleTween?.isActive) {
    entry.scaleTween.step(dtSec)
    dirty = true
  }
  if (entry.rollTween?.isActive) {
    entry.rollTween.step(dtSec)
    dirty = true
  }

  const fxTween = entry.specialEffectTween
  if (fxTween && !fxTween.settled) {
    fxTween.elapsedSec += dtSec
    const progress = Math.min(1, fxTween.elapsedSec / fxTween.durationSec)
    if (progress >= 1) {
      finishSpecialEffectTween(entry, fxTween, onHide)
    } else {
      applySpecialEffectState(entry, fxTween, progress)
    }
    dirty = true
  }

  const ch = entry.changeTween
  if (ch && !ch.settled) {
    ch.elapsedSec += dtSec
    const progress = Math.min(1, ch.elapsedSec / ch.durationSec)
    if (progress >= 1) {
      finishChangeTween(entry, ch)
    } else if (ch.transition === 'fade') {
      entry.effectAlpha = progress
      ch.outgoingSprite.alpha = ch.targetAlpha * (1 - progress)
    } else if (ch.transition === 'blink') {
      const showNew = Math.floor(progress * CHARA_CHANGE_BLINK_STEPS) % 2 === 1
      entry.hiddenByChange = !showNew
      ch.outgoingSprite.visible = !showNew
    }
    dirty = true
  }

  return dirty
}
