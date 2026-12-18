import { Application, Container, type Ticker } from 'pixi.js'
import {
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../core/constants.ts'
import type {
  ActiveEffectState,
  BackgroundState,
  BlurState,
  CameraFilterSpec,
  CameraState,
  CaptureState,
  DistortionState,
  CharacterCutState,
  CharacterEdgeBlurState,
  CharacterFilterSpec,
  CharacterTalkState,
  CharacterTalkVisual,
  CommunicationCharaState,
  FadeState,
  FlashState,
  InsertionAnimationState,
  MaskState,
  MovieState,
  PictureFrameState,
  ShakeState,
  SpriteMaskMode,
  SpriteMaskState,
  StageBackgroundOptions,
  StageBlurOptions,
  StageCameraMoveOptions,
  StageCameraRollOptions,
  StageDistortionOptions,
  StageStretchOptions,
  StretchState,
  StageCharacterChangeOptions,
  StageCharacterCutinOptions,
  StageCharacterCutoutOptions,
  StageCharacterEdgeBlurOptions,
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
  StageCommunicationCharaOptions,
  StageController,
  StageEffectOptions,
  StageFadeOptions,
  StageFlashOptions,
  StageInsertionAnimationEndOptions,
  StageInsertionAnimationStartOptions,
  StageMaskOptions,
  StageMovieOptions,
  StagePictureFrameOptions,
  StageShakeOptions,
  StageSubBlurOptions,
  StageSubCameraFilterOptions,
  StageSubCameraMoveOptions,
  StageSubCameraRollMoveOptions,
  StageSubCameraRollOptions,
  StageSubRenderFadeInOptions,
  StageSubRenderFadeOutOptions,
  StageSubRenderMoveOptions,
  StageSubRenderMoveScaleOptions,
  StageSubRenderShakeOptions,
  StageSubStretchoutOptions,
  StageWipeOptions,
  SubCameraState,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { CameraController } from './CameraController.ts'
import {
  BackgroundLayer,
  DEFAULT_BACK_CAMERA_COLOR,
} from './layers/Background.ts'
import { CaptureLayer } from './layers/Capture.ts'
import {
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CharacterLayer,
} from './layers/Character.ts'
import { CommunicationLayer } from './layers/Communication.ts'
import { CutinLayer } from './layers/Cutin.ts'
import { EdgeBlurLayer } from './layers/EdgeBlur.ts'
import { EffectOverlay } from './layers/Effect.ts'
import { InsertionAnimationLayer } from './layers/InsertionAnimation.ts'
import { MovieLayer } from './layers/Movie.ts'
import { OverlayLayer } from './layers/Overlay.ts'
import { SpriteMaskLayer } from './layers/SpriteMask.ts'
import { SubCameraLayer } from './layers/SubCamera.ts'
import type { StageLayer } from './StageLayer.ts'
import { WipeLayer } from './layers/Wipe.ts'

// Cap device pixel ratio at 2x to keep WebGL2 framebuffer fill-rate bounded on HiDPI displays.
export const MAX_STAGE_DPR = 2
export {
  STAGE_WIDTH_STANDARD,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_HEIGHT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_DEPTH_BOOST,
}

/**
 * PixiJS v8 (WebGL2) stage renderer orchestrator:
 * - Logical coordinates: 1024x576 (16:9) or 1344x576 (21:9 when `[enableFullScreen]` is active).
 * - DPR capped at 2x (`MAX_STAGE_DPR = 2`).
 * - Layered GPU scene graph:
 *   1. `backgroundLayer` — `[scene]` sprites and GPU crossfades (`BackgroundLayer`)
 *   2. `characterLayer`  — character slots, face compositing, talk styling (`CharacterLayer`)
 *   3. `effectLayer`     — wipe shader mesh (`WipeLayer`) and flash overlay (`OverlayLayer`)
 *   4. `fadeLayer`       — mask and top-most fade curtains (`OverlayLayer`)
 */
export class PixiStage implements StageController {
  private readonly app = new Application()
  private initialized = false
  private destroyed = false
  private renderPaused = false
  private pendingRendererResize = false

  private _logicalWidth = STAGE_WIDTH_STANDARD
  private readonly _logicalHeight = STAGE_HEIGHT

  private readonly background: BackgroundLayer
  private readonly characters: CharacterLayer
  private readonly cutin: CutinLayer
  private readonly edgeBlur: EdgeBlurLayer
  private readonly communication: CommunicationLayer
  private readonly insertionAnimation: InsertionAnimationLayer
  private readonly spriteMask: SpriteMaskLayer
  private effectOverlay: EffectOverlay | null = null
  private readonly captureLayer: CaptureLayer
  private readonly movie: MovieLayer
  private readonly wipe = new WipeLayer()
  private readonly overlays = new OverlayLayer()
  private readonly subCamera: SubCameraLayer
  private readonly camera: CameraController

  readonly backgroundLayer: Container
  readonly characterLayer: Container
  readonly characterOverlayLayer: Container
  readonly effectLayer = new Container({ label: 'effectLayer' })
  readonly fadeLayer = new Container({ label: 'fadeLayer' })

  constructor() {
    this.background = new BackgroundLayer(this._logicalWidth, this._logicalHeight)
    this.characters = new CharacterLayer(this._logicalWidth, () =>
      this.initialized ? this.app.renderer : null,
    )
    this.cutin = new CutinLayer(
      (slot) => this.characters.getSlotSprite(slot),
      (slot) => this.characters.hideSlotImmediate(slot),
    )
    this.edgeBlur = new EdgeBlurLayer((slot) =>
      this.characters.getSlotSprite(slot),
    )
    this.communication = new CommunicationLayer(this._logicalWidth, () =>
      this.initialized ? this.app.renderer : null,
    )
    this.insertionAnimation = new InsertionAnimationLayer(
      this._logicalWidth,
      this._logicalHeight,
    )
    this.spriteMask = new SpriteMaskLayer(
      this._logicalWidth,
      this._logicalHeight,
      (slot) => this.characters.getSlotSprite(slot),
    )
    this.movie = new MovieLayer(this._logicalWidth, this._logicalHeight)
    this.captureLayer = new CaptureLayer(
      this._logicalWidth,
      this._logicalHeight,
      () => (this.initialized ? this.app.renderer : null),
      () => (this.initialized ? this.app.stage : null),
    )
    this.subCamera = new SubCameraLayer(
      this._logicalWidth,
      this._logicalHeight,
      (slot) => this.characters.reparentSlot(slot),
    )
    this.characters.setSlotParentResolver((slot) =>
      this.subCamera.getSlotParentContainer(slot),
    )
    this.backgroundLayer = this.background.container
    this.characterLayer = this.characters.container
    this.characterOverlayLayer = this.characters.overlayContainer
    this.camera = new CameraController(
      [this.backgroundLayer, this.characterLayer],
      this._logicalWidth,
      this._logicalHeight,
    )
  }

  private getManagedLayers(): StageLayer[] {
    const layers: StageLayer[] = [
      this.background,
      this.characters,
      this.cutin,
      this.edgeBlur,
      this.wipe,
      this.overlays,
      this.subCamera,
      this.camera,
      this.communication,
      this.spriteMask,
      this.captureLayer,
      this.insertionAnimation,
      this.movie,
    ]
    if (this.effectOverlay) {
      layers.push(this.effectOverlay)
    }
    return layers
  }

  private readonly onTick = (ticker: Ticker): void => {
    const dtSec = ticker.deltaMS / 1000
    for (const layer of this.getManagedLayers()) {
      layer.update?.(dtSec)
    }
    if (this.effectOverlay) {
      this.effectOverlay.syncSlotPositions(this.characters.getCharacterSprites())
    }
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

    const effectOverlay = new EffectOverlay(
      this._logicalWidth,
      this._logicalHeight,
    )
    this.effectOverlay = effectOverlay
    this.camera.addTarget(effectOverlay.backgroundContainer)

    this.characterLayer.sortableChildren = true
    this.app.stage.addChild(
      this.backgroundLayer,
      effectOverlay.backgroundContainer,
      this.characterLayer,
      this.subCamera.container,
      this.effectLayer,
      this.captureLayer.container,
      this.movie.container,
      this.fadeLayer,
    )

    this.effectLayer.addChild(effectOverlay.container)
    this.effectLayer.addChild(this.communication.container)
    this.effectLayer.addChild(this.characterOverlayLayer)
    this.effectLayer.addChild(this.insertionAnimation.container)
    this.effectLayer.addChild(this.spriteMask.container)

    this.wipe.mount(this.effectLayer, this._logicalWidth, this._logicalHeight)
    this.effectLayer.addChild(effectOverlay.foregroundContainer)
    this.overlays.mount(
      this.effectLayer,
      this.fadeLayer,
      this._logicalWidth,
      this._logicalHeight,
    )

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
      if (this.renderPaused) {
        this.pendingRendererResize = true
      } else {
        this.app.renderer.resize(this._logicalWidth, this._logicalHeight)
      }
    }
    for (const layer of this.getManagedLayers()) {
      layer.resize?.(this._logicalWidth, this._logicalHeight)
    }
  }

  /**
   * Freezes ticker advances and WebGL canvas redraws/resizes while fast-forwarding
   * or rolling back across intermediate steps, preventing visual flicker.
   */
  setRenderPaused(paused: boolean): void {
    if (this.renderPaused === paused) return
    this.renderPaused = paused
    if (!this.initialized || this.destroyed) return
    if (paused) {
      this.app.ticker.stop()
      return
    }
    if (this.pendingRendererResize) {
      this.pendingRendererResize = false
      if (
        this.app.renderer.width !== this._logicalWidth ||
        this.app.renderer.height !== this._logicalHeight
      ) {
        this.app.renderer.resize(this._logicalWidth, this._logicalHeight)
      }
    }
    this.app.render()
    this.app.ticker.start()
  }

  // --- Background ---

  setBackground(options: StageBackgroundOptions): WaitHandle {
    return this.background.setBackground(options)
  }

  getBackgroundState(): BackgroundState {
    return this.background.getBackgroundState()
  }

  setBackCameraColor(rgb: number): void {
    this.background.setBackCameraColor(rgb)
    if (this.initialized) {
      this.app.renderer.background.color = this.background.getBackCameraColor()
    }
  }

  getBackCameraColor(): number {
    return this.background.getBackCameraColor()
  }

  // --- Characters ---

  fadeInCharacter(options: StageCharacterFadeInOptions): WaitHandle {
    return this.characters.fadeInCharacter(options)
  }

  fadeOutCharacter(options: StageCharacterFadeOutOptions): WaitHandle {
    return this.characters.fadeOutCharacter(options)
  }

  changeCharacter(options: StageCharacterChangeOptions): WaitHandle {
    return this.characters.changeCharacter(options)
  }

  moveCharacter(options: StageCharacterMoveOptions): WaitHandle {
    const handle = this.characters.moveCharacter(options)
    if (
      options.instant ||
      options.durationSec <= 0 ||
      !this.characters.getSlotSprite(options.slot)
    ) {
      this.effectOverlay?.moveSlot(options.slot, options.toX, options.toY)
    }
    return handle
  }

  moveCharacterScale(options: StageCharacterMoveScaleOptions): WaitHandle {
    return this.characters.moveCharacterScale(options)
  }

  rollCharacter(options: StageCharacterRollOptions): WaitHandle {
    return this.characters.rollCharacter(options)
  }

  rollCharacterAxis(options: StageCharacterRollAxisOptions): WaitHandle {
    return this.characters.rollCharacterAxis(options)
  }

  stopCharacterRollAxisLoop(slot: string): void {
    this.characters.stopCharacterRollAxisLoop(slot)
  }

  shakeCharacter(options: StageCharacterShakeOptions): WaitHandle {
    return this.characters.shakeCharacter(options)
  }

  stopCharacterShake(slot?: string): void {
    this.characters.stopCharacterShake(slot)
  }

  startCharacterRelativeLoopMove(
    options: StageCharacterRelativeLoopMoveOptions,
  ): WaitHandle {
    return this.characters.startCharacterRelativeLoopMove(options)
  }

  stopCharacterRelativeLoopMove(slot: string): void {
    this.characters.stopCharacterRelativeLoopMove(slot)
  }

  startCharacterFadeTimeLoop(
    options: StageCharacterFadeTimeLoopOptions,
  ): WaitHandle {
    return this.characters.startCharacterFadeTimeLoop(options)
  }

  stopCharacterFadeTimeLoop(slot: string): void {
    this.characters.stopCharacterFadeTimeLoop(slot)
  }

  startCharacterCutin(options: StageCharacterCutinOptions): WaitHandle {
    return this.cutin.startCutin(options)
  }

  startCharacterCutout(options: StageCharacterCutoutOptions): WaitHandle {
    return this.cutin.startCutout(options)
  }

  stopCharacterCut(slot: string): void {
    this.cutin.stop(slot)
  }

  getCharacterCutState(slot: string): CharacterCutState | null {
    return this.cutin.getState(slot)
  }

  startCharacterEdgeBlur(options: StageCharacterEdgeBlurOptions): void {
    this.edgeBlur.start(options)
  }

  resumeCharacterEdgeBlur(slot: string): void {
    this.edgeBlur.resume(slot)
  }

  stopCharacterEdgeBlur(slot: string, instant = false): void {
    this.edgeBlur.stop(slot, instant)
  }

  destroyCharacterEdgeBlur(slot: string): void {
    this.edgeBlur.destroySlot(slot)
  }

  getCharacterEdgeBlurState(slot: string): CharacterEdgeBlurState | null {
    return this.edgeBlur.getState(slot)
  }

  playCharacterSpecialEffect(
    options: StageCharacterSpecialEffectOptions,
  ): WaitHandle {
    return this.characters.playCharacterSpecialEffect(options)
  }

  stopCharacterSpecialEffect(slot: string, effectType?: string): void {
    this.characters.stopCharacterSpecialEffect(slot, effectType)
  }

  setCharacterFace(slot: string, face: number): void {
    this.characters.setCharacterFace(slot, face)
  }

  fadeCharacterFace(
    slot: string,
    face: number,
    durationSec: number,
    instant?: boolean,
  ): WaitHandle {
    return this.characters.fadeCharacterFace(slot, face, durationSec, instant)
  }

  setCharacterDepth(slot: string, depth: number): void {
    this.characters.setCharacterDepth(slot, depth)
  }

  setCharacterScale(slot: string, scale: number): void {
    this.characters.setCharacterScale(slot, scale)
  }

  setCharacterShadow(slot: string, shadow: boolean): void {
    this.characters.setCharacterShadow(slot, shadow)
  }

  setCharacterFilter(slot: string, filter: CharacterFilterSpec | null): void {
    this.characters.setCharacterFilter(slot, filter)
  }

  getCharacterFace(slot: string): number | undefined {
    return this.characters.getCharacterFace(slot)
  }

  getCharacterAlpha(slot: string): number | undefined {
    return this.characters.getCharacterAlpha(slot)
  }

  getCharacterSprites(): Record<string, StageCharacterSpriteState> {
    return this.characters.getCharacterSprites()
  }

  setCharaTalk(state: CharacterTalkState): void {
    this.characters.setCharaTalk(state)
  }

  getCharaTalkState(): CharacterTalkState {
    return this.characters.getCharaTalkState()
  }

  computeCharaTalkVisual(slot: string, baseDepth = 0): CharacterTalkVisual {
    return this.characters.computeCharaTalkVisual(slot, baseDepth)
  }

  // --- Overlays (Fade, Mask, Flash) ---

  startFade(options: StageFadeOptions): WaitHandle {
    return this.overlays.startFade(options)
  }

  waitFade(): Promise<void> {
    return this.overlays.waitFade()
  }

  getFadeState(): FadeState {
    return this.overlays.getFadeState()
  }

  startMask(options: StageMaskOptions): WaitHandle {
    return this.overlays.startMask(options)
  }

  getMaskState(): MaskState {
    return this.overlays.getMaskState()
  }

  setPictureFrame(options: StagePictureFrameOptions | null): void {
    this.overlays.setPictureFrame(options)
  }

  getPictureFrameState(): PictureFrameState {
    return this.overlays.getPictureFrameState()
  }

  startFlash(options: StageFlashOptions): WaitHandle {
    return this.overlays.startFlash(options)
  }

  stopFlash(durationSec = 0, instant = false): WaitHandle {
    return this.overlays.stopFlash(durationSec, instant)
  }

  getFlashState(): FlashState {
    return this.overlays.getFlashState()
  }

  // --- Wipe ---

  setWipeFilter(pattern: string, range: number, softness: number): void {
    this.wipe.setWipeFilter(pattern, range, softness)
  }

  startWipe(options: StageWipeOptions): WaitHandle {
    return this.wipe.startWipe(options)
  }

  clearWipe(): void {
    this.wipe.clearWipe()
  }

  getWipeState(): WipeState {
    return this.wipe.getWipeState()
  }

  // --- Effects ---

  playEffect(options: StageEffectOptions): WaitHandle {
    if (!this.effectOverlay) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }
    return this.effectOverlay.play(options)
  }

  stopEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    this.effectOverlay?.stop(name, foreground, slot, background)
  }

  destroyEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    this.effectOverlay?.destroyEffect(name, foreground, slot, background)
  }

  pauseEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    this.effectOverlay?.pauseEffect(name, foreground, slot, background)
  }

  resumeEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
    instant?: boolean,
  ): WaitHandle {
    if (!this.effectOverlay) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }
    return this.effectOverlay.resumeEffect(
      name,
      foreground,
      slot,
      background,
      instant,
    )
  }

  getEffectsState(): ActiveEffectState[] {
    return this.effectOverlay ? this.effectOverlay.getActiveEffects() : []
  }

  // --- Communication Chara (Hologram) ---

  showCommunicationChara(options: StageCommunicationCharaOptions): WaitHandle {
    return this.communication.show(options)
  }

  setCommunicationCharaFace(face: number): void {
    this.communication.setFace(face)
  }

  clearCommunicationChara(): void {
    this.communication.clear()
  }

  getCommunicationCharaState(): CommunicationCharaState {
    return this.communication.getState()
  }

  // --- Movie Playback ---

  playMovie(options: StageMovieOptions): WaitHandle {
    return this.movie.play(options)
  }

  stopMovie(): void {
    this.movie.clear()
  }

  getMovieState(): MovieState {
    return this.movie.getState()
  }

  // --- Screen Capture & Stage Special Effects ---

  captureStage(): void {
    this.captureLayer.capture()
  }

  releaseCapture(): void {
    this.captureLayer.release()
  }

  playStageSpecialEffect(effectType: string, instant = false): WaitHandle {
    return this.captureLayer.playSpecialEffect(effectType, instant)
  }

  getCaptureState(): CaptureState {
    return this.captureLayer.getState()
  }

  // --- Insertion Animations ---

  setInsertionAnimation(name: string, x: number, y: number): void {
    this.insertionAnimation.setInsertionAnimation(name, x, y)
  }

  startInsertionAnimation(
    options: StageInsertionAnimationStartOptions,
  ): WaitHandle {
    return this.insertionAnimation.startInsertionAnimation(options)
  }

  endInsertionAnimation(
    options: StageInsertionAnimationEndOptions,
  ): WaitHandle {
    return this.insertionAnimation.endInsertionAnimation(options)
  }

  getInsertionAnimationsState(): InsertionAnimationState[] {
    return this.insertionAnimation.getState()
  }

  // --- Sprite Mask ---

  setSpriteMask(maskId: string): void {
    this.spriteMask.setSpriteMask(maskId)
  }

  setCharaMask(slot: string, mode: SpriteMaskMode): void {
    this.spriteMask.setCharaMask(slot, mode)
  }

  clearSpriteMask(): void {
    this.spriteMask.clearSpriteMask()
  }

  getSpriteMaskState(): SpriteMaskState {
    return this.spriteMask.getState()
  }

  // --- Camera (Shake) ---

  startShake(options: StageShakeOptions): WaitHandle {
    return this.camera.startShake(options)
  }

  stopShake(): void {
    this.camera.stopShake()
  }

  getShakeState(): ShakeState {
    return this.camera.getShakeState()
  }

  moveCamera(options: StageCameraMoveOptions): WaitHandle {
    return this.camera.moveCamera(options)
  }

  rollCamera(options: StageCameraRollOptions): WaitHandle {
    return this.camera.rollCamera(options)
  }

  getCameraState(): CameraState {
    return this.camera.getCameraState()
  }

  setCameraFilter(filter: CameraFilterSpec | null): void {
    this.camera.setFilter(filter)
  }

  setBlur(options: StageBlurOptions): WaitHandle {
    return this.camera.setBlur(options)
  }

  clearBlur(durationSec = 0, instant = false): WaitHandle {
    return this.camera.clearBlur(durationSec, instant)
  }

  getBlurState(): BlurState {
    return this.camera.getBlurState()
  }

  startDistortion(options: StageDistortionOptions): WaitHandle {
    return this.camera.startDistortion(options)
  }

  stopDistortion(durationSec?: number, instant?: boolean): WaitHandle {
    return this.camera.stopDistortion(durationSec, instant)
  }

  getDistortionState(): DistortionState {
    return this.camera.getDistortionState()
  }

  setStretch(options: StageStretchOptions): WaitHandle {
    return this.camera.setStretch(options)
  }

  getStretchState(): StretchState {
    return this.camera.getStretchState()
  }

  // --- Sub-camera ---

  setSubCameraOn(count: number): void {
    this.subCamera.setSubCameraOn(count)
  }

  setSubCameraOff(): void {
    this.subCamera.setSubCameraOff()
  }

  setCharaLayer(
    slot: string,
    plane: 'normal' | 'sub',
    channel?: string,
  ): void {
    this.subCamera.setCharaLayer(slot, plane, channel)
  }

  setSubCameraFilter(options: StageSubCameraFilterOptions): void {
    this.subCamera.setSubCameraFilter(options)
  }

  fadeInSubRender(options: StageSubRenderFadeInOptions): WaitHandle {
    return this.subCamera.fadeInSubRender(options)
  }

  fadeOutSubRender(options: StageSubRenderFadeOutOptions): WaitHandle {
    return this.subCamera.fadeOutSubRender(options)
  }

  setSubRenderDepth(channel: string, depth: number): void {
    this.subCamera.setSubRenderDepth(channel, depth)
  }

  moveSubCamera(options: StageSubCameraMoveOptions): WaitHandle {
    return this.subCamera.moveSubCamera(options)
  }

  homeSubCamera(
    channel: string,
    durationSec: number,
    instant?: boolean,
  ): WaitHandle {
    return this.subCamera.homeSubCamera(channel, durationSec, instant)
  }

  rollSubCamera(options: StageSubCameraRollOptions): void {
    this.subCamera.rollSubCamera(options)
  }

  rollMoveSubCamera(options: StageSubCameraRollMoveOptions): WaitHandle {
    return this.subCamera.rollMoveSubCamera(options)
  }

  setSubBlur(options: StageSubBlurOptions): WaitHandle {
    return this.subCamera.setSubBlur(options)
  }

  clearSubBlur(
    channel: string,
    durationSec?: number,
    instant?: boolean,
  ): WaitHandle {
    return this.subCamera.clearSubBlur(channel, durationSec, instant)
  }

  setSubStretch(enabled: boolean): void {
    this.subCamera.setSubStretch(enabled)
  }

  setSubStretchout(options: StageSubStretchoutOptions): WaitHandle {
    return this.subCamera.setSubStretchout(options)
  }

  moveSubRender(options: StageSubRenderMoveOptions): WaitHandle {
    return this.subCamera.moveSubRender(options)
  }

  setSubRenderScale(channel: string, scale: number): void {
    this.subCamera.setSubRenderScale(channel, scale)
  }

  moveSubRenderScale(options: StageSubRenderMoveScaleOptions): WaitHandle {
    return this.subCamera.moveSubRenderScale(options)
  }

  startSubRenderShake(options: StageSubRenderShakeOptions): WaitHandle {
    return this.subCamera.startSubRenderShake(options)
  }

  stopSubRenderShake(channel: string): void {
    this.subCamera.stopSubRenderShake(channel)
  }

  getSubCameraState(): SubCameraState {
    return this.subCamera.getSubCameraState()
  }

  // --- Forwarding helpers for deterministic unit-test stepping ---

  updateShakeTween(dtSec: number): void {
    this.camera.update(dtSec)
  }

  updateFlashTween(dtSec: number): void {
    this.overlays.updateFlashTween(dtSec)
  }

  // --- Lifecycle ---

  clearSceneAndOverlays(): void {
    for (const layer of this.getManagedLayers()) {
      layer.clear()
    }
    if (this.initialized) {
      this.app.renderer.background.color = DEFAULT_BACK_CAMERA_COLOR
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    for (const layer of this.getManagedLayers()) {
      layer.destroy()
    }
    this.effectOverlay = null
    if (this.initialized) {
      this.app.ticker.remove(this.onTick)
      this.app.destroy(true, { children: true })
      this.initialized = false
    }
  }
}
