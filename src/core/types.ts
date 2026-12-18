export type Region = 'JP' | 'NA' | 'CN' | 'KR' | 'TW'

export const VALID_REGIONS: readonly Region[] = ['JP', 'NA', 'CN', 'KR', 'TW']

export interface ParsedCommand {
  name: string
  args: string[]
  raw: string
  line: number
  inline?: boolean
}

export interface ChoiceOption {
  index: number | null
  rawText: string
  routeId?: string
  hideFlag?: string
  params: string[]
  isTimeoutFallback: boolean
  line: number
  startPc: number
  endPc: number
}

export interface ChoicePromptState {
  blockLine: number
  endLine: number
  centered: boolean
  options: ChoiceOption[]
}

export type ScriptNode =
  | { kind: 'command'; command: ParsedCommand }
  | { kind: 'speaker'; raw: string; line: number }
  | { kind: 'text'; raw: string; line: number }
  | {
      kind: 'choice'
      index: number | null
      rawText: string
      routeId?: string
      hideFlag?: string
      params: string[]
      isTimeoutFallback: boolean
      line: number
    }
  | { kind: 'choiceEnd'; line: number }
  | { kind: 'blank'; line: number }
  | { kind: 'comment'; raw: string; line: number }

export interface ParsedScript {
  region: Region
  scriptId: string
  rawText: string
  lines: string[]
  nodes: ScriptNode[]
}

export type CharacterFilterType =
  | 'normal'
  | 'silhouette'
  | 'sepia'
  | 'gray'
  | 'inversion'

export interface CharacterFilterSpec {
  type: CharacterFilterType
  /** RGB hex tint (`0xRRGGBB`) for `silhouette` filters. */
  color?: number
}

export interface CharacterSlotState {
  slot: string
  charaGraphId: string
  basePosition: 0 | 1 | 2
  baseName: string
  visible: boolean
  alpha: number
  face: number
  depth: number
  scale: number
  x?: number
  y?: number
  shadow?: boolean
  filter?: CharacterFilterSpec | null
  /** True when the slot was registered via `[imageSet]` rather than `[charaSet]`. */
  isImage?: boolean
  /** True when registered via `[sceneSet]` (loads directly from `Back/`). */
  isScene?: boolean
  /** True when registered via `[equipSet]` (loads Craft Essence art from `CharaGraph/<id>/<id>a.png`). */
  isEquip?: boolean
  /** True when the slot is currently rendered on the camera-independent overlay layer via `[overlayFadein]`. */
  overlay?: boolean
}

export interface CharacterTalkState {
  enabled: boolean
  depthEnabled: boolean
  activeSlots: string[]
}

export interface CharacterTalkVisual {
  highlighted: boolean
  tint: number
  zIndex: number
}

export interface BackgroundState {
  bgId: string | null
  fullWidth: boolean
  transitioning: boolean
  progress: number
}

export interface FadeState {
  color: number
  alpha: number
  active: boolean
  progress: number
  withFrameFade: boolean
}

export interface FlashState {
  active: boolean
  mode: 'once' | 'loop' | null
  color: number
  alpha: number
  phase: 'idle' | 'in' | 'out' | 'settled'
  progress: number
}

export interface WipeState {
  active: boolean
  pattern: string | null
  range: number
  softness: number
  direction?: 'out' | 'in' | null
  transitioning?: boolean
  progress?: number
}

export interface MaskState {
  color: number
  alpha: number
  active: boolean
  progress: number
}

export interface PictureFrameState {
  active: boolean
  imageName: string | null
  forceFullScreenSize: boolean
  top?: boolean
}

export interface MovieState {
  active: boolean
  name: string | null
  url: string | null
  currentTime: number
  duration: number
  ended: boolean
}

export interface StageMovieOptions {
  name: string
  url: string
  muted?: boolean
  instant?: boolean
}

export interface StagePictureFrameOptions {
  imageName: string
  texture: import('pixi.js').Texture
  forceFullScreenSize?: boolean
  isFullScreenAsset?: boolean
  top?: boolean
}

export interface ShakeState {
  active: boolean
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  offsetX: number
  offsetY: number
}

