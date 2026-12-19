import type {
  CharacterFadeTimeLoopStep,
  CharacterRelativeLoopKeyframe,
  WaitHandle,
} from '../../core/types.ts'
import { evaluateEasing, lerp, resolvedWaitHandle } from '../Tween.ts'
import type {
  ActiveCharaFadeTimeLoop,
  ActiveCharaRelativeLoopMove,
  ActiveCharaShakeTween,
  CharacterSlotState,
} from './characterSlot.ts'

export function applyEntryShakeOffset(
  entry: CharacterSlotState,
  shake: ActiveCharaShakeTween,
): void {
  const stepIdx = Math.floor(shake.elapsedSec / shake.cycleSec)
  const signX = stepIdx % 2 === 0 ? 1 : -1
  const signY =
    shake.xAmp > 0 && shake.yAmp > 0
      ? Math.floor(stepIdx / 2) % 2 === 0
        ? 1
        : -1
      : signX
  entry.shakeOffsetX = shake.xAmp > 0 ? shake.xAmp * signX : 0
  entry.shakeOffsetY = shake.yAmp > 0 ? shake.yAmp * signY : 0
}

export function stopEntryShake(entry: CharacterSlotState): void {
  const shake = entry.shakeTween
  entry.shakeTween = null
  entry.shakeOffsetX = 0
  entry.shakeOffsetY = 0
  if (shake && !shake.settled) {
    shake.settled = true
    shake.resolve()
  }
}

export function cancelRelativeLoopMove(
  entry: CharacterSlotState,
  restoreAnchor: boolean,
): void {
  const loop = entry.relativeLoopMove
  if (!loop) return
  entry.relativeLoopMove = null
  if (restoreAnchor) {
    entry.x = loop.anchorX
    entry.y = loop.anchorY
  }
  if (!loop.settled) {
    loop.settled = true
    loop.resolve()
  }
}

export function finishRelativeLoopMove(
  entry: CharacterSlotState,
  loop: ActiveCharaRelativeLoopMove,
): void {
  if (loop.settled) return
  loop.settled = true
  entry.relativeLoopMove = null
  const last = loop.keyframes[loop.keyframes.length - 1]
  entry.x = loop.anchorX + (last?.dx ?? 0)
  entry.y = loop.anchorY + (last?.dy ?? 0)
  loop.resolve()
}

export function stepRelativeLoopMove(
  entry: CharacterSlotState,
  loop: ActiveCharaRelativeLoopMove,
  dtSec: number,
): void {
  let remaining = Math.max(0, dtSec)
  while (remaining > 0 && !loop.settled) {
    const seg = loop.keyframes[loop.segmentIndex]
    const targetX = loop.anchorX + seg.dx
    const targetY = loop.anchorY + seg.dy
    const dur = Math.max(0, seg.durationSec)

    if (dur <= 0 || loop.segmentElapsedSec + remaining >= dur) {
      const consumed = Math.max(0, dur - loop.segmentElapsedSec)
      remaining -= consumed
      entry.x = targetX
      entry.y = targetY
      loop.segmentFromX = targetX
      loop.segmentFromY = targetY
      loop.segmentElapsedSec = 0
      loop.segmentIndex += 1

      if (loop.segmentIndex >= loop.keyframes.length) {
        loop.segmentIndex = 0
        loop.completedLoops += 1
        if (loop.loopCount > 0 && loop.completedLoops >= loop.loopCount) {
          finishRelativeLoopMove(entry, loop)
          return
        }
      }
      if (dur <= 0 && loop.keyframes.every((k) => k.durationSec <= 0)) {
        finishRelativeLoopMove(entry, loop)
        return
      }
    } else {
      loop.segmentElapsedSec += remaining
      remaining = 0
      const t = Math.min(1, loop.segmentElapsedSec / dur)
      const eased = evaluateEasing(loop.easing, t)
      entry.x = lerp(loop.segmentFromX, targetX, eased)
      entry.y = lerp(loop.segmentFromY, targetY, eased)
    }
  }
}

export function cancelFadeTimeLoop(entry: CharacterSlotState): void {
  const loop = entry.fadeTimeLoop
  if (!loop) return
  entry.fadeTimeLoop = null
  if (!loop.settled) {
    loop.settled = true
    loop.resolve()
  }
}

export function finishFadeTimeLoop(
  entry: CharacterSlotState,
  loop: ActiveCharaFadeTimeLoop,
): void {
  if (loop.settled) return
  loop.settled = true
  entry.fadeTimeLoop = null
  const last = loop.steps[loop.steps.length - 1]
  entry.baseAlpha = last ? last.alpha : entry.baseAlpha
  loop.resolve()
}

export function stepFadeTimeLoop(
  entry: CharacterSlotState,
  loop: ActiveCharaFadeTimeLoop,
  dtSec: number,
): void {
  let remaining = Math.max(0, dtSec)
  while (remaining > 0 && !loop.settled) {
    const step = loop.steps[loop.stepIndex]
    const dur = step.durationSec
    if (dur <= 0 || loop.stepElapsedSec + remaining >= dur) {
      const consumed = Math.max(0, dur - loop.stepElapsedSec)
      remaining -= consumed
      entry.baseAlpha = step.alpha
      loop.stepFromAlpha = step.alpha
      loop.stepElapsedSec = 0
      loop.stepIndex += 1

      if (loop.stepIndex >= loop.steps.length) {
        loop.stepIndex = 0
        loop.completedLoops += 1
        if (loop.loopCount > 0 && loop.completedLoops >= loop.loopCount) {
          finishFadeTimeLoop(entry, loop)
          return
        }
      }
      if (dur <= 0 && loop.steps.every((s) => s.durationSec <= 0)) {
        finishFadeTimeLoop(entry, loop)
        return
      }
    } else {
      loop.stepElapsedSec += remaining
      remaining = 0
      const t = Math.min(1, loop.stepElapsedSec / dur)
      entry.baseAlpha = lerp(loop.stepFromAlpha, step.alpha, t)
    }
  }
}

