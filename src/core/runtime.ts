import { joinDialogueLines } from './dialogueText.ts'
import { extractInlineCommands } from './parser.ts'
import { commandRegistry } from './registry.ts'
import type {
  AdvCutsceneState,
  AssetLoaderController,
  AudioController,
  CharacterSlotState,
  CharacterTalkState,
  CommandContext,
  DialogueState,
  FsmObjectState,
  GapRecord,
  HistoryEntry,
  ParsedCommand,
  ParsedScript,
  RuntimeState,
  StageController,
  TapSkipState,
  WaitHandle,
  WarBoardState,
} from './types.ts'
import { WaitChannelRegistry } from './waitRegistry.ts'

export type RuntimeListener = (state: RuntimeState) => void

function createDefaultCharaTalk(): CharacterTalkState {
  return {
    enabled: true,
    depthEnabled: true,
    activeSlots: [],
  }
}

function createEmptyDialogue(): DialogueState {
  return {
    visible: false,
    speaker: '',
    rawText: '',
    commitId: 0,
    instantReveal: false,
    sourceRange: null,
    shake: null,
    turnPageEnabled: true,
    messageSpeedForcedNormal: false,
  }
}

function createEmptyTapSkip(): TapSkipState {
  return {
    active: false,
    label: null,
    dontResetPress: false,
  }
}

function createEmptyWarBoard(): WarBoardState {
  return {
    talkScreen: false,
    activePieceEffects: {},
    pieceBindings: {},
    lastCameraMove: null,
    eventScriptId: null,
  }
}

/**
 * Step-based FGO Script Runtime.
 *
 * Design principles:
 * - Deterministic seek & rollback (`seekToStep(N)`): replays from node 0 with
 *   `instant: true` up to step N, building full `history` and snapping fades/scenes.
 * - Executes registered commands from `commandRegistry`, recording unimplemented
 *   commands in `state.gaps` for the Debug Inspector.
 * - Supports inline commands inside dialogue lines (e.g. `[bgm ...]`, `[fadein ...]`,
 *   `[wait ...]`, `[scene ...]`, `[charaSet ...]`).
 */
export class ScriptRuntime {
  private readonly audio: AudioController
  private readonly loader: AssetLoaderController
  private stage: StageController | null = null
  private readonly waits = new WaitChannelRegistry()
  private readonly listeners = new Set<RuntimeListener>()

  private script: ParsedScript | null = null
  private abortController = new AbortController()

  private step = 0
  private pc = 0
  private paused = false
  private pauseReason: string | null = null
  private sourceRange: [number, number] | null = null
  private fullScreen = false
  private skipEnabled = true
  private tapSkip: TapSkipState = createEmptyTapSkip()
  private autoAndBackLogEnabled = true
  private characters: Record<string, CharacterSlotState> = {}
  private fsmObjects: Record<string, FsmObjectState> = {}
  private flags: Record<string, string> = {}
  private masterGender: 'male' | 'female' = 'male'
  private defaultQuestCleared = true
  private questClearOverrides: Record<string, boolean> = {}
  private ifClearMatched = false
  private materialReplay = true
  private defaultRouteSelected = false
  private routeSelectOverrides: Record<string, boolean> = {}
  private revivalEvent = false
  private defaultOwnSvtEquip = true
  private svtEquipOverrides: Record<string, boolean> = {}
  private grandSvtCount = 1
  private stepJumpCount = 0
  private charaTalk: CharacterTalkState = createDefaultCharaTalk()
  private dialogue: DialogueState = createEmptyDialogue()
  private backlogOnly = false
  private warBoard: WarBoardState = createEmptyWarBoard()
  private messageShakeTriggerSeq = 0
  private history: HistoryEntry[] = []
  private gaps: GapRecord[] = []
  private loading = false
  private error: string | null = null
  private adv: AdvCutsceneState | null = null

  private pendingSpeaker = ''
  private pendingTextLines: string[] = []
  private pendingStartLine: number | null = null
  private pendingEndLine: number | null = null
  private stepPauseRequested: string | null = null
  private ended = false
  private inFlightStep: Promise<RuntimeState> | null = null

  constructor(
    audio: AudioController,
    loader: AssetLoaderController,
    stage: StageController | null = null,
  ) {
    this.audio = audio
    this.loader = loader
    this.stage = stage
  }

  attachStage(stage: StageController | null): void {
    this.stage = stage
    this.emit()
  }

