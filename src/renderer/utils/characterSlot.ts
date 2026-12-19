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
import { attachFilter, detachFilter } from './stageFilter.ts'

export const CHARA_TALK_HIGHLIGHT_TINT = 0xffffff // Full brightness (neutral white tint) for active speakers
export const CHARA_TALK_DIM_TINT = 0x808080 // 50% gray multiply tint for dimmed non-speaking characters
/** Pure black RGB tint (0, 0, 0) for `[charaShadow <slot> true]` silhouette rendering. */
export const CHARA_SHADOW_TINT = 0x000000
export const CHARA_TALK_DEPTH_BOOST = 1000 // Z-index lift above base depth (0..10) so active speakers render in front
/** Solid-color FGO Back/ curtains (`10000` black, `10001` white) used as dimming/brightening overlays at both `y=-200` and `y=0`. */
const SOLID_BACKDROP_SCENE_IDS = new Set(['10000', '10001'])
/** Solid-color `Image/` curtains (`back10000`/`back10001`, 1024x1024) used as fullscreen letterbox bars at `y=±757`. */
const SOLID_IMAGE_CURTAIN_IDS = new Set(['back10000', 'back10001'])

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
  fullScreenScale: boolean
  isScene: boolean
  overlay: boolean
  baseAlpha: number
  effectAlpha: number
  effectTint: number | null
  effectHighlight: boolean
  hiddenByChange: boolean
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
 * State-only view of a character slot without raw Pixi `Sprite` access.
 * Transition and loop helpers operate on this type so they cannot bypass
 * `syncCharacterSprite` and clobber sibling visual channels.
 */
export type CharacterSlotState = Omit<CharacterSpriteEntry, 'sprite'>

/** Resolves the PixiJS Y coordinate for a character/image/scene slot. */
export function resolveSpriteY(
  entry: CharacterSlotState,
  y: number,
  shakeOffsetY = 0,
): number {
  if (entry.isScene) {
    return STAGE_HEIGHT / 2 - y + SCENE_SET_CENTER_Y * entry.scale + shakeOffsetY
  }
  return (entry.isImage ? STAGE_HEIGHT / 2 : 0) - y + shakeOffsetY
}

