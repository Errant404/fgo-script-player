import {
  BlurFilter,
  ColorMatrixFilter,
  Filter,
  GlProgram,
  type Container,
} from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import type {
  BlurState,
  BlurType,
  CameraFilterSpec,
  CameraState,
  DistortionState,
  ShakeState,
  StageBlurOptions,
  StageCameraMoveOptions,
  StageCameraRollOptions,
  StageDistortionOptions,
  StageShakeOptions,
  StageStretchOptions,
  StretchState,
  WaitHandle,
} from '../core/types.ts'
import type { StageLayer } from './StageLayer.ts'
import { lerp, resolvedWaitHandle, Tween } from './Tween.ts'

/**
 * Minimum oscillation cycle (1 frame at 60 FPS) used when a script specifies
 * `cycleSec <= 0` (e.g. `JP/9110070111:L30`), preventing division by zero.
 */
export const MIN_SHAKE_CYCLE_SEC = 1 / 60

// W3C CSS Color Module Level 4 named `darkred` (#8B0000) for `[cameraFilter darkred]`.
const CSS_DARKRED_HEX = 0x8b0000
// Procedural contrast boost for ColorMatrixFilter approximation of `[cameraFilter aberration]`.
const ABERRATION_CONTRAST_AMOUNT = 0.25
// Maps FGO `[blur]` strength (0..5 across 1,671 JP corpus hits) to PixiJS v8 BlurFilter pixel radius (0..10px).
const BLUR_STRENGTH_TO_PX = 2
// PixiJS v8 BlurFilter default pass count (4 passes for smooth Gaussian falloff).
const BLUR_FILTER_QUALITY = 4

// PixiJS v8 GLSL ES 3.00 radial swirl distortion shader for `[distortionstart]` / `[distortionstop]`.
const DISTORTION_VERTEX = `
  in vec2 aPosition;
  out vec2 vTextureCoord;
  out vec2 vLocalUV;
  out vec2 vUvScale;

  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;

  void main(void) {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vec2 uvScale = uOutputFrame.zw * uInputSize.zw;
    vTextureCoord = aPosition * uvScale;
    vLocalUV = aPosition;
    vUvScale = uvScale;
  }
`

const DISTORTION_FRAGMENT = `
  in vec2 vTextureCoord;
  in vec2 vLocalUV;
  in vec2 vUvScale;
  out vec4 finalColor;

  uniform sampler2D uTexture;
  uniform float uCenterX;
  uniform float uCenterY;
  uniform float uStrength;
  uniform float uScale;
  uniform float uAngleRad;
  uniform float uProgress;

  void main(void) {
    float radius = max(0.001, uScale);
    vec2 center = vec2(uCenterX, uCenterY);
    vec2 delta = vLocalUV - center;
    float dist = length(delta);
    vec2 warpedLocal = vLocalUV;
    if (dist < radius && uProgress > 0.0) {
      float pct = (radius - dist) / radius;
      float radialScale = 1.0 - clamp(uStrength * 0.12, -0.8, 0.8) * pct * pct * uProgress;
      float theta = pct * pct * uAngleRad * max(0.25, abs(uStrength)) * uProgress;
      float s = sin(theta);
      float c = cos(theta);
      vec2 scaled = delta * radialScale;
      vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
      warpedLocal = clamp(center + rotated, 0.0, 1.0);
    }
    vec2 sampleCoord = warpedLocal * vUvScale;
    finalColor = texture(uTexture, sampleCoord);
  }
`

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
 * Cross-layer stage camera controller (`[cameraMove]`, `[cameraHome]`,
 * `[cameraFilter]`, `[shake]`, `[shakeStop]`). Applies pan/zoom, shake offsets,
 * and shared color filters across background, background-effect, and character
 * containers while keeping UI and top overlays undisturbed.
 */
export class CameraController implements StageLayer {
  private readonly targets: Container[]
  private logicalWidth: number
  private logicalHeight: number

