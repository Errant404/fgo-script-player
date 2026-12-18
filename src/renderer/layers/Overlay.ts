import { Sprite, Texture, type Container } from 'pixi.js'
import {
  SCENE_VERTICAL_BLEED_OFFSET,
  STAGE_HEIGHT,
  STAGE_WIDTH_STANDARD,
} from '../../core/constants.ts'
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
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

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
export class OverlayLayer implements StageLayer {
  private effectLayerRef: Container | null = null
  private fadeLayerRef: Container | null = null
  private pictureFrameSprite: Sprite | null = null
  private flashSprite: Sprite | null = null
  private maskSprite: Sprite | null = null
  private fadeSprite: Sprite | null = null
  private stageWidth = STAGE_WIDTH_STANDARD
  private stageHeight = STAGE_HEIGHT

  private pictureFrameState: PictureFrameState = {
    active: false,
    imageName: null,
    forceFullScreenSize: false,
  }
  private pictureFrameFullScreenAsset = false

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

  private activeFadeTween: Tween | null = null
  private activeMaskTween: Tween | null = null
  private activeFlashTween: ActiveFlashTween | null = null

  mount(
    effectLayer: Container,
    fadeLayer: Container,
    width: number,
    height: number,
  ): void {
    this.effectLayerRef = effectLayer
    this.fadeLayerRef = fadeLayer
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
      return resolvedWaitHandle()
    }

