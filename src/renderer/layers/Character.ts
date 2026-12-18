import {
  ColorMatrixFilter,
  Container,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js'
import {
  SCENE_SET_CENTER_Y,
  SCENE_TEXTURE_HEIGHT,
  STAGE_HEIGHT,
  STAGE_WIDTH_STANDARD,
} from '../../core/constants.ts'
import type {
  CharacterChangeTransition,
  CharacterFadeTimeLoopStep,
  CharacterFilterSpec,
  CharacterRollAxis,
  CharacterRelativeLoopKeyframe,
  CharacterSpecialEffectMode,
  CharacterTalkState,
  CharacterTalkVisual,
  StageCharacterChangeOptions,
  StageCharacterFadeInOptions,
  StageCharacterFadeOutOptions,
  StageCharacterFadeTimeLoopOptions,
  StageCharacterMoveOptions,
  StageCharacterMoveScaleOptions,
  StageCharacterRollAxisOptions,
  StageCharacterRollOptions,
  StageCharacterRelativeLoopMoveOptions,
  StageCharacterShakeOptions,
  StageCharacterSpecialEffectOptions,
  StageCharacterSpriteState,
  SvtScriptMeta,
  WaitHandle,
} from '../../core/types.ts'
import {
  composeCharaFigureTexture,
  layoutCharaFigureSprite,
} from '../utils/figureComposite.ts'
import { evaluateEasing, lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

export const CHARA_TALK_HIGHLIGHT_TINT = 0xffffff // Full brightness (neutral white tint) for active speakers
export const CHARA_TALK_DIM_TINT = 0x808080 // 50% gray multiply tint for dimmed non-speaking characters
/** Pure black RGB tint (0, 0, 0) for `[charaShadow <slot> true]` silhouette rendering. */
export const CHARA_SHADOW_TINT = 0x000000
export const CHARA_TALK_DEPTH_BOOST = 1000 // Z-index lift above base depth (0..10) so active speakers render in front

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
  returnEasing?: string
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

interface CharacterRollState {
  rollDeg: number
  rollAxisXDeg: number
  rollAxisYDeg: number
  pivotX: number
  pivotY: number
}

interface ActiveCharaRollAxisLoop {
  axis: CharacterRollAxis
  degPerSec: number
}

interface ActiveCharaRelativeLoopMove {
  slot: string
  anchorX: number
  anchorY: number
  keyframes: CharacterRelativeLoopKeyframe[]
  loopCount: number
  completedLoops: number
  segmentIndex: number
  segmentFromX: number
  segmentFromY: number
  segmentElapsedSec: number
  easing?: string
  resolve: () => void
  settled: boolean
}

interface ActiveCharaFadeTimeLoop {
  slot: string
  steps: CharacterFadeTimeLoopStep[]
  loopCount: number
  completedLoops: number
  stepIndex: number
  stepFromAlpha: number
  stepElapsedSec: number
  resolve: () => void
  settled: boolean
}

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
  rollDeg: number
  rollAxisXDeg: number
  rollAxisYDeg: number
  rollPivotX: number
  rollPivotY: number
  depth: number
  shadow: boolean
  filter: CharacterFilterSpec | null
  isImage: boolean
  isScene: boolean
  overlay: boolean
  colorFilter: ColorMatrixFilter | null
  tween: ActiveCharaTween | null
  moveTween: ActiveCharaMoveTween | null
  scaleTween: Tween | null
  rollTween: Tween | null
  rollAxisLoop: ActiveCharaRollAxisLoop | null
  shakeTween: ActiveCharaShakeTween | null
  specialEffectTween: ActiveCharaSpecialEffectTween | null
  changeTween: ActiveCharaChangeTween | null
  relativeLoopMove: ActiveCharaRelativeLoopMove | null
  fadeTimeLoop: ActiveCharaFadeTimeLoop | null
}

/**
 * Owns character sprite slots, GPU face-sheet compositing, fade/move tweens,
 * and `[charaTalk]` dim/highlight/z-order styling.
 */
export class CharacterLayer implements StageLayer {
  readonly container = new Container({ label: 'characterLayer' })
  /**
   * Camera-independent overlay container for `[overlayFadein]` sprites (letterbox bars,
   * full-screen CG overlays, and foreground character portraits). Mounted in `PixiStage`
   * above `characterLayer` and `effectOverlay.container`, below `wipe` / `fadeLayer`,
   * and outside `CameraController`.
   */
  readonly overlayContainer = new Container({ label: 'characterOverlayLayer' })

  private logicalWidth: number
  private readonly getRenderer: () => Renderer | null
  private readonly characterFaces = new Map<string, number>()
  private readonly characterShadows = new Map<string, boolean>()
  private readonly characterFilters = new Map<string, CharacterFilterSpec | null>()
  private readonly characterRolls = new Map<string, CharacterRollState>()
  private readonly characterSprites = new Map<string, CharacterSpriteEntry>()
  private slotParentResolver: ((slot: string) => Container | null) | null = null
  private charaTalkState: CharacterTalkState = {
    enabled: true,
    depthEnabled: true,
    activeSlots: [],
  }

  constructor(width: number, getRenderer: () => Renderer | null) {
    this.logicalWidth = width
    this.getRenderer = getRenderer
    this.container.sortableChildren = true
    this.overlayContainer.sortableChildren = true
  }

  setSlotParentResolver(
    resolver: ((slot: string) => Container | null) | null,
  ): void {
    this.slotParentResolver = resolver
  }

  reparentSlot(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (entry) {
      this.syncEntryParent(entry)
    }
  }

  private resolveSlotParent(slot: string, overlay: boolean): Container {
    if (!overlay) {
      const customParent = this.slotParentResolver?.(slot)
      if (customParent) return customParent
    }
    return overlay ? this.overlayContainer : this.container
  }

  private syncEntryParent(entry: CharacterSpriteEntry): void {
    const targetParent = this.resolveSlotParent(entry.slot, entry.overlay)
    if (entry.sprite.parent !== targetParent) {
      targetParent.addChild(entry.sprite)
    }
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
    if (entry.isScene) {
      return STAGE_HEIGHT / 2 - y + SCENE_SET_CENTER_Y * entry.scale + shakeOffsetY
    }
    return (entry.isImage ? STAGE_HEIGHT / 2 : 0) - y + shakeOffsetY
  }

  private layoutCharacterSprite(entry: CharacterSpriteEntry): void {
    if (entry.isScene) {
      const texW = entry.sprite.texture.width || this.logicalWidth
      const texH = entry.sprite.texture.height || SCENE_TEXTURE_HEIGHT
      const coverScale = Math.max(
        this.logicalWidth / texW,
        SCENE_TEXTURE_HEIGHT / texH,
      )
      entry.sprite.anchor.set(0.5, 0.5)
      entry.sprite.pivot.set(0, 0)
      entry.sprite.scale.set(coverScale * entry.scale)
      entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
      entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
      this.applyRollTransform(entry)
      this.applyCharaTalkToEntry(entry)
      return
    }
    if (entry.isImage) {
      const texW = entry.sprite.texture.width || STAGE_WIDTH_STANDARD
      const texH = entry.sprite.texture.height || STAGE_WIDTH_STANDARD
      const maxDim = Math.max(texW, texH)
      const baseScale =
        maxDim > STAGE_WIDTH_STANDARD ? STAGE_WIDTH_STANDARD / maxDim : 1
      entry.sprite.anchor.set(0.5, 0.5)
      entry.sprite.pivot.set(0, 0)
      entry.sprite.scale.set(baseScale * entry.scale)
      entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
      entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
      this.applyRollTransform(entry)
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
    this.applyRollTransform(entry)
    this.applyCharaTalkToEntry(entry)
  }

  private applyRollTransform(entry: CharacterSpriteEntry): void {
    // Unity Z-rotation is CCW-positive; PixiJS sprite.rotation is CW-positive in radians.
    const radZ = -(entry.rollDeg * Math.PI) / 180
    entry.sprite.rotation = radZ

    const cosY = Math.cos((entry.rollAxisYDeg * Math.PI) / 180)
    const cosX = Math.cos((entry.rollAxisXDeg * Math.PI) / 180)
    entry.sprite.scale.set(
      Math.abs(entry.sprite.scale.x) * cosY,
      Math.abs(entry.sprite.scale.y) * cosX,
    )

    if (
      (entry.rollPivotX !== 0 || entry.rollPivotY !== 0) &&
      entry.rollDeg !== 0
    ) {
      const px = entry.rollPivotX
      const py = -entry.rollPivotY
      const cosZ = Math.cos(radZ)
      const sinZ = Math.sin(radZ)
      entry.sprite.x = entry.sprite.x + px - px * cosZ + py * sinZ
      entry.sprite.y = entry.sprite.y + py - px * sinZ - py * cosZ
    }
  }

  private persistRollState(entry: CharacterSpriteEntry): void {
    this.characterRolls.set(entry.slot, {
      rollDeg: entry.rollDeg,
      rollAxisXDeg: entry.rollAxisXDeg,
      rollAxisYDeg: entry.rollAxisYDeg,
      pivotX: entry.rollPivotX,
      pivotY: entry.rollPivotY,
    })
  }

  rollCharacter(options: StageCharacterRollOptions): WaitHandle {
    const { slot, angleDeg, durationSec, pivotX, pivotY, instant = false } = options
    const targetAngle = Number.isFinite(angleDeg) ? angleDeg : 0
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    const existingRoll = this.characterRolls.get(slot)
    const nextPivotX =
      pivotX !== undefined && Number.isFinite(pivotX)
        ? pivotX
        : (existingRoll?.pivotX ?? 0)
    const nextPivotY =
      pivotY !== undefined && Number.isFinite(pivotY)
        ? pivotY
        : (existingRoll?.pivotY ?? 0)

    const entry = this.characterSprites.get(slot)
    if (!entry) {
      this.characterRolls.set(slot, {
        rollDeg: targetAngle,
        rollAxisXDeg: existingRoll?.rollAxisXDeg ?? 0,
        rollAxisYDeg: existingRoll?.rollAxisYDeg ?? 0,
        pivotX: nextPivotX,
        pivotY: nextPivotY,
      })
      return resolvedWaitHandle()
    }

    if (entry.rollTween) {
      entry.rollTween.cancel()
      entry.rollTween = null
    }
    entry.rollAxisLoop = null
    entry.rollPivotX = nextPivotX
    entry.rollPivotY = nextPivotY

    if (instant || safeDuration <= 0) {
      entry.rollDeg = targetAngle
      this.persistRollState(entry)
      this.layoutCharacterSprite(entry)
      return resolvedWaitHandle()
    }

    const fromAngle = entry.rollDeg
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        entry.rollDeg = lerp(fromAngle, targetAngle, t)
        this.persistRollState(entry)
        this.layoutCharacterSprite(entry)
      },
      onComplete: () => {
        if (entry.rollTween === tween) {
          entry.rollTween = null
        }
      },
    })
    entry.rollTween = tween
    return tween.toWaitHandle()
  }

  rollCharacterAxis(options: StageCharacterRollAxisOptions): WaitHandle {
    const { slot, axis, angleDeg, durationSec, loop = false, instant = false } = options
    const targetAngle = Number.isFinite(angleDeg) ? angleDeg : 0
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    const existingRoll = this.characterRolls.get(slot) ?? {
      rollDeg: 0,
      rollAxisXDeg: 0,
      rollAxisYDeg: 0,
      pivotX: 0,
      pivotY: 0,
    }

    const applyAxisAngle = (target: CharacterRollState, deg: number) => {
      if (axis === 'x') target.rollAxisXDeg = deg
      else if (axis === 'y') target.rollAxisYDeg = deg
      else target.rollDeg = deg
    }

    const entry = this.characterSprites.get(slot)
    if (!entry) {
      const updated = { ...existingRoll }
      applyAxisAngle(updated, targetAngle)
      this.characterRolls.set(slot, updated)
      return resolvedWaitHandle()
    }

    if (entry.rollTween) {
      entry.rollTween.cancel()
      entry.rollTween = null
    }
    entry.rollAxisLoop = null

    if (loop && !instant && safeDuration > 0 && targetAngle !== 0) {
      entry.rollAxisLoop = {
        axis,
        degPerSec: targetAngle / safeDuration,
      }
      return resolvedWaitHandle()
    }

    const getEntryAxisAngle = () =>
      axis === 'x'
        ? entry.rollAxisXDeg
        : axis === 'y'
          ? entry.rollAxisYDeg
          : entry.rollDeg
    const setEntryAxisAngle = (deg: number) => {
      if (axis === 'x') entry.rollAxisXDeg = deg
      else if (axis === 'y') entry.rollAxisYDeg = deg
      else entry.rollDeg = deg
    }

    if (instant || safeDuration <= 0) {
      setEntryAxisAngle(targetAngle)
      this.persistRollState(entry)
      this.layoutCharacterSprite(entry)
      return resolvedWaitHandle()
    }

    const fromAngle = getEntryAxisAngle()
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        setEntryAxisAngle(lerp(fromAngle, targetAngle, t))
        this.persistRollState(entry)
        this.layoutCharacterSprite(entry)
      },
      onComplete: () => {
        if (entry.rollTween === tween) {
          entry.rollTween = null
        }
      },
    })
    entry.rollTween = tween
    return tween.toWaitHandle()
  }

  stopCharacterRollAxisLoop(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.rollAxisLoop = null
  }

  setCharacterDepth(slot: string, depth: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.depth = depth
    this.container.sortableChildren = true
    this.overlayContainer.sortableChildren = true
    this.applyCharaTalkToEntry(entry)
  }

  setCharacterScale(slot: string, scale: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    if (entry.scaleTween) {
      entry.scaleTween.cancel()
      entry.scaleTween = null
    }
    const safeScale = Number.isFinite(scale) && scale >= 0 ? scale : 1
    if (entry.scale === safeScale) return
    entry.scale = safeScale
    this.layoutCharacterSprite(entry)
  }

  moveCharacterScale(options: StageCharacterMoveScaleOptions): WaitHandle {
    const { slot, toScale, durationSec, easing, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry) {
      return resolvedWaitHandle()
    }
    if (entry.scaleTween) {
      entry.scaleTween.cancel()
      entry.scaleTween = null
    }
    const targetScale = Number.isFinite(toScale) && toScale >= 0 ? toScale : entry.scale
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    if (instant || safeDuration <= 0) {
      entry.scale = targetScale
      this.layoutCharacterSprite(entry)
      return resolvedWaitHandle()
    }

    const fromScale = entry.scale
    const tween = new Tween({
      durationSec: safeDuration,
      easing,
      onUpdate: (t) => {
        entry.scale = lerp(fromScale, targetScale, t)
        this.layoutCharacterSprite(entry)
      },
      onComplete: () => {
        if (entry.scaleTween === tween) {
          entry.scaleTween = null
        }
      },
    })
    entry.scaleTween = tween
    return tween.toWaitHandle()
  }

  private composeCharacterTexture(entry: CharacterSpriteEntry): void {
    if (entry.isImage || entry.isScene) {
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
      isScene = false,
      overlay = false,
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
        if (entry.scaleTween) {
          entry.scaleTween.cancel()
          entry.scaleTween = null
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
      entry.isScene = isScene
      entry.overlay = overlay
      this.syncEntryParent(entry)
    } else {
      const sprite = new Sprite(texture)
      sprite.label = `chara:${slot}`
      this.resolveSlotParent(slot, overlay).addChild(sprite)
      const storedRoll = this.characterRolls.get(slot)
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
        rollDeg: storedRoll?.rollDeg ?? 0,
        rollAxisXDeg: storedRoll?.rollAxisXDeg ?? 0,
        rollAxisYDeg: storedRoll?.rollAxisYDeg ?? 0,
        rollPivotX: storedRoll?.pivotX ?? 0,
        rollPivotY: storedRoll?.pivotY ?? 0,
        depth,
        shadow: resolvedShadow,
        filter: resolvedFilter,
        isImage,
        isScene,
        overlay,
        colorFilter: null,
        tween: null,
        moveTween: null,
        scaleTween: null,
        rollTween: null,
        rollAxisLoop: null,
        shakeTween: null,
        specialEffectTween: null,
        changeTween: null,
        relativeLoopMove: null,
        fadeTimeLoop: null,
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
      this.cancelRelativeLoopMove(entry, true)
      this.cancelFadeTimeLoop(entry)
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
      returnEasing,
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
      returnEasing,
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
      this.cancelChangeTween(entry)
      entry.face = face
      this.composeCharacterTexture(entry)
    }
  }

  fadeCharacterFace(
    slot: string,
    face: number,
    durationSec: number,
    instant = false,
  ): WaitHandle {
    this.characterFaces.set(slot, face)
    const entry = this.characterSprites.get(slot)
    if (!entry || entry.face === face) {
      return resolvedWaitHandle()
    }
    return this.changeCharacter({
      slot,
      charaGraphId: entry.charaGraphId,
      texture: entry.sourceTexture,
      svtScript: entry.svtScript,
      face,
      transition: 'fade',
      durationSec,
      instant,
    })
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
    ;(entry.sprite.parent ?? this.container).addChild(outgoingSprite)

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

  getSlotSprite(slot: string): Sprite | null {
    return this.characterSprites.get(slot)?.sprite ?? null
  }

  hideSlotImmediate(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.sprite.alpha = 0
    entry.sprite.visible = false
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
      const scaleTween = entry.scaleTween
      const fxTween = entry.specialEffectTween
      const changeTween = entry.changeTween
      const alphaTransitioning = Boolean(tween && !tween.settled)
      const moveTransitioning = Boolean(moveTween && !moveTween.settled)
      const scaleTransitioning = Boolean(scaleTween?.isActive)
      const fxTransitioning = Boolean(fxTween && !fxTween.settled)
      const changeTransitioning = Boolean(changeTween && !changeTween.settled)
      const transitioning =
        alphaTransitioning ||
        moveTransitioning ||
        scaleTransitioning ||
        fxTransitioning ||
        changeTransitioning
      const progress =
        changeTransitioning && changeTween && changeTween.durationSec > 0
          ? Math.min(1, changeTween.elapsedSec / changeTween.durationSec)
          : fxTransitioning && fxTween && fxTween.durationSec > 0
            ? Math.min(1, fxTween.elapsedSec / fxTween.durationSec)
            : moveTransitioning && moveTween && moveTween.durationSec > 0
              ? Math.min(1, moveTween.elapsedSec / moveTween.durationSec)
              : scaleTransitioning && scaleTween
                ? scaleTween.progress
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
        overlay: entry.overlay,
        rollDeg: entry.rollDeg,
        rollAxisXDeg: entry.rollAxisXDeg,
        rollAxisYDeg: entry.rollAxisYDeg,
        rollLooping: entry.rollAxisLoop !== null,
        relativeLoopMoving: Boolean(
          entry.relativeLoopMove && !entry.relativeLoopMove.settled,
        ),
        fadeTimeLooping: Boolean(
          entry.fadeTimeLoop && !entry.fadeTimeLoop.settled,
        ),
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
    if (entry.isImage || entry.isScene) {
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
    this.overlayContainer.sortableChildren = true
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
        // Round-trip lunge (`[charaMoveReturn]` / `[charaMoveReturnEase]`):
        // outbound 0..0.5 -> peak at 0.5 -> return 0.5..1.0.
        let eased: number
        if (moveTween.returnToStart) {
          if (rawProgress <= 0.5) {
            eased = evaluateEasing(moveTween.easing, rawProgress * 2)
          } else if (moveTween.returnEasing) {
            eased =
              1 - evaluateEasing(moveTween.returnEasing, (rawProgress - 0.5) * 2)
          } else {
            eased = evaluateEasing(moveTween.easing, (1 - rawProgress) * 2)
          }
        } else {
          eased = evaluateEasing(moveTween.easing, rawProgress)
        }
        entry.x = moveTween.fromX + (moveTween.toX - moveTween.fromX) * eased
        entry.y = moveTween.fromY + (moveTween.toY - moveTween.fromY) * eased
        entry.sprite.x = this.logicalWidth / 2 + entry.x + entry.shakeOffsetX
        entry.sprite.y = this.resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
        if (rawProgress >= 1) {
          this.finishCharacterMoveTween(entry, moveTween)
        }
      }

      entry.scaleTween?.step(dtSec)
      entry.rollTween?.step(dtSec)
      if (entry.rollAxisLoop) {
        const deltaDeg = entry.rollAxisLoop.degPerSec * dtSec
        if (entry.rollAxisLoop.axis === 'x') entry.rollAxisXDeg += deltaDeg
        else if (entry.rollAxisLoop.axis === 'y') entry.rollAxisYDeg += deltaDeg
        else entry.rollDeg += deltaDeg
        this.persistRollState(entry)
        this.layoutCharacterSprite(entry)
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

      if (entry.relativeLoopMove && !entry.relativeLoopMove.settled) {
        this.stepRelativeLoopMove(entry, entry.relativeLoopMove, dtSec)
      }
      if (entry.fadeTimeLoop && !entry.fadeTimeLoop.settled) {
        this.stepFadeTimeLoop(entry, entry.fadeTimeLoop, dtSec)
      }
    }
  }

  startCharacterRelativeLoopMove(
    options: StageCharacterRelativeLoopMoveOptions,
  ): WaitHandle {
    const { slot, keyframes, loopCount, easing, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry || keyframes.length === 0) {
      return resolvedWaitHandle()
    }
    this.cancelRelativeLoopMove(entry, true)

    const safeLoopCount = Math.max(0, Math.floor(loopCount))
    const anchorX = entry.x
    const anchorY = entry.y

    if (instant) {
      if (safeLoopCount > 0) {
        const last = keyframes[keyframes.length - 1]
        entry.x = anchorX + last.dx
        entry.y = anchorY + last.dy
      } else {
        entry.x = anchorX
        entry.y = anchorY
      }
      this.layoutCharacterSprite(entry)
      return resolvedWaitHandle()
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })
    const loopState: ActiveCharaRelativeLoopMove = {
      slot,
      anchorX,
      anchorY,
      keyframes: keyframes.map((k) => ({ ...k })),
      loopCount: safeLoopCount,
      completedLoops: 0,
      segmentIndex: 0,
      segmentFromX: anchorX,
      segmentFromY: anchorY,
      segmentElapsedSec: 0,
      easing,
      resolve: resolveFn,
      settled: false,
    }
    entry.relativeLoopMove = loopState

    if (safeLoopCount === 0) {
      resolveFn()
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.relativeLoopMove === loopState) {
          this.finishRelativeLoopMove(current, loopState)
        }
      },
    }
  }

  stopCharacterRelativeLoopMove(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    this.cancelRelativeLoopMove(entry, true)
  }

  private cancelRelativeLoopMove(
    entry: CharacterSpriteEntry,
    restoreAnchor: boolean,
  ): void {
    const loop = entry.relativeLoopMove
    if (!loop) return
    entry.relativeLoopMove = null
    if (restoreAnchor) {
      entry.x = loop.anchorX
      entry.y = loop.anchorY
      this.layoutCharacterSprite(entry)
    }
    if (!loop.settled) {
      loop.settled = true
      loop.resolve()
    }
  }

  private finishRelativeLoopMove(
    entry: CharacterSpriteEntry,
    loop: ActiveCharaRelativeLoopMove,
  ): void {
    if (loop.settled) return
    loop.settled = true
    entry.relativeLoopMove = null
    const last = loop.keyframes[loop.keyframes.length - 1]
    entry.x = loop.anchorX + (last?.dx ?? 0)
    entry.y = loop.anchorY + (last?.dy ?? 0)
    this.layoutCharacterSprite(entry)
    loop.resolve()
  }

  private stepRelativeLoopMove(
    entry: CharacterSpriteEntry,
    loop: ActiveCharaRelativeLoopMove,
    dtSec: number,
  ): void {
    let remaining = Math.max(0, dtSec)
    while (remaining > 0 && !loop.settled) {
      const seg = loop.keyframes[loop.segmentIndex]
      const targetX = loop.anchorX + seg.dx
      const targetY = loop.anchorY + seg.dy
      const dur = Math.max(0, seg.durationSec)

      if (dur <= 0 || loop.segmentElapsedSec + remaining >= dur) {
        const consumed = Math.max(0, dur - loop.segmentElapsedSec)
        remaining -= consumed
        entry.x = targetX
        entry.y = targetY
        loop.segmentFromX = targetX
        loop.segmentFromY = targetY
        loop.segmentElapsedSec = 0
        loop.segmentIndex += 1

        if (loop.segmentIndex >= loop.keyframes.length) {
          loop.segmentIndex = 0
          loop.completedLoops += 1
          if (loop.loopCount > 0 && loop.completedLoops >= loop.loopCount) {
            this.finishRelativeLoopMove(entry, loop)
            return
          }
        }
        if (dur <= 0 && loop.keyframes.every((k) => k.durationSec <= 0)) {
          this.finishRelativeLoopMove(entry, loop)
          return
        }
      } else {
        loop.segmentElapsedSec += remaining
        remaining = 0
        const t = Math.min(1, loop.segmentElapsedSec / dur)
        const eased = evaluateEasing(loop.easing, t)
        entry.x = lerp(loop.segmentFromX, targetX, eased)
        entry.y = lerp(loop.segmentFromY, targetY, eased)
      }
    }
    this.layoutCharacterSprite(entry)
  }

  startCharacterFadeTimeLoop(
    options: StageCharacterFadeTimeLoopOptions,
  ): WaitHandle {
    const { slot, steps, loopCount, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry || steps.length === 0) {
      return resolvedWaitHandle()
    }
    this.cancelFadeTimeLoop(entry)

    const safeLoopCount = Math.max(0, Math.floor(loopCount))
    if (instant) {
      const last = steps[steps.length - 1]
      const clamped = Math.max(0, Math.min(1, last.alpha))
      entry.sprite.alpha = clamped
      entry.sprite.visible = clamped > 0
      return resolvedWaitHandle()
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })
    const loopState: ActiveCharaFadeTimeLoop = {
      slot,
      steps: steps.map((s) => ({
        durationSec: Math.max(0, s.durationSec),
        alpha: Math.max(0, Math.min(1, s.alpha)),
      })),
      loopCount: safeLoopCount,
      completedLoops: 0,
      stepIndex: 0,
      stepFromAlpha: entry.sprite.alpha,
      stepElapsedSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    entry.fadeTimeLoop = loopState

    if (safeLoopCount === 0) {
      resolveFn()
      return {
        promise: Promise.resolve(),
        settleNow: () => {},
      }
    }

    return {
      promise,
      settleNow: () => {
        const current = this.characterSprites.get(slot)
        if (current && current.fadeTimeLoop === loopState) {
          this.finishFadeTimeLoop(current, loopState)
        }
      },
    }
  }

  stopCharacterFadeTimeLoop(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    this.cancelFadeTimeLoop(entry)
  }

  private cancelFadeTimeLoop(entry: CharacterSpriteEntry): void {
    const loop = entry.fadeTimeLoop
    if (!loop) return
    entry.fadeTimeLoop = null
    if (!loop.settled) {
      loop.settled = true
      loop.resolve()
    }
  }

  private finishFadeTimeLoop(
    entry: CharacterSpriteEntry,
    loop: ActiveCharaFadeTimeLoop,
  ): void {
    if (loop.settled) return
    loop.settled = true
    entry.fadeTimeLoop = null
    const last = loop.steps[loop.steps.length - 1]
    const finalAlpha = last ? last.alpha : entry.sprite.alpha
    entry.sprite.alpha = finalAlpha
    entry.sprite.visible = finalAlpha > 0
    loop.resolve()
  }

  private stepFadeTimeLoop(
    entry: CharacterSpriteEntry,
    loop: ActiveCharaFadeTimeLoop,
    dtSec: number,
  ): void {
    let remaining = Math.max(0, dtSec)
    while (remaining > 0 && !loop.settled) {
      const step = loop.steps[loop.stepIndex]
      const dur = step.durationSec
      if (dur <= 0 || loop.stepElapsedSec + remaining >= dur) {
        const consumed = Math.max(0, dur - loop.stepElapsedSec)
        remaining -= consumed
        entry.sprite.alpha = step.alpha
        entry.sprite.visible = step.alpha > 0
        loop.stepFromAlpha = step.alpha
        loop.stepElapsedSec = 0
        loop.stepIndex += 1

        if (loop.stepIndex >= loop.steps.length) {
          loop.stepIndex = 0
          loop.completedLoops += 1
          if (loop.loopCount > 0 && loop.completedLoops >= loop.loopCount) {
            this.finishFadeTimeLoop(entry, loop)
            return
          }
        }
        if (dur <= 0 && loop.steps.every((s) => s.durationSec <= 0)) {
          this.finishFadeTimeLoop(entry, loop)
          return
        }
      } else {
        loop.stepElapsedSec += remaining
        remaining = 0
        const t = Math.min(1, loop.stepElapsedSec / dur)
        const alpha = lerp(loop.stepFromAlpha, step.alpha, t)
        entry.sprite.alpha = alpha
        entry.sprite.visible = alpha > 0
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
    this.characterRolls.clear()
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
      if (entry.scaleTween) {
        entry.scaleTween.cancel()
        entry.scaleTween = null
      }
      if (entry.rollTween) {
        entry.rollTween.cancel()
        entry.rollTween = null
      }
      entry.rollAxisLoop = null
      this.stopEntryShake(entry)
      this.cancelSpecialEffectTween(entry)
      this.cancelChangeTween(entry)
      this.cancelRelativeLoopMove(entry, false)
      this.cancelFadeTimeLoop(entry)
      if (entry.colorFilter) {
        entry.sprite.filters = null
        entry.colorFilter.destroy()
        entry.colorFilter = null
      }
      entry.sprite.parent?.removeChild(entry.sprite)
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
