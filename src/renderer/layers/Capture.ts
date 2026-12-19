import {
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type { CaptureState, WaitHandle } from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'

// Duration (seconds) for `[specialEffect cutting]` diagonal slice-and-slide separation.
const CUTTING_DURATION_SEC = 1.0
// Diagonal separation distance (px) for each half during `[specialEffect cutting]`.
const CUTTING_SLIDE_X = 96
const CUTTING_SLIDE_Y = 54

interface ActiveCuttingVisuals {
  topHalf: Sprite
  bottomHalf: Sprite
  topMask: Graphics
  bottomMask: Graphics
  slashLine: Graphics
}

/**
 * Dedicated `StageLayer` managing `[capture]`, `[captureRelease]`, and
 * `[specialEffect cutting]` screen-capture transitions on PixiJS v8.
 */
export class CaptureLayer implements StageLayer {
  readonly container = new Container({ label: 'captureLayer' })

  private logicalWidth: number
  private logicalHeight: number
  private readonly getRenderer: () => Renderer | null
  private readonly getStageRoot: () => Container | null

  private capturedTexture: RenderTexture | null = null
  private hasCaptureFlag = false
  private activeEffectName: string | null = null
  private activeTween: Tween | null = null
  private visuals: ActiveCuttingVisuals | null = null

  constructor(
    width: number = STAGE_WIDTH_STANDARD,
    height: number = STAGE_HEIGHT,
    getRenderer: () => Renderer | null = () => null,
    getStageRoot: () => Container | null = () => null,
  ) {
    this.logicalWidth = width
    this.logicalHeight = height
    this.getRenderer = getRenderer
    this.getStageRoot = getStageRoot
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
  }

  capture(): void {
    this.cleanupVisuals()
    if (this.capturedTexture) {
      this.capturedTexture.destroy(true)
      this.capturedTexture = null
    }
    this.hasCaptureFlag = true

    const renderer = this.getRenderer()
    const stageRoot = this.getStageRoot()
    if (!renderer || !stageRoot) {
      return
    }

    const rt = RenderTexture.create({
      width: this.logicalWidth,
      height: this.logicalHeight,
    })
    const prevVisible = this.container.visible
    this.container.visible = false
    try {
      renderer.render({ container: stageRoot, target: rt })
    } finally {
      this.container.visible = prevVisible
    }
    this.capturedTexture = rt
  }

  playSpecialEffect(effectType: string, instant = false): WaitHandle {
    this.cleanupVisuals()

    if (instant) {
      this.activeEffectName = null
      return resolvedWaitHandle()
    }

    const w = this.logicalWidth
    const h = this.logicalHeight
    const sourceTex: Texture = this.capturedTexture ?? Texture.WHITE

    // Diagonal cut from upper-right (w, 0) to lower-left (0, h)
    const topMask = new Graphics()
    topMask.poly([0, 0, w, 0, 0, h]).fill(0xffffff)

    const bottomMask = new Graphics()
    bottomMask.poly([w, 0, w, h, 0, h]).fill(0xffffff)

    const topHalf = new Sprite(sourceTex)
    topHalf.width = w
    topHalf.height = h
    topHalf.mask = topMask

    const bottomHalf = new Sprite(sourceTex)
    bottomHalf.width = w
    bottomHalf.height = h
    bottomHalf.mask = bottomMask

    const slashLine = new Graphics()
    slashLine.moveTo(w, 0).lineTo(0, h).stroke({ color: 0xffffff, width: 6, alpha: 1 })

    this.container.addChild(topMask, bottomMask, topHalf, bottomHalf, slashLine)
    this.visuals = { topHalf, bottomHalf, topMask, bottomMask, slashLine }
    this.activeEffectName = effectType

    const tween = new Tween({
      durationSec: CUTTING_DURATION_SEC,
      easing: 'easeInQuad',
      onUpdate: (eased, raw) => {
        if (!this.visuals) return
        const dx = lerp(0, CUTTING_SLIDE_X, eased)
        const dy = lerp(0, CUTTING_SLIDE_Y, eased)
        const alpha = lerp(1, 0, eased)

        // Upper-left half slides up-left; lower-right half slides down-right
        this.visuals.topHalf.x = -dx
        this.visuals.topHalf.y = -dy
        this.visuals.topMask.x = -dx
        this.visuals.topMask.y = -dy
        this.visuals.topHalf.alpha = alpha

        this.visuals.bottomHalf.x = dx
        this.visuals.bottomHalf.y = dy
        this.visuals.bottomMask.x = dx
        this.visuals.bottomMask.y = dy
        this.visuals.bottomHalf.alpha = alpha

        // Bright slash flash fades quickly over the first 35% of the cut
        this.visuals.slashLine.alpha = raw < 0.35 ? 1 - raw / 0.35 : 0
      },
      onComplete: () => {
        this.cleanupVisuals()
      },
    })
    this.activeTween = tween
    return tween.toWaitHandle()
  }

  release(): void {
    this.cleanupVisuals()
    if (this.capturedTexture) {
      this.capturedTexture.destroy(true)
      this.capturedTexture = null
    }
    this.hasCaptureFlag = false
  }

  getState(): CaptureState {
    return {
      hasCapture: this.hasCaptureFlag,
      activeSpecialEffect: this.activeEffectName,
      progress: this.activeTween ? this.activeTween.progress : 1,
    }
  }

  update(dtSec: number): void {
    this.activeTween?.step(dtSec)
  }

  private cleanupVisuals(): void {
    if (this.activeTween) {
      const tw = this.activeTween
      this.activeTween = null
      tw.cancel()
    }
    if (this.visuals) {
      const { topHalf, bottomHalf, topMask, bottomMask, slashLine } = this.visuals
      this.visuals = null
      topHalf.mask = null
      bottomHalf.mask = null
      this.container.removeChildren()
      topHalf.destroy()
      bottomHalf.destroy()
      topMask.destroy()
      bottomMask.destroy()
      slashLine.destroy()
    }
    this.activeEffectName = null
  }

  clear(): void {
    this.release()
  }

  destroy(): void {
    this.release()
  }
}