  subscribe(listener: RuntimeListener): () => void {
    this.listeners.add(listener)
    listener(this.getState())
    return () => {
      this.listeners.delete(listener)
    }
  }

  getScript(): ParsedScript | null {
    return this.script
  }

  registerWait(
    channel: string,
    handle: WaitHandle | Promise<void>,
    target?: string,
    subTarget?: string,
  ): void {
    this.waits.register(channel, handle, target, subTarget)
  }

  getWaitStatus(): {
    activeChannels: Array<{ channel: string; target?: string; subTarget?: string }>
    waitingForTouch: boolean
  } {
    return {
      activeChannels: this.waits.listActiveChannels(),
      waitingForTouch: this.waits.hasPendingTouch(),
    }
  }

  setMasterGender(gender: 'male' | 'female'): void {
    this.masterGender = gender
  }

  getMasterGender(): 'male' | 'female' {
    return this.masterGender
  }

  setDefaultQuestCleared(cleared: boolean): void {
    this.defaultQuestCleared = Boolean(cleared)
    this.emit()
  }

  getDefaultQuestCleared(): boolean {
    return this.defaultQuestCleared
  }

  private normalizeQuestId(questId: string): string {
    return questId.trim().replace(/^0+(?=\d)/, '')
  }

  private routeKey(questId: string, routeId: string): string {
    const q = this.normalizeQuestId(questId)
    const r = this.normalizeQuestId(routeId)
    return q && r ? `${q}:${r}` : ''
  }

  setQuestCleared(questId: string, cleared: boolean | null): void {
    const key = this.normalizeQuestId(questId)
    if (!key) return
    if (cleared === null) {
      delete this.questClearOverrides[key]
    } else {
      this.questClearOverrides[key] = Boolean(cleared)
    }
    this.emit()
  }

  setClearedQuests(questIds: Iterable<string>): void {
    for (const key of Object.keys(this.questClearOverrides)) {
      if (this.questClearOverrides[key] === true) {
        delete this.questClearOverrides[key]
      }
    }
    for (const rawId of questIds) {
      const key = this.normalizeQuestId(rawId)
      if (key) {
        this.questClearOverrides[key] = true
      }
    }
    this.emit()
  }

  getClearedQuests(): string[] {
    return Object.keys(this.questClearOverrides).filter(
      (key) => this.questClearOverrides[key] === true,
    )
  }

  isQuestCleared(questId: string): boolean {
    const key = this.normalizeQuestId(questId)
    if (key in this.questClearOverrides) {
      return this.questClearOverrides[key]
    }
    return this.defaultQuestCleared
  }

  setDefaultRouteSelected(selected: boolean): void {
    this.defaultRouteSelected = Boolean(selected)
    this.emit()
  }

  getDefaultRouteSelected(): boolean {
    return this.defaultRouteSelected
  }

  setRouteSelected(
    questId: string,
    routeId: string,
    selected: boolean | null,
  ): void {
    const key = this.routeKey(questId, routeId)
    if (!key) return
    if (selected === null) {
      delete this.routeSelectOverrides[key]
    } else {
      this.routeSelectOverrides[key] = Boolean(selected)
    }
    this.emit()
  }

  isRouteSelected(questId: string, routeId: string): boolean {
    const key = this.routeKey(questId, routeId)
    if (key && key in this.routeSelectOverrides) {
      return this.routeSelectOverrides[key]
    }
    return this.defaultRouteSelected
  }

  setRevivalEvent(enabled: boolean): void {
    this.revivalEvent = Boolean(enabled)
    this.emit()
  }

  getRevivalEvent(): boolean {
    return this.revivalEvent
  }

  setMaterialReplay(enabled: boolean): void {
    this.materialReplay = Boolean(enabled)
    this.emit()
  }

  getMaterialReplay(): boolean {
    return this.materialReplay
  }

  setDefaultOwnSvtEquip(owned: boolean): void {
    this.defaultOwnSvtEquip = Boolean(owned)
    this.emit()
  }

  setOwnedSvtEquip(svtEquipId: string, owned: boolean): void {
    const key = svtEquipId.trim().replace(/^0+(?=\d)/, '')
    if (!key) return
    this.svtEquipOverrides[key] = Boolean(owned)
    this.emit()
  }

  hasSvtEquip(svtEquipId: string): boolean {
    const key = svtEquipId.trim().replace(/^0+(?=\d)/, '')
    if (key in this.svtEquipOverrides) {
      return this.svtEquipOverrides[key]
    }
    return this.defaultOwnSvtEquip
  }

