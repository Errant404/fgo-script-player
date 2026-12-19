import { Sprite } from 'pixi.js'
import type {
  CharacterChangeTransition,
  CharacterSpecialEffectMode,
  CharacterTalkState,
  WaitHandle,
} from '../../core/types.ts'
import { evaluateEasing, lerp, resolvedWaitHandle } from '../Tween.ts'
import {
  applyCharaTalkToEntry,
  CHARA_SHADOW_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  composeCharacterTexture,
  computeCharaTalkVisual,
  layoutCharacterSprite,
  resolveSpriteY,
  type ActiveCharaChangeTween,
  type ActiveCharaMoveTween,
  type ActiveCharaSpecialEffectTween,
  type ActiveCharaTween,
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
export function resolveEntryFadeTween(entry: CharacterSpriteEntry): void {
  if (entry.tween && !entry.tween.settled) {
    entry.tween.settled = true
    entry.tween.resolve()
    entry.tween = null
  }
}

/** Resolves and clears any active move tween on `entry` (restoring rest anchor for round-trip lunges). */
export function resolveEntryMoveTween(
  entry: CharacterSpriteEntry,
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
  entry: CharacterSpriteEntry,
  tween: ActiveCharaTween,
  onHide?: (entry: CharacterSpriteEntry) => void,
): void {
  if (tween.settled) return
  tween.settled = true
  entry.sprite.alpha = tween.toAlpha
  entry.sprite.visible = tween.toAlpha > 0
  if (tween.toAlpha <= 0) {
    onHide?.(entry)
  }
  entry.tween = null
  tween.resolve()
}

export function finishCharacterMoveTween(
  entry: CharacterSpriteEntry,
  moveTween: ActiveCharaMoveTween,
  logicalWidth: number,
): void {
  if (moveTween.settled) return
  moveTween.settled = true
  const finalX = moveTween.returnToStart ? moveTween.fromX : moveTween.toX
  const finalY = moveTween.returnToStart ? moveTween.fromY : moveTween.toY
  entry.x = finalX
  entry.y = finalY
  entry.sprite.x = logicalWidth / 2 + finalX + entry.shakeOffsetX
  entry.sprite.y = resolveSpriteY(entry, finalY, entry.shakeOffsetY)
  entry.moveTween = null
  moveTween.resolve()
}

export function cancelSpecialEffectTween(entry: CharacterSpriteEntry): void {
  const fx = entry.specialEffectTween
  entry.specialEffectTween = null
  if (fx && !fx.settled) {
    fx.settled = true
    fx.resolve()
  }
}

export function applySpecialEffectVisual(
  entry: CharacterSpriteEntry,
  fx: ActiveCharaSpecialEffectTween,
  progress: number,
  talkState: CharacterTalkState,
): void {
  const t = Math.max(0, Math.min(1, progress))
  if (fx.mode === 'erase') {
    entry.sprite.visible = true
    if (fx.effectType === 'darkEnemyErasure') {
      entry.sprite.tint = SPECIAL_EFFECT_DARK_ERASE_TINT
      entry.sprite.alpha = 1 - t
    } else if (fx.effectType === 'enemyErasure') {
      entry.sprite.tint = SPECIAL_EFFECT_ENEMY_ERASE_TINT
      entry.sprite.alpha = 1 - t
    } else if (fx.effectType === 'flashErasure') {
      entry.sprite.tint = CHARA_TALK_HIGHLIGHT_TINT
      // Bright flash hold during first 30%, then dissolve to 0
      entry.sprite.alpha = t < 0.3 ? 1 : 1 - (t - 0.3) / 0.7
    } else {
      entry.sprite.tint = SPECIAL_EFFECT_SPIRIT_ERASE_TINT
      entry.sprite.alpha = 1 - t
    }
    return
  }

  if (fx.mode === 'appear') {
    entry.sprite.visible = true
    entry.sprite.alpha = t
    entry.sprite.tint =
      t < 0.7
        ? SPECIAL_EFFECT_APPEAR_TINT
        : computeCharaTalkVisual(talkState, entry.slot, entry.depth).tint
    return
  }

  // mode === 'flash': luminous highlight pulse preserving sprite visibility
  entry.sprite.visible = true
  const pulse = Math.sin(Math.PI * t)
  entry.sprite.tint =
    pulse > 0.25
      ? CHARA_TALK_HIGHLIGHT_TINT
      : entry.shadow
        ? CHARA_SHADOW_TINT
        : computeCharaTalkVisual(talkState, entry.slot, entry.depth).tint
}

export function finishSpecialEffectTween(
  entry: CharacterSpriteEntry,
  fx: ActiveCharaSpecialEffectTween,
  talkState: CharacterTalkState,
  onHide?: (entry: CharacterSpriteEntry) => void,
): void {
  if (fx.settled) return
  fx.settled = true
  entry.specialEffectTween = null
  if (fx.mode === 'erase') {
    onHide?.(entry)
    entry.sprite.alpha = 0
    entry.sprite.visible = false
  } else if (fx.mode === 'appear') {
    entry.sprite.alpha = 1
    entry.sprite.visible = true
  }
  applyCharaTalkToEntry(entry, talkState)
  fx.resolve()
}

export function cancelChangeTween(entry: CharacterSpriteEntry): void {
  const ch = entry.changeTween
  if (!ch) return
  finishChangeTween(entry, ch)
}

export function finishChangeTween(
  entry: CharacterSpriteEntry,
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
  entry.sprite.alpha = ch.targetAlpha
  entry.sprite.visible = ch.targetAlpha > 0
  ch.resolve()
}

export function createEntryAlphaTween(
  entry: CharacterSpriteEntry,
  fromAlpha: number,
  toAlpha: number,
  durationSec: number,
  getCurrent: () => CharacterSpriteEntry | undefined,
  onHide: (e: CharacterSpriteEntry) => void,
): WaitHandle {
  entry.sprite.visible = true
  entry.sprite.alpha = fromAlpha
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

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.tween === tween) {
        finishCharacterTween(current, tween, onHide)
      }
    },
  }
}

