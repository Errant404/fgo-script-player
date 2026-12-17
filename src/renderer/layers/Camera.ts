import { ColorMatrixFilter, type Container } from 'pixi.js'
import type {
  CameraFilterSpec,
  CameraState,
  ShakeState,
  StageCameraMoveOptions,
  StageShakeOptions,
  WaitHandle,
} from '../../core/types.ts'

/**
 * Minimum oscillation cycle (1 frame at 60 FPS) used when a script specifies
 * `cycleSec <= 0` (e.g. `JP/9110070111:L30`), preventing division by zero.
 */
export const MIN_SHAKE_CYCLE_SEC = 1 / 60

// Default FGO 16:9 logical stage dimensions (1024x576) for camera center pivot.
const DEFAULT_STAGE_WIDTH = 1024
const DEFAULT_STAGE_HEIGHT = 576
// W3C CSS Color Module Level 4 named `darkred` (#8B0000) for `[cameraFilter darkred]`.
const CSS_DARKRED_HEX = 0x8b0000
// Procedural contrast boost for ColorMatrixFilter approximation of `[cameraFilter aberration]`.
const ABERRATION_CONTRAST_AMOUNT = 0.25

interface ActiveShakeTween {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveCameraMoveTween {
  fromX: number
  fromY: number
  fromScale: number
  toX: number
  toY: number
  toScale: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

/**
 * Drives stage-level camera transforms (`[cameraMove]`, `[shake]`, `[shakeStop]`)
 * across the background and character containers, composing pan/zoom cleanly with
 * shake offsets and restoring identity on clear.
 */
export class CameraController {
  private readonly targets: readonly Container[]
  private logicalWidth: number
  private logicalHeight: number

  private cameraX = 0
  private cameraY = 0
  private cameraScale = 1
  private activeMoveTween: ActiveCameraMoveTween | null = null
  private activeFilter: CameraFilterSpec | null = null
  private colorFilter: ColorMatrixFilter | null = null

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

  constructor(
    targets: readonly Container[],
    logicalWidth = DEFAULT_STAGE_WIDTH,
    logicalHeight = DEFAULT_STAGE_HEIGHT,
  ) {
    this.targets = targets
    this.logicalWidth = logicalWidth
    this.logicalHeight = logicalHeight
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    this.applyTransform()
  }

  moveCamera(options: StageCameraMoveOptions): WaitHandle {
    const { x, y, scale, durationSec, instant = false } = options
    const targetX = Number.isFinite(x) ? x : this.cameraX
    const targetY = Number.isFinite(y) ? y : this.cameraY
    const targetScale =
      scale !== undefined && Number.isFinite(scale) && scale > 0
        ? scale
        : this.cameraScale
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    if (this.activeMoveTween && !this.activeMoveTween.settled) {
      this.activeMoveTween.settled = true
      this.activeMoveTween.resolve()
      this.activeMoveTween = null
    }

    if (instant || safeDuration <= 0) {
      this.cameraX = targetX
      this.cameraY = targetY
      this.cameraScale = targetScale
      this.applyTransform()
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveCameraMoveTween = {
      fromX: this.cameraX,
      fromY: this.cameraY,
      fromScale: this.cameraScale,
      toX: targetX,
      toY: targetY,
      toScale: targetScale,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    this.activeMoveTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeMoveTween === tween) {
          this.finishMoveTween(tween)
        }
      },
    }
  }

  getCameraState(): CameraState {
    const tween = this.activeMoveTween
    const transitioning = Boolean(tween && !tween.settled)
    const progress =
      transitioning && tween && tween.durationSec > 0
        ? Math.min(1, tween.elapsedSec / tween.durationSec)
        : 1
    return {
      x: this.cameraX,
      y: this.cameraY,
      scale: this.cameraScale,
      transitioning,
      progress,
      filter: this.activeFilter
        ? {
            type: this.activeFilter.type,
            ...(this.activeFilter.offsets ? { offsets: [...this.activeFilter.offsets] } : {}),
          }
        : null,
    }
  }