export type CameraFilterType =
  | 'normal'
  | 'gray'
  | 'sepia'
  | 'inversion'
  | 'darkred'
  | 'aberration'

export interface CameraFilterSpec {
  type: CameraFilterType
  /** Optional 6-tuple [rx, ry, gx, gy, bx, by] pixel offsets for `aberration`. */
  offsets?: [number, number, number, number, number, number]
}

export interface CameraState {
  x: number
  y: number
  scale: number
  rollDeg?: number
  transitioning: boolean
  rollTransitioning?: boolean
  progress: number
  filter?: CameraFilterSpec | null
}

export interface MessageShakeState {
  active: boolean
  /** Monotonically increasing trigger sequence so consecutive shakes re-trigger. */
  triggerId: number
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
}

export type DialogueVerticalPosition = 'top' | 'bottom'
export type DialogueWindowMode = 'normal' | 'cinema' | 'cinemaWithBase'

export interface DialogueState {
  visible: boolean
  speaker: string
  rawText: string
  commitId: number
  instantReveal: boolean
  sourceRange: [number, number] | null
  shake?: MessageShakeState | null
  turnPageEnabled?: boolean
  messageSpeedForcedNormal?: boolean
  align?: DialogueVerticalPosition
  windowMode?: DialogueWindowMode
  talkNameBack?: string | null
}

export interface TapSkipState {
  active: boolean
  label: string | null
  dontResetPress: boolean
}

export type BlurType = 'lens' | 'motion' | 'glass'

export interface StageBlurOptions {
  type: BlurType
  durationSec: number
  strength: number
  maxDepth?: number
  instant?: boolean
}

export interface BlurState {
  active: boolean
  type: BlurType | null
  strength: number
  transitioning: boolean
  progress: number
}

export interface DistortionState {
  active: boolean
  centerX: number
  centerY: number
  strength: number
  scale: number
  angleDeg: number
  progress: number
  transitioning: boolean
}

export interface StretchState {
  active: boolean
  scale: number
  transitioning: boolean
  progress: number
}

export interface HistoryEntry {
  step: number
  speaker: string
  rawText: string
  sourceRange: [number, number] | null
  isChoice?: boolean
}

export interface BgmTelemetry {
  name: string
  src: string
  currentGain: number
  targetGain: number
  paused: boolean
  playing: boolean
  currentTime: number
  duration: number
  rms: number
  peak: number
}

export interface AudioTelemetry {
  bgm: BgmTelemetry | null
  seCount: number
  activeSeIds: string[]
  seRms: number
  sePeak: number
  voicePlaying: boolean
  voiceId?: string | null
  voiceRms?: number
  voicePeak?: number
  muted: boolean
  masterVolume: number
  bgmVolume: number
  seVolume: number
  voiceVolume: number
  masterRms: number
  masterPeak: number
  audioContextState: string
  stopAllCount: number
  prefetchedBgmNames: string[]
}

export interface ActiveEffectState {
  name: string
  slot?: string
  family: string
  x: number
  y: number
  flipX: boolean
  flipY: boolean
  scale: number
  looping: boolean
  progress: number
  foreground?: boolean
  background?: boolean
  paused?: boolean
}

export interface CommunicationCharaState {
  active: boolean
  charaGraphId: string | null
  positionIndex: number
  x: number
  effectType: number
  variant: number
  face: number
  alpha: number
  transitioning: boolean
  progress: number
}

export interface GapRecord {
  line: number
  command: string
  raw: string
  reason: string
}

export interface AdvCutsceneState {
  active: boolean
  sceneId: string | null
  soundBank: string | null
  rootObject: string | null
  hiddenActors: string[]
  animators: Record<string, string>
}

export type SpriteMaskMode = 'inside' | 'outside' | 'none'

export interface SpriteMaskState {
  activeMaskId: string | null
  slotModes: Record<string, SpriteMaskMode>
}

export interface FsmObjectState {
  slot: string
  assetPath: string
  objectName: string
  layer: string | null
  x: number
  y: number
  state: string | null
  lastEvent: string | null
  floats: Record<string, number>
  strings: Record<string, string>
}

