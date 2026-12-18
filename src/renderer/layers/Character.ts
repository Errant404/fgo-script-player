import { Container, Sprite, type Renderer } from 'pixi.js'
import type {
  CharacterFilterSpec,
  CharacterTalkState,
  CharacterTalkVisual,
  StageCharacterChangeOptions,
  StageCharacterFadeInOptions,
  StageCharacterFadeOutOptions,
  StageCharacterFadeTimeLoopOptions,
  StageCharacterMoveOptions,
  StageCharacterMoveScaleOptions,
  StageCharacterRelativeLoopMoveOptions,
  StageCharacterRollAxisOptions,
  StageCharacterRollOptions,
  StageCharacterShakeOptions,
  StageCharacterSpecialEffectOptions,
  StageCharacterSpriteState,
  WaitHandle,
} from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import {
  cancelFadeTimeLoop,
  cancelRelativeLoopMove,
  createFadeTimeLoopWait,
  createRelativeLoopMoveWait,
  startEntryShake,
  stepEntryLoops,
  stopEntryShake,
} from '../utils/characterLoops.ts'
import {
  applyCharaTalkToEntry,
  applyEntryFilter,
  buildCharacterSpriteState,
  CHARA_SHADOW_TINT,
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  composeCharacterTexture,
  computeCharaTalkVisual,
  layoutCharacterSprite,
  type CharacterRollState,
  type CharacterSpriteEntry,
} from '../utils/characterSlot.ts'
import {
  cancelChangeTween,
  cancelSpecialEffectTween,
  createEntryAlphaTween,
  createEntryChangeTween,
  createEntryMoveTween,
  createEntrySpecialEffectTween,
  finishSpecialEffectTween,
  resolveEntryFadeTween,
  resolveEntryMoveTween,
  stepEntryTransitions,
} from '../utils/characterTransitions.ts'

export {
  CHARA_SHADOW_TINT,
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
}

