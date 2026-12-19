import type {
  AdvCutsceneState,
  ChoicePromptState,
  DialogueState,
  DialogueVerticalPosition,
  DialogueWindowMode,
  GapLevel,
  GapRecord,
  HistoryEntry,
  Region,
  SvtScriptMeta,
  TapSkipState,
  WaitHandle,
  WarBoardState,
} from './script.ts'
import type {
  ActiveEffectState,
  BackgroundState,
  CharacterSlotState,
  CharacterTalkState,
  CommunicationCharaState,
  FadeState,
  FlashState,
  FsmObjectState,
  ShakeState,
  StageController,
  WipeState,
} from './stage.ts'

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
  setPlaybackHeld?(held: boolean): void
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
  resolveFullScreenImageName?(region: Region, imageName: string): string | null
  getEquipGraphUrl?(region: Region, equipId: string): string
  getMovieUrl?(region: Region, movieName: string): string
  hasMovie?(region: Region, movieName: string): boolean | null
  ensureAssetStorage?(region: Region, signal?: AbortSignal): Promise<void>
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
  recordGap(
    line: number,
    command: string,
    raw: string,
    reason: string,
    level?: GapLevel,
  ): void
}

export interface CommandGapDeclaration {
  level: GapLevel
  reason: string
}

export interface PreloadSlotInfo {
  charaGraphId: string
  isImage?: boolean
  isEquip?: boolean
  isScene?: boolean
}

export interface CommandPreloadCollector {
  readonly region: Region
  readonly loader: AssetLoaderController
  fullScreen: boolean
  readonly slots: Map<string, PreloadSlotInfo>
  addTexture(url: string): void
  addSlot(slotName: string | undefined): void
  addCharaFigure(charaGraphId: string): void
  addBgm(bgmName: string): void
}

export interface CommandHandler {
  readonly name: string
  readonly description?: string
  /**
   * Static gap declaration when this command is inherently unimplemented or
   * degraded relative to the native Unity client.
   */
  readonly gapLevel?: GapLevel
  /** Default gap explanation paired with `gapLevel`. */
  readonly gapReason?: string
  /**
   * Optional per-invocation gap classifier for commands whose fidelity
   * depends on static arguments (e.g. `[cameraFilter aberration]`).
   */
  inspectGap?(args: string[]): CommandGapDeclaration | null
  /**
   * Optional declarative preload hook for projecting slot definitions or
   * declaring textures, `svtScript` metadata, or BGM required by this command.
   */
  collectPreload?(args: string[], collector: CommandPreloadCollector): void
  execute(
    ctx: CommandContext,
    args: string[],
    raw: string,
    line: number,
  ): void | Promise<void>
}