  setFilter(filter: CameraFilterSpec | null): void {
    if (this.colorFilter) {
      for (const target of this.targets) {
        target.filters = null
      }
      this.colorFilter.destroy()
      this.colorFilter = null
    }

    if (!filter || filter.type === 'normal') {
      this.activeFilter = null
      return
    }

    this.activeFilter = {
      type: filter.type,
      ...(filter.offsets ? { offsets: [...filter.offsets] } : {}),
    }

    // Headless Node unit tests have no DOM/WebGL canvas for PixiJS Filter compilation.
    if (typeof document === 'undefined') {
      return
    }

    const cm = new ColorMatrixFilter()
    switch (filter.type) {
      case 'gray':
        cm.desaturate()
        break
      case 'sepia':
        cm.sepia(false)
        break
      case 'inversion':
        cm.negative(false)
        break
      case 'darkred':
        // PixiJS `_loadMatrix(m, true)` right-multiplies (`current * m`), so
        // `saturate(-1, true)` desaturates the source pixel first, then
        // `tint(CSS_DARKRED_HEX)` washes luminance into W3C `darkred` (#8B0000).
        cm.tint(CSS_DARKRED_HEX, false)
        cm.saturate(-1, true)
        break
      case 'aberration':
        cm.contrast(ABERRATION_CONTRAST_AMOUNT, false)
        break
    }

    this.colorFilter = cm
    for (const target of this.targets) {
      target.filters = [cm]
    }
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
    this.shakeState = {
      active: false,
      cycleSec: 0,
      xAmp: 0,
      yAmp: 0,
      durationSec: 0,
      offsetX: 0,
      offsetY: 0,
    }
    this.applyTransform()
  }

  getShakeState(): ShakeState {
    return { ...this.shakeState }
  }

  update(dtSec: number): void {
    const moveTween = this.activeMoveTween
    if (moveTween && !moveTween.settled) {
      moveTween.elapsedSec += dtSec
      const t = Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
      this.cameraX = moveTween.fromX + (moveTween.toX - moveTween.fromX) * t
      this.cameraY = moveTween.fromY + (moveTween.toY - moveTween.fromY) * t
      this.cameraScale =
        moveTween.fromScale + (moveTween.toScale - moveTween.fromScale) * t
      if (t >= 1) {
        this.finishMoveTween(moveTween)
      } else {
        this.applyTransform()
      }
    }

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

  private finishMoveTween(tween: ActiveCameraMoveTween): void {
    if (tween.settled) return
    tween.settled = true
    this.activeMoveTween = null
    this.cameraX = tween.toX
    this.cameraY = tween.toY
    this.cameraScale = tween.toScale
    this.applyTransform()
    tween.resolve()
  }

  private applyShakeOffset(
    offsetX: number,
    offsetY: number,
    tween: ActiveShakeTween,
  ): void {
    this.shakeState = {
      active: true,
      cycleSec: tween.cycleSec,
      xAmp: tween.xAmp,
      yAmp: tween.yAmp,
      durationSec: tween.durationSec,
      offsetX,
      offsetY,
    }
    this.applyTransform()
  }

  private applyTransform(): void {
    const sx = this.shakeState.offsetX
    const sy = this.shakeState.offsetY
    const isIdentityCamera =
      this.cameraX === 0 && this.cameraY === 0 && this.cameraScale === 1
    if (isIdentityCamera) {
      for (const target of this.targets) {
        target.pivot.set(0, 0)
        target.scale.set(1, 1)
        target.position.set(sx, sy)
      }
      return
    }
    const cx = this.logicalWidth / 2
    const cy = this.logicalHeight / 2
    for (const target of this.targets) {
      target.pivot.set(cx, cy)
      target.scale.set(this.cameraScale, this.cameraScale)
      // FGO Unity coords: +X right, +Y up (invert Y for PixiJS screen space).
      target.position.set(cx + this.cameraX + sx, cy - this.cameraY + sy)
    }
  }

  clear(): void {
    if (this.activeMoveTween && !this.activeMoveTween.settled) {
      this.activeMoveTween.settled = true
      this.activeMoveTween.resolve()
      this.activeMoveTween = null
    }
    this.cameraX = 0
    this.cameraY = 0
    this.cameraScale = 1
    this.setFilter(null)
    this.stopShake()
  }

  destroy(): void {
    this.clear()
  }
}
