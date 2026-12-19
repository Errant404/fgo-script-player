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

export interface HistoryEntry {
  step: number
  speaker: string
  rawText: string
  sourceRange: [number, number] | null
  isChoice?: boolean
}

export type GapLevel = 'unparsed' | 'unimplemented' | 'degraded'

export interface GapRecord {
  line: number
  command: string
  raw: string
  reason: string
  level?: GapLevel
}

export interface AdvCutsceneState {
  active: boolean
  sceneId: string | null
  soundBank: string | null
  rootObject: string | null
  hiddenActors: string[]
  animators: Record<string, string>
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

export interface WaitHandle {
  promise: Promise<void>
  settleNow: () => void
}