export interface RuntimeState {
  region: Region
  scriptId: string
  step: number
  defaultQuestCleared?: boolean
  questClearOverrides?: Record<string, boolean>
  pc: number
  totalNodes: number
  paused: boolean
  pauseReason: string | null
  sourceRange: [number, number] | null
  fullScreen: boolean
  skipEnabled: boolean
  tapSkip?: TapSkipState
  autoAndBackLogEnabled?: boolean
  background: BackgroundState
  fade: FadeState
  flash?: FlashState
  wipe: WipeState
  shake: ShakeState
  effects?: ActiveEffectState[]
  communicationChara?: CommunicationCharaState
  characters: Record<string, CharacterSlotState>
  fsmObjects?: Record<string, FsmObjectState>
  flags?: Record<string, string>
  masterGender?: 'male' | 'female'
  charaTalk: CharacterTalkState
  dialogue: DialogueState
  choices?: ChoicePromptState | null
  backlogOnly?: boolean
  warBoard?: WarBoardState
  history: HistoryEntry[]
  audio: AudioTelemetry
  gaps: GapRecord[]
  loading: boolean
  error: string | null
  adv?: AdvCutsceneState | null
}

export interface WarBoardPieceEffect {
  slot: string
  effectName: string
  pieceRef: string
}

export interface WarBoardCameraMove {
  mode: 'piece' | 'pos'
  waitFlag: number
  durationSec: number
  scale: number
  easing: string
  pieceRef?: string
  x?: number
  y?: number
}

export interface WarBoardState {
  talkScreen: boolean
  activePieceEffects: Record<string, WarBoardPieceEffect>
  pieceBindings: Record<string, string>
  lastCameraMove: WarBoardCameraMove | null
  eventScriptId: string | null
}

export interface SubCameraChannelState {
  channel: string
  visible: boolean
  alpha: number
  x: number
  y: number
  scale?: number
  shaking?: boolean
  depth: number
  filterType: string
  maskName: string | null
  edgeWidth: number
  edgeType: number
  slots: string[]
  transitioning: boolean
  progress: number
  camX?: number
  camY?: number
  camScale?: number
  camRollDeg?: number
  blurType?: BlurType | null
  blurStrength?: number
  stretchScale?: number
}

export interface SubCameraState {
  enabled: boolean
  count: number
  subStretchEnabled?: boolean
  channels: Record<string, SubCameraChannelState>
}

export interface StageSubCameraMoveOptions {
  channel: string
  durationSec: number
  x: number
  y: number
  scale: number
  easing?: string
  instant?: boolean
}

export interface StageSubCameraRollOptions {
  channel: string
  angleDeg: number
  pivotX?: number
  pivotY?: number
}

export interface StageSubCameraRollMoveOptions {
  channel: string
  durationSec: number
  angleDeg: number
  instant?: boolean
}

export interface StageSubBlurOptions {
  channel: string
  type: BlurType
  durationSec: number
  strength: number
  maxDepth?: number
  instant?: boolean
}

export interface StageSubStretchoutOptions {
  channel: string
  durationSec: number
  scale: number
  instant?: boolean
}

export interface StageSubCameraFilterOptions {
  channel: string
  filterType: string
  maskName?: string | null
  maskTexture?: import('pixi.js').Texture | null
  edgeWidth?: number
  edgeColor?: [number, number, number, number]
  edgeType?: number
}

export interface StageSubRenderFadeInOptions {
  channel: string
  durationSec: number
  x: number
  y: number
  instant?: boolean
}

export interface StageSubRenderFadeOutOptions {
  channel: string
  durationSec: number
  x?: number
  y?: number
  instant?: boolean
}

export interface StageSubRenderMoveOptions {
  channel: string
  x: number
  y: number
  durationSec: number
  easing?: string
  instant?: boolean
}

export interface StageSubRenderMoveScaleOptions {
  channel: string
  scale: number
  durationSec: number
  easing?: string
  instant?: boolean
}

export interface StageSubRenderShakeOptions {
  channel: string
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  instant?: boolean
}

export interface WaitHandle {
  promise: Promise<void>
  settleNow: () => void
}

export interface StageFadeOptions {
  color: number
  fromAlpha?: number
  toAlpha: number
  durationSec: number
  instant?: boolean
  withFrameFade?: boolean
}

