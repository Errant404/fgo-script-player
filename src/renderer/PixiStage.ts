import { Application, Container, Sprite, Texture, type Ticker } from 'pixi.js'
import type {
  BackgroundState,
  FadeState,
  StageBackgroundOptions,
  StageController,
  StageFadeOptions,
  WaitHandle,
} from '../core/types.ts'

export const STAGE_WIDTH_STANDARD = 1024
export const STAGE_WIDTH_FULLSCREEN = 1344
export const STAGE_HEIGHT = 576
export const MAX_STAGE_DPR = 2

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

interface ActiveBgTween {
  outgoing: Sprite
  incoming: Sprite
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

/**
 * PixiJS v8 (WebGL2) stage renderer:
 * - Logical coordinates: 1024x576 (16:9) or 1344x576 (21:9 when `[enableFullScreen]` is active).
 * - DPR capped at 2x (`MAX_STAGE_DPR = 2`).
 * - Layered GPU scene graph:
 *   1. `backgroundLayer` — `[scene]` sprites and GPU crossfades
 *   2. `characterLayer`  — character slots (`[charaSet]` / `[charaFadein]` / etc.)
 *   3. `effectLayer`     — wipes, flashes, visual overlays
 *   4. `fadeLayer`       — top-most full-stage `Sprite(Texture.WHITE)` for `[fadein]` / `[fadeout]`
 */
export class PixiStage implements StageController {
  private readonly app = new Application()
  private initialized = false
  private destroyed = false

  readonly backgroundLayer = new Container({ label: 'backgroundLayer' })
  readonly characterLayer = new Container({ label: 'characterLayer' })
  readonly effectLayer = new Container({ label: 'effectLayer' })
  readonly fadeLayer = new Container({ label: 'fadeLayer' })

  private fadeSprite: Sprite | null = null
  private currentBgSprite: Sprite | null = null
  private readonly characterFaces = new Map<string, number>()

  private _logicalWidth = STAGE_WIDTH_STANDARD
  private readonly _logicalHeight = STAGE_HEIGHT

  private bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }

