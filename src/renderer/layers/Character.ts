import {
  ColorMatrixFilter,
  Container,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js'
import type {
  CharacterChangeTransition,
  CharacterFilterSpec,
  CharacterSpecialEffectMode,
  CharacterTalkState,
  CharacterTalkVisual,
  StageCharacterChangeOptions,
  StageCharacterFadeInOptions,
  StageCharacterFadeOutOptions,
  StageCharacterMoveOptions,
  StageCharacterShakeOptions,
  StageCharacterSpecialEffectOptions,
  StageCharacterSpriteState,
  SvtScriptMeta,
  WaitHandle,
} from '../../core/types.ts'

export const CHARA_TALK_HIGHLIGHT_TINT = 0xffffff // Full brightness (neutral white tint) for active speakers
export const CHARA_TALK_DIM_TINT = 0x808080 // 50% gray multiply tint for dimmed non-speaking characters
/** Pure black RGB tint (0, 0, 0) for `[charaShadow <slot> true]` silhouette rendering. */
export const CHARA_SHADOW_TINT = 0x000000
export const CHARA_TALK_DEPTH_BOOST = 1000 // Z-index lift above base depth (0..10) so active speakers render in front

const BASE_STAGE_WIDTH = 1024 // FGO 16:9 logical stage width (1024x576) and standard CharaFigure width
const BASE_STAGE_HEIGHT = 576 // FGO 16:9 logical stage height (1024x576); centered UIImageM origin is Y = 288
const BASE_FIGURE_HEIGHT = 1024 // FGO standard CharaFigure canvas height (bodyH = 1024 - faceH = 768 for 256px faces)
const DEFAULT_FACE_SIZE = 256 // Standard FGO CharaFigure expression grid cell size (256x256, 4 columns per 1024px)

export interface CharaFigureCompositeState {
  sourceTexture: Texture
  svtScript: SvtScriptMeta | null
  face: number
  renderTexture: RenderTexture | null
  croppedTexture: Texture | null
}

export interface CharaFigureLayoutOptions {
  stageCenterX: number
  x: number
  y: number
  scale: number
  svtScript: SvtScriptMeta | null
  /**
   * Whether to apply `svtScript.offsetY` upward shift. Defaults to `true` for
   * full-body `CharacterLayer` sprites; `CommunicationLayer` passes `false`
   * because communication bust `*_merged.png` textures already have their head
   * baked near the top of the frame (`faceY ≈ 21..28`).
   */
  applyOffsetY?: boolean
  shakeOffsetX?: number
  shakeOffsetY?: number
}

/**
 * Shared FGO CharaFigure sprite layout used by both `CharacterLayer` and
 * `CommunicationLayer`. Applies `svtScript.offsetX` (+right), `svtScript.offsetY`
 * (+up), `svtScript.scale` (`<= 0` -> `1.0`), and 2048x2048 HD normalization while
 * preserving native 1x scale for 2048x768 wide CharaFigure bodies.
 */
export function layoutCharaFigureSprite(
  sprite: Sprite,
  options: CharaFigureLayoutOptions,
): void {
  const {
    stageCenterX,
    x,
    y,
    scale,
    svtScript,
    applyOffsetY = true,
    shakeOffsetX = 0,
    shakeOffsetY = 0,
  } = options
  // Use (0, 0) anchor with explicit pivot so svtScript offsetX/offsetY
  // apply cleanly in texture space without double-offsetting.
  sprite.anchor.set(0, 0)
  const texW = sprite.texture.width || BASE_STAGE_WIDTH
  const texH = sprite.texture.height || BASE_FIGURE_HEIGHT - DEFAULT_FACE_SIZE
  const offsetX = svtScript?.offsetX ?? 0
  const offsetY = applyOffsetY ? (svtScript?.offsetY ?? 0) : 0
  // FGO svtScript offsetX (+right) and offsetY (+up) shift the figure relative to stage origin.
  sprite.pivot.set(texW / 2 - offsetX, offsetY)
  // Normalize 2048x2048 HD figures into 1024x1024 logical coordinates while
  // preserving native 1x scale for 2048x768 wide CharaFigure bodies.
  const baseScale =
    texW > BASE_STAGE_WIDTH && texH > BASE_STAGE_WIDTH
      ? BASE_STAGE_WIDTH / texW
      : 1
  // svtScript.scale <= 0 means default 1.0 in FGO mstSvtScript data.
  const svtScale = svtScript && svtScript.scale > 0 ? svtScript.scale : 1
  sprite.scale.set(baseScale * scale * svtScale)
  // FGO Unity coords: origin at stage horizontal center, +X right, +Y up.
  sprite.x = stageCenterX + x + shakeOffsetX
  sprite.y = -y + shakeOffsetY
}

/**
 * Shared FGO `*_merged.png` body + expression face GPU compositor used by both
 * `CharacterLayer` and `CommunicationLayer`.
 *
 * Crops the top `texW x (1024 - faceH)` body region (e.g. `768` for standard `256px`
 * faces across both `1024`-wide and `2048`-wide figures) and stamps the 1-indexed
 * `(faceW x faceH)` grid cell below `y = bodyH` at native `(svtScript.faceX, faceY)`
 * into a per-slot `RenderTexture`. When `svtScript` or its `faceX`/`faceY` is absent,
 * face stamping is cleanly skipped while still cropping out the bottom expression strip.
 */
export function composeCharaFigureTexture(
  state: CharaFigureCompositeState,
  targetSprite: Sprite,
  renderer: Renderer | null,
): void {
  const src = state.sourceTexture
  const texW = src.width || BASE_STAGE_WIDTH
  const texH = src.height || BASE_STAGE_WIDTH
  const { faceW, faceH } = resolveFaceDimensions(state.svtScript)
  const bodyH = Math.min(Math.max(1, BASE_FIGURE_HEIGHT - faceH), texH)
  const hasFaceSheet = texH > bodyH

  if (!hasFaceSheet) {
    if (state.renderTexture) {
      state.renderTexture.destroy(true)
      state.renderTexture = null
    }
    if (state.croppedTexture) {
      state.croppedTexture.destroy(false)
      state.croppedTexture = null
    }
    targetSprite.texture = src
    return
  }

  if (!renderer) {
    if (state.renderTexture) {
      state.renderTexture.destroy(true)
      state.renderTexture = null
    }
    state.croppedTexture?.destroy(false)
    state.croppedTexture = new Texture({
      source: src.source,
      frame: new Rectangle(0, 0, texW, bodyH),
    })
    targetSprite.texture = state.croppedTexture
    return
  }

  if (state.croppedTexture) {
    state.croppedTexture.destroy(false)
    state.croppedTexture = null
  }

  if (
    !state.renderTexture ||
    state.renderTexture.width !== texW ||
    state.renderTexture.height !== bodyH
  ) {
    state.renderTexture?.destroy(true)
    state.renderTexture = RenderTexture.create({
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
  const svt = state.svtScript
  if (
    state.face >= 1 &&
    svt &&
    typeof svt.faceX === 'number' &&
    Number.isFinite(svt.faceX) &&
    typeof svt.faceY === 'number' &&
    Number.isFinite(svt.faceY)
  ) {
    const cols = Math.max(1, Math.floor(BASE_STAGE_WIDTH / faceW))
    const idx = state.face - 1
    const sx = (idx % cols) * faceW
    const sy = bodyH + Math.floor(idx / cols) * faceH

    if (sx + faceW <= texW && sy + faceH <= texH) {
      faceTex = new Texture({
        source: src.source,
        frame: new Rectangle(sx, sy, faceW, faceH),
      })
      const faceSprite = new Sprite(faceTex)
      faceSprite.x = Math.round(svt.faceX)
      faceSprite.y = Math.round(svt.faceY)
      composeRoot.addChild(faceSprite)
    }
  }

  renderer.render({
    container: composeRoot,
    target: state.renderTexture,
    clear: true,
  })

  targetSprite.texture = state.renderTexture
  composeRoot.destroy({ children: true })
  bodyTex.destroy(false)
  faceTex?.destroy(false)
}

function resolveFaceDimensions(svtScript: SvtScriptMeta | null): {
  faceW: number
  faceH: number
} {
  const fallback =
    svtScript && svtScript.faceSize > 0 ? svtScript.faceSize : DEFAULT_FACE_SIZE
  const faceW =
    svtScript?.faceWidth && svtScript.faceWidth > 0
      ? svtScript.faceWidth
      : fallback
  const faceH =
    svtScript?.faceHeight && svtScript.faceHeight > 0
      ? svtScript.faceHeight
      : fallback
  return { faceW, faceH }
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
  returnToStart?: boolean
  resolve: () => void
  settled: boolean
}

interface ActiveCharaShakeTween {
  slot: string
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveCharaSpecialEffectTween {
  slot: string
  effectType: string
  mode: CharacterSpecialEffectMode
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

interface ActiveCharaChangeTween {
  slot: string
  transition: CharacterChangeTransition
  targetAlpha: number
  durationSec: number
  elapsedSec: number
  outgoingSprite: Sprite
  outgoingRenderTexture: RenderTexture | null
  outgoingCroppedTexture: Texture | null
  resolve: () => void
  settled: boolean
}

// Procedural alternation count (4 full old/new cycles) for `[charaChange ... blink]`.
const CHARA_CHANGE_BLINK_STEPS = 8

// Procedural tint approximations for FGO `[charaSpecialEffect]` dissolve/appear shaders.
const SPECIAL_EFFECT_DARK_ERASE_TINT = 0x3b2854 // Dark violet-black dissolve for darkEnemyErasure
const SPECIAL_EFFECT_ENEMY_ERASE_TINT = 0xff8866 // Crimson-ember disintegration for enemyErasure
const SPECIAL_EFFECT_SPIRIT_ERASE_TINT = 0xc8f0ff // Cyan-white spirit dissolve for erasure/wipe
const SPECIAL_EFFECT_APPEAR_TINT = 0xfff2c2 // Luminous golden-white materialization for appearance

interface CharacterSpriteEntry {
  slot: string
  charaGraphId: string
  sprite: Sprite
  sourceTexture: Texture
  svtScript: SvtScriptMeta | null
  face: number
  renderTexture: RenderTexture | null
  croppedTexture: Texture | null
  x: number
  y: number
  shakeOffsetX: number
  shakeOffsetY: number
  scale: number
  depth: number
  shadow: boolean
  filter: CharacterFilterSpec | null
  isImage: boolean
  colorFilter: ColorMatrixFilter | null
  tween: ActiveCharaTween | null
  moveTween: ActiveCharaMoveTween | null
  shakeTween: ActiveCharaShakeTween | null
  specialEffectTween: ActiveCharaSpecialEffectTween | null
  changeTween: ActiveCharaChangeTween | null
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

/**
 * Owns character sprite slots, GPU face-sheet compositing, fade/move tweens,
 * and `[charaTalk]` dim/highlight/z-order styling.
 */
export class CharacterLayer {
  readonly container = new Container({ label: 'characterLayer' })

  private logicalWidth: number
  private readonly getRenderer: () => Renderer | null
  private readonly characterFaces = new Map<string, number>()
  private readonly characterShadows = new Map<string, boolean>()
  private readonly characterFilters = new Map<string, CharacterFilterSpec | null>()
  private readonly characterSprites = new Map<string, CharacterSpriteEntry>()
  private charaTalkState: CharacterTalkState = {
    enabled: true,
    depthEnabled: true,
    activeSlots: [],
  }

  constructor(width: number, getRenderer: () => Renderer | null) {
    this.logicalWidth = width
    this.getRenderer = getRenderer
    this.container.sortableChildren = true
  }

  resize(width: number): void {
    this.logicalWidth = width
    for (const entry of this.characterSprites.values()) {
      this.layoutCharacterSprite(entry)
      this.applyCharaTalkToEntry(entry)
    }
  }

  private resolveSpriteY(
    entry: CharacterSpriteEntry,
    y: number,
    shakeOffsetY = 0,
  ): number {
    return (entry.isImage ? BASE_STAGE_HEIGHT / 2 : 0) - y + shakeOffsetY
  }

  private layoutCharacterSprite(entry: CharacterSpriteEntry): void {
    if (entry.isImage) {
      const texW = entry.sprite.texture.width || BASE_STAGE_WIDTH
      const texH = entry.sprite.texture.height || BASE_STAGE_WIDTH
      const maxDim = Math.max(texW, texH)
      const baseScale =
        maxDim > BASE_STAGE_WIDTH ? BASE_STAGE_WIDTH / maxDim : 1
      entry.sprite.anchor.set(0.5, 0.5)
      entry.sprite.pivot.set(0, 0)
      entry.sprite.scale.set(baseScale * entry.scale)
      entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
      entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
      this.applyCharaTalkToEntry(entry)
      return
    }
    layoutCharaFigureSprite(entry.sprite, {
      stageCenterX: this.logicalWidth / 2,
      x: entry.x,
      y: entry.y,
      scale: entry.scale,
      svtScript: entry.svtScript,
      shakeOffsetX: entry.shakeOffsetX,
      shakeOffsetY: entry.shakeOffsetY,
    })
    this.applyCharaTalkToEntry(entry)
  }

  setCharacterDepth(slot: string, depth: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.depth = depth
    this.container.sortableChildren = true
    this.applyCharaTalkToEntry(entry)
  }

  setCharacterScale(slot: string, scale: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    const safeScale = Number.isFinite(scale) && scale >= 0 ? scale : 1
    if (entry.scale === safeScale) return
    entry.scale = safeScale
    this.layoutCharacterSprite(entry)
  }

  private composeCharacterTexture(entry: CharacterSpriteEntry): void {
    if (entry.isImage) {
      if (entry.renderTexture) {
        entry.renderTexture.destroy(true)
        entry.renderTexture = null
      }
      if (entry.croppedTexture) {
        entry.croppedTexture.destroy(false)
        entry.croppedTexture = null
      }
      entry.sprite.texture = entry.sourceTexture
      return
    }
    composeCharaFigureTexture(entry, entry.sprite, this.getRenderer())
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
      shadow,
      filter,
      toAlpha = 1,
      preserveMotion = false,
      isImage = false,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const targetAlpha = Math.max(
      0,
      Math.min(1, Number.isFinite(toAlpha) ? toAlpha : 1),
    )
    const resolvedFace = face ?? this.characterFaces.get(slot) ?? 0
    this.characterFaces.set(slot, resolvedFace)
    const resolvedShadow = shadow ?? this.characterShadows.get(slot) ?? false
    this.characterShadows.set(slot, resolvedShadow)
    const resolvedFilter =
      filter !== undefined ? filter : (this.characterFilters.get(slot) ?? null)
    this.characterFilters.set(slot, resolvedFilter)

    let entry = this.characterSprites.get(slot)
    let fromAlpha = 0

    if (entry) {
      if (entry.tween && !entry.tween.settled) {
        entry.tween.settled = true
        entry.tween.resolve()
        entry.tween = null
      }
      if (!preserveMotion) {
        if (entry.moveTween && !entry.moveTween.settled) {
          entry.moveTween.settled = true
          entry.moveTween.resolve()
          entry.moveTween = null
        }
        this.stopEntryShake(entry)
        this.cancelSpecialEffectTween(entry)
        this.cancelChangeTween(entry)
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
      entry.shadow = resolvedShadow
      entry.filter = resolvedFilter
      entry.isImage = isImage
    } else {
      const sprite = new Sprite(texture)
      sprite.label = `chara:${slot}`
      this.container.addChild(sprite)
      entry = {
        slot,
        charaGraphId,
        sprite,
        sourceTexture: texture,
        svtScript,
        face: resolvedFace,
        renderTexture: null,
        croppedTexture: null,
        x,
        y,
        shakeOffsetX: 0,
        shakeOffsetY: 0,
        scale,
        depth,
        shadow: resolvedShadow,
        filter: resolvedFilter,
        isImage,
        colorFilter: null,
        tween: null,
        moveTween: null,
        shakeTween: null,
        specialEffectTween: null,
        changeTween: null,
      }
      this.characterSprites.set(slot, entry)
    }

    this.composeCharacterTexture(entry)
    this.layoutCharacterSprite(entry)
    this.applyCharaTalkToEntry(entry)
    this.applyEntryFilter(entry)

    if (instant || safeDuration <= 0) {
      entry.sprite.alpha = targetAlpha
      entry.sprite.visible = targetAlpha > 0
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    entry.sprite.visible = true
    entry.sprite.alpha = fromAlpha
    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const tween: ActiveCharaTween = {
      slot,
      fromAlpha,
      toAlpha: targetAlpha,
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
    this.cancelSpecialEffectTween(entry)

    const startAlpha =
      fromAlpha !== undefined
        ? Math.max(0, Math.min(1, fromAlpha))
        : entry.sprite.alpha

    if (instant || safeDuration <= 0 || startAlpha <= 0) {
      this.stopEntryShake(entry)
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

  moveCharacter(options: StageCharacterMoveOptions): WaitHandle {
    const {
      slot,
      toX,
      toY,
      durationSec,
      easing,
      returnToStart = false,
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
      // If interrupting an active round-trip lunge, restore its rest position first so
      // back-to-back [charaMoveReturn] calls never drift away from the rest anchor.
      if (entry.moveTween.returnToStart) {
        entry.x = entry.moveTween.fromX
        entry.y = entry.moveTween.fromY
      }
      entry.moveTween.settled = true
      entry.moveTween.resolve()
      entry.moveTween = null
    }

    if (instant || safeDuration <= 0) {
      const targetX = returnToStart ? entry.x : toX
      const targetY = returnToStart ? entry.y : toY
      entry.x = targetX
      entry.y = targetY
      entry.sprite.x = this.logicalWidth / 2 + targetX + entry.shakeOffsetX
      entry.sprite.y = this.resolveSpriteY(entry, targetY, entry.shakeOffsetY)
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
      returnToStart,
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

  shakeCharacter(options: StageCharacterShakeOptions): WaitHandle {
    const {
      slot,
      cycleSec,
      xAmp,
      yAmp,
      durationSec,
      instant = false,
    } = options
    const entry = this.characterSprites.get(slot)
    if (!entry) {
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    this.stopEntryShake(entry)

    const safeCycle = Number.isFinite(cycleSec) && cycleSec > 0 ? cycleSec : 0.05
    const safeX = Number.isFinite(xAmp) ? Math.abs(xAmp) : 0
    const safeY = Number.isFinite(yAmp) ? Math.abs(yAmp) : 0
    const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0

    if (instant || (safeX === 0 && safeY === 0)) {
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    let resolveFn!: () => void
    const promise =
      safeDur > 0
        ? new Promise<void>((resolve) => {
            resolveFn = resolve
          })
        : Promise.resolve()
    if (safeDur === 0) {
      resolveFn = () => {}
    }

    const shakeTween: ActiveCharaShakeTween = {
      slot,
      cycleSec: safeCycle,
      xAmp: safeX,
      yAmp: safeY,
      durationSec: safeDur,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    entry.shakeTween = shakeTween
    this.applyEntryShakeOffset(entry, shakeTween)

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.shakeTween === shakeTween) {
          this.stopEntryShake(current)
        }
      },
    }
  }

  stopCharacterShake(slot?: string): void {
    if (slot !== undefined) {
      const entry = this.characterSprites.get(slot)
      if (entry) this.stopEntryShake(entry)
      return
    }
    for (const entry of this.characterSprites.values()) {
      this.stopEntryShake(entry)
    }
  }

  private applyEntryShakeOffset(
    entry: CharacterSpriteEntry,
    shake: ActiveCharaShakeTween,
  ): void {
    const stepIdx = Math.floor(shake.elapsedSec / shake.cycleSec)
    const signX = stepIdx % 2 === 0 ? 1 : -1
    const signY =
      shake.xAmp > 0 && shake.yAmp > 0
        ? Math.floor(stepIdx / 2) % 2 === 0
          ? 1
          : -1
        : signX
    entry.shakeOffsetX = shake.xAmp > 0 ? shake.xAmp * signX : 0
    entry.shakeOffsetY = shake.yAmp > 0 ? shake.yAmp * signY : 0
    entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
    entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
  }

  private stopEntryShake(entry: CharacterSpriteEntry): void {
    const shake = entry.shakeTween
    entry.shakeTween = null
    entry.shakeOffsetX = 0
    entry.shakeOffsetY = 0
    entry.sprite.x = this.logicalWidth / 2 + entry.x
    entry.sprite.y = this.resolveSpriteY(entry, entry.y)
    if (shake && !shake.settled) {
      shake.settled = true
      shake.resolve()
    }
  }

  private cancelSpecialEffectTween(entry: CharacterSpriteEntry): void {
    const fx = entry.specialEffectTween
    entry.specialEffectTween = null
    if (fx && !fx.settled) {
      fx.settled = true
      fx.resolve()
    }
  }

  private applySpecialEffectVisual(
    entry: CharacterSpriteEntry,
    fx: ActiveCharaSpecialEffectTween,
    progress: number,
  ): void {
    const t = Math.max(0, Math.min(1, progress))
    if (fx.mode === 'erase') {
      entry.sprite.visible = true
      if (fx.effectType === 'darkEnemyErasure') {
        entry.sprite.tint = SPECIAL_EFFECT_DARK_ERASE_TINT
        entry.sprite.alpha = 1 - t
      } else if (fx.effectType === 'enemyErasure') {
        entry.sprite.tint = SPECIAL_EFFECT_ENEMY_ERASE_TINT
        entry.sprite.alpha = 1 - t
      } else if (fx.effectType === 'flashErasure') {
        entry.sprite.tint = CHARA_TALK_HIGHLIGHT_TINT
        // Bright flash hold during first 30%, then dissolve to 0
        entry.sprite.alpha = t < 0.3 ? 1 : 1 - (t - 0.3) / 0.7
      } else {
        entry.sprite.tint = SPECIAL_EFFECT_SPIRIT_ERASE_TINT
        entry.sprite.alpha = 1 - t
      }
      return
    }

    if (fx.mode === 'appear') {
      entry.sprite.visible = true
      entry.sprite.alpha = t
      entry.sprite.tint =
        t < 0.7 ? SPECIAL_EFFECT_APPEAR_TINT : this.computeCharaTalkVisual(entry.slot, entry.depth).tint
      return
    }

    // mode === 'flash': luminous highlight pulse preserving sprite visibility
    entry.sprite.visible = true
    const pulse = Math.sin(Math.PI * t)
    entry.sprite.tint =
      pulse > 0.25
        ? CHARA_TALK_HIGHLIGHT_TINT
        : entry.shadow
          ? CHARA_SHADOW_TINT
          : this.computeCharaTalkVisual(entry.slot, entry.depth).tint
  }

  private finishSpecialEffectTween(
    entry: CharacterSpriteEntry,
    fx: ActiveCharaSpecialEffectTween,
  ): void {
    if (fx.settled) return
    fx.settled = true
    entry.specialEffectTween = null
    if (fx.mode === 'erase') {
      this.stopEntryShake(entry)
      entry.sprite.alpha = 0
      entry.sprite.visible = false
    } else if (fx.mode === 'appear') {
      entry.sprite.alpha = 1
      entry.sprite.visible = true
    }
    this.applyCharaTalkToEntry(entry)
    fx.resolve()
  }

  playCharacterSpecialEffect(
    options: StageCharacterSpecialEffectOptions,
  ): WaitHandle {
    const { slot, effectType, mode, durationSec, instant = false } = options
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
    this.cancelSpecialEffectTween(entry)

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    if (instant || safeDuration <= 0) {
      if (mode === 'erase') {
        this.stopEntryShake(entry)
        entry.sprite.alpha = 0
        entry.sprite.visible = false
      } else if (mode === 'appear') {
        entry.sprite.alpha = 1
        entry.sprite.visible = true
      }
      this.applyCharaTalkToEntry(entry)
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const fx: ActiveCharaSpecialEffectTween = {
      slot,
      effectType,
      mode,
      durationSec: safeDuration,
      elapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    entry.specialEffectTween = fx
    this.applySpecialEffectVisual(entry, fx, 0)

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.specialEffectTween === fx) {
          this.finishSpecialEffectTween(current, fx)
        }
      },
    }
  }

  stopCharacterSpecialEffect(slot: string, effectType?: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry?.specialEffectTween) return
    const fx = entry.specialEffectTween
    if (effectType && effectType !== '0' && fx.effectType !== effectType) {
      return
    }
    this.finishSpecialEffectTween(entry, fx)
  }

  setCharacterFace(slot: string, face: number): void {
    this.characterFaces.set(slot, face)
    const entry = this.characterSprites.get(slot)
    if (entry && entry.face !== face) {
      entry.face = face
      this.composeCharacterTexture(entry)
    }
  }

  changeCharacter(options: StageCharacterChangeOptions): WaitHandle {
    const {
      slot,
      charaGraphId,
      texture,
      svtScript = null,
      face,
      transition,
      durationSec,
      instant = false,
    } = options

    this.characterFaces.set(slot, face)
    const entry = this.characterSprites.get(slot)
    if (!entry) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    this.cancelChangeTween(entry)

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const shouldAnimate =
      !instant &&
      transition !== 'normal' &&
      safeDuration > 0 &&
      entry.sprite.visible &&
      entry.sprite.alpha > 0

    if (!shouldAnimate) {
      entry.charaGraphId = charaGraphId
      entry.sourceTexture = texture
      entry.svtScript = svtScript
      entry.face = face
      this.composeCharacterTexture(entry)
      this.layoutCharacterSprite(entry)
      this.applyCharaTalkToEntry(entry)
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    const targetAlpha = entry.sprite.alpha
    const outgoingSprite = new Sprite(entry.sprite.texture)
    outgoingSprite.label = `chara:${slot}:outgoing`
    outgoingSprite.anchor.copyFrom(entry.sprite.anchor)
    outgoingSprite.pivot.copyFrom(entry.sprite.pivot)
    outgoingSprite.scale.copyFrom(entry.sprite.scale)
    outgoingSprite.x = entry.sprite.x
    outgoingSprite.y = entry.sprite.y
    outgoingSprite.tint = entry.sprite.tint
    outgoingSprite.zIndex = entry.sprite.zIndex
    outgoingSprite.alpha = targetAlpha
    this.container.addChild(outgoingSprite)

    // Transfer ownership of outgoing GPU textures so composeCharacterTexture allocates fresh targets.
    const outgoingRenderTexture = entry.renderTexture
    const outgoingCroppedTexture = entry.croppedTexture
    entry.renderTexture = null
    entry.croppedTexture = null

    entry.charaGraphId = charaGraphId
    entry.sourceTexture = texture
    entry.svtScript = svtScript
    entry.face = face
    this.composeCharacterTexture(entry)
    this.layoutCharacterSprite(entry)
    this.applyCharaTalkToEntry(entry)
    entry.sprite.visible = true
    entry.sprite.alpha = transition === 'fade' ? 0 : targetAlpha
    if (transition === 'blink') {
      entry.sprite.visible = false
      outgoingSprite.visible = true
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const changeTween: ActiveCharaChangeTween = {
      slot,
      transition,
      targetAlpha,
      durationSec: safeDuration,
      elapsedSec: 0,
      outgoingSprite,
      outgoingRenderTexture,
      outgoingCroppedTexture,
      resolve: resolveFn,
      settled: false,
    }
    entry.changeTween = changeTween

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.changeTween === changeTween) {
          this.finishChangeTween(current, changeTween)
        }
      },
    }
  }

  private cancelChangeTween(entry: CharacterSpriteEntry): void {
    const ch = entry.changeTween
    if (!ch) return
    this.finishChangeTween(entry, ch)
  }

  private finishChangeTween(
    entry: CharacterSpriteEntry,
    ch: ActiveCharaChangeTween,
  ): void {
    if (ch.settled) return
    ch.settled = true
    entry.changeTween = null
    if (ch.outgoingSprite.parent) {
      ch.outgoingSprite.parent.removeChild(ch.outgoingSprite)
    }
    ch.outgoingSprite.destroy()
    ch.outgoingRenderTexture?.destroy(true)
    ch.outgoingCroppedTexture?.destroy(false)
    entry.sprite.alpha = ch.targetAlpha
    entry.sprite.visible = ch.targetAlpha > 0
    ch.resolve()
  }

  setCharacterShadow(slot: string, shadow: boolean): void {
    this.characterShadows.set(slot, shadow)
    const entry = this.characterSprites.get(slot)
    if (entry && entry.shadow !== shadow) {
      entry.shadow = shadow
      this.applyCharaTalkToEntry(entry)
    }
  }

  getCharacterShadow(slot: string): boolean {
    return this.characterShadows.get(slot) ?? false
  }

  setCharacterFilter(slot: string, filter: CharacterFilterSpec | null): void {
    const normalized = filter && filter.type !== 'normal' ? { ...filter } : null
    this.characterFilters.set(slot, normalized)
    const entry = this.characterSprites.get(slot)
    if (entry) {
      entry.filter = normalized
      this.applyEntryFilter(entry)
      this.applyCharaTalkToEntry(entry)
    }
  }

  getCharacterFilter(slot: string): CharacterFilterSpec | null {
    return this.characterFilters.get(slot) ?? null
  }

  private applyEntryFilter(entry: CharacterSpriteEntry): void {
    if (entry.colorFilter) {
      entry.sprite.filters = null
      entry.colorFilter.destroy()
      entry.colorFilter = null
    }
    const spec = entry.filter
    if (!spec || spec.type === 'normal' || !this.getRenderer()) {
      return
    }

    const cm = new ColorMatrixFilter()
    if (spec.type === 'silhouette') {
      const rgb = spec.color ?? 0x000000
      const r = ((rgb >> 16) & 0xff) / 255
      const g = ((rgb >> 8) & 0xff) / 255
      const b = (rgb & 0xff) / 255
      // Replace RGB with exact silhouette color while preserving original sprite alpha.
      cm.matrix = [
        0, 0, 0, 0, r,
        0, 0, 0, 0, g,
        0, 0, 0, 0, b,
        0, 0, 0, 1, 0,
      ]
    } else if (spec.type === 'gray') {
      cm.desaturate()
    } else if (spec.type === 'sepia') {
      cm.sepia(false)
    } else if (spec.type === 'inversion') {
      cm.negative(false)
    }

    entry.colorFilter = cm
    entry.sprite.filters = [cm]
  }

  getCharacterFace(slot: string): number | undefined {
    return this.characterFaces.get(slot)
  }

  getCharacterAlpha(slot: string): number | undefined {
    return this.characterSprites.get(slot)?.sprite.alpha
  }

  getCharacterSprites(): Record<string, StageCharacterSpriteState> {
    const out: Record<string, StageCharacterSpriteState> = {}
    for (const [slot, entry] of this.characterSprites.entries()) {
      const tween = entry.tween
      const moveTween = entry.moveTween
      const fxTween = entry.specialEffectTween
      const changeTween = entry.changeTween
      const alphaTransitioning = Boolean(tween && !tween.settled)
      const moveTransitioning = Boolean(moveTween && !moveTween.settled)
      const fxTransitioning = Boolean(fxTween && !fxTween.settled)
      const changeTransitioning = Boolean(changeTween && !changeTween.settled)
      const transitioning =
        alphaTransitioning ||
        moveTransitioning ||
        fxTransitioning ||
        changeTransitioning
      const progress =
        changeTransitioning && changeTween && changeTween.durationSec > 0
          ? Math.min(1, changeTween.elapsedSec / changeTween.durationSec)
          : fxTransitioning && fxTween && fxTween.durationSec > 0
            ? Math.min(1, fxTween.elapsedSec / fxTween.durationSec)
            : moveTransitioning && moveTween && moveTween.durationSec > 0
              ? Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
              : tween && tween.durationSec > 0
                ? Math.min(1, tween.elapsedSec / tween.durationSec)
                : 1
      out[slot] = {
        slot,
        charaGraphId: entry.charaGraphId,
        x: entry.x,
        y: entry.y,
        scale: entry.scale,
        depth: entry.depth,
        zIndex: entry.sprite.zIndex,
        alpha: entry.sprite.alpha,
        visible: entry.sprite.visible,
        transitioning,
        progress,
        face: entry.face,
        shadow: entry.shadow,
        filter: entry.filter ? { ...entry.filter } : null,
        tint: Number(entry.sprite.tint),
        shakeActive: Boolean(entry.shakeTween && !entry.shakeTween.settled),
        shakeOffsetX: entry.shakeOffsetX,
        shakeOffsetY: entry.shakeOffsetY,
        specialEffect: fxTransitioning && fxTween ? fxTween.effectType : null,
      }
    }
    return out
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
    if (entry.isImage) {
      entry.sprite.tint = entry.shadow ? CHARA_SHADOW_TINT : CHARA_TALK_HIGHLIGHT_TINT
      entry.sprite.zIndex = entry.depth
      return
    }
    const visual = this.computeCharaTalkVisual(entry.slot, entry.depth)
    entry.sprite.tint = entry.shadow ? CHARA_SHADOW_TINT : visual.tint
    entry.sprite.zIndex = visual.zIndex
  }

  private applyCharaTalkToLayer(): void {
    this.container.sortableChildren = true
    for (const entry of this.characterSprites.values()) {
      this.applyCharaTalkToEntry(entry)
    }
  }

  update(dtSec: number): void {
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
        // Round-trip lunge (`[charaMoveReturn]`): outbound 0..0.5 -> peak at 0.5 -> return 0.5..1.0.
        const travelProgress = moveTween.returnToStart
          ? rawProgress <= 0.5
            ? rawProgress * 2
            : (1 - rawProgress) * 2
          : rawProgress
        const eased = evaluateEasing(moveTween.easing, travelProgress)
        entry.x = moveTween.fromX + (moveTween.toX - moveTween.fromX) * eased
        entry.y = moveTween.fromY + (moveTween.toY - moveTween.fromY) * eased
        entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
        entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
        if (rawProgress >= 1) {
          this.finishCharacterMoveTween(entry, moveTween)
        }
      }

      const shakeTween = entry.shakeTween
      if (shakeTween && !shakeTween.settled) {
        shakeTween.elapsedSec += dtSec
        if (
          shakeTween.durationSec > 0 &&
          shakeTween.elapsedSec >= shakeTween.durationSec
        ) {
          this.stopEntryShake(entry)
        } else {
          this.applyEntryShakeOffset(entry, shakeTween)
        }
      }

      const fxTween = entry.specialEffectTween
      if (fxTween && !fxTween.settled) {
        fxTween.elapsedSec += dtSec
        const progress = Math.min(1, fxTween.elapsedSec / fxTween.durationSec)
        if (progress >= 1) {
          this.finishSpecialEffectTween(entry, fxTween)
        } else {
          this.applySpecialEffectVisual(entry, fxTween, progress)
        }
      }

      const changeTween = entry.changeTween
      if (changeTween && !changeTween.settled) {
        changeTween.elapsedSec += dtSec
        const t = Math.min(1, changeTween.elapsedSec / changeTween.durationSec)
        if (t >= 1) {
          this.finishChangeTween(entry, changeTween)
        } else if (changeTween.transition === 'fade') {
          entry.sprite.alpha = changeTween.targetAlpha * t
          changeTween.outgoingSprite.alpha = changeTween.targetAlpha * (1 - t)
        } else if (changeTween.transition === 'blink') {
          const stepIdx = Math.floor(t * CHARA_CHANGE_BLINK_STEPS)
          const showNew = stepIdx % 2 === 1
          entry.sprite.visible = showNew
          changeTween.outgoingSprite.visible = !showNew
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
    const finalX = moveTween.returnToStart ? moveTween.fromX : moveTween.toX
    const finalY = moveTween.returnToStart ? moveTween.fromY : moveTween.toY
    entry.x = finalX
    entry.y = finalY
    entry.sprite.x = this.logicalWidth / 2 + finalX + entry.shakeOffsetX
    entry.sprite.y = this.resolveSpriteY(entry, finalY, entry.shakeOffsetY)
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
    if (tween.toAlpha <= 0) {
      this.stopEntryShake(entry)
    }
    entry.tween = null
    tween.resolve()
  }

  clear(): void {
    this.characterFaces.clear()
    this.characterShadows.clear()
    this.characterFilters.clear()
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
      this.stopEntryShake(entry)
      this.cancelSpecialEffectTween(entry)
      this.cancelChangeTween(entry)
      if (entry.colorFilter) {
        entry.sprite.filters = null
        entry.colorFilter.destroy()
        entry.colorFilter = null
      }
      this.container.removeChild(entry.sprite)
      entry.sprite.destroy()
      entry.renderTexture?.destroy(true)
      entry.renderTexture = null
      entry.croppedTexture?.destroy(false)
      entry.croppedTexture = null
    }
    this.characterSprites.clear()
    this.charaTalkState = {
      enabled: true,
      depthEnabled: true,
      activeSlots: [],
    }
  }

  destroy(): void {
    this.clear()
  }
}