export interface StageWipeOptions {
  pattern: string
  direction: 'out' | 'in'
  durationSec: number
  softness?: number
  instant?: boolean
}

export interface StageMaskOptions {
  color: number
  fromAlpha?: number
  toAlpha: number
  durationSec: number
  instant?: boolean
}

export interface StageShakeOptions {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  instant?: boolean
}

export interface StageCameraMoveOptions {
  x: number
  y: number
  scale?: number
  durationSec: number
  easing?: string
  instant?: boolean
}

export interface StageDistortionOptions {
  durationSec: number
  centerX: number
  centerY: number
  strength: number
  scale: number
  angleDeg: number
  instant?: boolean
}

export interface StageStretchOptions {
  durationSec: number
  scale: number
  instant?: boolean
}

export interface StageCameraRollOptions {
  angleDeg: number
  x?: number
  y?: number
  durationSec: number
  instant?: boolean
}

export interface StageFlashOptions {
  mode: 'once' | 'loop'
  inSec: number
  outSec: number
  peakColor: number
  peakAlpha: number
  endColor: number
  endAlpha: number
  instant?: boolean
}

export interface StageEffectOptions {
  name: string
  slot?: string
  x?: number
  y?: number
  offsetX?: number
  offsetY?: number
  flipX?: boolean
  flipY?: boolean
  scale?: number
  foreground?: boolean
  background?: boolean
  paused?: boolean
  instant?: boolean
}

export interface StageCommunicationCharaOptions {
  charaGraphId: string
  texture: import('pixi.js').Texture
  svtScript?: SvtScriptMeta | null
  positionIndex: number
  x?: number
  y?: number
  effectType: number
  variant: number
  face: number
  durationSec?: number
  skipIntro?: boolean
  instant?: boolean
}

export interface StageBackgroundOptions {
  bgId: string
  texture: import('pixi.js').Texture
  durationSec: number
  fullWidth?: boolean
  instant?: boolean
}

export interface SvtScriptMeta {
  id: number
  form: number
  faceX?: number
  faceY?: number
  faceSize: number
  faceWidth?: number
  faceHeight?: number
  offsetX: number
  offsetY: number
  scale: number
}

export interface StageCharacterFadeInOptions {
  slot: string
  charaGraphId: string
  texture: import('pixi.js').Texture
  x: number
  y: number
  depth: number
  scale: number
  durationSec: number
  instant?: boolean
  face?: number
  svtScript?: SvtScriptMeta | null
  shadow?: boolean
  filter?: CharacterFilterSpec | null
  toAlpha?: number
  preserveMotion?: boolean
  /** True when the slot is an `[imageSet]` full-image overlay (skip CharaFigure face-sheet cropping). */
  isImage?: boolean
  /** True when registered via `[sceneSet]` (loads directly from `Back/`). */
  isScene?: boolean
  /** True when registered via `[equipSet]` (loads Craft Essence art from `CharaGraph/<id>/<id>a.png`). */
  isEquip?: boolean
  /** True when rendering into the camera-independent overlay plane via `[overlayFadein]`. */
  overlay?: boolean
}

export interface StageCharacterFadeOutOptions {
  slot: string
  fromAlpha?: number
  durationSec: number
  instant?: boolean
}

export interface StageCharacterMoveOptions {
  slot: string
  toX: number
  toY: number
  durationSec: number
  easing?: string
  returnEasing?: string
  returnToStart?: boolean
  instant?: boolean
}

export interface StageCharacterMoveScaleOptions {
  slot: string
  toScale: number
  durationSec: number
  easing?: string
  instant?: boolean
}

export interface CharacterCutState {
  active: boolean
  mode: 'in' | 'out' | null
  pattern: string | null
  progress: number
  range: number
}

export interface StageCharacterCutinOptions {
  slot: string
  pattern: string
  durationSec: number
  range: number
  instant?: boolean
}

export interface StageCharacterCutoutOptions {
  slot: string
  durationSec: number
  instant?: boolean
}

export interface CaptureState {
  hasCapture: boolean
  activeSpecialEffect: string | null
  progress: number
}

export interface CharacterEdgeBlurState {
  active: boolean
  paused: boolean
  color1: number
  color2: number
  blurWidth: number
  frequency: number
  syncScale: boolean
  intensity: number
}

