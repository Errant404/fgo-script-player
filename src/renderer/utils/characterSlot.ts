import {
  ColorMatrixFilter,
  type RenderTexture,
  type Renderer,
  type Sprite,
  type Texture,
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
  CharacterRelativeLoopKeyframe,
  CharacterRollAxis,
  CharacterSpecialEffectMode,
  CharacterTalkState,
  CharacterTalkVisual,
  StageCharacterSpriteState,
  SvtScriptMeta,
} from '../../core/types.ts'
import type { Tween } from '../Tween.ts'
import {
  composeCharaFigureTexture,
  layoutCharaFigureSprite,
} from './figureComposite.ts'

export const CHARA_TALK_HIGHLIGHT_TINT = 0xffffff // Full brightness (neutral white tint) for active speakers
export const CHARA_TALK_DIM_TINT = 0x808080 // 50% gray multiply tint for dimmed non-speaking characters
/** Pure black RGB tint (0, 0, 0) for `[charaShadow <slot> true]` silhouette rendering. */
export const CHARA_SHADOW_TINT = 0x000000
export const CHARA_TALK_DEPTH_BOOST = 1000 // Z-index lift above base depth (0..10) so active speakers render in front
/** Solid-color FGO Back/ curtains (`10000` black, `10001` white) used as dimming/brightening overlays at both `y=-200` and `y=0`. */
const SOLID_BACKDROP_SCENE_IDS = new Set(['10000', '10001'])

