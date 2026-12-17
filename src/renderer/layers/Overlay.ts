import { Sprite, Texture, type Container } from 'pixi.js'
import type {
  FadeState,
  FlashState,
  MaskState,
  PictureFrameState,
  StageFadeOptions,
  StageFlashOptions,
  StageMaskOptions,
  StagePictureFrameOptions,
  WaitHandle,
} from '../../core/types.ts'

interface ActiveFadeTween {
  fromAlpha: number
  toAlpha: number
  durationSec: number
  elapsedSec: number
  color: number
  withFrameFade: boolean
  resolve: () => void
  settled: boolean
}

interface ActiveMaskTween {
  fromAlpha: number
  toAlpha: number
  durationSec: number
  elapsedSec: number
  color: number
  resolve: () => void
  settled: boolean
}

interface ActiveFlashTween {
  mode: 'once' | 'loop'
  inSec: number
  outSec: number
  peakColor: number
  peakAlpha: number
  endColor: number
  endAlpha: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

function lerpFlashRgba(
  c1: number,
  a1: number,
  c2: number,
  a2: number,
  t: number,
): { color: number; alpha: number } {
  const clamped = Math.max(0, Math.min(1, t))
  const alpha = a1 + (a2 - a1) * clamped
  // Avoid interpolating RGB through black/muddy tones when one endpoint is transparent.
  if (a1 <= 0 && a2 > 0) return { color: c2, alpha }
  if (a2 <= 0 && a1 > 0) return { color: c1, alpha }
  const r1 = (c1 >> 16) & 0xff
  const g1 = (c1 >> 8) & 0xff
  const b1 = c1 & 0xff
  const r2 = (c2 >> 16) & 0xff
  const g2 = (c2 >> 8) & 0xff
  const b2 = c2 & 0xff
  const r = Math.round(r1 + (r2 - r1) * clamped)
  const g = Math.round(g1 + (g2 - g1) * clamped)
  const b = Math.round(b1 + (b2 - b1) * clamped)
  return { color: (r << 16) | (g << 8) | b, alpha }
}

/**
 * Manages full-stage color overlays:
 * - `flashSprite` on `effectLayer` (`[flashin]` / `[flashout]`)
 * - `maskSprite` on `fadeLayer` (`[mask]` / `[maskStop]`)
 * - `fadeSprite` on `fadeLayer` above `maskSprite` (`[fadein]` / `[fadeout]`)
 */
export class OverlayLayer {
  private pictureFrameSprite: Sprite | null = null
  private flashSprite: Sprite | null = null
  private maskSprite: Sprite | null = null
  private fadeSprite: Sprite | null = null
  private stageWidth = 1024
  private stageHeight = 576

  private pictureFrameState: PictureFrameState = {
    active: false,
    imageName: null,
    forceFullScreenSize: false,
  }

  private fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }

