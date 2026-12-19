import { BlurFilter } from 'pixi.js'
import { attachFilter, detachFilter } from './stageFilter.ts'
import type {
  StageSubBlurOptions,
  StageSubCameraMoveOptions,
  StageSubCameraRollMoveOptions,
  StageSubRenderMoveOptions,
  StageSubRenderMoveScaleOptions,
  StageSubRenderShakeOptions,
  StageSubStretchoutOptions,
  WaitHandle,
} from '../../core/types.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import {
  type SubCameraChannelRuntime,
  type SubRenderShakeState,
  syncChannelFilterUniforms,
} from './subCameraShader.ts'

// Maps FGO `[subBlur]`/`[subBlur2]` strength (0..4) to PixiJS v8 BlurFilter pixel radius.
const SUB_BLUR_STRENGTH_TO_PX = 2
// PixiJS v8 BlurFilter pass count (4 passes for smooth Gaussian falloff).
const SUB_BLUR_FILTER_QUALITY = 4

/**
 * Applies channel-level render offset, scale, and shake to `ch.container` and
 * keeps shader mask uniforms synchronized.
 */
export function applyChannelTransform(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  const cx = logicalWidth * 0.5
  const cy = logicalHeight * 0.5
  const totalX = ch.x + ch.shakeOffsetX
  const totalY = ch.y + ch.shakeOffsetY
  ch.container.scale.set(ch.scale)
  ch.container.position.set(
    cx + totalX - cx * ch.scale,
    cy - totalY - cy * ch.scale,
  )
  syncChannelFilterUniforms(ch, logicalWidth, logicalHeight)
}

/**
 * Applies sub-camera pan, zoom, stretch, and pivot-offset roll to
 * `ch.contentContainer` without shifting the outer mask frame.
 */
export function applySubCameraTransform(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  const cx = logicalWidth * 0.5
  const cy = logicalHeight * 0.5
  const px = cx + ch.camRollPivotX
  const py = cy - ch.camRollPivotY
  const combinedScale = Math.max(0.01, ch.camScale * ch.stretchScale)
  ch.contentContainer.pivot.set(px, py)
  ch.contentContainer.position.set(
    px - ch.camX * combinedScale,
    py + ch.camY * combinedScale,
  )
  ch.contentContainer.scale.set(combinedScale)
  ch.contentContainer.rotation = -(ch.camRollDeg * Math.PI) / 180
}

/**
 * Applies or updates the PixiJS v8 `BlurFilter` on `ch.contentContainer`.
 */
export function applySubBlurStrength(ch: SubCameraChannelRuntime): void {
  if (typeof document === 'undefined') return
  if (!ch.blurFilter) {
    ch.blurFilter = new BlurFilter({
      strength: ch.blurStrength * SUB_BLUR_STRENGTH_TO_PX,
      quality: SUB_BLUR_FILTER_QUALITY,
    })
    attachFilter(ch.contentContainer, ch.blurFilter)
  } else {
    ch.blurFilter.strength = ch.blurStrength * SUB_BLUR_STRENGTH_TO_PX
  }
}

/**
 * Destroys and detaches any active `BlurFilter` on `ch.contentContainer`.
 */
export function teardownSubBlurFilter(ch: SubCameraChannelRuntime): void {
  ch.blurType = null
  ch.blurStrength = 0
  if (ch.blurFilter) {
    detachFilter(ch.contentContainer, ch.blurFilter)
    ch.blurFilter.destroy()
    ch.blurFilter = null
  }
}

/**
 * Stops an active sub-render shake oscillation and resets shake offsets to 0.
 */
export function stopChannelShake(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  if (ch.shake && !ch.shake.settled) {
    ch.shake.settled = true
    ch.shake.resolve()
  }
  ch.shake = null
  if (ch.shakeOffsetX !== 0 || ch.shakeOffsetY !== 0) {
    ch.shakeOffsetX = 0
    ch.shakeOffsetY = 0
    applyChannelTransform(ch, logicalWidth, logicalHeight)
  }
}

/**
 * Advances active sub-render shake oscillation by `dtSec`.
 */
export function stepChannelShake(
  ch: SubCameraChannelRuntime,
  dtSec: number,
  logicalWidth: number,
  logicalHeight: number,
): void {
  const shake = ch.shake
  if (!shake || shake.settled) return
  shake.elapsedSec += dtSec
  if (shake.durationSec > 0 && shake.elapsedSec >= shake.durationSec) {
    stopChannelShake(ch, logicalWidth, logicalHeight)
    return
  }
  shake.phaseSec += dtSec
  const angle = (shake.phaseSec / shake.cycleSec) * Math.PI * 2
  ch.shakeOffsetX = Math.sin(angle) * shake.xAmp
  ch.shakeOffsetY = Math.cos(angle * 1.3) * shake.yAmp
  applyChannelTransform(ch, logicalWidth, logicalHeight)
}