export interface StageCharacterEdgeBlurOptions {
  slot: string
  color1: number
  color2: number
  blurWidth: number
  frequency: number
  syncScale?: boolean
  paused?: boolean
  instant?: boolean
}

export type CharacterRollAxis = 'x' | 'y' | 'z'

export interface StageCharacterRollOptions {
  slot: string
  angleDeg: number
  durationSec: number
  pivotX?: number
  pivotY?: number
  instant?: boolean
}

export interface StageCharacterRollAxisOptions {
  slot: string
  axis: CharacterRollAxis
  angleDeg: number
  durationSec: number
  loop?: boolean
  instant?: boolean
}

export interface CharacterRelativeLoopKeyframe {
  dx: number
  dy: number
  durationSec: number
}

export interface StageCharacterRelativeLoopMoveOptions {
  slot: string
  keyframes: CharacterRelativeLoopKeyframe[]
  loopCount: number
  easing?: string
  instant?: boolean
}

export interface CharacterFadeTimeLoopStep {
  durationSec: number
  alpha: number
}

export interface StageCharacterFadeTimeLoopOptions {
  slot: string
  steps: CharacterFadeTimeLoopStep[]
  loopCount: number
  instant?: boolean
}

export interface StageCharacterShakeOptions {
  slot: string
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  instant?: boolean
}

export type CharacterSpecialEffectMode = 'appear' | 'erase' | 'flash'

export interface StageCharacterSpecialEffectOptions {
  slot: string
  effectType: string
  mode: CharacterSpecialEffectMode
  durationSec: number
  instant?: boolean
}

export type CharacterChangeTransition = 'fade' | 'normal' | 'blink'

export interface StageCharacterChangeOptions {
  slot: string
  charaGraphId: string
  texture: import('pixi.js').Texture
  svtScript?: SvtScriptMeta | null
  face: number
  transition: CharacterChangeTransition
  durationSec: number
  instant?: boolean
}