/** Purely computes Z-axis rotation, pivot offset, and X/Y card-flip scale from base coordinates. */
export function computeRollTransform(
  entry: CharacterSlotState,
  baseX: number,
  baseY: number,
  baseScaleX: number,
  baseScaleY: number,
): { x: number; y: number; scaleX: number; scaleY: number; rotation: number } {
  // Unity Z-rotation is CCW-positive; PixiJS sprite.rotation is CW-positive in radians.
  const radZ = -(entry.rollDeg * Math.PI) / 180
  const cosY = Math.cos((entry.rollAxisYDeg * Math.PI) / 180)
  const cosX = Math.cos((entry.rollAxisXDeg * Math.PI) / 180)
  const scaleX = Math.abs(baseScaleX) * cosY
  const scaleY = Math.abs(baseScaleY) * cosX

  let x = baseX
  let y = baseY
  if (
    (entry.rollPivotX !== 0 || entry.rollPivotY !== 0) &&
    entry.rollDeg !== 0
  ) {
    const px = entry.rollPivotX
    const py = -entry.rollPivotY
    const cosZ = Math.cos(radZ)
    const sinZ = Math.sin(radZ)
    x = baseX + px - px * cosZ + py * sinZ
    y = baseY + py - px * sinZ - py * cosZ
  }
  return { x, y, scaleX, scaleY, rotation: radZ }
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

/** Resolves the base RGB tint for a slot from its `shadow`, `isImage`/`isScene`, and `[charaTalk]` state. */
export function resolveEntryBaseTint(
  entry: CharacterSlotState,
  talkState: CharacterTalkState,
): number {
  if (entry.shadow) return CHARA_SHADOW_TINT
  if (entry.isImage || entry.isScene) return CHARA_TALK_HIGHLIGHT_TINT
  return computeCharaTalkVisual(talkState, entry.slot, entry.depth).tint
}

/** Multiplies two 24-bit RGB tints channel-by-channel so effect tints never un-shadow or brighten dimmed slots. */
export function multiplyRgbTint(baseTint: number, effectTint: number): number {
  const r = Math.round(
    (((baseTint >> 16) & 0xff) * ((effectTint >> 16) & 0xff)) / 255,
  )
  const g = Math.round(
    (((baseTint >> 8) & 0xff) * ((effectTint >> 8) & 0xff)) / 255,
  )
  const b = Math.round(((baseTint & 0xff) * (effectTint & 0xff)) / 255)
  return (r << 16) | (g << 8) | b
}

/** Resolves the final composed RGB tint from `shadow`, `[charaTalk]`, and active special-effect tint channels. */
export function resolveEntryFinalTint(
  entry: CharacterSlotState,
  talkState: CharacterTalkState,
): number {
  if (entry.shadow) return CHARA_SHADOW_TINT
  const base = entry.effectHighlight
    ? CHARA_TALK_HIGHLIGHT_TINT
    : resolveEntryBaseTint(entry, talkState)
  return entry.effectTint !== null ? multiplyRgbTint(base, entry.effectTint) : base
}

/** Resolves the final composed alpha from `baseAlpha * effectAlpha`, clamped to `[0, 1]`. */
export function resolveEntryFinalAlpha(entry: CharacterSlotState): number {
  return Math.max(0, Math.min(1, entry.baseAlpha * entry.effectAlpha))
}

/** Resolves final visibility from `hiddenByChange`, composed alpha, and active reveal transitions. */
export function resolveEntryVisibility(
  entry: CharacterSlotState,
  finalAlpha: number,
): boolean {
  if (entry.hiddenByChange) return false
  if (finalAlpha > 0) return true
  if (entry.tween && !entry.tween.settled && entry.tween.toAlpha > 0) return true
  if (
    entry.specialEffectTween &&
    !entry.specialEffectTween.settled &&
    entry.specialEffectTween.mode !== 'erase'
  ) {
    return true
  }
  if (
    entry.changeTween &&
    !entry.changeTween.settled &&
    entry.changeTween.transition === 'fade' &&
    entry.changeTween.targetAlpha > 0
  ) {
    return true
  }
  return false
}

/**
 * Single-writer projection: computes and writes all visual properties
 * (`x`, `y`, `scale`, `rotation`, `tint`, `zIndex`, `alpha`, `visible`) on
 * `entry.sprite` from its orthogonal state channels.
 */
export function syncCharacterSprite(
  entry: CharacterSpriteEntry,
  logicalWidth: number,
  talkState: CharacterTalkState,
): void {
  let baseX: number
  let baseY: number
  let baseScaleX: number
  let baseScaleY: number

  if (entry.isScene) {
    const texW = entry.sprite.texture.width || logicalWidth
    const texH = entry.sprite.texture.height || SCENE_TEXTURE_HEIGHT
    const coverScale = Math.max(
      logicalWidth / texW,
      SCENE_TEXTURE_HEIGHT / texH,
    )
    entry.sprite.anchor.set(0.5, 0.5)
    entry.sprite.pivot.set(0, 0)
    baseScaleX = coverScale * entry.scale
    baseScaleY = SOLID_BACKDROP_SCENE_IDS.has(entry.charaGraphId)
      ? (Math.max(logicalWidth, STAGE_WIDTH_STANDARD) / texH) * entry.scale
      : baseScaleX
    baseX = logicalWidth / 2 + entry.x + entry.shakeOffsetX
    baseY = resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
  } else if (entry.isImage) {
    const texW = entry.sprite.texture.width || STAGE_WIDTH_STANDARD
    const texH = entry.sprite.texture.height || STAGE_WIDTH_STANDARD
    const maxDim = Math.max(texW, texH)
    // Non-strip Image/ assets are normalized onto a 1024x1024 logical quad;
    // 4-arg `[imageSet ... 1]` slots apply fullscreen scaling (`logicalWidth / 1024`)
    // orthogonally to `[charaScale]`. Solid `back10000`/`back10001` letterbox bars
    // placed at `y=±757` stretch horizontally to `logicalWidth` while keeping 1024px height.
    const fsMul = entry.fullScreenScale
      ? Math.max(1, logicalWidth / STAGE_WIDTH_STANDARD)
      : 1
    const baseScale =
      maxDim > STAGE_WIDTH_STANDARD ? STAGE_WIDTH_STANDARD / maxDim : 1
    entry.sprite.anchor.set(0.5, 0.5)
    entry.sprite.pivot.set(0, 0)
    baseScaleX = baseScale * fsMul * entry.scale
    baseScaleY =
      baseScale *
      (SOLID_IMAGE_CURTAIN_IDS.has(entry.charaGraphId) ? 1 : fsMul) *
      entry.scale
    baseX = logicalWidth / 2 + entry.x + entry.shakeOffsetX
    baseY = resolveSpriteY(entry, entry.y, entry.shakeOffsetY)
  } else {
    layoutCharaFigureSprite(entry.sprite, {
      stageCenterX: logicalWidth / 2,
      x: entry.x,
      y: entry.y,
      scale: entry.scale,
      svtScript: entry.svtScript,
      shakeOffsetX: entry.shakeOffsetX,
      shakeOffsetY: entry.shakeOffsetY,
    })
    baseX = entry.sprite.x
    baseY = entry.sprite.y
    baseScaleX = entry.sprite.scale.x
    baseScaleY = entry.sprite.scale.y
  }

  const rolled = computeRollTransform(entry, baseX, baseY, baseScaleX, baseScaleY)
  entry.sprite.rotation = rolled.rotation
  entry.sprite.scale.set(rolled.scaleX, rolled.scaleY)
  entry.sprite.x = rolled.x
  entry.sprite.y = rolled.y

  entry.sprite.tint = resolveEntryFinalTint(entry, talkState)
  entry.sprite.zIndex =
    entry.isImage || entry.isScene
      ? entry.depth
      : computeCharaTalkVisual(talkState, entry.slot, entry.depth).zIndex

  const finalAlpha = resolveEntryFinalAlpha(entry)
  entry.sprite.alpha = finalAlpha
  entry.sprite.visible = resolveEntryVisibility(entry, finalAlpha)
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
    detachFilter(entry.sprite, entry.colorFilter)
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
  attachFilter(entry.sprite, cm)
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