/**
 * Cancels all SubCamera camera-move, roll, blur, and stretch tweens and
 * restores neutral transform/blur state on `ch`.
 */
export function resetSubCameraEffects(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  ch.camMoveTween?.cancel()
  ch.camMoveTween = null
  ch.camRollTween?.cancel()
  ch.camRollTween = null
  ch.blurTween?.cancel()
  ch.blurTween = null
  ch.stretchTween?.cancel()
  ch.stretchTween = null
  teardownSubBlurFilter(ch)
  ch.camX = 0
  ch.camY = 0
  ch.camScale = 1
  ch.camRollDeg = 0
  ch.camRollPivotX = 0
  ch.camRollPivotY = 0
  ch.stretchScale = 1
  applySubCameraTransform(ch, logicalWidth, logicalHeight)
}

export function tweenSubRenderMove(
  ch: SubCameraChannelRuntime,
  options: StageSubRenderMoveOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.moveTween?.cancel()
  ch.moveTween = null

  const startX = ch.x
  const startY = ch.y
  const targetX = options.x
  const targetY = options.y
  const durationSec = Math.max(0, options.durationSec)

  if (options.instant || durationSec === 0) {
    ch.x = targetX
    ch.y = targetY
    applyChannelTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const tween = new Tween({
    durationSec,
    easing: options.easing,
    onUpdate: (t) => {
      ch.x = lerp(startX, targetX, t)
      ch.y = lerp(startY, targetY, t)
      applyChannelTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.moveTween = null
    },
  })
  ch.moveTween = tween
  return tween.toWaitHandle()
}

export function tweenSubRenderScale(
  ch: SubCameraChannelRuntime,
  options: StageSubRenderMoveScaleOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.scaleTween?.cancel()
  ch.scaleTween = null

  const startScale = ch.scale
  const targetScale =
    Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
  const durationSec = Math.max(0, options.durationSec)

  if (options.instant || durationSec === 0) {
    ch.scale = targetScale
    applyChannelTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const tween = new Tween({
    durationSec,
    easing: options.easing,
    onUpdate: (t) => {
      ch.scale = lerp(startScale, targetScale, t)
      applyChannelTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.scaleTween = null
    },
  })
  ch.scaleTween = tween
  return tween.toWaitHandle()
}

export function startSubRenderShakeHandle(
  ch: SubCameraChannelRuntime,
  options: StageSubRenderShakeOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  stopChannelShake(ch, logicalWidth, logicalHeight)

  const cycleSec = Math.max(0.01, options.cycleSec)
  const durationSec = Math.max(0, options.durationSec)
  if (options.instant || (options.xAmp === 0 && options.yAmp === 0)) {
    ch.shakeOffsetX = 0
    ch.shakeOffsetY = 0
    applyChannelTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })
  const state: SubRenderShakeState = {
    cycleSec,
    xAmp: options.xAmp,
    yAmp: options.yAmp,
    durationSec,
    elapsedSec: 0,
    phaseSec: 0,
    resolve: resolveFn,
    settled: false,
  }
  ch.shake = state

  return {
    promise,
    settleNow: () => {
      if (ch.shake === state) {
        stopChannelShake(ch, logicalWidth, logicalHeight)
      }
    },
  }
}

export function tweenSubCameraMove(
  ch: SubCameraChannelRuntime,
  options: StageSubCameraMoveOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.camMoveTween?.cancel()
  ch.camMoveTween = null

  const durationSec = Math.max(0, options.durationSec)
  const targetScale = Math.max(0.01, options.scale)

  if (options.instant || durationSec === 0) {
    ch.camX = options.x
    ch.camY = options.y
    ch.camScale = targetScale
    applySubCameraTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const fromX = ch.camX
  const fromY = ch.camY
  const fromScale = ch.camScale
  const tween = new Tween({
    durationSec,
    easing: options.easing,
    onUpdate: (t) => {
      ch.camX = lerp(fromX, options.x, t)
      ch.camY = lerp(fromY, options.y, t)
      ch.camScale = lerp(fromScale, targetScale, t)
      applySubCameraTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.camMoveTween = null
    },
  })
  ch.camMoveTween = tween
  return tween.toWaitHandle()
}

export function tweenSubCameraHome(
  ch: SubCameraChannelRuntime,
  durationSec: number,
  instant: boolean | undefined,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.camMoveTween?.cancel()
  ch.camMoveTween = null
  ch.camRollTween?.cancel()
  ch.camRollTween = null

  const safeDuration = Math.max(0, durationSec)
  if (instant || safeDuration === 0) {
    ch.camX = 0
    ch.camY = 0
    ch.camScale = 1
    ch.camRollDeg = 0
    ch.camRollPivotX = 0
    ch.camRollPivotY = 0
    applySubCameraTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const fromX = ch.camX
  const fromY = ch.camY
  const fromScale = ch.camScale
  const fromRoll = ch.camRollDeg
  const tween = new Tween({
    durationSec: safeDuration,
    onUpdate: (t) => {
      ch.camX = lerp(fromX, 0, t)
      ch.camY = lerp(fromY, 0, t)
      ch.camScale = lerp(fromScale, 1, t)
      ch.camRollDeg = lerp(fromRoll, 0, t)
      applySubCameraTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.camRollPivotX = 0
      ch.camRollPivotY = 0
      applySubCameraTransform(ch, logicalWidth, logicalHeight)
      ch.camMoveTween = null
    },
  })
  ch.camMoveTween = tween
  return tween.toWaitHandle()
}

export function tweenSubCameraRollMove(
  ch: SubCameraChannelRuntime,
  options: StageSubCameraRollMoveOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.camRollTween?.cancel()
  ch.camRollTween = null

  const durationSec = Math.max(0, options.durationSec)
  if (options.instant || durationSec === 0) {
    ch.camRollDeg = options.angleDeg
    applySubCameraTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const fromRoll = ch.camRollDeg
  const tween = new Tween({
    durationSec,
    onUpdate: (t) => {
      ch.camRollDeg = lerp(fromRoll, options.angleDeg, t)
      applySubCameraTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.camRollTween = null
    },
  })
  ch.camRollTween = tween
  return tween.toWaitHandle()
}

export function tweenSubBlur(
  ch: SubCameraChannelRuntime,
  options: StageSubBlurOptions,
): WaitHandle {
  ch.blurTween?.cancel()
  ch.blurTween = null

  const safeDuration = Math.max(0, options.durationSec)
  const safeStrength = Math.max(0, options.strength)

  if (safeStrength <= 0 && (options.instant || safeDuration === 0)) {
    teardownSubBlurFilter(ch)
    return resolvedWaitHandle()
  }

  ch.blurType = options.type
  if (options.instant || safeDuration === 0) {
    ch.blurStrength = safeStrength
    applySubBlurStrength(ch)
    return resolvedWaitHandle()
  }

  const fromStrength = ch.blurStrength
  const tween = new Tween({
    durationSec: safeDuration,
    onUpdate: (t) => {
      ch.blurStrength = lerp(fromStrength, safeStrength, t)
      applySubBlurStrength(ch)
    },
    onComplete: () => {
      ch.blurTween = null
      if (ch.blurStrength <= 0) {
        teardownSubBlurFilter(ch)
      }
    },
  })
  ch.blurTween = tween
  applySubBlurStrength(ch)
  return tween.toWaitHandle()
}

export function tweenSubBlurClear(
  ch: SubCameraChannelRuntime,
  durationSec: number,
  instant?: boolean,
): WaitHandle {
  ch.blurTween?.cancel()
  ch.blurTween = null

  const safeDuration = Math.max(0, durationSec)
  if (instant || safeDuration === 0 || ch.blurStrength <= 0) {
    teardownSubBlurFilter(ch)
    return resolvedWaitHandle()
  }

  const fromStrength = ch.blurStrength
  const tween = new Tween({
    durationSec: safeDuration,
    onUpdate: (t) => {
      ch.blurStrength = lerp(fromStrength, 0, t)
      applySubBlurStrength(ch)
    },
    onComplete: () => {
      ch.blurTween = null
      teardownSubBlurFilter(ch)
    },
  })
  ch.blurTween = tween
  return tween.toWaitHandle()
}

export function tweenSubStretchout(
  ch: SubCameraChannelRuntime,
  options: StageSubStretchoutOptions,
  logicalWidth: number,
  logicalHeight: number,
): WaitHandle {
  ch.stretchTween?.cancel()
  ch.stretchTween = null

  const safeDuration = Math.max(0, options.durationSec)
  const targetScale = Math.max(0.01, options.scale)

  if (options.instant || safeDuration === 0) {
    ch.stretchScale = targetScale
    applySubCameraTransform(ch, logicalWidth, logicalHeight)
    return resolvedWaitHandle()
  }

  const fromScale = ch.stretchScale
  const tween = new Tween({
    durationSec: safeDuration,
    onUpdate: (t) => {
      ch.stretchScale = lerp(fromScale, targetScale, t)
      applySubCameraTransform(ch, logicalWidth, logicalHeight)
    },
    onComplete: () => {
      ch.stretchTween = null
    },
  })
  ch.stretchTween = tween
  return tween.toWaitHandle()
}