  private maskState: MaskState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
  }

  private flashState: FlashState = {
    active: false,
    mode: null,
    color: 0x000000,
    alpha: 0,
    phase: 'idle',
    progress: 1,
  }

  private activeFadeTween: ActiveFadeTween | null = null
  private activeMaskTween: ActiveMaskTween | null = null
  private activeFlashTween: ActiveFlashTween | null = null

  mount(
    effectLayer: Container,
    fadeLayer: Container,
    width: number,
    height: number,
  ): void {
    this.stageWidth = width
    this.stageHeight = height

    const pictureFrameSprite = new Sprite(Texture.EMPTY)
    pictureFrameSprite.label = 'pictureFrameOverlay'
    // FGO `Image/` frame atlases (1024x1024 / 2048x2048) pack the 16:9 frame in the
    // top region (y = 0..576 at 1024px width), so anchor top-center at (stageWidth/2, 0).
    pictureFrameSprite.anchor.set(0.5, 0)
    pictureFrameSprite.position.set(width / 2, 0)
    pictureFrameSprite.visible = false
    effectLayer.addChild(pictureFrameSprite)
    this.pictureFrameSprite = pictureFrameSprite

    const flashSprite = new Sprite(Texture.WHITE)
    flashSprite.label = 'flashOverlay'
    flashSprite.width = width
    flashSprite.height = height
    flashSprite.tint = this.flashState.color
    flashSprite.alpha = this.flashState.alpha
    flashSprite.visible = this.flashState.alpha > 0
    effectLayer.addChild(flashSprite)
    this.flashSprite = flashSprite

    const maskSprite = new Sprite(Texture.WHITE)
    maskSprite.label = 'maskOverlay'
    maskSprite.width = width
    maskSprite.height = height
    maskSprite.tint = this.maskState.color
    maskSprite.alpha = this.maskState.alpha
    maskSprite.visible = this.maskState.alpha > 0
    fadeLayer.addChild(maskSprite)
    this.maskSprite = maskSprite

    const fadeSprite = new Sprite(Texture.WHITE)
    fadeSprite.label = 'fadeOverlay'
    fadeSprite.width = width
    fadeSprite.height = height
    fadeSprite.tint = this.fadeState.color
    fadeSprite.alpha = this.fadeState.alpha
    fadeSprite.visible = this.fadeState.alpha > 0
    fadeLayer.addChild(fadeSprite)
    this.fadeSprite = fadeSprite
  }

  resize(width: number, height: number): void {
    this.stageWidth = width
    this.stageHeight = height
    this.layoutPictureFrame()
    if (this.maskSprite) {
      this.maskSprite.width = width
      this.maskSprite.height = height
    }
    if (this.fadeSprite) {
      this.fadeSprite.width = width
      this.fadeSprite.height = height
    }
    if (this.flashSprite) {
      this.flashSprite.width = width
      this.flashSprite.height = height
    }
  }

  update(dtSec: number): void {
    this.updateMaskTween(dtSec)
    this.updateFlashTween(dtSec)
    this.updateFadeTween(dtSec)
  }

  // --- Fade curtain ---

  startFade(options: StageFadeOptions): WaitHandle {
    const {
      color,
      fromAlpha,
      toAlpha,
      durationSec,
      instant = false,
      withFrameFade = false,
    } = options

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const clampedTo = Math.max(0, Math.min(1, toAlpha))
    const clampedFrom =
      fromAlpha !== undefined
        ? Math.max(0, Math.min(1, fromAlpha))
        : this.fadeState.alpha

    this.cancelFadeTween()

    if (instant || safeDuration <= 0) {
      this.applyFadeVisual(color, clampedTo)
      this.fadeState = {
        color,
        alpha: clampedTo,
        active: false,
        progress: 1,
        withFrameFade,
      }
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    this.applyFadeVisual(color, clampedFrom)
    this.fadeState = {
      color,
      alpha: clampedFrom,
      active: true,
      progress: 0,
      withFrameFade,
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveFadeTween = {
      fromAlpha: clampedFrom,
      toAlpha: clampedTo,
      durationSec: safeDuration,
      elapsedSec: 0,
      color,
      withFrameFade,
      resolve: resolveFn,
      settled: false,
    }
    this.activeFadeTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeFadeTween === tween) {
          this.finishFadeTween(tween)
        }
      },
    }
  }

  waitFade(): Promise<void> {
    if (!this.activeFadeTween || this.activeFadeTween.settled) {
      return Promise.resolve()
    }
    const tween = this.activeFadeTween
    return new Promise<void>((resolve) => {
      const prevResolve = tween.resolve
      tween.resolve = () => {
        prevResolve()
        resolve()
      }
    })
  }

  getFadeState(): FadeState {
    return { ...this.fadeState }
  }

  updateFadeTween(dtSec: number): void {
    const tween = this.activeFadeTween
    if (!tween || tween.settled) return
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    const alpha =
      tween.fromAlpha + (tween.toAlpha - tween.fromAlpha) * progress
    this.applyFadeVisual(tween.color, alpha)
    this.fadeState = {
      color: tween.color,
      alpha,
      active: progress < 1,
      progress,
      withFrameFade: tween.withFrameFade,
    }
    if (progress >= 1) {
      this.finishFadeTween(tween)
    }
  }

  private finishFadeTween(tween: ActiveFadeTween): void {
    if (tween.settled) return
    tween.settled = true
    this.applyFadeVisual(tween.color, tween.toAlpha)
    this.activeFadeTween = null
    this.fadeState = {
      color: tween.color,
      alpha: tween.toAlpha,
      active: false,
      progress: 1,
      withFrameFade: tween.withFrameFade,
    }
    tween.resolve()
  }

  private cancelFadeTween(): void {
    if (this.activeFadeTween) {
      const tween = this.activeFadeTween
      tween.settled = true
      this.activeFadeTween = null
      tween.resolve()
    }
  }

  private applyFadeVisual(color: number, alpha: number): void {
    if (!this.fadeSprite) return
    this.fadeSprite.tint = color
    this.fadeSprite.alpha = alpha
    this.fadeSprite.visible = alpha > 0
  }

  // --- Independent mask overlay ---

  startMask(options: StageMaskOptions): WaitHandle {
    const {
      color,
      fromAlpha,
      toAlpha,
      durationSec,
      instant = false,
    } = options

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const clampedTo = Math.max(0, Math.min(1, toAlpha))
    const clampedFrom =
      fromAlpha !== undefined
        ? Math.max(0, Math.min(1, fromAlpha))
        : this.maskState.alpha

    this.cancelMaskTween()

    if (instant || safeDuration <= 0) {
      this.applyMaskVisual(color, clampedTo)
      this.maskState = {
        color,
        alpha: clampedTo,
        active: false,
        progress: 1,
      }
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    this.applyMaskVisual(color, clampedFrom)
    this.maskState = {
      color,
      alpha: clampedFrom,
      active: true,
      progress: 0,
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveMaskTween = {
      fromAlpha: clampedFrom,
      toAlpha: clampedTo,
      durationSec: safeDuration,
      elapsedSec: 0,
      color,
      resolve: resolveFn,
      settled: false,
    }
    this.activeMaskTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeMaskTween === tween) {
          this.finishMaskTween(tween)
        }
      },
    }
  }

  getMaskState(): MaskState {
    return { ...this.maskState }
  }

  updateMaskTween(dtSec: number): void {
    const tween = this.activeMaskTween
    if (!tween || tween.settled) return
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    const alpha =
      tween.fromAlpha + (tween.toAlpha - tween.fromAlpha) * progress
    this.applyMaskVisual(tween.color, alpha)
    this.maskState = {
      color: tween.color,
      alpha,
      active: progress < 1,
      progress,
    }
    if (progress >= 1) {
      this.finishMaskTween(tween)
    }
  }

  private finishMaskTween(tween: ActiveMaskTween): void {
    if (tween.settled) return
    tween.settled = true
    this.applyMaskVisual(tween.color, tween.toAlpha)
    this.activeMaskTween = null
    this.maskState = {
      color: tween.color,
      alpha: tween.toAlpha,
      active: false,
      progress: 1,
    }
    tween.resolve()
  }

  private cancelMaskTween(): void {
    if (this.activeMaskTween) {
      const tween = this.activeMaskTween
      tween.settled = true
      this.activeMaskTween = null
      tween.resolve()
    }
  }

  private applyMaskVisual(color: number, alpha: number): void {
    if (!this.maskSprite) return
    this.maskSprite.tint = color
    this.maskSprite.alpha = alpha
    this.maskSprite.visible = alpha > 0
  }

  // --- Flash overlay ---

  startFlash(options: StageFlashOptions): WaitHandle {
    const {
      mode,
      inSec,
      outSec,
      peakColor,
      peakAlpha,
      endColor,
      endAlpha,
      instant = false,
    } = options
    const safeIn = Math.max(0, Number.isFinite(inSec) ? inSec : 0)
    const safeOut = Math.max(0, Number.isFinite(outSec) ? outSec : 0)
    const clampedPeakAlpha = Math.max(0, Math.min(1, peakAlpha))
    const clampedEndAlpha = Math.max(0, Math.min(1, endAlpha))

    this.cancelFlashTween()

    if (mode === 'once' && (instant || safeIn + safeOut <= 0)) {
      this.applyFlashVisual(endColor, clampedEndAlpha)
      this.flashState = {
        active: false,
        mode: 'once',
        color: endColor,
        alpha: clampedEndAlpha,
        phase: 'settled',
        progress: 1,
      }
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    if (mode === 'loop' && safeIn + safeOut <= 0) {
      this.applyFlashVisual(peakColor, clampedPeakAlpha)
      this.flashState = {
        active: true,
        mode: 'loop',
        color: peakColor,
        alpha: clampedPeakAlpha,
        phase: 'in',
        progress: 1,
      }
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    const initialAlpha =
      safeIn <= 0 ? clampedPeakAlpha : mode === 'loop' ? clampedEndAlpha : 0
    const initialColor =
      safeIn <= 0 ? peakColor : initialAlpha > 0 ? endColor : peakColor
    this.applyFlashVisual(initialColor, initialAlpha)
    this.flashState = {
      active: true,
      mode,
      color: initialColor,
      alpha: initialAlpha,
      phase: safeIn > 0 ? 'in' : 'out',
      progress: 0,
    }

    let resolveFn!: () => void
    const promise =
      mode === 'loop'
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            resolveFn = resolve
          })

    const tween: ActiveFlashTween = {
      mode,
      inSec: safeIn,
      outSec: safeOut,
      peakColor,
      peakAlpha: clampedPeakAlpha,
      endColor,
      endAlpha: clampedEndAlpha,
      elapsedSec: 0,
      resolve: mode === 'loop' ? () => {} : resolveFn,
      settled: false,
    }
    this.activeFlashTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeFlashTween === tween && mode === 'once') {
          this.finishFlashTween(tween)
        }
      },
    }
  }

  stopFlash(durationSec = 0, instant = false): WaitHandle {
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const currentAlpha = this.flashState.alpha
    const currentColor = this.flashState.color

    if (!instant && safeDuration > 0 && currentAlpha > 0) {
      return this.startFlash({
        mode: 'once',
        inSec: 0,
        outSec: safeDuration,
        peakColor: currentColor,
        peakAlpha: currentAlpha,
        endColor: currentColor,
        endAlpha: 0,
        instant: false,
      })
    }

    this.cancelFlashTween()
    this.applyFlashVisual(0x000000, 0)
    this.flashState = {
      active: false,
      mode: null,
      color: 0x000000,
      alpha: 0,
      phase: 'idle',
      progress: 1,
    }
    return { promise: Promise.resolve(), settleNow: () => {} }
  }

  getFlashState(): FlashState {
    return { ...this.flashState }
  }

  updateFlashTween(dtSec: number): void {
    const tween = this.activeFlashTween
    if (!tween || tween.settled) return
    tween.elapsedSec += dtSec
    const total = tween.inSec + tween.outSec
    if (total <= 0) {
      if (tween.mode === 'once') {
        this.finishFlashTween(tween)
      }
      return
    }

    if (tween.mode === 'once' && tween.elapsedSec >= total) {
      this.finishFlashTween(tween)
      return
    }

    const cycleElapsed =
      tween.mode === 'loop' ? tween.elapsedSec % total : tween.elapsedSec
    const progress = Math.min(1, cycleElapsed / total)

    if (tween.inSec > 0 && cycleElapsed < tween.inSec) {
      const t = cycleElapsed / tween.inSec
      const fromAlpha = tween.mode === 'loop' ? tween.endAlpha : 0
      const fromColor = fromAlpha > 0 ? tween.endColor : tween.peakColor
      const { color, alpha } = lerpFlashRgba(
        fromColor,
        fromAlpha,
        tween.peakColor,
        tween.peakAlpha,
        t,
      )
      this.applyFlashVisual(color, alpha)
      this.flashState = {
        active: true,
        mode: tween.mode,
        color,
        alpha,
        phase: 'in',
        progress,
      }
      return
    }

    const outElapsed = Math.max(0, cycleElapsed - tween.inSec)
    const t = tween.outSec > 0 ? Math.min(1, outElapsed / tween.outSec) : 1
    const { color, alpha } = lerpFlashRgba(
      tween.peakColor,
      tween.peakAlpha,
      tween.endColor,
      tween.endAlpha,
      t,
    )
    this.applyFlashVisual(color, alpha)
    this.flashState = {
      active: true,
      mode: tween.mode,
      color,
      alpha,
      phase: 'out',
      progress,
    }
  }

  private finishFlashTween(tween: ActiveFlashTween): void {
    if (tween.settled) return
    tween.settled = true
    this.activeFlashTween = null
    this.applyFlashVisual(tween.endColor, tween.endAlpha)
    this.flashState = {
      active: false,
      mode: tween.mode,
      color: tween.endColor,
      alpha: tween.endAlpha,
      phase: 'settled',
      progress: 1,
    }
    tween.resolve()
  }

  private cancelFlashTween(): void {
    if (this.activeFlashTween) {
      const tween = this.activeFlashTween
      tween.settled = true
      this.activeFlashTween = null
      tween.resolve()
    }
  }

  private applyFlashVisual(color: number, alpha: number): void {
    if (!this.flashSprite) return
    this.flashSprite.tint = color
    this.flashSprite.alpha = alpha
    this.flashSprite.visible = alpha > 0
  }

  setPictureFrame(options: StagePictureFrameOptions | null): void {
    if (!options) {
      this.pictureFrameState = {
        active: false,
        imageName: null,
        forceFullScreenSize: false,
      }
      if (this.pictureFrameSprite) {
        this.pictureFrameSprite.texture = Texture.EMPTY
        this.pictureFrameSprite.visible = false
      }
      return
    }

    this.pictureFrameState = {
      active: true,
      imageName: options.imageName,
      forceFullScreenSize: Boolean(options.forceFullScreenSize),
    }

    if (this.pictureFrameSprite) {
      this.pictureFrameSprite.texture = options.texture
      this.layoutPictureFrame()
      this.pictureFrameSprite.visible = true
    }
  }

  getPictureFrameState(): PictureFrameState {
    return { ...this.pictureFrameState }
  }

  private layoutPictureFrame(): void {
    const sprite = this.pictureFrameSprite
    if (!sprite || !this.pictureFrameState.active) return
    sprite.position.set(this.stageWidth / 2, 0)
    const texW = sprite.texture.width
    const texH = sprite.texture.height
    if (texW <= 0 || texH <= 0) {
      sprite.width = this.stageWidth
      sprite.height = this.stageHeight
      return
    }
    // Scale uniformly by width so top-packed 1024x1024 (or 2048x2048) frame atlases
    // align their top 16:9 artwork cleanly onto the logical 1024x576 stage.
    const scale = this.stageWidth / texW
    sprite.scale.set(scale, scale)
  }

  clear(): void {
    this.setPictureFrame(null)
    this.cancelMaskTween()
    this.cancelFadeTween()
    this.stopFlash()
    this.applyMaskVisual(0x000000, 0)
    this.maskState = {
      color: 0x000000,
      alpha: 0,
      active: false,
      progress: 1,
    }
    this.applyFadeVisual(0x000000, 0)
    this.fadeState = {
      color: 0x000000,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }
  }

  destroy(): void {
    this.cancelMaskTween()
    this.cancelFadeTween()
    this.cancelFlashTween()
    this.pictureFrameSprite = null
    this.flashSprite = null
    this.maskSprite = null
    this.fadeSprite = null
  }
}
