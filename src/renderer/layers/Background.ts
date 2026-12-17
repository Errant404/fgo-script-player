import { Container, Sprite } from 'pixi.js'
import type {
  BackgroundState,
  StageBackgroundOptions,
  WaitHandle,
} from '../../core/types.ts'
import type { StageLayer } from './types.ts'

interface ActiveBgTween {
  outgoing: Sprite
  incoming: Sprite
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

/**
 * Owns the bottom-most stage background container (`[scene]` sprites and GPU crossfades).
 */
export class BackgroundLayer implements StageLayer {
  readonly container = new Container({ label: 'backgroundLayer' })

  private logicalWidth: number
  private logicalHeight: number
  private currentBgSprite: Sprite | null = null
  private activeBgTween: ActiveBgTween | null = null
  private bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }

  constructor(width: number, height: number) {
    this.logicalWidth = width
    this.logicalHeight = height
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    if (this.currentBgSprite) {
      this.layoutBackgroundSprite(this.currentBgSprite, this.bgState.fullWidth)
    }
    if (this.activeBgTween && !this.activeBgTween.settled) {
      this.layoutBackgroundSprite(
        this.activeBgTween.outgoing,
        this.bgState.fullWidth,
      )
    }
  }

  private layoutBackgroundSprite(sprite: Sprite, fullWidth: boolean): void {
    sprite.anchor.set(0.5)
    sprite.x = this.logicalWidth / 2
    sprite.y = this.logicalHeight / 2

    const texW = sprite.texture.width || this.logicalWidth
    const texH = sprite.texture.height || this.logicalHeight

    if (fullWidth) {
      const scale = this.logicalWidth / texW
      sprite.scale.set(scale)
    } else {
      const scale = Math.max(
        this.logicalWidth / texW,
        this.logicalHeight / texH,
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

    this.cancelTween()

    const incoming = new Sprite(texture)
    incoming.label = `bg:${bgId}`
    this.layoutBackgroundSprite(incoming, fullWidth)

    if (instant || safeDuration <= 0 || !this.currentBgSprite) {
      if (this.currentBgSprite) {
        this.container.removeChild(this.currentBgSprite)
        this.currentBgSprite.destroy()
      }
      incoming.alpha = 1
      this.container.addChild(incoming)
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
    this.container.addChild(incoming)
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
          this.finishTween(tween)
        }
      },
    }
  }

  update(dtSec: number): void {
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
      this.finishTween(tween)
    }
  }

  private finishTween(tween: ActiveBgTween): void {
    if (tween.settled) return
    tween.settled = true
    tween.incoming.alpha = 1
    this.container.removeChild(tween.outgoing)
    tween.outgoing.destroy()
    this.activeBgTween = null
    this.bgState = {
      ...this.bgState,
      transitioning: false,
      progress: 1,
    }
    tween.resolve()
  }

  private cancelTween(): void {
    if (this.activeBgTween) {
      this.finishTween(this.activeBgTween)
    }
  }

  getBackgroundState(): BackgroundState {
    return { ...this.bgState }
  }

  clear(): void {
    this.cancelTween()
    if (this.currentBgSprite) {
      this.container.removeChild(this.currentBgSprite)
      this.currentBgSprite.destroy()
      this.currentBgSprite = null
    }
    this.bgState = {
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }
  }

  destroy(): void {
    this.cancelTween()
  }
}
