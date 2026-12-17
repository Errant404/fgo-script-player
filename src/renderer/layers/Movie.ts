import { Container, Graphics, Sprite, Texture, VideoSource } from 'pixi.js'
import type {
  MovieState,
  StageMovieOptions,
  WaitHandle,
} from '../../core/types.ts'
import { resolvedWaitHandle } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

// HTMLMediaElement.HAVE_CURRENT_DATA: enough decoded frame data to upload to WebGL2.
const VIDEO_HAVE_CURRENT_DATA = 2

interface ActiveMovieSession {
  name: string
  url: string
  video: HTMLVideoElement
  source: VideoSource | null
  texture: Texture | null
  sprite: Sprite | null
  backdrop: Graphics
  settled: boolean
  resolve: () => void
  onLoadedData: () => void
  onEnded: () => void
  onError: () => void
}

/**
 * Dedicated `StageLayer` for in-story `[movie]` and `[criMovie]` MP4 playback.
 *
 * Mounts between `effectLayer` and `fadeLayer` in `PixiStage` (above characters
 * and normal/foreground effects, below fade curtains and DOM UI). Creates the
 * PixiJS v8 `VideoSource` once the first decoded video frame is ready
 * (`loadeddata` with non-zero `videoWidth`/`videoHeight`), scales to contain
 * inside the logical stage with black letterboxing, uploads frames every tick,
 * and tears down all DOM/GPU resources cleanly on completion, skip (`settleNow`),
 * `clear()`, or `destroy()`.
 */
export class MovieLayer implements StageLayer {
  readonly container = new Container({ label: 'movieLayer' })

  private logicalWidth: number
  private logicalHeight: number
  private session: ActiveMovieSession | null = null
  private lastEnded = false

  constructor(logicalWidth: number, logicalHeight: number) {
    this.logicalWidth = logicalWidth
    this.logicalHeight = logicalHeight
    this.container.visible = false
  }

  play(options: StageMovieOptions): WaitHandle {
    this.clear()

    if (options.instant || typeof document === 'undefined') {
      this.lastEnded = true
      return resolvedWaitHandle()
    }

    this.lastEnded = false

    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.playsInline = true
    video.preload = 'auto'
    video.loop = false
    video.muted = Boolean(options.muted)
    video.src = options.url

    const backdrop = new Graphics()
    this.container.addChild(backdrop)
    this.container.visible = true

    let resolveFn: () => void = () => {}
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const finish = (ended: boolean): void => {
      if (!this.session || this.session.video !== video) return
      const active = this.session
      if (active.settled) return
      active.settled = true
      this.lastEnded = ended
      this.teardownSession(active)
      this.session = null
      active.resolve()
    }

    const onLoadedData = (): void => {
      this.attachVideoSprite()
      this.layoutSession()
    }
    const onEnded = (): void => {
      finish(true)
    }
    const onError = (): void => {
      finish(true)
    }

    video.addEventListener('loadeddata', onLoadedData)
    video.addEventListener('ended', onEnded)
    video.addEventListener('error', onError)

    this.session = {
      name: options.name,
      url: options.url,
      video,
      source: null,
      texture: null,
      sprite: null,
      backdrop,
      settled: false,
      resolve: resolveFn,
      onLoadedData,
      onEnded,
      onError,
    }

    this.layoutSession()

    const playAttempt = video.play()
    if (playAttempt && typeof playAttempt.catch === 'function') {
      playAttempt.catch(() => {
        if (!this.session || this.session.video !== video) return
        if (!video.muted) {
          video.muted = true
          const mutedAttempt = video.play()
          if (mutedAttempt && typeof mutedAttempt.catch === 'function') {
            mutedAttempt.catch(() => {
              finish(true)
            })
          }
        } else {
          finish(true)
        }
      })
    }

    return {
      promise,
      settleNow: () => {
        finish(true)
      },
    }
  }

  update(_dtSec: number): void {
    if (!this.session) return
    const { video } = this.session
    if (video.readyState >= VIDEO_HAVE_CURRENT_DATA) {
      if (!this.session.source && video.videoWidth > 0 && video.videoHeight > 0) {
        this.attachVideoSprite()
        this.layoutSession()
      }
      this.session.source?.update()
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    this.layoutSession()
  }

  clear(): void {
    if (!this.session) return
    const active = this.session
    this.session = null
    if (!active.settled) {
      active.settled = true
      this.lastEnded = true
      this.teardownSession(active)
      active.resolve()
    }
  }

  destroy(): void {
    this.clear()
    this.container.destroy({ children: true })
  }

  getState(): MovieState {
    if (!this.session) {
      return {
        active: false,
        name: null,
        url: null,
        currentTime: 0,
        duration: 0,
        ended: this.lastEnded,
      }
    }
    const { name, url, video } = this.session
    return {
      active: true,
      name,
      url,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      ended: video.ended,
    }
  }

  private attachVideoSprite(): void {
    if (!this.session || this.session.source) return
    const { video } = this.session
    if (video.videoWidth <= 0 || video.videoHeight <= 0) return

    const source = new VideoSource({
      resource: video,
      autoPlay: false,
      loop: false,
      updateFPS: 0,
    })
    const texture = new Texture({ source })
    const sprite = new Sprite(texture)
    sprite.anchor.set(0.5, 0.5)
    this.container.addChild(sprite)

    this.session.source = source
    this.session.texture = texture
    this.session.sprite = sprite
    source.update()
  }

  private layoutSession(): void {
    if (!this.session) return
    const { backdrop, sprite, video } = this.session

    backdrop.clear()
    backdrop
      .rect(0, 0, this.logicalWidth, this.logicalHeight)
      .fill({ color: 0x000000, alpha: 1 })

    if (!sprite || video.videoWidth <= 0 || video.videoHeight <= 0) return
    const scale = Math.min(
      this.logicalWidth / video.videoWidth,
      this.logicalHeight / video.videoHeight,
    )
    sprite.position.set(this.logicalWidth / 2, this.logicalHeight / 2)
    sprite.scale.set(scale)
  }

  private teardownSession(active: ActiveMovieSession): void {
    const {
      video,
      source,
      texture,
      sprite,
      backdrop,
      onLoadedData,
      onEnded,
      onError,
    } = active
    video.removeEventListener('loadeddata', onLoadedData)
    video.removeEventListener('ended', onEnded)
    video.removeEventListener('error', onError)
    try {
      video.pause()
      video.removeAttribute('src')
      video.load()
    } catch {
      // Ignore DOM media teardown errors in headless/stub environments.
    }
    if (sprite) {
      if (sprite.parent) sprite.parent.removeChild(sprite)
      sprite.destroy()
    }
    if (backdrop.parent) backdrop.parent.removeChild(backdrop)
    backdrop.destroy()
    texture?.destroy(false)
    source?.destroy()
    this.container.visible = false
  }
}