/**
 * Owns character sprite slots, GPU face-sheet compositing, fade/move/roll/loop tweens,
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
    const talkState = this.getEffectiveCharaTalkState()
    for (const entry of this.characterSprites.values()) {
      layoutCharacterSprite(entry, this.logicalWidth, talkState)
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

  private hideEntryActiveEffects(entry: CharacterSpriteEntry): void {
    stopEntryShake(entry, this.logicalWidth)
    cancelRelativeLoopMove(
      entry,
      true,
      this.logicalWidth,
      this.getEffectiveCharaTalkState(),
    )
    cancelFadeTimeLoop(entry)
    this.refreshCharaTalkEntries()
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

    entry.rollTween?.cancel()
    entry.rollTween = null
    entry.rollAxisLoop = null
    entry.rollPivotX = nextPivotX
    entry.rollPivotY = nextPivotY

    if (instant || safeDuration <= 0) {
      entry.rollDeg = targetAngle
      this.persistRollState(entry)
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    const fromAngle = entry.rollDeg
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        entry.rollDeg = lerp(fromAngle, targetAngle, t)
        this.persistRollState(entry)
        layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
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

    entry.rollTween?.cancel()
    entry.rollTween = null
    entry.rollAxisLoop = null

    if (loop && !instant && safeDuration > 0 && targetAngle !== 0) {
      entry.rollAxisLoop = { axis, degPerSec: targetAngle / safeDuration }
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
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    const fromAngle = getEntryAxisAngle()
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        setEntryAxisAngle(lerp(fromAngle, targetAngle, t))
        this.persistRollState(entry)
        layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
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
    if (entry) entry.rollAxisLoop = null
  }

  setCharacterDepth(slot: string, depth: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.depth = depth
    this.container.sortableChildren = true
    this.overlayContainer.sortableChildren = true
    applyCharaTalkToEntry(entry, this.charaTalkState)
  }

  setCharacterScale(slot: string, scale: number): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.scaleTween?.cancel()
    entry.scaleTween = null
    const safeScale = Number.isFinite(scale) && scale >= 0 ? scale : 1
    if (entry.scale === safeScale) return
    entry.scale = safeScale
    layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
  }

  moveCharacterScale(options: StageCharacterMoveScaleOptions): WaitHandle {
    const { slot, toScale, durationSec, easing, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry) return resolvedWaitHandle()
    entry.scaleTween?.cancel()
    entry.scaleTween = null
    const targetScale = Number.isFinite(toScale) && toScale >= 0 ? toScale : entry.scale
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    if (instant || safeDuration <= 0) {
      entry.scale = targetScale
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    const fromScale = entry.scale
    const tween = new Tween({
      durationSec: safeDuration,
      easing,
      onUpdate: (t) => {
        entry.scale = lerp(fromScale, targetScale, t)
        layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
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
      resolveEntryFadeTween(entry)
      if (!preserveMotion) {
        resolveEntryMoveTween(entry)
        entry.scaleTween?.cancel()
        entry.scaleTween = null
        stopEntryShake(entry, this.logicalWidth)
        cancelSpecialEffectTween(entry)
        cancelChangeTween(entry)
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

    composeCharacterTexture(entry, this.getRenderer())
    layoutCharacterSprite(entry, this.logicalWidth, this.getEffectiveCharaTalkState())
    applyEntryFilter(entry, this.getRenderer())

    if (instant || safeDuration <= 0) {
      entry.sprite.alpha = targetAlpha
      entry.sprite.visible = targetAlpha > 0
      this.refreshCharaTalkEntries()
      return resolvedWaitHandle()
    }

    const handle = createEntryAlphaTween(
      entry,
      fromAlpha,
      targetAlpha,
      safeDuration,
      () => this.characterSprites.get(slot),
      (e) => this.hideEntryActiveEffects(e),
    )
    this.refreshCharaTalkEntries()
    return handle
  }

  fadeOutCharacter(options: StageCharacterFadeOutOptions): WaitHandle {
    const { slot, fromAlpha, durationSec, instant = false } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)

    const entry = this.characterSprites.get(slot)
    if (!entry) return resolvedWaitHandle()

    resolveEntryFadeTween(entry)
    cancelSpecialEffectTween(entry)

    const startAlpha =
      fromAlpha !== undefined
        ? Math.max(0, Math.min(1, fromAlpha))
        : entry.sprite.alpha

    if (instant || safeDuration <= 0 || startAlpha <= 0) {
      entry.sprite.alpha = 0
      entry.sprite.visible = false
      this.hideEntryActiveEffects(entry)
      return resolvedWaitHandle()
    }

    const handle = createEntryAlphaTween(
      entry,
      startAlpha,
      0,
      safeDuration,
      () => this.characterSprites.get(slot),
      (e) => this.hideEntryActiveEffects(e),
    )
    this.refreshCharaTalkEntries()
    return handle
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
    if (!entry) return resolvedWaitHandle()

    // Restore rest position if interrupting an active round-trip lunge so back-to-back calls never drift.
    resolveEntryMoveTween(entry, true)

    if (instant || safeDuration <= 0) {
      entry.x = returnToStart ? entry.x : toX
      entry.y = returnToStart ? entry.y : toY
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    return createEntryMoveTween(
      entry,
      toX,
      toY,
      safeDuration,
      () => this.logicalWidth,
      () => this.characterSprites.get(slot),
      { easing, returnEasing, returnToStart },
    )
  }

  shakeCharacter(options: StageCharacterShakeOptions): WaitHandle {
    const { slot, cycleSec, xAmp, yAmp, durationSec, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry) return resolvedWaitHandle()

    stopEntryShake(entry, this.logicalWidth)

    const safeCycle = Number.isFinite(cycleSec) && cycleSec > 0 ? cycleSec : 0.05
    const safeX = Number.isFinite(xAmp) ? Math.abs(xAmp) : 0
    const safeY = Number.isFinite(yAmp) ? Math.abs(yAmp) : 0
    const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0

    if (instant || (safeX === 0 && safeY === 0)) {
      return resolvedWaitHandle()
    }

    return startEntryShake(
      entry,
      safeCycle,
      safeX,
      safeY,
      safeDur,
      this.logicalWidth,
      () => this.characterSprites.get(slot),
    )
  }

  stopCharacterShake(slot?: string): void {
    if (slot !== undefined) {
      const entry = this.characterSprites.get(slot)
      if (entry) stopEntryShake(entry, this.logicalWidth)
      return
    }
    for (const entry of this.characterSprites.values()) {
      stopEntryShake(entry, this.logicalWidth)
    }
  }

  playCharacterSpecialEffect(
    options: StageCharacterSpecialEffectOptions,
  ): WaitHandle {
    const { slot, effectType, mode, durationSec, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry) return resolvedWaitHandle()

    resolveEntryFadeTween(entry)
    cancelSpecialEffectTween(entry)

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    if (instant || safeDuration <= 0) {
      if (mode === 'erase') {
        stopEntryShake(entry, this.logicalWidth)
        entry.sprite.alpha = 0
        entry.sprite.visible = false
      } else if (mode === 'appear') {
        entry.sprite.alpha = 1
        entry.sprite.visible = true
      }
      applyCharaTalkToEntry(entry, this.getEffectiveCharaTalkState())
      this.refreshCharaTalkEntries()
      return resolvedWaitHandle()
    }

    return createEntrySpecialEffectTween(
      entry,
      effectType,
      mode,
      safeDuration,
      this.getEffectiveCharaTalkState(),
      () => this.characterSprites.get(slot),
      (e) => stopEntryShake(e, this.logicalWidth),
    )
  }

  stopCharacterSpecialEffect(slot: string, effectType?: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry?.specialEffectTween) return
    const fx = entry.specialEffectTween
    if (effectType && effectType !== '0' && fx.effectType !== effectType) {
      return
    }
    finishSpecialEffectTween(entry, fx, this.charaTalkState, (e) =>
      stopEntryShake(e, this.logicalWidth),
    )
  }

  setCharacterFace(slot: string, face: number): void {
    this.characterFaces.set(slot, face)
    const entry = this.characterSprites.get(slot)
    if (entry && entry.face !== face) {
      cancelChangeTween(entry)
      entry.face = face
      composeCharacterTexture(entry, this.getRenderer())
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
    if (!entry) return resolvedWaitHandle()

    cancelChangeTween(entry)

    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const shouldAnimate =
      !instant &&
      transition !== 'normal' &&
      safeDuration > 0 &&
      entry.sprite.visible &&
      entry.sprite.alpha > 0

    const applyUpdate = (e: CharacterSpriteEntry) => {
      e.charaGraphId = charaGraphId
      e.sourceTexture = texture
      e.svtScript = svtScript
      e.face = face
    }

    if (!shouldAnimate) {
      applyUpdate(entry)
      composeCharacterTexture(entry, this.getRenderer())
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    return createEntryChangeTween(
      entry,
      transition,
      safeDuration,
      this.container,
      this.getRenderer(),
      this.logicalWidth,
      this.charaTalkState,
      () => this.characterSprites.get(slot),
      applyUpdate,
    )
  }

  setCharacterShadow(slot: string, shadow: boolean): void {
    this.characterShadows.set(slot, shadow)
    const entry = this.characterSprites.get(slot)
    if (entry && entry.shadow !== shadow) {
      entry.shadow = shadow
      applyCharaTalkToEntry(entry, this.getEffectiveCharaTalkState())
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
      applyEntryFilter(entry, this.getRenderer())
      applyCharaTalkToEntry(entry, this.getEffectiveCharaTalkState())
    }
  }

  getCharacterFilter(slot: string): CharacterFilterSpec | null {
    return this.characterFilters.get(slot) ?? null
  }

  getSlotSprite(slot: string): Sprite | null {
    return this.characterSprites.get(slot)?.sprite ?? null
  }

  hideSlotImmediate(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (!entry) return
    entry.sprite.alpha = 0
    entry.sprite.visible = false
    this.refreshCharaTalkEntries()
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
      out[slot] = buildCharacterSpriteState(slot, entry)
    }
    return out
  }

  private getEffectiveCharaTalkState(): CharacterTalkState {
    const { enabled, depthEnabled, activeSlots } = this.charaTalkState
    if (!enabled || activeSlots.length === 0) {
      return this.charaTalkState
    }
    // Keep remaining visible characters un-dimmed if every active `[charaTalk]` slot has faded out.
    const hasVisibleActive = activeSlots.some((slot) => {
      const entry = this.characterSprites.get(slot)
      if (!entry || !entry.sprite.visible) return false
      return !(entry.tween && !entry.tween.settled && entry.tween.toAlpha <= 0)
    })
    return hasVisibleActive
      ? this.charaTalkState
      : { enabled, depthEnabled, activeSlots: [] }
  }

  private refreshCharaTalkEntries(): void {
    const talkState = this.getEffectiveCharaTalkState()
    for (const entry of this.characterSprites.values()) {
      applyCharaTalkToEntry(entry, talkState)
    }
  }

  setCharaTalk(state: CharacterTalkState): void {
    this.charaTalkState = {
      enabled: state.enabled,
      depthEnabled: state.depthEnabled,
      activeSlots: [...state.activeSlots],
    }
    this.container.sortableChildren = true
    this.overlayContainer.sortableChildren = true
    this.refreshCharaTalkEntries()
  }

  getCharaTalkState(): CharacterTalkState {
    return {
      ...this.charaTalkState,
      activeSlots: [...this.charaTalkState.activeSlots],
    }
  }

  computeCharaTalkVisual(slot: string, baseDepth = 0): CharacterTalkVisual {
    return computeCharaTalkVisual(this.charaTalkState, slot, baseDepth)
  }

  update(dtSec: number): void {
    const talkState = this.getEffectiveCharaTalkState()
    for (const entry of this.characterSprites.values()) {
      stepEntryTransitions(
        entry,
        dtSec,
        this.logicalWidth,
        talkState,
        (e) => this.hideEntryActiveEffects(e),
      )
      stepEntryLoops(entry, dtSec, this.logicalWidth, talkState, (e) =>
        this.persistRollState(e),
      )
    }
  }

  startCharacterRelativeLoopMove(
    options: StageCharacterRelativeLoopMoveOptions,
  ): WaitHandle {
    const { slot, keyframes, loopCount, easing, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry || keyframes.length === 0) return resolvedWaitHandle()

    cancelRelativeLoopMove(entry, true, this.logicalWidth, this.charaTalkState)
    const safeLoopCount = Math.max(0, Math.floor(loopCount))

    if (instant) {
      if (safeLoopCount > 0) {
        const last = keyframes[keyframes.length - 1]
        entry.x += last.dx
        entry.y += last.dy
      }
      layoutCharacterSprite(entry, this.logicalWidth, this.charaTalkState)
      return resolvedWaitHandle()
    }

    return createRelativeLoopMoveWait(
      entry,
      keyframes,
      safeLoopCount,
      easing,
      () => this.logicalWidth,
      () => this.charaTalkState,
      () => this.characterSprites.get(slot),
    )
  }

  stopCharacterRelativeLoopMove(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (entry) {
      cancelRelativeLoopMove(entry, true, this.logicalWidth, this.charaTalkState)
    }
  }

  startCharacterFadeTimeLoop(
    options: StageCharacterFadeTimeLoopOptions,
  ): WaitHandle {
    const { slot, steps, loopCount, instant = false } = options
    const entry = this.characterSprites.get(slot)
    if (!entry || steps.length === 0) return resolvedWaitHandle()

    cancelFadeTimeLoop(entry)
    const safeLoopCount = Math.max(0, Math.floor(loopCount))

    if (instant) {
      const last = steps[steps.length - 1]
      const clamped = Math.max(0, Math.min(1, last.alpha))
      entry.sprite.alpha = clamped
      entry.sprite.visible = clamped > 0
      return resolvedWaitHandle()
    }

    return createFadeTimeLoopWait(
      entry,
      steps,
      safeLoopCount,
      () => this.characterSprites.get(slot),
    )
  }

  stopCharacterFadeTimeLoop(slot: string): void {
    const entry = this.characterSprites.get(slot)
    if (entry) cancelFadeTimeLoop(entry)
  }

  clear(): void {
    this.characterFaces.clear()
    this.characterShadows.clear()
    this.characterFilters.clear()
    this.characterRolls.clear()
    for (const entry of this.characterSprites.values()) {
      resolveEntryFadeTween(entry)
      resolveEntryMoveTween(entry)
      entry.scaleTween?.cancel()
      entry.scaleTween = null
      entry.rollTween?.cancel()
      entry.rollTween = null
      entry.rollAxisLoop = null
      stopEntryShake(entry, this.logicalWidth)
      cancelSpecialEffectTween(entry)
      cancelChangeTween(entry)
      cancelRelativeLoopMove(entry, false, this.logicalWidth, this.charaTalkState)
      cancelFadeTimeLoop(entry)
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
