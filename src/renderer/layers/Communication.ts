import {
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js'
import { STAGE_HEIGHT } from '../../core/constants.ts'
import { POSITION_LIST } from '../../core/positions.ts'
import type {
  CommunicationCharaState,
  StageCommunicationCharaOptions,
  SvtScriptMeta,
  WaitHandle,
} from '../../core/types.ts'
import {
  composeCharaFigureTexture,
  layoutCharaFigureSprite,
} from '../utils/figureComposite.ts'
import { evaluateEasing } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

const HOLOGRAM_TINT = 0x8be9ff // Procedural hologram cyan tint
const HOLOGRAM_TARGET_ALPHA = 0.88 // Procedural hologram steady-state translucency
const DEFAULT_COMM_DURATION_SEC = 0.4 // Default hologram aperture open duration

interface ActiveCommEntry {
  charaGraphId: string
  positionIndex: number
  x: number
  y: number
  effectType: number
  variant: number
  face: number
  sourceTexture: Texture
  svtScript: SvtScriptMeta | null
  renderTexture: RenderTexture | null
  croppedTexture: Texture | null
  root: Container
  portraitSprite: Sprite
  scanlineGraphics: Graphics
  durationSec: number
  elapsedSec: number
  scanElapsedSec: number
  transitioning: boolean
  resolve: () => void
  settled: boolean
}

/**
 * PixiJS v8 hologram communication portrait layer (`[communicationChara]`,
 * `[communicationCharaLoop]`, `[communicationCharaFace]`, `[communicationCharaClear]`).
 *
 * Composites `*_merged.png` body + active expression face into a `RenderTexture`
 * (always cropping to the top 4:3 body region so the bottom expression strip never leaks)
 * and renders cyan hologram tint, animated horizontal CRT scanlines, and an opening
 * projection aperture tween on the stage `effectLayer`.
 */
export class CommunicationLayer implements StageLayer {
  readonly container = new Container({ label: 'communicationLayer' })
  private logicalWidth: number
  private readonly getRenderer: () => Renderer | null
  private entry: ActiveCommEntry | null = null

  constructor(width: number, getRenderer: () => Renderer | null) {
    this.logicalWidth = width
    this.getRenderer = getRenderer
  }

  resize(width: number): void {
    this.logicalWidth = width
    if (this.entry) {
      this.layoutEntry(this.entry)
    }
  }

  show(options: StageCommunicationCharaOptions): WaitHandle {
    this.clear()

    const positionIndex = options.positionIndex
    const x = options.x ?? (POSITION_LIST[positionIndex] ?? 0)
    const y = options.y ?? 0
    const durationSec = Math.max(
      0,
      Number.isFinite(options.durationSec ?? DEFAULT_COMM_DURATION_SEC)
        ? (options.durationSec ?? DEFAULT_COMM_DURATION_SEC)
        : DEFAULT_COMM_DURATION_SEC,
    )
    const isInstant =
      Boolean(options.instant) || Boolean(options.skipIntro) || durationSec <= 0

    const root = new Container({ label: `comm:${options.charaGraphId}` })
    const portraitSprite = new Sprite(options.texture)
    portraitSprite.tint = HOLOGRAM_TINT
    const scanlineGraphics = new Graphics({ label: 'commScanlines' })

    root.addChild(portraitSprite, scanlineGraphics)
    this.container.addChild(root)

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const entry: ActiveCommEntry = {
      charaGraphId: options.charaGraphId,
      positionIndex,
      x,
      y,
      effectType: options.effectType,
      variant: options.variant,
      face: Math.max(0, Math.floor(options.face)),
      sourceTexture: options.texture,
      svtScript: options.svtScript ?? null,
      renderTexture: null,
      croppedTexture: null,
      root,
      portraitSprite,
      scanlineGraphics,
      durationSec,
      elapsedSec: isInstant ? durationSec : 0,
      scanElapsedSec: 0,
      transitioning: !isInstant,
      resolve: resolveFn,
      settled: isInstant,
    }

    this.entry = entry
    this.composeTexture(entry)
    this.layoutEntry(entry)
    this.applyVisualProgress(entry, isInstant ? 1 : 0)

    if (isInstant) {
      resolveFn()
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    return {
      promise,
      settleNow: () => {
        if (this.entry === entry) {
          this.finishTween(entry)
        }
      },
    }
  }

  setFace(face: number): void {
    if (!this.entry) return
    const nextFace = Math.max(0, Math.floor(face))
    if (this.entry.face === nextFace) return
    this.entry.face = nextFace
    this.composeTexture(this.entry)
    this.layoutEntry(this.entry)
  }

  update(dtSec: number): void {
    const entry = this.entry
    if (!entry) return
    const safeDt = Math.max(0, Math.min(0.1, dtSec))
    entry.scanElapsedSec += safeDt

    if (entry.transitioning && !entry.settled) {
      entry.elapsedSec += safeDt
      const progress =
        entry.durationSec > 0 ? Math.min(1, entry.elapsedSec / entry.durationSec) : 1
      this.applyVisualProgress(entry, progress)
      if (progress >= 1) {
        this.finishTween(entry)
      }
    } else {
      this.drawScanlines(entry, 1)
    }
  }

  clear(): void {
    const entry = this.entry
    if (!entry) return
    this.entry = null
    if (!entry.settled) {
      entry.settled = true
      entry.resolve()
    }
    if (entry.root.parent) {
      entry.root.parent.removeChild(entry.root)
    }
    entry.portraitSprite.destroy()
    entry.scanlineGraphics.destroy()
    entry.root.destroy()
    entry.renderTexture?.destroy(true)
    entry.renderTexture = null
    entry.croppedTexture?.destroy(false)
    entry.croppedTexture = null
  }

  getState(): CommunicationCharaState {
    const entry = this.entry
    if (!entry) {
      return {
        active: false,
        charaGraphId: null,
        positionIndex: 1,
        x: 0,
        effectType: 5,
        variant: 0,
        face: 0,
        alpha: 0,
        transitioning: false,
        progress: 1,
      }
    }
    const progress = entry.transitioning
      ? entry.durationSec > 0
        ? Math.min(1, entry.elapsedSec / entry.durationSec)
        : 1
      : 1
    return {
      active: true,
      charaGraphId: entry.charaGraphId,
      positionIndex: entry.positionIndex,
      x: entry.x,
      effectType: entry.effectType,
      variant: entry.variant,
      face: entry.face,
      alpha: entry.root.alpha,
      transitioning: entry.transitioning,
      progress,
    }
  }

  destroy(): void {
    this.clear()
    this.container.destroy({ children: true })
  }

  private finishTween(entry: ActiveCommEntry): void {
    if (entry.settled) return
    entry.settled = true
    entry.transitioning = false
    entry.elapsedSec = entry.durationSec
    this.applyVisualProgress(entry, 1)
    entry.resolve()
  }

  private layoutEntry(entry: ActiveCommEntry): void {
    // Pivot root around stage vertical midpoint (STAGE_HEIGHT / 2 = 288) so the
    // hologram aperture opens symmetrically while child portraitSprite at y = 0
    // lands at exact screen y = -entry.y (matching CharacterLayer 1:1).
    const stageMidY = STAGE_HEIGHT / 2
    entry.root.pivot.set(0, stageMidY)
    entry.root.x = this.logicalWidth / 2 + entry.x
    entry.root.y = stageMidY - entry.y

    layoutCharaFigureSprite(entry.portraitSprite, {
      stageCenterX: 0,
      x: 0,
      y: 0,
      scale: 1,
      svtScript: entry.svtScript,
      applyOffsetY: false,
    })
  }

  private applyVisualProgress(entry: ActiveCommEntry, progress: number): void {
    const clamped = Math.max(0, Math.min(1, progress))
    // Smooth ease-out aperture opening for hologram projection
    const eased = evaluateEasing('easeOutCubic', clamped)
    entry.root.alpha = HOLOGRAM_TARGET_ALPHA * eased
    entry.root.scale.set(1, 0.08 + 0.92 * eased)
    this.drawScanlines(entry, clamped)
  }

  private drawScanlines(entry: ActiveCommEntry, progress: number): void {
    const g = entry.scanlineGraphics
    g.clear()

    const boxW = 360
    const boxH = 440
    const left = -boxW / 2
    const top = STAGE_HEIGHT / 2 - boxH / 2

    // Subtle hologram glow backdrop & cyan corner frame brackets
    g.rect(left, top, boxW, boxH).fill({ color: 0x0ea5e9, alpha: 0.08 })
    const corner = 24
    g.moveTo(left, top + corner).lineTo(left, top).lineTo(left + corner, top)
    g.moveTo(left + boxW - corner, top).lineTo(left + boxW, top).lineTo(left + boxW, top + corner)
    g.moveTo(left, top + boxH - corner).lineTo(left, top + boxH).lineTo(left + corner, top + boxH)
    g.moveTo(left + boxW - corner, top + boxH).lineTo(left + boxW, top + boxH).lineTo(left + boxW, top + boxH - corner)
    g.stroke({ color: 0x38bdf8, width: 2.5, alpha: 0.78 })

    // Animated horizontal CRT scanlines
    const scroll = (entry.scanElapsedSec * 36) % 12
    for (let y = top + scroll; y < top + boxH; y += 12) {
      g.moveTo(left + 4, y)
        .lineTo(left + boxW - 4, y)
        .stroke({ color: 0x7dd3fc, width: 1, alpha: 0.22 })
    }

    // Bright projection sweep bar during opening reveal
    if (progress < 1) {
      const sweepY = top + boxH * progress
      g.rect(left, sweepY - 8, boxW, 16).fill({
        color: 0xe0f2fe,
        alpha: 0.65 * (1 - progress * 0.5),
      })
    }
  }

  private composeTexture(entry: ActiveCommEntry): void {
    composeCharaFigureTexture(entry, entry.portraitSprite, this.getRenderer())
  }
}