    this.applyFadeVisual(color, clampedFrom)
    this.fadeState = {
      color,
      alpha: clampedFrom,
      active: true,
      progress: 0,
      withFrameFade,
    }

    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (progress) => {
        const alpha = lerp(clampedFrom, clampedTo, progress)
        this.applyFadeVisual(color, alpha)
        this.fadeState = {
          color,
          alpha,
          active: progress < 1,
          progress,
          withFrameFade,
        }
      },
      onComplete: () => {
        if (this.activeFadeTween === tween) {
          this.activeFadeTween = null
        }
      },
    })
    this.activeFadeTween = tween
    return tween.toWaitHandle()
  }

  waitFade(): Promise<void> {
    if (!this.activeFadeTween?.isActive) {
      return Promise.resolve()
    }
    return this.activeFadeTween.promise
  }

  getFadeState(): FadeState {
    return { ...this.fadeState }
  }

  updateFadeTween(dtSec: number): void {
    this.activeFadeTween?.step(dtSec)
  }

  private cancelFadeTween(): void {
    if (this.activeFadeTween) {
      this.activeFadeTween.cancel()
      this.activeFadeTween = null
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
      return resolvedWaitHandle()
    }

    this.applyMaskVisual(color, clampedFrom)
    this.maskState = {
      color,
      alpha: clampedFrom,
      active: true,
      progress: 0,
    }

    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (progress) => {
        const alpha = lerp(clampedFrom, clampedTo, progress)
        this.applyMaskVisual(color, alpha)
        this.maskState = {
          color,
          alpha,
          active: progress < 1,
          progress,
        }
      },
      onComplete: () => {
        if (this.activeMaskTween === tween) {
          this.activeMaskTween = null
        }
      },
    })
    this.activeMaskTween = tween
    return tween.toWaitHandle()
  }

  getMaskState(): MaskState {
    return { ...this.maskState }
  }

  updateMaskTween(dtSec: number): void {
    this.activeMaskTween?.step(dtSec)
  }

  private cancelMaskTween(): void {
    if (this.activeMaskTween) {
      this.activeMaskTween.cancel()
      this.activeMaskTween = null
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
      const clearOnFinish = safeIn + safeOut > 0
      const finalColor = clearOnFinish ? 0x000000 : endColor
      const finalAlpha = clearOnFinish ? 0 : clampedEndAlpha
      this.applyFlashVisual(finalColor, finalAlpha)
      this.flashState = {
        active: false,
        mode: clearOnFinish ? null : 'once',
        color: finalColor,
        alpha: finalAlpha,
        phase: clearOnFinish ? 'idle' : 'settled',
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
    const clearOnFinish =
      tween.mode === 'once' && tween.inSec + tween.outSec > 0
    const finalColor = clearOnFinish ? 0x000000 : tween.endColor
    const finalAlpha = clearOnFinish ? 0 : tween.endAlpha
    this.applyFlashVisual(finalColor, finalAlpha)
    this.flashState = {
      active: false,
      mode: clearOnFinish ? null : tween.mode,
      color: finalColor,
      alpha: finalAlpha,
      phase: clearOnFinish ? 'idle' : 'settled',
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
      this.pictureFrameFullScreenAsset = false
      if (this.pictureFrameSprite) {
        this.pictureFrameSprite.texture = Texture.EMPTY
        this.pictureFrameSprite.visible = false
      }
      return
    }

    const top = Boolean(options.top)
    this.pictureFrameFullScreenAsset = Boolean(options.isFullScreenAsset)
    this.pictureFrameState = {
      active: true,
      imageName: options.imageName,
      forceFullScreenSize: Boolean(options.forceFullScreenSize),
      ...(top ? { top: true } : {}),
    }

    if (this.pictureFrameSprite) {
      this.reparentPictureFrame(top)
      this.pictureFrameSprite.texture = options.texture
      this.layoutPictureFrame()
      this.pictureFrameSprite.visible = true
    }
  }

  private reparentPictureFrame(top: boolean): void {
    const sprite = this.pictureFrameSprite
    if (!sprite) return

    if (top) {
      if (this.fadeLayerRef) {
        // Place above maskSprite and fadeSprite on fadeLayer (below DOM UI).
        this.fadeLayerRef.addChild(sprite)
      }
      return
    }

    if (this.effectLayerRef) {
      if (
        this.flashSprite &&
        this.flashSprite.parent === this.effectLayerRef
      ) {
        const flashIndex = this.effectLayerRef.getChildIndex(this.flashSprite)
        if (sprite.parent === this.effectLayerRef) {
          const currentIndex = this.effectLayerRef.getChildIndex(sprite)
          const targetIndex =
            currentIndex < flashIndex ? flashIndex - 1 : flashIndex
          this.effectLayerRef.setChildIndex(sprite, targetIndex)
        } else {
          this.effectLayerRef.addChildAt(sprite, flashIndex)
        }
      } else {
        this.effectLayerRef.addChild(sprite)
      }
    }
  }

  getPictureFrameState(): PictureFrameState {
    return { ...this.pictureFrameState }
  }

  private layoutPictureFrame(): void {
    const sprite = this.pictureFrameSprite
    if (!sprite || !this.pictureFrameState.active) return
    // Picture-frame atlases share the 626px (`STAGE_HEIGHT + 50px` vertical bleed) framing,
    // so mounting at `SCENE_VERTICAL_BLEED_OFFSET` (-25px) aligns top/bottom bars symmetrically.
    sprite.position.set(this.stageWidth / 2, SCENE_VERTICAL_BLEED_OFFSET)
    const texW = sprite.texture.width
    const texH = sprite.texture.height
    if (texW <= 0 || texH <= 0) {
      sprite.width = this.stageWidth
      sprite.height = this.stageHeight
      return
    }
    const scaleX = this.stageWidth / texW
    // Pre-compressed `_fs` textures (`cut063_cinema_fs`) match 21:9 at uniform scale;
    // standard 626px-tall frame atlases shown on a 21:9 stage retain `STAGE_WIDTH_STANDARD / texW`
    // vertical scale so top and bottom bars/borders remain symmetric inside [-25..601].
    const scaleY = this.pictureFrameFullScreenAsset
      ? scaleX
      : Math.min(scaleX, STAGE_WIDTH_STANDARD / texW)
    sprite.scale.set(scaleX, scaleY)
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
    this.effectLayerRef = null
    this.fadeLayerRef = null
    this.pictureFrameSprite = null
    this.flashSprite = null
    this.maskSprite = null
    this.fadeSprite = null
  }
}