export function createEntryMoveTween(
  entry: CharacterSpriteEntry,
  toX: number,
  toY: number,
  durationSec: number,
  getLogicalWidth: () => number,
  getCurrent: () => CharacterSpriteEntry | undefined,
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
        finishCharacterMoveTween(current, moveTween, getLogicalWidth())
      }
    },
  }
}

export function createEntrySpecialEffectTween(
  entry: CharacterSpriteEntry,
  effectType: string,
  mode: CharacterSpecialEffectMode,
  durationSec: number,
  talkState: CharacterTalkState,
  getCurrent: () => CharacterSpriteEntry | undefined,
  onHide: (e: CharacterSpriteEntry) => void,
): WaitHandle {
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })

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
  applySpecialEffectVisual(entry, fx, 0, talkState)

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.specialEffectTween === fx) {
        finishSpecialEffectTween(current, fx, talkState, onHide)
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
  updateEntryData: (e: CharacterSpriteEntry) => void,
): WaitHandle {
  const targetAlpha = entry.sprite.alpha
  const outgoingSprite = new Sprite(entry.sprite.texture)
  outgoingSprite.label = `chara:${entry.slot}:outgoing`
  outgoingSprite.anchor.copyFrom(entry.sprite.anchor)
  outgoingSprite.pivot.copyFrom(entry.sprite.pivot)
  outgoingSprite.scale.copyFrom(entry.sprite.scale)
  outgoingSprite.x = entry.sprite.x
  outgoingSprite.y = entry.sprite.y
  outgoingSprite.tint = entry.sprite.tint
  outgoingSprite.filters = entry.sprite.filters ? [...entry.sprite.filters] : null
  outgoingSprite.zIndex = entry.sprite.zIndex
  outgoingSprite.alpha = targetAlpha
  ;(entry.sprite.parent ?? fallbackParent).addChild(outgoingSprite)

  // Transfer ownership of outgoing GPU textures so composeCharacterTexture allocates fresh targets.
  const outgoingRenderTexture = entry.renderTexture
  const outgoingCroppedTexture = entry.croppedTexture
  entry.renderTexture = null
  entry.croppedTexture = null

  updateEntryData(entry)
  composeCharacterTexture(entry, renderer)
  layoutCharacterSprite(entry, logicalWidth, talkState)
  entry.sprite.visible = true
  entry.sprite.alpha = transition === 'fade' ? 0 : targetAlpha
  if (transition === 'blink') {
    entry.sprite.visible = false
    outgoingSprite.visible = true
  }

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

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.changeTween === changeTween) {
        finishChangeTween(current, changeTween)
      }
    },
  }
}

export { resolvedWaitHandle }

/** Steps all non-looping transitions (fade, move, scale, roll, specialEffect, charaChange) on `entry`. */
export function stepEntryTransitions(
  entry: CharacterSpriteEntry,
  dtSec: number,
  logicalWidth: number,
  talkState: CharacterTalkState,
  onHide: (entry: CharacterSpriteEntry) => void,
): void {
  const tween = entry.tween
  if (tween && !tween.settled) {
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    entry.sprite.alpha = lerp(tween.fromAlpha, tween.toAlpha, progress)
    if (progress >= 1) {
      finishCharacterTween(entry, tween, onHide)
    }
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
    entry.sprite.x = logicalWidth / 2 + entry.x + entry.shakeOffsetX
    entry.sprite.y = resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
    if (rawProgress >= 1) {
      finishCharacterMoveTween(entry, moveTween, logicalWidth)
    }
  }

  entry.scaleTween?.step(dtSec)
  entry.rollTween?.step(dtSec)

  const fxTween = entry.specialEffectTween
  if (fxTween && !fxTween.settled) {
    fxTween.elapsedSec += dtSec
    const progress = Math.min(1, fxTween.elapsedSec / fxTween.durationSec)
    if (progress >= 1) {
      finishSpecialEffectTween(entry, fxTween, talkState, onHide)
    } else {
      applySpecialEffectVisual(entry, fxTween, progress, talkState)
    }
  }

  const ch = entry.changeTween
  if (ch && !ch.settled) {
    ch.elapsedSec += dtSec
    const progress = Math.min(1, ch.elapsedSec / ch.durationSec)
    if (progress >= 1) {
      finishChangeTween(entry, ch)
    } else if (ch.transition === 'fade') {
      entry.sprite.alpha = ch.targetAlpha * progress
      ch.outgoingSprite.alpha = ch.targetAlpha * (1 - progress)
    } else if (ch.transition === 'blink') {
      const showNew = Math.floor(progress * CHARA_CHANGE_BLINK_STEPS) % 2 === 1
      entry.sprite.visible = showNew
      ch.outgoingSprite.visible = !showNew
    }
  }
}
