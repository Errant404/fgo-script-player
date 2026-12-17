import type { Container } from 'pixi.js'
import type {
  ShakeState,
  StageShakeOptions,
  WaitHandle,
} from '../../core/types.ts'

/**
 * Minimum oscillation cycle (1 frame at 60 FPS) used when a script specifies
 * `cycleSec <= 0` (e.g. `JP/9110070111:L30`), preventing division by zero.
 */
export const MIN_SHAKE_CYCLE_SEC = 1 / 60

interface ActiveShakeTween {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

/**
 * Drives stage-level camera transforms (`[shake]` / `[shakeStop]`) across the
 * background and character containers, restoring `(0, 0)` on settle or stop.
 */
export class CameraController {
  private readonly targets: readonly Container[]
  private activeShakeTween: ActiveShakeTween | null = null
  private shakeState: ShakeState = {
    active: false,
    cycleSec: 0,
    xAmp: 0,
    yAmp: 0,
    durationSec: 0,
    offsetX: 0,
    offsetY: 0,
  }

  constructor(targets: readonly Container[]) {
    this.targets = targets
  }

  startShake(options: StageShakeOptions): WaitHandle {
    const { cycleSec, xAmp, yAmp, durationSec, instant = false } = options
    const safeCycle =
      Number.isFinite(cycleSec) && cycleSec > 0 ? cycleSec : MIN_SHAKE_CYCLE_SEC
    const safeX = Math.max(0, Number.isFinite(xAmp) ? xAmp : 0)
    const safeY = Math.max(0, Number.isFinite(yAmp) ? yAmp : 0)
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    this.stopShake()

    if ((safeX === 0 && safeY === 0) || (instant && safeDuration > 0)) {
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    let resolveFn!: () => void
    const promise =
      safeDuration > 0
        ? new Promise<void>((resolve) => {
            resolveFn = resolve
          })
        : Promise.resolve()

    const tween: ActiveShakeTween = {
      cycleSec: safeCycle,
      xAmp: safeX,
      yAmp: safeY,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: safeDuration > 0 ? resolveFn : () => {},
      settled: safeDuration === 0,
    }
    this.activeShakeTween = tween
    this.applyShakeOffset(safeX, safeY, tween)

    return {
      promise,
      settleNow: () => {
        if (this.activeShakeTween === tween) {
          this.stopShake()
        }
      },
    }
  }

  stopShake(): void {
    const prev = this.activeShakeTween
    this.activeShakeTween = null
    if (prev && !prev.settled) {
      prev.settled = true
      prev.resolve()
    }
    for (const target of this.targets) {
      target.position.set(0, 0)
    }
    this.shakeState = {
      active: false,
      cycleSec: 0,
      xAmp: 0,
      yAmp: 0,
      durationSec: 0,
      offsetX: 0,
      offsetY: 0,
    }
  }

  getShakeState(): ShakeState {
    return { ...this.shakeState }
  }

  update(dtSec: number): void {
    const tween = this.activeShakeTween
    if (!tween) return
    tween.elapsedSec += dtSec
    if (tween.durationSec > 0 && tween.elapsedSec >= tween.durationSec) {
      this.stopShake()
      return
    }
    const stepIdx = Math.floor(tween.elapsedSec / tween.cycleSec)
    const signX = stepIdx % 2 === 0 ? 1 : -1
    const signY =
      tween.xAmp > 0 && tween.yAmp > 0
        ? Math.floor(stepIdx / 2) % 2 === 0
          ? 1
          : -1
        : signX
    const offsetX = tween.xAmp > 0 ? tween.xAmp * signX : 0
    const offsetY = tween.yAmp > 0 ? tween.yAmp * signY : 0
    this.applyShakeOffset(offsetX, offsetY, tween)
  }

  private applyShakeOffset(
    offsetX: number,
    offsetY: number,
    tween: ActiveShakeTween,
  ): void {
    for (const target of this.targets) {
      target.position.set(offsetX, offsetY)
    }
    this.shakeState = {
      active: true,
      cycleSec: tween.cycleSec,
      xAmp: tween.xAmp,
      yAmp: tween.yAmp,
      durationSec: tween.durationSec,
      offsetX,
      offsetY,
    }
  }

  clear(): void {
    this.stopShake()
  }

  destroy(): void {
    this.stopShake()
  }
}