export interface ActiveCharaTween {
  slot: string
  fromAlpha: number
  toAlpha: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

export interface ActiveCharaMoveTween {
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

export interface ActiveCharaShakeTween {
  slot: string
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

export interface ActiveCharaSpecialEffectTween {
  slot: string
  effectType: string
  mode: CharacterSpecialEffectMode
  durationSec: number
  elapsedSec: number
  resolve: () => void
  settled: boolean
}

export interface ActiveCharaChangeTween {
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

export interface CharacterRollState {
  rollDeg: number
  rollAxisXDeg: number
  rollAxisYDeg: number
  pivotX: number
  pivotY: number
}

export interface ActiveCharaRollAxisLoop {
  axis: CharacterRollAxis
  degPerSec: number
}

export interface ActiveCharaRelativeLoopMove {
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

export interface ActiveCharaFadeTimeLoop {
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

export interface CharacterSpriteEntry {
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

/** Resolves the PixiJS Y coordinate for a character/image/scene slot. */
export function resolveSpriteY(
  entry: CharacterSpriteEntry,
  y: number,
  shakeOffsetY = 0,
): number {
  if (entry.isScene) {
    return STAGE_HEIGHT / 2 - y + SCENE_SET_CENTER_Y * entry.scale + shakeOffsetY
  }
  return (entry.isImage ? STAGE_HEIGHT / 2 : 0) - y + shakeOffsetY
}

/** Applies Z-axis rotation, pivot offset, and X/Y axis card-flip scaling to `entry.sprite`. */
export function applyRollTransform(entry: CharacterSpriteEntry): void {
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

/** Computes highlight/dim tint and z-index for a slot under `[charaTalk]` state. */
export function computeCharaTalkVisual(
  talkState: CharacterTalkState,
  slot: string,
  baseDepth = 0,
): CharacterTalkVisual {
  const { enabled, depthEnabled, activeSlots } = talkState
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

/** Applies `[charaTalk]` highlight/dim tint and z-order to a single slot entry. */
export function applyCharaTalkToEntry(
  entry: CharacterSpriteEntry,
  talkState: CharacterTalkState,
): void {
  if (entry.isImage || entry.isScene) {
    entry.sprite.tint = entry.shadow ? CHARA_SHADOW_TINT : CHARA_TALK_HIGHLIGHT_TINT
    entry.sprite.zIndex = entry.depth
    return
  }
  const visual = computeCharaTalkVisual(talkState, entry.slot, entry.depth)
  entry.sprite.tint = entry.shadow ? CHARA_SHADOW_TINT : visual.tint
  entry.sprite.zIndex = visual.zIndex
}

/** Positions, scales, rotates, and tints a character/image/scene sprite on stage. */
export function layoutCharacterSprite(
  entry: CharacterSpriteEntry,
  logicalWidth: number,
  talkState: CharacterTalkState,
): void {
  if (entry.isScene) {
    const texW = entry.sprite.texture.width || logicalWidth
    const texH = entry.sprite.texture.height || SCENE_TEXTURE_HEIGHT
    const coverScale = Math.max(
      logicalWidth / texW,
      SCENE_TEXTURE_HEIGHT / texH,
    )
    entry.sprite.anchor.set(0.5, 0.5)
    entry.sprite.pivot.set(0, 0)
    const scaleX = coverScale * entry.scale
    const scaleY = SOLID_BACKDROP_SCENE_IDS.has(entry.charaGraphId)
      ? (Math.max(logicalWidth, STAGE_WIDTH_STANDARD) / texH) * entry.scale
      : scaleX
    entry.sprite.scale.set(scaleX, scaleY)
    entry.sprite.x = logicalWidth / 2 + entry.x + entry.shakeOffsetX
    entry.sprite.y = resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
    applyRollTransform(entry)
    applyCharaTalkToEntry(entry, talkState)
    return
  }
  if (entry.isImage) {
    const texW = entry.sprite.texture.width || STAGE_WIDTH_STANDARD
    const texH = entry.sprite.texture.height || STAGE_WIDTH_STANDARD
    const maxDim = Math.max(texW, texH)
    // Non-strip Image/ assets are normalized onto a 1024x1024 logical quad;
    // fullscreen-scaled 4-arg `[imageSet ... 1]` slots carry `entry.scale = 1344/1024`.
    const baseScale =
      maxDim > STAGE_WIDTH_STANDARD ? STAGE_WIDTH_STANDARD / maxDim : 1
    entry.sprite.anchor.set(0.5, 0.5)
    entry.sprite.pivot.set(0, 0)
    entry.sprite.scale.set(baseScale * entry.scale)
    entry.sprite.x = logicalWidth / 2 + entry.x + entry.shakeOffsetX
    entry.sprite.y = resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
    applyRollTransform(entry)
    applyCharaTalkToEntry(entry, talkState)
    return
  }
  layoutCharaFigureSprite(entry.sprite, {
    stageCenterX: logicalWidth / 2,
    x: entry.x,
    y: entry.y,
    scale: entry.scale,
    svtScript: entry.svtScript,
    shakeOffsetX: entry.shakeOffsetX,
    shakeOffsetY: entry.shakeOffsetY,
  })
  applyRollTransform(entry)
  applyCharaTalkToEntry(entry, talkState)
}

/** Composes or assigns the sprite texture for a character, image, or scene slot. */
export function composeCharacterTexture(
  entry: CharacterSpriteEntry,
  renderer: Renderer | null,
): void {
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
  composeCharaFigureTexture(entry, entry.sprite, renderer)
}

/** Applies or clears the GPU `ColorMatrixFilter` (`silhouette`/`gray`/`sepia`/`inversion`) on `entry`. */
export function applyEntryFilter(
  entry: CharacterSpriteEntry,
  renderer: Renderer | null,
): void {
  if (entry.colorFilter) {
    entry.sprite.filters = null
    entry.colorFilter.destroy()
    entry.colorFilter = null
  }
  const spec = entry.filter
  if (!spec || spec.type === 'normal' || !renderer) {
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

/** Builds a serializable `StageCharacterSpriteState` snapshot for telemetry & E2E inspection. */
export function buildCharacterSpriteState(
  slot: string,
  entry: CharacterSpriteEntry,
): StageCharacterSpriteState {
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
  return {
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