  private fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }

  private activeFadeTween: ActiveFadeTween | null = null
  private activeBgTween: ActiveBgTween | null = null

  private readonly onTick = (ticker: Ticker): void => {
    const dtSec = ticker.deltaMS / 1000
    this.updateBgTween(dtSec)
    this.updateFadeTween(dtSec)
  }

  get logicalWidth(): number {
    return this._logicalWidth
  }

  get logicalHeight(): number {
    return this._logicalHeight
  }

  get canvas(): HTMLCanvasElement | null {
    return this.initialized ? this.app.canvas : null
  }

  get rendererType(): string {
    if (!this.initialized) return 'uninitialized'
    return String(this.app.renderer.name ?? 'webgl')
  }

  async init(hostElement: HTMLElement): Promise<void> {
    if (this.initialized || this.destroyed) return

    const dpr =
      typeof window !== 'undefined'
        ? Math.min(window.devicePixelRatio || 1, MAX_STAGE_DPR)
        : 1

    await this.app.init({
      width: this._logicalWidth,
      height: this._logicalHeight,
      resolution: dpr,
      autoDensity: false,
      antialias: true,
      backgroundColor: 0x000000,
      backgroundAlpha: 1,
      preference: 'webgl',
      preserveDrawingBuffer: true,
    })

    if (this.destroyed) {
      this.app.destroy(true, { children: true })
      return
    }

    this.app.stage.addChild(
      this.backgroundLayer,
      this.characterLayer,
      this.effectLayer,
      this.fadeLayer,
    )

    const fadeSprite = new Sprite(Texture.WHITE)
    fadeSprite.label = 'fadeOverlay'
    fadeSprite.width = this._logicalWidth
    fadeSprite.height = this._logicalHeight
    fadeSprite.tint = this.fadeState.color
    fadeSprite.alpha = this.fadeState.alpha
    fadeSprite.visible = this.fadeState.alpha > 0
    this.fadeLayer.addChild(fadeSprite)
    this.fadeSprite = fadeSprite

    const canvas = this.app.canvas
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    hostElement.replaceChildren(canvas)

    this.app.ticker.add(this.onTick)
    this.initialized = true
  }

  setFullScreen(enabled: boolean): void {
    const nextWidth = enabled ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD
    if (nextWidth === this._logicalWidth) return
    this._logicalWidth = nextWidth

    if (this.initialized) {
      this.app.renderer.resize(this._logicalWidth, this._logicalHeight)
    }
    if (this.fadeSprite) {
      this.fadeSprite.width = this._logicalWidth
      this.fadeSprite.height = this._logicalHeight
    }
    if (this.currentBgSprite) {
      this.layoutBackgroundSprite(this.currentBgSprite, this.bgState.fullWidth)
    }
  }

  private layoutBackgroundSprite(sprite: Sprite, fullWidth: boolean): void {
    sprite.anchor.set(0.5)
    sprite.x = this._logicalWidth / 2
    sprite.y = this._logicalHeight / 2

    const texW = sprite.texture.width || this._logicalWidth
    const texH = sprite.texture.height || this._logicalHeight

    if (fullWidth) {
      const scale = this._logicalWidth / texW
      sprite.scale.set(scale)
    } else {
      const scale = Math.max(
        this._logicalWidth / texW,
        this._logicalHeight / texH,
      )
      sprite.scale.set(scale)
    }
  }

  setBackground(options: StageBackgroundOptions): WaitHandle {
    const {
      bgId,
      texture,
      durationSec,
      fullWidth = false,
      instant = false,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    this.cancelBgTween()

    const incoming = new Sprite(texture)
    incoming.label = `bg:${bgId}`
    this.layoutBackgroundSprite(incoming, fullWidth)

    if (instant || safeDuration <= 0 || !this.currentBgSprite) {
      if (this.currentBgSprite) {
        this.backgroundLayer.removeChild(this.currentBgSprite)
        this.currentBgSprite.destroy()
      }
      incoming.alpha = 1
      this.backgroundLayer.addChild(incoming)
      this.currentBgSprite = incoming
      this.bgState = {
        bgId,
        fullWidth,
        transitioning: false,
        progress: 1,
      }
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    const outgoing = this.currentBgSprite
    outgoing.alpha = 1
    incoming.alpha = 0
    this.backgroundLayer.addChild(incoming)
    this.currentBgSprite = incoming
    this.bgState = {
      bgId,
      fullWidth,
      transitioning: true,
      progress: 0,
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveBgTween = {
      outgoing,
      incoming,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    this.activeBgTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeBgTween === tween) {
          this.finishBgTween(tween)
        }
      },
    }
  }

  private updateBgTween(dtSec: number): void {
    const tween = this.activeBgTween
    if (!tween || tween.settled) return
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    tween.incoming.alpha = progress
    this.bgState = {
      ...this.bgState,
      transitioning: progress < 1,
      progress,
    }
    if (progress >= 1) {
      this.finishBgTween(tween)
    }
  }

  private finishBgTween(tween: ActiveBgTween): void {
    if (tween.settled) return
    tween.settled = true
    tween.incoming.alpha = 1
    this.backgroundLayer.removeChild(tween.outgoing)
    tween.outgoing.destroy()
    this.activeBgTween = null
    this.bgState = {
      ...this.bgState,
      transitioning: false,
      progress: 1,
    }
    tween.resolve()
  }

  private cancelBgTween(): void {
    if (this.activeBgTween) {
      this.finishBgTween(this.activeBgTween)
    }
  }

  getBackgroundState(): BackgroundState {
    return { ...this.bgState }
  }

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

  private updateFadeTween(dtSec: number): void {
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

  getFadeState(): FadeState {
    return { ...this.fadeState }
  }

  setCharacterFace(slot: string, face: number): void {
    this.characterFaces.set(slot, face)
  }

  getCharacterFace(slot: string): number | undefined {
    return this.characterFaces.get(slot)
  }

  clearSceneAndOverlays(): void {
    this.cancelBgTween()
    this.cancelFadeTween()
    this.characterFaces.clear()
    if (this.currentBgSprite) {
      this.backgroundLayer.removeChild(this.currentBgSprite)
      this.currentBgSprite.destroy()
      this.currentBgSprite = null
    }
    this.bgState = {
      bgId: null,
      fullWidth: false,
      transitioning: false,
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
    if (this.destroyed) return
    this.destroyed = true
    this.cancelBgTween()
    this.cancelFadeTween()
    if (this.initialized) {
      this.app.ticker.remove(this.onTick)
      this.app.destroy(true, { children: true })
      this.initialized = false
    }
  }
}