  private cameraX = 0
  private cameraY = 0
  private cameraScale = 1
  private cameraRollDeg = 0
  private activeMoveTween: Tween | null = null
  private activeRollTween: Tween | null = null
  private activeFilter: CameraFilterSpec | null = null
  private colorFilter: ColorMatrixFilter | null = null
  private blurType: BlurType | null = null
  private blurStrength = 0
  private activeBlurTween: Tween | null = null
  private blurFilter: BlurFilter | null = null
  private distortionCenterX = 0.5
  private distortionCenterY = 0.5
  private distortionStrength = 0
  private distortionScale = 1
  private distortionAngleDeg = 0
  private distortionProgress = 0
  private activeDistortionTween: Tween | null = null
  private distortionFilter: Filter | null = null
  private stretchScale = 1
  private activeStretchTween: Tween | null = null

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
    logicalWidth = STAGE_WIDTH_STANDARD,
    logicalHeight = STAGE_HEIGHT,
  ) {
    this.targets = [...targets]
    this.logicalWidth = logicalWidth
    this.logicalHeight = logicalHeight
  }

  /**
   * Registers an additional container (e.g. `effectOverlay.backgroundContainer`
   * created during `PixiStage.init()`) so it moves, zooms, shakes, and filters
   * in lockstep with the camera.
   */
  addTarget(target: Container): void {
    if (this.targets.includes(target)) return
    this.targets.push(target)
    this.syncTargetFilters()
    this.applyTransform()
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    this.applyTransform()
  }

  moveCamera(options: StageCameraMoveOptions): WaitHandle {
    const { x, y, scale, durationSec, easing, instant = false } = options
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

    if (this.activeMoveTween) {
      this.activeMoveTween.cancel()
      this.activeMoveTween = null
    }

    if (instant || safeDuration <= 0) {
      this.cameraX = targetX
      this.cameraY = targetY
      this.cameraScale = targetScale
      this.applyTransform()
      return resolvedWaitHandle()
    }

    const fromX = this.cameraX
    const fromY = this.cameraY
    const fromScale = this.cameraScale
    const tween = new Tween({
      durationSec: safeDuration,
      easing,
      onUpdate: (t) => {
        this.cameraX = lerp(fromX, targetX, t)
        this.cameraY = lerp(fromY, targetY, t)
        this.cameraScale = lerp(fromScale, targetScale, t)
        this.applyTransform()
      },
      onComplete: () => {
        if (this.activeMoveTween === tween) {
          this.activeMoveTween = null
        }
      },
    })
    this.activeMoveTween = tween
    return tween.toWaitHandle()
  }

  rollCamera(options: StageCameraRollOptions): WaitHandle {
    const { angleDeg, x, y, durationSec, instant = false } = options
    const targetAngle = Number.isFinite(angleDeg) ? angleDeg : this.cameraRollDeg
    const targetX = x !== undefined && Number.isFinite(x) ? x : this.cameraX
    const targetY = y !== undefined && Number.isFinite(y) ? y : this.cameraY
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    if (this.activeRollTween) {
      this.activeRollTween.cancel()
      this.activeRollTween = null
    }

    if (instant || safeDuration <= 0) {
      this.cameraRollDeg = targetAngle
      this.cameraX = targetX
      this.cameraY = targetY
      this.applyTransform()
      return resolvedWaitHandle()
    }

    const fromAngle = this.cameraRollDeg
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        this.cameraRollDeg = lerp(fromAngle, targetAngle, t)
        this.applyTransform()
      },
      onComplete: () => {
        if (this.activeRollTween === tween) {
          this.activeRollTween = null
        }
      },
    })
    this.activeRollTween = tween
    return tween.toWaitHandle()
  }

  getCameraState(): CameraState {
    const tween = this.activeMoveTween
    const transitioning = Boolean(tween?.isActive)
    const progress = transitioning && tween ? tween.progress : 1
    return {
      x: this.cameraX,
      y: this.cameraY,
      scale: this.cameraScale,
      rollDeg: this.cameraRollDeg,
      transitioning,
      rollTransitioning: Boolean(this.activeRollTween?.isActive),
      progress,
      filter: this.activeFilter
        ? {
            type: this.activeFilter.type,
            ...(this.activeFilter.offsets
              ? { offsets: [...this.activeFilter.offsets] }
              : {}),
          }
        : null,
    }
  }

  setFilter(filter: CameraFilterSpec | null): void {
    if (this.colorFilter) {
      this.colorFilter.destroy()
      this.colorFilter = null
      this.syncTargetFilters()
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
    this.syncTargetFilters()
  }

  setBlur(options: StageBlurOptions): WaitHandle {
    const safeStrength = Math.max(
      0,
      Number.isFinite(options.strength) ? options.strength : 0,
    )
    const safeDuration = Math.max(
      0,
      Number.isFinite(options.durationSec) ? options.durationSec : 0,
    )
    const instant = Boolean(options.instant)

    if (this.activeBlurTween) {
      this.activeBlurTween.cancel()
      this.activeBlurTween = null
    }

    if (safeStrength <= 0 && (instant || safeDuration <= 0)) {
      this.teardownBlurFilter()
      return resolvedWaitHandle()
    }

    this.blurType = options.type

    if (instant || safeDuration <= 0) {
      this.blurStrength = safeStrength
      this.applyBlurStrength()
      return resolvedWaitHandle()
    }

    const fromStrength = this.blurStrength
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        this.blurStrength = lerp(fromStrength, safeStrength, t)
        this.applyBlurStrength()
      },
      onComplete: () => {
        if (this.activeBlurTween === tween) {
          this.activeBlurTween = null
        }
        if (this.blurStrength <= 0) {
          this.teardownBlurFilter()
        }
      },
    })
    this.activeBlurTween = tween
    this.applyBlurStrength()
    return tween.toWaitHandle()
  }

  clearBlur(durationSec = 0, instant = false): WaitHandle {
    if (!this.blurType && this.blurStrength <= 0 && !this.blurFilter) {
      return resolvedWaitHandle()
    }
    return this.setBlur({
      type: this.blurType ?? 'lens',
      strength: 0,
      durationSec,
      instant,
    })
  }

  getBlurState(): BlurState {
    const tween = this.activeBlurTween
    const transitioning = Boolean(tween?.isActive)
    const progress = transitioning && tween ? tween.progress : 1
    return {
      active: this.blurStrength > 0 || transitioning,
      type: this.blurType,
      strength: this.blurStrength,
      transitioning,
      progress,
    }
  }

  private applyBlurStrength(): void {
    if (typeof document === 'undefined') {
      return
    }
    if (!this.blurFilter) {
      this.blurFilter = new BlurFilter({
        strength: this.blurStrength * BLUR_STRENGTH_TO_PX,
        quality: BLUR_FILTER_QUALITY,
      })
      this.syncTargetFilters()
    } else {
      this.blurFilter.strength = this.blurStrength * BLUR_STRENGTH_TO_PX
    }
  }

  private teardownBlurFilter(): void {
    this.blurType = null
    this.blurStrength = 0
    if (this.blurFilter) {
      this.blurFilter.destroy()
      this.blurFilter = null
      this.syncTargetFilters()
    }
  }

  private syncTargetFilters(): void {
    const list: Filter[] = []
    if (this.colorFilter) list.push(this.colorFilter)
    if (this.blurFilter) list.push(this.blurFilter)
    if (this.distortionFilter) list.push(this.distortionFilter)
    const next = list.length > 0 ? list : null
    for (const target of this.targets) {
      target.filters = next
    }
  }

  startDistortion(options: StageDistortionOptions): WaitHandle {
    const {
      durationSec,
      centerX,
      centerY,
      strength,
      scale,
      angleDeg,
      instant = false,
    } = options
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )
    this.distortionCenterX = Number.isFinite(centerX) ? centerX : 0.5
    this.distortionCenterY = Number.isFinite(centerY) ? centerY : 0.5
    this.distortionStrength = Math.max(0, Number.isFinite(strength) ? strength : 0)
    this.distortionScale = Math.max(0.001, Number.isFinite(scale) ? scale : 1)
    this.distortionAngleDeg = Number.isFinite(angleDeg) ? angleDeg : 0

    if (this.activeDistortionTween) {
      this.activeDistortionTween.cancel()
      this.activeDistortionTween = null
    }

    if (instant || safeDuration <= 0) {
      this.distortionProgress = 1
      this.applyDistortionUniforms()
      return resolvedWaitHandle()
    }

    const fromProgress = this.distortionProgress
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        this.distortionProgress = lerp(fromProgress, 1, t)
        this.applyDistortionUniforms()
      },
      onComplete: () => {
        if (this.activeDistortionTween === tween) {
          this.activeDistortionTween = null
        }
      },
    })
    this.activeDistortionTween = tween
    this.applyDistortionUniforms()
    return tween.toWaitHandle()
  }

  stopDistortion(durationSec = 0, instant = false): WaitHandle {
    if (
      this.distortionProgress <= 0 &&
      !this.distortionFilter &&
      !this.activeDistortionTween
    ) {
      return resolvedWaitHandle()
    }
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    if (this.activeDistortionTween) {
      this.activeDistortionTween.cancel()
      this.activeDistortionTween = null
    }

    if (instant || safeDuration <= 0) {
      this.teardownDistortionFilter()
      return resolvedWaitHandle()
    }

    const fromProgress = this.distortionProgress
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        this.distortionProgress = lerp(fromProgress, 0, t)
        this.applyDistortionUniforms()
      },
      onComplete: () => {
        if (this.activeDistortionTween === tween) {
          this.activeDistortionTween = null
        }
        if (this.distortionProgress <= 0) {
          this.teardownDistortionFilter()
        }
      },
    })
    this.activeDistortionTween = tween
    return tween.toWaitHandle()
  }

  getDistortionState(): DistortionState {
    const tween = this.activeDistortionTween
    const transitioning = Boolean(tween?.isActive)
    return {
      active: this.distortionProgress > 0 || transitioning,
      centerX: this.distortionCenterX,
      centerY: this.distortionCenterY,
      strength: this.distortionStrength,
      scale: this.distortionScale,
      angleDeg: this.distortionAngleDeg,
      progress: this.distortionProgress,
      transitioning,
    }
  }

  private applyDistortionUniforms(): void {
    if (typeof document === 'undefined') return
    const angleRad = (this.distortionAngleDeg * Math.PI) / 180
    if (!this.distortionFilter) {
      try {
        const glProgram = GlProgram.from({
          vertex: DISTORTION_VERTEX,
          fragment: DISTORTION_FRAGMENT,
          name: 'camera-distortion-filter',
        })
        this.distortionFilter = new Filter({
          glProgram,
          resources: {
            distortionUniforms: {
              uCenterX: { value: this.distortionCenterX, type: 'f32' },
              uCenterY: { value: this.distortionCenterY, type: 'f32' },
              uStrength: { value: this.distortionStrength, type: 'f32' },
              uScale: { value: this.distortionScale, type: 'f32' },
              uAngleRad: { value: angleRad, type: 'f32' },
              uProgress: { value: this.distortionProgress, type: 'f32' },
            },
          },
        })
        this.syncTargetFilters()
      } catch {
        // Headless unit-test environments without WebGL2 fall back cleanly to state tracking.
      }
      return
    }
    const uniforms = this.distortionFilter.resources.distortionUniforms.uniforms
    uniforms.uCenterX = this.distortionCenterX
    uniforms.uCenterY = this.distortionCenterY
    uniforms.uStrength = this.distortionStrength
    uniforms.uScale = this.distortionScale
    uniforms.uAngleRad = angleRad
    uniforms.uProgress = this.distortionProgress
  }

  private teardownDistortionFilter(): void {
    this.distortionProgress = 0
    this.distortionStrength = 0
    if (this.distortionFilter) {
      this.distortionFilter.destroy()
      this.distortionFilter = null
      this.syncTargetFilters()
    }
  }

  setStretch(options: StageStretchOptions): WaitHandle {
    const { durationSec, scale, instant = false } = options
    const targetScale = Number.isFinite(scale) && scale > 0 ? scale : 1
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    if (this.activeStretchTween) {
      this.activeStretchTween.cancel()
      this.activeStretchTween = null
    }

    if (instant || safeDuration <= 0) {
      this.stretchScale = targetScale
      this.applyTransform()
      return resolvedWaitHandle()
    }

    const fromScale = this.stretchScale
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        this.stretchScale = lerp(fromScale, targetScale, t)
        this.applyTransform()
      },
      onComplete: () => {
        if (this.activeStretchTween === tween) {
          this.activeStretchTween = null
        }
      },
    })
    this.activeStretchTween = tween
    return tween.toWaitHandle()
  }

  getStretchState(): StretchState {
    const tween = this.activeStretchTween
    const transitioning = Boolean(tween?.isActive)
    const progress = transitioning && tween ? tween.progress : 1
    return {
      active: Math.abs(this.stretchScale - 1) > 1e-4 || transitioning,
      scale: this.stretchScale,
      transitioning,
      progress,
    }
  }

  startShake(options: StageShakeOptions): WaitHandle {
    const { cycleSec, xAmp, yAmp, durationSec, instant = false } = options
    const safeCycle =
      Number.isFinite(cycleSec) && cycleSec > 0 ? cycleSec : MIN_SHAKE_CYCLE_SEC
    const safeX = Math.max(0, Number.isFinite(xAmp) ? xAmp : 0)
    const safeY = Math.max(0, Number.isFinite(yAmp) ? yAmp : 0)
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    this.stopShake()

    if ((safeX === 0 && safeY === 0) || (instant && safeDuration > 0)) {
      return resolvedWaitHandle()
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
    this.activeMoveTween?.step(dtSec)
    this.activeRollTween?.step(dtSec)
    this.activeBlurTween?.step(dtSec)
    this.activeDistortionTween?.step(dtSec)
    this.activeStretchTween?.step(dtSec)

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
    const combinedScale = this.cameraScale * this.stretchScale
    const isIdentityCamera =
      this.cameraX === 0 &&
      this.cameraY === 0 &&
      combinedScale === 1 &&
      this.cameraRollDeg === 0
    if (isIdentityCamera) {
      for (const target of this.targets) {
        target.pivot.set(0, 0)
        target.scale.set(1, 1)
        target.rotation = 0
        target.position.set(sx, sy)
      }
      return
    }
    const cx = this.logicalWidth / 2
    const cy = this.logicalHeight / 2
    // FGO Unity Z-rotation is CCW-positive; invert sign for PixiJS Y-down screen space.
    const rad = (-this.cameraRollDeg * Math.PI) / 180
    for (const target of this.targets) {
      target.pivot.set(cx, cy)
      target.scale.set(combinedScale, combinedScale)
      target.rotation = rad
      // FGO Unity coords: +X right, +Y up (invert Y for PixiJS screen space).
      target.position.set(cx + this.cameraX + sx, cy - this.cameraY + sy)
    }
  }

  clear(): void {
    if (this.activeMoveTween) {
      this.activeMoveTween.cancel()
      this.activeMoveTween = null
    }
    if (this.activeRollTween) {
      this.activeRollTween.cancel()
      this.activeRollTween = null
    }
    this.cameraX = 0
    this.cameraY = 0
    this.cameraScale = 1
    this.cameraRollDeg = 0
    this.setFilter(null)
    if (this.activeBlurTween) {
      this.activeBlurTween.cancel()
      this.activeBlurTween = null
    }
    this.teardownBlurFilter()
    if (this.activeDistortionTween) {
      this.activeDistortionTween.cancel()
      this.activeDistortionTween = null
    }
    this.teardownDistortionFilter()
    if (this.activeStretchTween) {
      this.activeStretchTween.cancel()
      this.activeStretchTween = null
    }
    this.stretchScale = 1
    this.stopShake()
  }

  destroy(): void {
    this.clear()
  }
}