export interface StageCharacterSpriteState {
  slot: string
  charaGraphId: string
  x: number
  y: number
  scale?: number
  depth: number
  zIndex: number
  alpha: number
  visible: boolean
  transitioning: boolean
  progress: number
  face?: number
  shadow?: boolean
  filter?: CharacterFilterSpec | null
  tint?: number
  shakeActive?: boolean
  shakeOffsetX?: number
  shakeOffsetY?: number
  specialEffect?: string | null
  overlay?: boolean
  rollDeg?: number
  rollAxisXDeg?: number
  rollAxisYDeg?: number
  rollLooping?: boolean
  relativeLoopMoving?: boolean
  fadeTimeLooping?: boolean
}
export interface StageController {
  readonly logicalWidth: number
  readonly logicalHeight: number
  setFullScreen(enabled: boolean): void
  setBackground(options: StageBackgroundOptions): WaitHandle
  getBackgroundState(): BackgroundState
  setBackCameraColor?(rgb: number): void
  getBackCameraColor?(): number
  startFade(options: StageFadeOptions): WaitHandle
  waitFade(): Promise<void>
  getFadeState(): FadeState
  startMask?(options: StageMaskOptions): WaitHandle
  getMaskState?(): MaskState
  setPictureFrame?(options: StagePictureFrameOptions | null): void
  getPictureFrameState?(): PictureFrameState
  startFlash?(options: StageFlashOptions): WaitHandle
  stopFlash?(durationSec?: number, instant?: boolean): WaitHandle | void
  getFlashState?(): FlashState
  setCharacterFace?(slot: string, face: number): void
  fadeCharacterFace?(
    slot: string,
    face: number,
    durationSec: number,
    instant?: boolean,
  ): WaitHandle
  setCharacterDepth?(slot: string, depth: number): void
  setCharacterScale?(slot: string, scale: number): void
  setCharacterShadow?(slot: string, shadow: boolean): void
  setCharacterFilter?(slot: string, filter: CharacterFilterSpec | null): void
  fadeInCharacter?(options: StageCharacterFadeInOptions): WaitHandle
  fadeOutCharacter?(options: StageCharacterFadeOutOptions): WaitHandle
  changeCharacter?(options: StageCharacterChangeOptions): WaitHandle
  moveCharacter?(options: StageCharacterMoveOptions): WaitHandle
  moveCharacterScale?(options: StageCharacterMoveScaleOptions): WaitHandle
  rollCharacter?(options: StageCharacterRollOptions): WaitHandle
  rollCharacterAxis?(options: StageCharacterRollAxisOptions): WaitHandle
  stopCharacterRollAxisLoop?(slot: string): void
  startCharacterRelativeLoopMove?(
    options: StageCharacterRelativeLoopMoveOptions,
  ): WaitHandle
  stopCharacterRelativeLoopMove?(slot: string): void
  startCharacterFadeTimeLoop?(
    options: StageCharacterFadeTimeLoopOptions,
  ): WaitHandle
  stopCharacterFadeTimeLoop?(slot: string): void
  shakeCharacter?(options: StageCharacterShakeOptions): WaitHandle
  stopCharacterShake?(slot?: string): void
  startCharacterCutin?(options: StageCharacterCutinOptions): WaitHandle
  startCharacterCutout?(options: StageCharacterCutoutOptions): WaitHandle
  stopCharacterCut?(slot: string): void
  getCharacterCutState?(slot: string): CharacterCutState | null
  captureStage?(): void
  releaseCapture?(): void
  playStageSpecialEffect?(effectType: string, instant?: boolean): WaitHandle
  getCaptureState?(): CaptureState
  startCharacterEdgeBlur?(options: StageCharacterEdgeBlurOptions): void
  resumeCharacterEdgeBlur?(slot: string): void
  stopCharacterEdgeBlur?(slot: string, instant?: boolean): void
  destroyCharacterEdgeBlur?(slot: string): void
  getCharacterEdgeBlurState?(slot: string): CharacterEdgeBlurState | null
  playCharacterSpecialEffect?(
    options: StageCharacterSpecialEffectOptions,
  ): WaitHandle
  stopCharacterSpecialEffect?(slot: string, effectType?: string): void
  getCharacterSprites?(): Record<string, StageCharacterSpriteState>
  getCharacterAlpha?(slot: string): number | undefined
  setWipeFilter?(pattern: string, range: number, softness: number): void
  startWipe?(options: StageWipeOptions): WaitHandle
  clearWipe?(): void
  getWipeState?(): WipeState
  startShake?(options: StageShakeOptions): WaitHandle
  stopShake?(): void
  getShakeState?(): ShakeState
  moveCamera?(options: StageCameraMoveOptions): WaitHandle
  rollCamera?(options: StageCameraRollOptions): WaitHandle
  getCameraState?(): CameraState
  setCameraFilter?(filter: CameraFilterSpec | null): void
  setBlur?(options: StageBlurOptions): WaitHandle
  clearBlur?(durationSec?: number, instant?: boolean): WaitHandle
  getBlurState?(): BlurState
  startDistortion?(options: StageDistortionOptions): WaitHandle
  stopDistortion?(durationSec?: number, instant?: boolean): WaitHandle
  getDistortionState?(): DistortionState
  setStretch?(options: StageStretchOptions): WaitHandle
  getStretchState?(): StretchState
  setSubCameraOn?(count: number): void
  setSubCameraOff?(): void
  setCharaLayer?(slot: string, plane: 'normal' | 'sub', channel?: string): void
  setSubCameraFilter?(options: StageSubCameraFilterOptions): void
  fadeInSubRender?(options: StageSubRenderFadeInOptions): WaitHandle
  fadeOutSubRender?(options: StageSubRenderFadeOutOptions): WaitHandle
  setSubRenderDepth?(channel: string, depth: number): void
  moveSubCamera?(options: StageSubCameraMoveOptions): WaitHandle
  homeSubCamera?(channel: string, durationSec: number, instant?: boolean): WaitHandle
  rollSubCamera?(options: StageSubCameraRollOptions): void
  rollMoveSubCamera?(options: StageSubCameraRollMoveOptions): WaitHandle
  setSubBlur?(options: StageSubBlurOptions): WaitHandle
  clearSubBlur?(channel: string, durationSec?: number, instant?: boolean): WaitHandle
  setSubStretch?(enabled: boolean): void
  setSubStretchout?(options: StageSubStretchoutOptions): WaitHandle
  moveSubRender?(options: StageSubRenderMoveOptions): WaitHandle
  setSubRenderScale?(channel: string, scale: number): void
  moveSubRenderScale?(options: StageSubRenderMoveScaleOptions): WaitHandle
  startSubRenderShake?(options: StageSubRenderShakeOptions): WaitHandle
  stopSubRenderShake?(channel: string): void
  getSubCameraState?(): SubCameraState
  setCharaTalk?(state: CharacterTalkState): void
  getCharaTalkState?(): CharacterTalkState
  computeCharaTalkVisual?(slot: string, baseDepth?: number): CharacterTalkVisual
  playEffect?(options: StageEffectOptions): WaitHandle
  stopEffect?(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void
  destroyEffect?(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void
  pauseEffect?(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void
  resumeEffect?(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
    instant?: boolean,
  ): WaitHandle
  getEffectsState?(): ActiveEffectState[]
  showCommunicationChara?(options: StageCommunicationCharaOptions): WaitHandle
  setCommunicationCharaFace?(face: number): void
  clearCommunicationChara?(): void
  getCommunicationCharaState?(): CommunicationCharaState
  playMovie?(options: StageMovieOptions): WaitHandle
  stopMovie?(): void
  getMovieState?(): MovieState
  setInsertionAnimation?(name: string, x: number, y: number): void
  startInsertionAnimation?(
    options: StageInsertionAnimationStartOptions,
  ): WaitHandle
  endInsertionAnimation?(
    options: StageInsertionAnimationEndOptions,
  ): WaitHandle
  getInsertionAnimationsState?(): InsertionAnimationState[]
  setSpriteMask?(maskId: string): void
  setCharaMask?(slot: string, mode: SpriteMaskMode): void
  clearSpriteMask?(): void
  getSpriteMaskState?(): SpriteMaskState
  setRenderPaused?(paused: boolean): void
  clearSceneAndOverlays(): void
}

export interface StageInsertionAnimationStartOptions {
  name: string
  imageName: string
  texture: import('pixi.js').Texture
  instant?: boolean
}

export interface StageInsertionAnimationEndOptions {
  name: string
  instant?: boolean
}

export interface InsertionAnimationState {
  name: string
  imageName: string
  x: number
  y: number
  phase: 'idle' | 'starting' | 'active' | 'ending'
  progress: number
}

export interface AudioController {
  playBgm(
    name: string,
    fadeSec: number,
    volume: number,
    opts?: { instant?: boolean; region?: Region },
  ): Promise<void>
  stopBgm(fadeOutSec?: number): void
  prefetchBgm(name: string, region?: Region): void
  playSe(
    id: string,
    url: string,
    opts?: { volume?: number; fadeSec?: number; loop?: boolean; instant?: boolean },
  ): Promise<WaitHandle>
  stopSe(id?: string, fadeOutSec?: number): void
  setSeTrackVolume?(
    id: string,
    volume: number,
    durationSec?: number,
    instant?: boolean,
  ): void
  getSeTrackVolume?(id: string): number | undefined
  playVoice(
    id: string,
    url: string,
    opts?: { volume?: number; instant?: boolean; fallbackUrl?: string | null },
  ): Promise<WaitHandle | void>
  stopVoice(fadeOutSec?: number): void
  stopAll(): void
  stopAllFade?(fadeOutSec?: number): void
  getBgmState(): BgmTelemetry | null
  getTelemetry(): AudioTelemetry
  setMuted(muted: boolean): void
  setMasterVolume(volume: number): void
  setBgmVolume(volume: number): void
  setSeVolume(volume: number): void
  setVoiceVolume(volume: number): void
  resumeOnUserGesture(): Promise<void>
  dispose(): void
}

export interface AssetLoaderController {
  getBackgroundUrl(region: Region, bgId: string): string
  getBgmUrl(region: Region, bgmName: string): string
  getCharaFigureUrl?(region: Region, charaGraphId: string): string
  getCharaFigureMergedUrl?(region: Region, charaGraphId: string): string
  loadSvtScript?(
    region: Region,
    charaGraphId: string,
    signal?: AbortSignal,
  ): Promise<SvtScriptMeta | null>
  getSeUrl(region: Region, seId: string): string
  getCueSeUrl?(region: Region, cueSheet: string, cueName: string): string
  getVoiceUrl?(region: Region, voiceId: string): string
  getVoiceFallbackUrl?(region: Region, voiceId: string): string | null
  getMarkImageUrl?(region: Region, imageName: string): string
  getImageUrl?(region: Region, imageName: string): string
  getImageFallbackUrl?(region: Region, imageName: string): string | null
  getEquipGraphUrl?(region: Region, equipId: string): string
  getMovieUrl?(region: Region, movieName: string): string
  loadScript(
    region: Region,
    scriptId: string,
    signal?: AbortSignal,
    scriptUrl?: string,
  ): Promise<string>
  loadTexture(url: string, signal?: AbortSignal): Promise<import('pixi.js').Texture>
  clearCache(): Promise<void>
  getCachedCount(): number
}

export interface CommandContext {
  readonly region: Region
  readonly scriptId: string
  readonly masterGender?: 'male' | 'female'
  readonly instant: boolean
  readonly signal: AbortSignal
  readonly stage: StageController | null
  readonly audio: AudioController
  readonly loader: AssetLoaderController
  getState(): RuntimeState
  setCharacterSlot(slot: string, state: CharacterSlotState): void
  deleteCharacterSlot(slot: string): void
  setCharaTalk(state: CharacterTalkState): void
  setFullScreen(enabled: boolean): void
  setSkipEnabled(enabled: boolean): void
  setMessageSpeedForcedNormal?(enabled: boolean): void
  setTapSkip?(label: string | null, dontResetPress?: boolean): void
  clearTapSkipIfLabel?(label: string): void
  setAutoAndBackLogEnabled?(enabled: boolean): void
  setDialogueVisible(visible: boolean): void
  setDialogueAlign?(align: DialogueVerticalPosition): void
  setDialogueWindowMode?(mode: DialogueWindowMode): void
  setTalkNameBack?(imageName: string | null): void
  setBacklogOnly?(active: boolean): void
  updateWarBoard?(updater: (prev: WarBoardState) => WarBoardState): void
  startMessageShake?(options: {
    cycleSec: number
    xAmp: number
    yAmp: number
    durationSec: number
  }): void
  stopMessageShake?(): void
  hasLaterSeStop?(seId: string, fromLine: number): boolean
  appendDialogueLine(raw: string, line: number): void
  setSpeaker(raw: string, line: number): void
  commitDialogue(line: number): void
  clearPendingDialogue(): void
  clearDialogueText?(): void
  setTurnPageEnabled?(enabled: boolean): void
  requestPause(reason: string): void
  jumpToNextLabel(labelName: string): boolean
  setFlag?(key: string, value: string): void
  getFlag?(key: string): string | undefined
  setFsmObject?(slot: string, state: FsmObjectState): void
  getFsmObject?(slot: string): FsmObjectState | undefined
  deleteFsmObject?(slot: string): void
  isQuestCleared?(questId: string, phase?: number): boolean
  enterIfClear?(questId: string): boolean
  enterElse?(): boolean
  exitIfClear?(): void
  isMaterialReplay?(): boolean
  isRouteSelected?(questId: string, routeId: string): boolean
  isRevivalEvent?(): boolean
  skipNextSelectionBlock?(): boolean
  setSelectionCentered?(centered: boolean): void
  hasSvtEquip?(svtEquipId: string): boolean
  getGrandSvtCount?(): number
  setAdvState?(state: AdvCutsceneState | null): void
  registerWait(
    channel: string,
    handle: WaitHandle | Promise<void>,
    target?: string,
    subTarget?: string,
  ): void
  awaitWait(
    channel: string,
    target?: string,
    subTarget?: string,
    signal?: AbortSignal,
  ): Promise<void>
  settleAllWaits(): void
  waitSeconds(sec: number, signal?: AbortSignal): Promise<void>
  waitTouch(signal?: AbortSignal): Promise<void>
  recordGap(line: number, command: string, raw: string, reason: string): void
}

export interface CommandHandler {
  readonly name: string
  readonly description?: string
  execute(
    ctx: CommandContext,
    args: string[],
    raw: string,
    line: number,
  ): void | Promise<void>
}