  setGrandSvtCount(count: number): void {
    this.grandSvtCount = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0))
    this.emit()
  }

  getGrandSvtCount(): number {
    return this.grandSvtCount
  }

  getState(): RuntimeState {
    return {
      region: this.script?.region ?? 'JP',
      scriptId: this.script?.scriptId ?? '',
      step: this.step,
      pc: this.pc,
      totalNodes: this.script?.nodes.length ?? 0,
      paused: this.paused,
      pauseReason: this.pauseReason,
      sourceRange: this.sourceRange ? [...this.sourceRange] : null,
      fullScreen: this.fullScreen,
      skipEnabled: this.skipEnabled,
      tapSkip: { ...this.tapSkip },
      autoAndBackLogEnabled: this.autoAndBackLogEnabled,
      defaultQuestCleared: this.defaultQuestCleared,
      questClearOverrides: { ...this.questClearOverrides },
      background: this.stage?.getBackgroundState() ?? {
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      },
      fade: this.stage?.getFadeState() ?? {
        color: 0x000000,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      },
      flash: this.stage?.getFlashState?.() ?? {
        active: false,
        mode: null,
        color: 0x000000,
        alpha: 0,
        phase: 'idle',
        progress: 1,
      },
      wipe: this.stage?.getWipeState?.() ?? {
        active: false,
        pattern: null,
        range: 0,
        softness: 0,
      },
      shake: this.stage?.getShakeState?.() ?? {
        active: false,
        cycleSec: 0,
        xAmp: 0,
        yAmp: 0,
        durationSec: 0,
        offsetX: 0,
        offsetY: 0,
      },
      effects: this.stage?.getEffectsState?.() ?? [],
      communicationChara: this.stage?.getCommunicationCharaState?.() ?? {
        active: false,
        charaGraphId: null,
        positionIndex: 1,
        x: 0,
        effectType: 5,
        variant: 0,
        face: 0,
        alpha: 0,
        transitioning: false,
        progress: 1,
      },
      characters: Object.fromEntries(
        Object.entries(this.characters).map(([k, v]) => [k, { ...v }]),
      ),
      fsmObjects: Object.fromEntries(
        Object.entries(this.fsmObjects).map(([k, v]) => [
          k,
          { ...v, floats: { ...v.floats }, strings: { ...v.strings } },
        ]),
      ),
      flags: { ...this.flags },
      masterGender: this.masterGender,
      charaTalk: {
        ...this.charaTalk,
        activeSlots: [...this.charaTalk.activeSlots],
      },
      dialogue: {
        ...this.dialogue,
        sourceRange: this.dialogue.sourceRange
          ? [...this.dialogue.sourceRange]
          : null,
        shake: this.dialogue.shake ? { ...this.dialogue.shake } : null,
      },
      backlogOnly: this.backlogOnly,
      warBoard: {
        talkScreen: this.warBoard.talkScreen,
        activePieceEffects: Object.fromEntries(
          Object.entries(this.warBoard.activePieceEffects).map(([k, v]) => [
            k,
            { ...v },
          ]),
        ),
        pieceBindings: { ...this.warBoard.pieceBindings },
        lastCameraMove: this.warBoard.lastCameraMove
          ? { ...this.warBoard.lastCameraMove }
          : null,
        eventScriptId: this.warBoard.eventScriptId,
      },
      history: this.history.map((h) => ({
        ...h,
        sourceRange: h.sourceRange ? [...h.sourceRange] : null,
      })),
      audio: this.audio.getTelemetry(),
      gaps: [...this.gaps],
      loading: this.loading,
      error: this.error,
      adv: this.adv
        ? {
            ...this.adv,
            hiddenActors: [...this.adv.hiddenActors],
            animators: { ...this.adv.animators },
          }
        : null,
    }
  }

  private emit(): void {
    const snapshot = this.getState()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  setLoading(loading: boolean, error: string | null = null): void {
    this.loading = loading
    this.error = error
    this.emit()
  }

  loadParsedScript(script: ParsedScript): void {
    this.abortExecution()
    this.script = script
    this.resetInternalState()
    this.emit()
  }

  private abortExecution(): void {
    this.abortController.abort()
    this.waits.settleAll()
    this.abortController = new AbortController()
  }

  private resetInternalState(): void {
    this.audio.stopAll()
    this.stage?.clearSceneAndOverlays()
    this.step = 0
    this.pc = 0
    this.paused = false
    this.pauseReason = null
    this.sourceRange = null
    this.fullScreen = false
    this.stage?.setFullScreen?.(false)
    this.skipEnabled = true
    this.tapSkip = createEmptyTapSkip()
    this.autoAndBackLogEnabled = true
    this.characters = {}
    this.fsmObjects = {}
    this.flags = {}
    this.ifClearMatched = false
    this.stepJumpCount = 0
    this.charaTalk = createDefaultCharaTalk()
    this.dialogue = createEmptyDialogue()
    this.backlogOnly = false
    this.warBoard = createEmptyWarBoard()
    this.history = []
    this.gaps = []
    this.error = null
    this.adv = null
    this.pendingSpeaker = ''
    this.pendingTextLines = []
    this.pendingStartLine = null
    this.pendingEndLine = null
    this.stepPauseRequested = null
    this.stepJumpCount = 0
    this.ended = false
  }

  /**
   * Triggers an armed `[tapSkip <label>]` jump if active: settles any active
   * waits, jumps execution to the armed target label, and disarms `tapSkip`.
   */
  triggerTapSkip(): boolean {
    if (!this.tapSkip.active || !this.tapSkip.label) {
      return false
    }
    const target = this.tapSkip.label
    const jumped = this.jumpToNextLabelInternal(target)
    this.tapSkip = createEmptyTapSkip()
    this.waits.settleAll()
    this.emit()
    return jumped
  }

  /**
   * Advances one logical step (either to the next `[k]` pause, the next
   * registered step boundary, or script end).
   *
   * When `[k]` is not yet registered (during early incremental command rebuild),
   * each executed registered command or dialogue block acts as a step boundary
   * so Prev/Next and `?step=N` can step through any script cleanly.
   */
  async nextStep(opts?: { instant?: boolean }): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const instant = opts?.instant ?? false

    // Prevent concurrent re-entrancy when a step is already suspended on an
    // async wait (`[wait touch]`, `[wait fade]`, `[wait time]`, etc.).
    if (this.inFlightStep) {
      if (this.waits.hasPendingTouch()) {
        this.waits.notifyTouch()
      } else if (this.tapSkip.active && this.tapSkip.label) {
        this.triggerTapSkip()
      } else {
        this.waits.settleAll()
      }
      return this.inFlightStep
    }

    const run = this.runNextStepInternal(instant)
    this.inFlightStep = run
    try {
      return await run
    } finally {
      if (this.inFlightStep === run) {
        this.inFlightStep = null
      }
    }
  }

  private async runNextStepInternal(instant: boolean): Promise<RuntimeState> {
    if (!this.script) return this.getState()

    if (this.ended || this.pc >= this.script.nodes.length) {
      this.ended = true
      this.paused = true
      this.pauseReason = 'end'
      this.emit()
      return this.getState()
    }

    const signal = this.abortController.signal
    this.paused = false
    this.pauseReason = null
    this.stepPauseRequested = null
    this.stepJumpCount = 0
    if (this.dialogue.shake) {
      this.dialogue = { ...this.dialogue, shake: null }
    }
    const stepStartPc = this.pc
    let stepStartLine: number | null = null
    let stepEndLine: number | null = null
    const hasKCommand = commandRegistry.has('k')

    while (!this.ended && this.pc < this.script.nodes.length) {
      if (signal.aborted) break

      const node = this.script.nodes[this.pc]
      this.pc += 1

      if (node.kind === 'blank' || node.kind === 'comment') {
        continue
      }

      const nodeLine = node.kind === 'command' ? node.command.line : node.line
      if (stepStartLine === null) stepStartLine = nodeLine
      stepEndLine = nodeLine

      if (node.kind === 'speaker') {
        this.pendingSpeaker = node.raw.replace(/^＠/, '')
        if (this.pendingStartLine === null) this.pendingStartLine = node.line
        this.pendingEndLine = node.line
        continue
      }

      if (node.kind === 'text') {
        const { commands, cleanedText } = extractInlineCommands(
          node.raw,
          node.line,
          (name) => commandRegistry.has(name),
        )
        for (const inlineCmd of commands) {
          await this.executeCommand(inlineCmd, instant, signal)
          if (signal.aborted) break
        }
        if (cleanedText.length > 0 || commands.length === 0) {
          this.pendingTextLines.push(cleanedText)
          if (this.pendingStartLine === null) this.pendingStartLine = node.line
          this.pendingEndLine = node.line
        }
        continue
      }

      if (node.kind === 'command') {
        const cmd = node.command
        const executed = await this.executeCommand(cmd, instant, signal)
        if (signal.aborted) break

        if (this.stepPauseRequested !== null) {
          this.paused = true
          this.pauseReason = this.stepPauseRequested
          break
        }

        // Before `[k]` is registered, stop after executing a registered command
        // or at `[k]`/`[end]` so every command can be stepped and inspected.
        if (!hasKCommand && (executed || cmd.name === 'k' || cmd.name === 'end')) {
          if (cmd.name === 'k' && (this.pendingTextLines.length > 0 || this.pendingSpeaker !== '')) {
            this.commitDialogueInternal(cmd.line, instant)
          }
          this.paused = true
          this.pauseReason = executed ? `cmd:${cmd.name}` : cmd.name
          break
        }
      }
    }

    if (this.pc > stepStartPc) {
      this.step += 1
      if (stepStartLine !== null && stepEndLine !== null) {
        this.sourceRange = [stepStartLine, stepEndLine]
      }
    }

    if (this.pc >= this.script.nodes.length && !this.paused) {
      this.ended = true
      this.paused = true
      this.pauseReason = 'end'
    }

    this.emit()
    return this.getState()
  }

  async prevStep(): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const target = Math.max(1, this.step - 1)
    return this.seekToStep(target)
  }

  async seekToStep(targetStep: number): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const clampedTarget = Math.max(1, Math.floor(targetStep))
    this.abortExecution()
    this.resetInternalState()

    while (
      this.step < clampedTarget &&
      !this.ended &&
      this.pc < this.script.nodes.length
    ) {
      const isFinalTargetStep = this.step + 1 === clampedTarget
      await this.nextStep({ instant: !isFinalTargetStep })
      if (this.abortController.signal.aborted) break
    }

    // Ensure seek/rollback snaps typewriter reveal cleanly without re-typing.
    if (this.dialogue.visible) {
      this.dialogue = {
        ...this.dialogue,
        instantReveal: true,
      }
    }

    this.emit()
    return this.getState()
  }

  /**
   * Click-to-seek helper for Debug Inspector Source tab: seeks to the step
   * whose execution reaches or crosses `targetLine`.
   */
  async seekToLine(targetLine: number): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    this.abortExecution()
    this.resetInternalState()

    while (!this.ended && this.pc < this.script.nodes.length) {
      await this.nextStep({ instant: true })
      if (this.abortController.signal.aborted) break
      if (this.sourceRange && this.sourceRange[1] >= targetLine) {
        break
      }
    }

    if (this.dialogue.visible) {
      this.dialogue = { ...this.dialogue, instantReveal: true }
    }
    this.emit()
    return this.getState()
  }

  async executeCommand(
    cmd: ParsedCommand,
    instant: boolean,
    signal: AbortSignal,
  ): Promise<boolean> {
    const handler = commandRegistry.get(cmd.name)
    if (!handler) {
      this.recordGapInternal(
        cmd.line,
        cmd.name,
        cmd.raw,
        'Unimplemented command',
      )
      return false
    }

    const ctx = this.createCommandContext(instant, signal, cmd.inline ?? false)
    await handler.execute(ctx, cmd.args, cmd.raw, cmd.line)
    return true
  }

  private createCommandContext(
    instant: boolean,
    signal: AbortSignal,
    inline = false,
  ): CommandContext {
    const script = this.script
    return {
      region: script?.region ?? 'JP',
      scriptId: script?.scriptId ?? '',
      masterGender: this.masterGender,
      instant,
      signal,
      stage: this.stage,
      audio: this.audio,
      loader: this.loader,
      getState: () => this.getState(),
      setCharacterSlot: (slot, state) => {
        this.characters[slot] = { ...state }
      },
      deleteCharacterSlot: (slot) => {
        delete this.characters[slot]
      },
      setCharaTalk: (state) => {
        this.charaTalk = {
          enabled: state.enabled,
          depthEnabled: state.depthEnabled,
          activeSlots: [...state.activeSlots],
        }
      },
      setFullScreen: (enabled) => {
        this.fullScreen = enabled
        this.stage?.setFullScreen(enabled)
      },
      setSkipEnabled: (enabled) => {
        this.skipEnabled = enabled
      },
      setMessageSpeedForcedNormal: (enabled) => {
        if ((this.dialogue.messageSpeedForcedNormal ?? false) === enabled) return
        this.dialogue = {
          ...this.dialogue,
          messageSpeedForcedNormal: enabled,
        }
        if (!instant) {
          this.emit()
        }
      },
      setTapSkip: (label, dontResetPress = false) => {
        if (!label) {
          this.tapSkip = createEmptyTapSkip()
        } else {
          this.tapSkip = {
            active: true,
            label,
            dontResetPress,
          }
        }
      },
      clearTapSkipIfLabel: (label) => {
        if (this.tapSkip.active && this.tapSkip.label === label) {
          this.tapSkip = createEmptyTapSkip()
        }
      },
      setAutoAndBackLogEnabled: (enabled) => {
        if (this.autoAndBackLogEnabled === enabled) return
        this.autoAndBackLogEnabled = enabled
        if (!instant) {
          this.emit()
        }
      },
      setDialogueAlign: (align) => {
        if ((this.dialogue.align ?? 'bottom') === align) return
        this.dialogue = {
          ...this.dialogue,
          align,
        }
        if (!instant) {
          this.emit()
        }
      },
      setDialogueWindowMode: (windowMode) => {
        if ((this.dialogue.windowMode ?? 'normal') === windowMode) return
        this.dialogue = {
          ...this.dialogue,
          windowMode,
        }
        if (!instant) {
          this.emit()
        }
      },
      setTalkNameBack: (talkNameBack) => {
        if ((this.dialogue.talkNameBack ?? null) === talkNameBack) return
        this.dialogue = {
          ...this.dialogue,
          talkNameBack,
        }
        if (!instant) {
          this.emit()
        }
      },
      isQuestCleared: (questId) => this.isQuestCleared(questId),
      isMaterialReplay: () => this.materialReplay,
      isRouteSelected: (questId, routeId) =>
        this.isRouteSelected(questId, routeId),
      isRevivalEvent: () => this.revivalEvent,
      skipNextSelectionBlock: () => this.skipNextSelectionBlockInternal(),
      hasSvtEquip: (svtEquipId) => this.hasSvtEquip(svtEquipId),
      getGrandSvtCount: () => this.grandSvtCount,
      setAdvState: (state) => {
        this.adv = state
          ? {
              ...state,
              hiddenActors: [...state.hiddenActors],
              animators: { ...state.animators },
            }
          : null
      },
      setDialogueVisible: (visible) => {
        const nextShake = visible ? (this.dialogue.shake ?? null) : null
        if (this.dialogue.visible === visible && this.dialogue.shake === nextShake) {
          return
        }
        this.dialogue = { ...this.dialogue, visible, shake: nextShake }
        if (!instant) {
          this.emit()
        }
      },
      setBacklogOnly: (active) => {
        this.backlogOnly = active
      },
      updateWarBoard: (updater) => {
        this.warBoard = updater(this.warBoard)
        if (!instant) {
          this.emit()
        }
      },
      startMessageShake: (options) => {
        if (instant) {
          if (this.dialogue.shake) {
            this.dialogue = { ...this.dialogue, shake: null }
          }
          return
        }
        this.messageShakeTriggerSeq += 1
        this.dialogue = {
          ...this.dialogue,
          shake: {
            active: true,
            triggerId: this.messageShakeTriggerSeq,
            cycleSec: options.cycleSec,
            xAmp: options.xAmp,
            yAmp: options.yAmp,
            durationSec: options.durationSec,
          },
        }
        if (this.dialogue.visible) {
          this.emit()
        }
      },
      stopMessageShake: () => {
        if (!this.dialogue.shake) return
        this.dialogue = { ...this.dialogue, shake: null }
        if (!instant && this.dialogue.visible) {
          this.emit()
        }
      },
      hasLaterSeStop: (seId, fromLine) => this.hasLaterSeStopInternal(seId, fromLine),
      appendDialogueLine: (raw, line) => {
        this.pendingTextLines.push(raw)
        if (this.pendingStartLine === null) this.pendingStartLine = line
        this.pendingEndLine = line
      },
      setSpeaker: (raw, line) => {
        this.pendingSpeaker = raw.replace(/^＠/, '')
        if (this.pendingStartLine === null) this.pendingStartLine = line
        this.pendingEndLine = line
      },
      commitDialogue: (line) => {
        this.commitDialogueInternal(line, instant, inline)
      },
      clearPendingDialogue: () => {
        this.pendingSpeaker = ''
        this.pendingTextLines = []
        this.pendingStartLine = null
        this.pendingEndLine = null
      },
      clearDialogueText: () => {
        this.pendingSpeaker = ''
        this.pendingTextLines = []
        this.pendingStartLine = null
        this.pendingEndLine = null
        if (
          this.dialogue.speaker !== '' ||
          this.dialogue.rawText !== '' ||
          this.dialogue.shake !== null
        ) {
          this.dialogue = {
            ...this.dialogue,
            speaker: '',
            rawText: '',
            shake: null,
          }
          if (!instant) {
            this.emit()
          }
        }
      },
      setTurnPageEnabled: (enabled) => {
        if ((this.dialogue.turnPageEnabled ?? true) === enabled) return
        this.dialogue = {
          ...this.dialogue,
          turnPageEnabled: enabled,
        }
        if (!instant) {
          this.emit()
        }
      },
      requestPause: (reason) => {
        if (this.backlogOnly && reason === 'k') {
          return
        }
        this.stepPauseRequested = reason
        if (reason === 'end') {
          this.ended = true
        }
      },
      jumpToNextLabel: (labelName) => this.jumpToNextLabelInternal(labelName),
      setFlag: (key, value) => {
        this.flags[key] = value
      },
      getFlag: (key) => this.flags[key],
      setFsmObject: (slot, state) => {
        this.fsmObjects[slot] = {
          ...state,
          floats: { ...state.floats },
          strings: { ...state.strings },
        }
      },
      getFsmObject: (slot) => {
        const current = this.fsmObjects[slot]
        if (!current) return undefined
        return {
          ...current,
          floats: { ...current.floats },
          strings: { ...current.strings },
        }
      },
      deleteFsmObject: (slot) => {
        delete this.fsmObjects[slot]
      },
      enterIfClear: (questId) => this.enterIfClearInternal(questId),
      enterElse: () => this.enterElseInternal(),
      exitIfClear: () => this.exitIfClearInternal(),
      registerWait: (
        channel: string,
        handle: WaitHandle | Promise<void>,
        target?: string,
        subTarget?: string,
      ) => {
        this.waits.register(channel, handle, target, subTarget)
      },
      awaitWait: (
        channel: string,
        target?: string,
        subTarget?: string,
        waitSignal?: AbortSignal,
      ) =>
        this.waits.awaitChannel(
          channel,
          target,
          subTarget,
          waitSignal ?? signal,
          instant,
        ),
      settleAllWaits: () => {
        this.waits.settleAll()
      },
      waitSeconds: (sec, waitSignal) =>
        this.waits.waitSeconds(sec, instant, waitSignal ?? signal),
      waitTouch: async (waitSignal) => {
        const effectiveSignal = waitSignal ?? signal
        if (instant || effectiveSignal.aborted) return
        this.paused = true
        this.pauseReason = 'wait:touch'
        this.emit()
        try {
          await this.waits.waitTouch(instant, effectiveSignal)
        } finally {
          if (this.pauseReason === 'wait:touch') {
            this.paused = false
            this.pauseReason = null
          }
        }
      },
      recordGap: (line, command, raw, reason) => {
        this.recordGapInternal(line, command, raw, reason)
      },
    }
  }

  private commitDialogueInternal(
    line: number,
    instant: boolean,
    preserveSpeaker = false,
  ): void {
    const rawText = joinDialogueLines(this.pendingTextLines)
    const startLine = this.pendingStartLine ?? line
    const endLine = Math.max(this.pendingEndLine ?? line, line)
    const range: [number, number] = [startLine, endLine]

    if (!this.backlogOnly) {
      this.dialogue = {
        visible: true,
        speaker: this.pendingSpeaker,
        rawText,
        commitId: this.dialogue.commitId + 1,
        instantReveal: instant,
        sourceRange: range,
        shake: this.dialogue.shake ? { ...this.dialogue.shake } : null,
        turnPageEnabled: this.dialogue.turnPageEnabled ?? true,
        messageSpeedForcedNormal: this.dialogue.messageSpeedForcedNormal ?? false,
        align: this.dialogue.align ?? 'bottom',
        windowMode: this.dialogue.windowMode ?? 'normal',
        talkNameBack: this.dialogue.talkNameBack ?? null,
      }
    }

    this.history.push({
      step: this.step + 1,
      speaker: this.pendingSpeaker,
      rawText,
      sourceRange: range,
    })

    if (!preserveSpeaker) {
      this.pendingSpeaker = ''
    }
    this.pendingTextLines = []
    this.pendingStartLine = null
    this.pendingEndLine = null
  }

  private jumpToNextLabelInternal(labelName: string): boolean {
    if (!this.script || !labelName) return false
    // Guard against malformed unconditional backward jump cycles within a single step.
    const MAX_JUMPS_PER_STEP = 64
    if (this.stepJumpCount >= MAX_JUMPS_PER_STEP) return false

    const nodes = this.script.nodes
    for (let i = this.pc; i < nodes.length; i++) {
      const node = nodes[i]
      if (
        node.kind === 'command' &&
        node.command.name === 'label' &&
        node.command.args[0] === labelName
      ) {
        this.stepJumpCount += 1
        this.pc = i + 1
        return true
      }
    }
    // Fall back to backward label lookup for shared/loop anchors (e.g. JP/0300120210:L155).
    for (let i = 0; i < this.pc; i++) {
      const node = nodes[i]
      if (
        node.kind === 'command' &&
        node.command.name === 'label' &&
        node.command.args[0] === labelName
      ) {
        this.stepJumpCount += 1
        this.pc = i + 1
        return true
      }
    }
    return false
  }

  private enterIfClearInternal(questId: string): boolean {
    const key = questId.trim().replace(/^0+(?=\d)/, '')
    if (key && this.questClearOverrides[key] === true) {
      this.ifClearMatched = true
      return true
    }
    if (!this.script) return false
    const nodes = this.script.nodes
    for (let i = this.pc; i < nodes.length; i++) {
      const node = nodes[i]
      if (
        node.kind === 'command' &&
        (node.command.name === 'ifClear' ||
          node.command.name === 'else' ||
          node.command.name === 'endIf')
      ) {
        this.pc = i
        return false
      }
    }
    this.pc = nodes.length
    return false
  }

  private enterElseInternal(): boolean {
    if (!this.ifClearMatched) {
      return true
    }
    if (!this.script) return false
    const nodes = this.script.nodes
    for (let i = this.pc; i < nodes.length; i++) {
      const node = nodes[i]
      if (node.kind === 'command' && node.command.name === 'endIf') {
        this.pc = i
        return false
      }
    }
    this.pc = nodes.length
    return false
  }

  private exitIfClearInternal(): void {
    this.ifClearMatched = false
  }

  private recordGapInternal(
    line: number,
    command: string,
    raw: string,
    reason: string,
  ): void {
    const exists = this.gaps.some(
      (g) => g.line === line && g.command === command && g.raw === raw,
    )
    if (!exists) {
      this.gaps.push({ line, command, raw, reason })
    }
  }

  private skipNextSelectionBlockInternal(): boolean {
    if (!this.script) return false
    const nodes = this.script.nodes
    let seenChoiceStart = false
    for (let i = this.pc; i < nodes.length; i++) {
      const node = nodes[i]
      if (node.kind === 'comment') {
        if (node.raw === '？！') {
          this.pc = i + 1
          return true
        }
        if (node.raw.startsWith('？')) {
          seenChoiceStart = true
        }
      } else if (
        seenChoiceStart &&
        node.kind === 'command' &&
        node.command.name === 'selectionUse'
      ) {
        this.pc = i
        return true
      }
    }
    return false
  }

  private hasLaterSeStopInternal(seId: string, fromLine: number): boolean {
    if (!this.script) return false
    for (let i = this.pc; i < this.script.nodes.length; i++) {
      const node = this.script.nodes[i]
      if (node.kind === 'command') {
        const { name, args, line } = node.command
        if (line < fromLine) continue
        if (name === 'soundStopAll' || name === 'end') return false
        if (name === 'wait' && args[0] === 'se' && (args.length === 1 || args[1] === seId)) {
          return false
        }
        if (
          name === 'seStop' ||
          name === 'cueSeStop' ||
          name === 'seContinueStop' ||
          name === 'cueSeContinueStop'
        ) {
          if (args.length === 0 || args[0] === seId || args[1] === seId) {
            return true
          }
        }
      } else if (
        node.kind === 'text' &&
        node.line >= fromLine &&
        (node.raw.includes('[seStop') ||
          node.raw.includes('[cueSeStop') ||
          node.raw.includes('[seContinueStop') ||
          node.raw.includes('[cueSeContinueStop'))
      ) {
        if (
          node.raw.includes(`[seStop ${seId}`) ||
          node.raw.includes('[seStop]') ||
          node.raw.includes(`[cueSeStop ${seId}`) ||
          node.raw.includes(`[seContinueStop ${seId}`) ||
          node.raw.includes(`[cueSeContinueStop ${seId}`)
        ) {
          return true
        }
      }
    }
    return false
  }

  dispose(): void {
    this.abortExecution()
    this.listeners.clear()
  }
}