export function startEntryShake(
  entry: CharacterSlotState,
  cycleSec: number,
  xAmp: number,
  yAmp: number,
  durationSec: number,
  getCurrent: () => CharacterSlotState | undefined,
  onSync: (entry: CharacterSlotState) => void,
): WaitHandle {
  let resolveFn = () => {}
  const promise =
    durationSec > 0
      ? new Promise<void>((resolve) => {
          resolveFn = resolve
        })
      : Promise.resolve()

  const shakeTween: ActiveCharaShakeTween = {
    slot: entry.slot,
    cycleSec,
    xAmp,
    yAmp,
    durationSec,
    elapsedSec: 0,
    resolve: resolveFn,
    settled: false,
  }
  entry.shakeTween = shakeTween
  applyEntryShakeOffset(entry, shakeTween)
  onSync(entry)

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.shakeTween === shakeTween) {
        stopEntryShake(current)
        onSync(current)
      }
    },
  }
}

export function createRelativeLoopMoveWait(
  entry: CharacterSlotState,
  keyframes: CharacterRelativeLoopKeyframe[],
  loopCount: number,
  easing: string | undefined,
  getCurrent: () => CharacterSlotState | undefined,
  onSync: (entry: CharacterSlotState) => void,
): WaitHandle {
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })
  const anchorX = entry.x
  const anchorY = entry.y
  const loopState: ActiveCharaRelativeLoopMove = {
    slot: entry.slot,
    anchorX,
    anchorY,
    keyframes: keyframes.map((k) => ({ ...k })),
    loopCount,
    completedLoops: 0,
    segmentIndex: 0,
    segmentFromX: anchorX,
    segmentFromY: anchorY,
    segmentElapsedSec: 0,
    easing,
    resolve: resolveFn,
    settled: false,
  }
  entry.relativeLoopMove = loopState

  if (loopCount === 0) {
    resolveFn()
    return resolvedWaitHandle()
  }

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.relativeLoopMove === loopState) {
        finishRelativeLoopMove(current, loopState)
        onSync(current)
      }
    },
  }
}

export function createFadeTimeLoopWait(
  entry: CharacterSlotState,
  steps: CharacterFadeTimeLoopStep[],
  loopCount: number,
  getCurrent: () => CharacterSlotState | undefined,
  onSync: (entry: CharacterSlotState) => void,
): WaitHandle {
  let resolveFn!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve
  })
  const loopState: ActiveCharaFadeTimeLoop = {
    slot: entry.slot,
    steps: steps.map((s) => ({
      durationSec: Math.max(0, s.durationSec),
      alpha: Math.max(0, Math.min(1, s.alpha)),
    })),
    loopCount,
    completedLoops: 0,
    stepIndex: 0,
    stepFromAlpha: entry.baseAlpha,
    stepElapsedSec: 0,
    resolve: resolveFn,
    settled: false,
  }
  entry.fadeTimeLoop = loopState

  if (loopCount === 0) {
    resolveFn()
    return resolvedWaitHandle()
  }

  return {
    promise,
    settleNow: () => {
      const current = getCurrent()
      if (current && current.fadeTimeLoop === loopState) {
        finishFadeTimeLoop(current, loopState)
        onSync(current)
      }
    },
  }
}

/**
 * Steps all continuous/looping animations (rollAxisLoop, shake, relativeLoopMove, fadeTimeLoop)
 * on `entry`, mutating only orthogonal state channels. Returns `true` if state changed.
 */
export function stepEntryLoops(
  entry: CharacterSlotState,
  dtSec: number,
  onPersistRoll: (entry: CharacterSlotState) => void,
): boolean {
  let dirty = false

  if (entry.rollAxisLoop) {
    const deltaDeg = entry.rollAxisLoop.degPerSec * dtSec
    if (entry.rollAxisLoop.axis === 'x') entry.rollAxisXDeg += deltaDeg
    else if (entry.rollAxisLoop.axis === 'y') entry.rollAxisYDeg += deltaDeg
    else entry.rollDeg += deltaDeg
    onPersistRoll(entry)
    dirty = true
  }

  const shakeTween = entry.shakeTween
  if (shakeTween && !shakeTween.settled) {
    shakeTween.elapsedSec += dtSec
    if (
      shakeTween.durationSec > 0 &&
      shakeTween.elapsedSec >= shakeTween.durationSec
    ) {
      stopEntryShake(entry)
    } else {
      applyEntryShakeOffset(entry, shakeTween)
    }
    dirty = true
  }

  if (entry.relativeLoopMove && !entry.relativeLoopMove.settled) {
    stepRelativeLoopMove(entry, entry.relativeLoopMove, dtSec)
    dirty = true
  }
  if (entry.fadeTimeLoop && !entry.fadeTimeLoop.settled) {
    stepFadeTimeLoop(entry, entry.fadeTimeLoop, dtSec)
    dirty = true
  }

  return dirty
}
