import { Application, Container, type Ticker } from 'pixi.js'
import type {
  ActiveEffectState,
  BackgroundState,
  CameraFilterSpec,
  CameraState,
  CharacterFilterSpec,
  CharacterTalkState,
  CharacterTalkVisual,
  CommunicationCharaState,
  FadeState,
  FlashState,
  MaskState,
  PictureFrameState,
  ShakeState,
  StageBackgroundOptions,
  StageCameraMoveOptions,
  StageCharacterChangeOptions,
  StageCharacterFadeInOptions,
  StageCharacterFadeOutOptions,
  StageCharacterMoveOptions,
  StageCharacterShakeOptions,
  StageCharacterSpecialEffectOptions,
  StageCharacterSpriteState,
  StageCommunicationCharaOptions,
  StageController,
  StageEffectOptions,
  StageFadeOptions,
  StageFlashOptions,
  StageMaskOptions,
  StagePictureFrameOptions,
  StageShakeOptions,
  StageWipeOptions,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { BackgroundLayer } from './layers/Background.ts'
import { CameraController } from './layers/Camera.ts'
import {
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CharacterLayer,
} from './layers/Character.ts'
import { CommunicationLayer } from './layers/Communication.ts'
import { EffectOverlay } from './layers/Effect.ts'
import { OverlayLayer } from './layers/Overlay.ts'
import { WipeLayer } from './layers/Wipe.ts'

// FGO Unity logical 16:9 stage width (1024x576) and 21:9 fullscreen width (1344x576).
export const STAGE_WIDTH_STANDARD = 1024
export const STAGE_WIDTH_FULLSCREEN = 1344
export const STAGE_HEIGHT = 576
// Cap device pixel ratio at 2x to keep WebGL2 framebuffer fill-rate bounded on HiDPI displays.
export const MAX_STAGE_DPR = 2
export {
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

  private _logicalWidth = STAGE_WIDTH_STANDARD
  private readonly _logicalHeight = STAGE_HEIGHT

  private readonly background: BackgroundLayer
  private readonly characters: CharacterLayer
  private readonly communication: CommunicationLayer
  private effectOverlay: EffectOverlay | null = null
  private readonly wipe = new WipeLayer()
  private readonly overlays = new OverlayLayer()
  private readonly camera: CameraController

  readonly backgroundLayer: Container
  readonly characterLayer: Container
  readonly effectLayer = new Container({ label: 'effectLayer' })
  readonly fadeLayer = new Container({ label: 'fadeLayer' })

  constructor() {
    this.background = new BackgroundLayer(this._logicalWidth, this._logicalHeight)
    this.characters = new CharacterLayer(this._logicalWidth, () =>
      this.initialized ? this.app.renderer : null,
    )
    this.communication = new CommunicationLayer(this._logicalWidth, () =>
      this.initialized ? this.app.renderer : null,
    )
    this.backgroundLayer = this.background.container
    this.characterLayer = this.characters.container
    this.camera = new CameraController(
      [this.backgroundLayer, this.characterLayer],
      this._logicalWidth,
      this._logicalHeight,
    )
  }

  private readonly onTick = (ticker: Ticker): void => {
    const dtSec = ticker.deltaMS / 1000
    this.background.update(dtSec)
    this.characters.update(dtSec)
    this.wipe.update(dtSec)
    this.overlays.updateMaskTween(dtSec)
    this.updateFlashTween(dtSec)
    this.overlays.updateFadeTween(dtSec)
    this.updateShakeTween(dtSec)
    this.effectOverlay?.update(dtSec)
    this.communication.update(dtSec)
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

    this.characterLayer.sortableChildren = true
    this.app.stage.addChild(
      this.backgroundLayer,
      effectOverlay.backgroundContainer,
      this.characterLayer,
      this.effectLayer,
      this.fadeLayer,
    )

    this.effectLayer.addChild(effectOverlay.container)
    this.effectLayer.addChild(this.communication.container)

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
      this.app.renderer.resize(this._logicalWidth, this._logicalHeight)
    }
    this.overlays.resize(this._logicalWidth, this._logicalHeight)
    this.wipe.resize(this._logicalWidth, this._logicalHeight)
    this.effectOverlay?.resize(this._logicalWidth, this._logicalHeight)
    this.communication.resize(this._logicalWidth)
    this.camera.resize(this._logicalWidth, this._logicalHeight)
    this.background.resize(this._logicalWidth, this._logicalHeight)
    this.characters.resize(this._logicalWidth)
  }

  // --- Background ---

  setBackground(options: StageBackgroundOptions): WaitHandle {
    return this.background.setBackground(options)
  }

  getBackgroundState(): BackgroundState {
    return this.background.getBackgroundState()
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
    return this.characters.moveCharacter(options)
  }

  shakeCharacter(options: StageCharacterShakeOptions): WaitHandle {
    return this.characters.shakeCharacter(options)
  }

  stopCharacterShake(slot?: string): void {
    this.characters.stopCharacterShake(slot)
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

  getCameraState(): CameraState {
    return this.camera.getCameraState()
  }

  setCameraFilter(filter: CameraFilterSpec | null): void {
    this.camera.setFilter(filter)
  }

  // --- Forwarding helpers for deterministic unit-test stepping ---

  private updateShakeTween(dtSec: number): void {
    this.camera.update(dtSec)
  }

  private updateFlashTween(dtSec: number): void {
    this.overlays.updateFlashTween(dtSec)
  }

  // --- Lifecycle ---

  clearSceneAndOverlays(): void {
    this.background.clear()
    this.characters.clear()
    this.effectOverlay?.clear()
    this.communication.clear()
    this.wipe.clear()
    this.overlays.clear()
    this.camera.clear()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.background.destroy()
    this.characters.destroy()
    if (this.effectOverlay) {
      this.effectOverlay.destroy()
      this.effectOverlay = null
    }
    this.communication.destroy()
    this.wipe.destroy()
    this.overlays.destroy()
    this.camera.destroy()
    if (this.initialized) {
      this.app.ticker.remove(this.onTick)
      this.app.destroy(true, { children: true })
      this.initialized = false
    }
  }
}
