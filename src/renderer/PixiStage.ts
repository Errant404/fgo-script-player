import {
  Application,
  Container,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
  type Ticker,
} from 'pixi.js'
import type {
  ActiveEffectState,
  BackgroundState,
  CharacterTalkState,
  CharacterTalkVisual,
  FadeState,
  MaskState,
  ShakeState,
  FlashState,
  StageBackgroundOptions,
  StageCharacterFadeInOptions,
  StageCharacterFadeOutOptions,
  StageCharacterMoveOptions,
  StageCharacterSpriteState,
  StageController,
  StageEffectOptions,
  StageFadeOptions,
  StageMaskOptions,
  StageWipeOptions,
  StageShakeOptions,
  StageFlashOptions,
  SvtScriptMeta,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { EffectOverlay } from './EffectOverlay.ts'
import { WipeOverlay } from './WipeOverlay.ts'

export const STAGE_WIDTH_STANDARD = 1024
export const STAGE_WIDTH_FULLSCREEN = 1344
export const STAGE_HEIGHT = 576
export const MAX_STAGE_DPR = 2
export const CHARA_TALK_HIGHLIGHT_TINT = 0xffffff
export const CHARA_TALK_DIM_TINT = 0x808080
export const CHARA_TALK_DEPTH_BOOST = 1000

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
interface ActiveBgTween {
  outgoing: Sprite
  incoming: Sprite
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveWipeTween {
  pattern: string
  direction: 'out' | 'in'
  softness: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveCharaTween {
  slot: string
  fromAlpha: number
  toAlpha: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveCharaMoveTween {
  slot: string
  fromX: number
  fromY: number
  toX: number
  toY: number
  durationSec: number
  elapsedSec: number
  easing?: string
  resolve: () => void
  settled: boolean
}

interface ActiveShakeTween {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

function evaluateEasing(name: string | undefined, t: number): number {
  if (!name || t <= 0 || t >= 1) return t
  switch (name) {
    case 'easeInSine':
      return 1 - Math.cos((t * Math.PI) / 2)
    case 'easeOutSine':
      return Math.sin((t * Math.PI) / 2)
    case 'easeInOutSine':
      return -(Math.cos(Math.PI * t) - 1) / 2
    case 'easeInQuad':
      return t * t
    case 'easeOutQuad':
      return 1 - (1 - t) * (1 - t)
    case 'easeInOutQuad':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    case 'easeInCubic':
      return t * t * t
    case 'easeOutCubic':
      return 1 - Math.pow(1 - t, 3)
    case 'easeInOutCubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    case 'easeInQuart':
      return t * t * t * t
    case 'easeOutQuart':
      return 1 - Math.pow(1 - t, 4)
    case 'easeInOutQuart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2
    default:
      return t
  }
}

interface CharacterSpriteEntry {
  slot: string
  charaGraphId: string
  sprite: Sprite
  sourceTexture: Texture
  svtScript: SvtScriptMeta | null
  face: number
  renderTexture: RenderTexture | null
  x: number
  y: number
  scale: number
  depth: number
  tween: ActiveCharaTween | null
  moveTween: ActiveCharaMoveTween | null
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
  private maskSprite: Sprite | null = null
  private flashSprite: Sprite | null = null
  private currentBgSprite: Sprite | null = null
  private readonly characterFaces = new Map<string, number>()
  private readonly characterSprites = new Map<string, CharacterSpriteEntry>()
  private wipeOverlay: WipeOverlay | null = null
  private effectOverlay: EffectOverlay | null = null
  private charaTalkState: CharacterTalkState = {
    enabled: true,
    depthEnabled: true,
    activeSlots: [],
  }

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

  private flashState: FlashState = {
    active: false,
    mode: null,
    color: 0x000000,
    alpha: 0,
    phase: 'idle',
    progress: 1,
  }

  private wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  private maskState: MaskState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
  }

  private shakeState: ShakeState = {
    active: false,
    cycleSec: 0,
    xAmp: 0,
    yAmp: 0,
    durationSec: 0,
    offsetX: 0,
    offsetY: 0,
  }

  private activeFadeTween: ActiveFadeTween | null = null
  private activeMaskTween: ActiveMaskTween | null = null
  private activeFlashTween: ActiveFlashTween | null = null
  private activeBgTween: ActiveBgTween | null = null
  private activeWipeTween: ActiveWipeTween | null = null
  private activeShakeTween: ActiveShakeTween | null = null

  private readonly onTick = (ticker: Ticker): void => {
    const dtSec = ticker.deltaMS / 1000
    this.updateBgTween(dtSec)
    this.updateCharacterTweens(dtSec)
    this.updateWipeTween(dtSec)
    this.updateMaskTween(dtSec)
    this.updateFlashTween(dtSec)
    this.updateFadeTween(dtSec)
    this.updateShakeTween(dtSec)
    this.effectOverlay?.update(dtSec)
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

    this.characterLayer.sortableChildren = true
    this.app.stage.addChild(
      this.backgroundLayer,
      this.characterLayer,
      this.effectLayer,
      this.fadeLayer,
    )

    const effectOverlay = new EffectOverlay(this._logicalWidth, this._logicalHeight)
    this.effectLayer.addChild(effectOverlay.container)
    this.effectOverlay = effectOverlay

    const wipeOverlay = new WipeOverlay(this._logicalWidth, this._logicalHeight)
    if (this.wipeState.active && this.wipeState.pattern) {
      wipeOverlay.setFilter(
        this.wipeState.pattern,
        this.wipeState.range,
        this.wipeState.softness,
      )
    }
    this.effectLayer.addChild(wipeOverlay.mesh)
    this.wipeOverlay = wipeOverlay

    const flashSprite = new Sprite(Texture.WHITE)
    flashSprite.label = 'flashOverlay'
    flashSprite.width = this._logicalWidth
    flashSprite.height = this._logicalHeight
    flashSprite.tint = this.flashState.color
    flashSprite.alpha = this.flashState.alpha
    flashSprite.visible = this.flashState.alpha > 0
    this.effectLayer.addChild(flashSprite)
    this.flashSprite = flashSprite

    const maskSprite = new Sprite(Texture.WHITE)
    maskSprite.label = 'maskOverlay'
    maskSprite.width = this._logicalWidth
    maskSprite.height = this._logicalHeight
    maskSprite.tint = this.maskState.color
    maskSprite.alpha = this.maskState.alpha
    maskSprite.visible = this.maskState.alpha > 0
    this.fadeLayer.addChild(maskSprite)
    this.maskSprite = maskSprite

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
    if (this.maskSprite) {
      this.maskSprite.width = this._logicalWidth
      this.maskSprite.height = this._logicalHeight
    }
    if (this.fadeSprite) {
      this.fadeSprite.width = this._logicalWidth
      this.fadeSprite.height = this._logicalHeight
    }
    if (this.flashSprite) {
      this.flashSprite.width = this._logicalWidth
      this.flashSprite.height = this._logicalHeight
    }
    if (this.wipeOverlay) {
      this.wipeOverlay.resize(this._logicalWidth, this._logicalHeight)
    }
    if (this.effectOverlay) {
      this.effectOverlay.resize(this._logicalWidth, this._logicalHeight)
    }
    if (this.currentBgSprite) {
      this.layoutBackgroundSprite(this.currentBgSprite, this.bgState.fullWidth)
    }
    for (const entry of this.characterSprites.values()) {
      this.layoutCharacterSprite(entry)
    }
  }

  private layoutCharacterSprite(entry: CharacterSpriteEntry): void {
    const { sprite, x, y, scale } = entry
    sprite.anchor.set(0.5, 0)
    // Normalize 2048x2048 HD figures into 1024-wide logical coordinates.
    const texW = sprite.texture.width || STAGE_WIDTH_STANDARD
    const baseScale = STAGE_WIDTH_STANDARD / texW
    sprite.scale.set(baseScale * scale)
    // FGO Unity coords: origin at stage horizontal center, +X right, +Y up.
    sprite.x = this._logicalWidth / 2 + x
    sprite.y = -y
    this.applyCharaTalkToEntry(entry)
  }

  setCharacterDepth(slot: string, depth: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.depth = depth
    this.characterLayer.sortableChildren = true
    this.applyCharaTalkToEntry(entry)
  }

  /**
   * Composites the character's base body (top 1024x768 region of `*_merged.png`)
   * with the active expression face crop (1-indexed grid cells below y=768 at
   * `svtScript.faceX`, `svtScript.faceY`, `faceSize`) into a per-slot
   * `RenderTexture` so half-alpha fades never bleed body pixels through the face.
   */
  private composeCharacterTexture(entry: CharacterSpriteEntry): void {
    const src = entry.sourceTexture
    const texW = src.width || STAGE_WIDTH_STANDARD
    const texH = src.height || STAGE_WIDTH_STANDARD
    const bodyH = Math.min(Math.round(texW * 0.75), texH)
    const hasFaceSheet = texH > bodyH

    if (!hasFaceSheet || !this.initialized) {
      if (entry.renderTexture) {
        entry.renderTexture.destroy(true)
        entry.renderTexture = null
      }
      entry.sprite.texture = src
      return
    }

    if (
      !entry.renderTexture ||
      entry.renderTexture.width !== texW ||
      entry.renderTexture.height !== bodyH
    ) {
      entry.renderTexture?.destroy(true)
      entry.renderTexture = RenderTexture.create({
        width: texW,
        height: bodyH,
        resolution: 1,
      })
    }

    const composeRoot = new Container()
    const bodyTex = new Texture({
      source: src.source,
      frame: new Rectangle(0, 0, texW, bodyH),
    })
    const bodySprite = new Sprite(bodyTex)
    composeRoot.addChild(bodySprite)

    let faceTex: Texture | null = null
    if (entry.face >= 1) {
      const ratio = texW / STAGE_WIDTH_STANDARD
      const faceSize = Math.round((entry.svtScript?.faceSize ?? 256) * ratio)
      const cols = Math.max(1, Math.floor(texW / faceSize))
      const idx = entry.face - 1
      const sx = (idx % cols) * faceSize
      const sy = bodyH + Math.floor(idx / cols) * faceSize

      if (sy + faceSize <= texH) {
        faceTex = new Texture({
          source: src.source,
          frame: new Rectangle(sx, sy, faceSize, faceSize),
        })
        const faceSprite = new Sprite(faceTex)
        faceSprite.x = Math.round((entry.svtScript?.faceX ?? 384) * ratio)
        faceSprite.y = Math.round((entry.svtScript?.faceY ?? 149) * ratio)
        composeRoot.addChild(faceSprite)
      }
    }

    this.app.renderer.render({
      container: composeRoot,
      target: entry.renderTexture,
      clear: true,
    })

    entry.sprite.texture = entry.renderTexture
    composeRoot.destroy({ children: true })
    bodyTex.destroy(false)
    faceTex?.destroy(false)
  }

  fadeInCharacter(options: StageCharacterFadeInOptions): WaitHandle {
    const {
      slot,
      charaGraphId,
      texture,
      x,
      y,
      depth,
      scale,
      durationSec,
      instant = false,
      face,
      svtScript = null,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const resolvedFace = face ?? this.characterFaces.get(slot) ?? 0
    this.characterFaces.set(slot, resolvedFace)

    let entry = this.characterSprites.get(slot)
    let fromAlpha = 0

    if (entry) {
      if (entry.tween && !entry.tween.settled) {
        entry.tween.settled = true
        entry.tween.resolve()
        entry.tween = null
      }
      if (entry.moveTween && !entry.moveTween.settled) {
        entry.moveTween.settled = true
        entry.moveTween.resolve()
        entry.moveTween = null
      }
      fromAlpha = entry.sprite.visible ? entry.sprite.alpha : 0
      entry.sourceTexture = texture
      entry.svtScript = svtScript
      entry.face = resolvedFace
      entry.charaGraphId = charaGraphId
      entry.x = x
      entry.y = y
      entry.scale = scale
      entry.depth = depth
    } else {
      const sprite = new Sprite(texture)
      sprite.label = `chara:${slot}`
      this.characterLayer.addChild(sprite)
      entry = {
        slot,
        charaGraphId,
        sprite,
        sourceTexture: texture,
        svtScript,
        face: resolvedFace,
        renderTexture: null,
        x,
        y,
        scale,
        depth,
        tween: null,
        moveTween: null,
      }
      this.characterSprites.set(slot, entry)
    }

    this.composeCharacterTexture(entry)
    this.layoutCharacterSprite(entry)
    this.applyCharaTalkToEntry(entry)
    entry.sprite.visible = true

    if (instant || safeDuration <= 0) {
      entry.sprite.alpha = 1
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    entry.sprite.alpha = fromAlpha
    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveCharaTween = {
      slot,
      fromAlpha,
      toAlpha: 1,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    entry.tween = tween

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.tween === tween) {
          this.finishCharacterTween(current, tween)
        }
      },
    }
  }

  moveCharacter(options: StageCharacterMoveOptions): WaitHandle {
    const {
      slot,
      toX,
      toY,
      durationSec,
      easing,
      instant = false,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const entry = this.characterSprites.get(slot)
    if (!entry) {
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    if (entry.moveTween && !entry.moveTween.settled) {
      entry.moveTween.settled = true
      entry.moveTween.resolve()
      entry.moveTween = null
    }

    if (instant || safeDuration <= 0) {
      entry.x = toX
      entry.y = toY
      entry.sprite.x = this._logicalWidth / 2 + toX
      entry.sprite.y = -toY
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    const fromX = entry.x
    const fromY = entry.y
    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const moveTween: ActiveCharaMoveTween = {
      slot,
      fromX,
      fromY,
      toX,
      toY,
      durationSec: safeDuration,
      elapsedSec: 0,
      easing,
      resolve: resolveFn,
      settled: false,
    }
    entry.moveTween = moveTween

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.moveTween === moveTween) {
          this.finishCharacterMoveTween(current, moveTween)
        }
      },
    }
  }

  private updateCharacterTweens(dtSec: number): void {
    for (const entry of this.characterSprites.values()) {
      const tween = entry.tween
      if (tween && !tween.settled) {
        tween.elapsedSec += dtSec
        const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
        entry.sprite.alpha =
          tween.fromAlpha + (tween.toAlpha - tween.fromAlpha) * progress
        if (progress >= 1) {
          this.finishCharacterTween(entry, tween)
        }
      }

      const moveTween = entry.moveTween
      if (moveTween && !moveTween.settled) {
        moveTween.elapsedSec += dtSec
        const rawProgress = Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
        const eased = evaluateEasing(moveTween.easing, rawProgress)
        entry.x = moveTween.fromX + (moveTween.toX - moveTween.fromX) * eased
        entry.y = moveTween.fromY + (moveTween.toY - moveTween.fromY) * eased
        entry.sprite.x = this._logicalWidth / 2 + entry.x
        entry.sprite.y = -entry.y
        if (rawProgress >= 1) {
          this.finishCharacterMoveTween(entry, moveTween)
        }
      }
    }
  }

  private finishCharacterMoveTween(
    entry: CharacterSpriteEntry,
    moveTween: ActiveCharaMoveTween,
  ): void {
    if (moveTween.settled) return
    moveTween.settled = true
    entry.x = moveTween.toX
    entry.y = moveTween.toY
    entry.sprite.x = this._logicalWidth / 2 + moveTween.toX
    entry.sprite.y = -moveTween.toY
    entry.moveTween = null
    moveTween.resolve()
  }

  private finishCharacterTween(
    entry: CharacterSpriteEntry,
    tween: ActiveCharaTween,
  ): void {
    if (tween.settled) return
    tween.settled = true
    entry.sprite.alpha = tween.toAlpha
    entry.sprite.visible = tween.toAlpha > 0
    entry.tween = null
    tween.resolve()
  }

  getCharacterSprites(): Record<string, StageCharacterSpriteState> {
    const out: Record<string, StageCharacterSpriteState> = {}
    for (const [slot, entry] of this.characterSprites.entries()) {
      const tween = entry.tween
      const moveTween = entry.moveTween
      const alphaTransitioning = Boolean(tween && !tween.settled)
      const moveTransitioning = Boolean(moveTween && !moveTween.settled)
      const transitioning = alphaTransitioning || moveTransitioning
      const progress =
        moveTransitioning && moveTween && moveTween.durationSec > 0
          ? Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
          : tween && tween.durationSec > 0
            ? Math.min(1, tween.elapsedSec / tween.durationSec)
            : 1
      out[slot] = {
        slot,
        charaGraphId: entry.charaGraphId,
        x: entry.x,
        y: entry.y,
        depth: entry.depth,
        zIndex: entry.sprite.zIndex,
        alpha: entry.sprite.alpha,
        visible: entry.sprite.visible,
        transitioning,
        progress,
        face: entry.face,
      }
    }
    return out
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

  private updateMaskTween(dtSec: number): void {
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

  getMaskState(): MaskState {
    return { ...this.maskState }
  }

  setCharacterFace(slot: string, face: number): void {
    this.characterFaces.set(slot, face)
    const entry = this.characterSprites.get(slot)
    if (entry && entry.face !== face) {
      entry.face = face
      this.composeCharacterTexture(entry)
    }
  }

  getCharacterFace(slot: string): number | undefined {
    return this.characterFaces.get(slot)
  }

  getCharacterAlpha(slot: string): number | undefined {
    return this.characterSprites.get(slot)?.sprite.alpha
  }

  fadeOutCharacter(options: StageCharacterFadeOutOptions): WaitHandle {
    const { slot, fromAlpha, durationSec, instant = false } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    const entry = this.characterSprites.get(slot)
    if (!entry) {
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    if (entry.tween && !entry.tween.settled) {
      entry.tween.settled = true
      entry.tween.resolve()
      entry.tween = null
    }

    const startAlpha =
      fromAlpha !== undefined
        ? Math.max(0, Math.min(1, fromAlpha))
        : entry.sprite.alpha

    if (instant || safeDuration <= 0 || startAlpha <= 0) {
      entry.sprite.alpha = 0
      entry.sprite.visible = false
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    entry.sprite.alpha = startAlpha
    entry.sprite.visible = true

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveCharaTween = {
      slot,
      fromAlpha: startAlpha,
      toAlpha: 0,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    entry.tween = tween

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.tween === tween) {
          this.finishCharacterTween(current, tween)
        }
      },
    }
  }

  setWipeFilter(pattern: string, range: number, softness: number): void {
    this.cancelWipeTween()
    const clampedRange = Math.max(0, Math.min(1, Number.isFinite(range) ? range : 0))
    const clampedSoftness = Math.max(0, Number.isFinite(softness) ? softness : 0)
    const active = clampedRange > 0
    this.wipeState = {
      active,
      pattern: active ? pattern : null,
      range: clampedRange,
      softness: clampedSoftness,
      direction: null,
      transitioning: false,
      progress: 1,
    }
    if (this.wipeOverlay) {
      this.wipeOverlay.setFilter(pattern, clampedRange, clampedSoftness)
    }
  }

  startWipe(options: StageWipeOptions): WaitHandle {
    const {
      pattern,
      direction,
      durationSec,
      softness = 1,
      instant = false,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const safeSoftness = Math.max(0, Number.isFinite(softness) ? softness : 1)

    this.cancelWipeTween()

    if (instant || safeDuration <= 0) {
      const finalRange = direction === 'out' ? 1 : 0
      if (this.wipeOverlay) {
        if (finalRange > 0) {
          this.wipeOverlay.setFilter(pattern, finalRange, safeSoftness)
        } else {
          this.wipeOverlay.clear()
        }
      }
      this.wipeState = {
        active: finalRange > 0,
        pattern: finalRange > 0 ? pattern : null,
        range: finalRange,
        softness: safeSoftness,
        direction,
        transitioning: false,
        progress: 1,
      }
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    const startRange = direction === 'out' ? 0 : 1
    if (this.wipeOverlay) {
      if (startRange > 0) {
        this.wipeOverlay.setFilter(pattern, startRange, safeSoftness)
      } else {
        this.wipeOverlay.clear()
      }
    }
    this.wipeState = {
      active: true,
      pattern,
      range: startRange,
      softness: safeSoftness,
      direction,
      transitioning: true,
      progress: 0,
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveWipeTween = {
      pattern,
      direction,
      softness: safeSoftness,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    this.activeWipeTween = tween

    return {
      promise,
      settleNow: () => {
        if (this.activeWipeTween === tween) {
          this.finishWipeTween(tween)
        }
      },
    }
  }

  private updateWipeTween(dtSec: number): void {
    const tween = this.activeWipeTween
    if (!tween || tween.settled) return
    tween.elapsedSec += dtSec
    const progress = Math.min(1, tween.elapsedSec / tween.durationSec)
    const range = tween.direction === 'out' ? progress : 1 - progress
    if (this.wipeOverlay) {
      if (range > 0) {
        this.wipeOverlay.setFilter(tween.pattern, range, tween.softness)
      } else {
        this.wipeOverlay.clear()
      }
    }
    this.wipeState = {
      active: progress < 1 || range > 0,
      pattern: progress < 1 || range > 0 ? tween.pattern : null,
      range,
      softness: tween.softness,
      direction: tween.direction,
      transitioning: progress < 1,
      progress,
    }
    if (progress >= 1) {
      this.finishWipeTween(tween)
    }
  }

  private finishWipeTween(tween: ActiveWipeTween): void {
    if (tween.settled) return
    tween.settled = true
    const finalRange = tween.direction === 'out' ? 1 : 0
    if (this.wipeOverlay) {
      if (finalRange > 0) {
        this.wipeOverlay.setFilter(tween.pattern, finalRange, tween.softness)
      } else {
        this.wipeOverlay.clear()
      }
    }
    this.activeWipeTween = null
    this.wipeState = {
      active: finalRange > 0,
      pattern: finalRange > 0 ? tween.pattern : null,
      range: finalRange,
      softness: tween.softness,
      direction: tween.direction,
      transitioning: false,
      progress: 1,
    }
    tween.resolve()
  }

  private cancelWipeTween(): void {
    if (this.activeWipeTween) {
      const tween = this.activeWipeTween
      tween.settled = true
      this.activeWipeTween = null
      tween.resolve()
    }
  }

  clearWipe(): void {
    this.cancelWipeTween()
    this.wipeState = {
      active: false,
      pattern: null,
      range: 0,
      softness: 0,
      direction: null,
      transitioning: false,
      progress: 1,
    }
    this.wipeOverlay?.clear()
  }

  getWipeState(): WipeState {
    return { ...this.wipeState }
  }

  startShake(options: StageShakeOptions): WaitHandle {
    const { cycleSec, xAmp, yAmp, durationSec, instant = false } = options
    const safeCycle = Number.isFinite(cycleSec) && cycleSec > 0 ? cycleSec : 1 / 60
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
    this.backgroundLayer.position.set(0, 0)
    this.characterLayer.position.set(0, 0)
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

  private applyShakeOffset(
    offsetX: number,
    offsetY: number,
    tween: ActiveShakeTween,
  ): void {
    this.backgroundLayer.position.set(offsetX, offsetY)
    this.characterLayer.position.set(offsetX, offsetY)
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

  private updateShakeTween(dtSec: number): void {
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

  setCharaTalk(state: CharacterTalkState): void {
    this.charaTalkState = {
      enabled: state.enabled,
      depthEnabled: state.depthEnabled,
      activeSlots: [...state.activeSlots],
    }
    this.applyCharaTalkToLayer()
  }

  getCharaTalkState(): CharacterTalkState {
    return {
      ...this.charaTalkState,
      activeSlots: [...this.charaTalkState.activeSlots],
    }
  }

  computeCharaTalkVisual(slot: string, baseDepth = 0): CharacterTalkVisual {
    const { enabled, depthEnabled, activeSlots } = this.charaTalkState
    if (!enabled || activeSlots.length === 0) {
      return {
        highlighted: true,
        tint: CHARA_TALK_HIGHLIGHT_TINT,
        zIndex: baseDepth,
      }
    }
    const isActive = activeSlots.includes(slot)
    return {
      highlighted: isActive,
      tint: isActive ? CHARA_TALK_HIGHLIGHT_TINT : CHARA_TALK_DIM_TINT,
      zIndex: isActive && depthEnabled ? baseDepth + CHARA_TALK_DEPTH_BOOST : baseDepth,
    }
  }

  private applyCharaTalkToEntry(entry: CharacterSpriteEntry): void {
    const visual = this.computeCharaTalkVisual(entry.slot, entry.depth)
    entry.sprite.tint = visual.tint
    entry.sprite.zIndex = visual.zIndex
  }

  private applyCharaTalkToLayer(): void {
    this.characterLayer.sortableChildren = true
    for (const entry of this.characterSprites.values()) {
      this.applyCharaTalkToEntry(entry)
    }
  }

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

  private updateFlashTween(dtSec: number): void {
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

  playEffect(options: StageEffectOptions): WaitHandle {
    if (!this.effectOverlay) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }
    return this.effectOverlay.play(options)
  }

  stopEffect(name?: string): void {
    this.effectOverlay?.stop(name)
  }

  destroyEffect(name?: string): void {
    this.effectOverlay?.destroyEffect(name)
  }

  getEffectsState(): ActiveEffectState[] {
    return this.effectOverlay ? this.effectOverlay.getActiveEffects() : []
  }

  clearSceneAndOverlays(): void {
    this.cancelBgTween()
    this.cancelWipeTween()
    this.cancelMaskTween()
    this.cancelFadeTween()
    this.stopShake()
    this.stopFlash()
    this.effectOverlay?.clear()
    this.characterFaces.clear()
    for (const entry of this.characterSprites.values()) {
      if (entry.tween && !entry.tween.settled) {
        entry.tween.settled = true
        entry.tween.resolve()
        entry.tween = null
      }
      if (entry.moveTween && !entry.moveTween.settled) {
        entry.moveTween.settled = true
        entry.moveTween.resolve()
        entry.moveTween = null
      }
      this.characterLayer.removeChild(entry.sprite)
      entry.sprite.destroy()
      entry.renderTexture?.destroy(true)
      entry.renderTexture = null
    }
    this.characterSprites.clear()
    this.clearWipe()
    this.stopShake()
    this.charaTalkState = {
      enabled: true,
      depthEnabled: true,
      activeSlots: [],
    }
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
    if (this.destroyed) return
    this.destroyed = true
    this.cancelBgTween()
    this.cancelWipeTween()
    this.cancelMaskTween()
    this.cancelFadeTween()
    this.stopShake()
    this.cancelFlashTween()
    if (this.wipeOverlay) {
      this.wipeOverlay.destroy()
      this.wipeOverlay = null
    }
    if (this.effectOverlay) {
      this.effectOverlay.destroy()
      this.effectOverlay = null
    }
    if (this.initialized) {
      this.app.ticker.remove(this.onTick)
      this.app.destroy(true, { children: true })
      this.initialized = false
    }
  }
}
