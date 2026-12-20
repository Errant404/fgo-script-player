import {
  DialogueSession,
  pruneExitedTalkSlot,
  resolveSpeakerTalkState,
} from './dialogueSession.ts'
import { extractInlineCommands } from './parser.ts'
import { commandRegistry, resolveCommandGap } from './registry.ts'
import {
  buildScriptIndex,
  findLabelTargetPc,
  hasLaterSeStopFromIndex,
  type ScriptIndex,
} from './scriptIndex.ts'
import type {
  AdvCutsceneState,
  AssetLoaderController,
  AudioController,
  CharacterSlotState,
  CharacterTalkState,
  ChoiceOption,
  ChoicePromptState,
  CommandContext,
  FsmObjectState,
  GapRecord,
  GapLevel,
  ParsedCommand,
  ParsedScript,
  RuntimeState,
  StageController,
  TapSkipState,
  WaitHandle,
  WarBoardState,
} from './types.ts'
import {
  collectStepPreloadPlan,
  runStepPreloadPlan,
} from './stepPreloader.ts'
import { WaitChannelRegistry } from './waitRegistry.ts'
import { WorldConditionStore } from './worldState.ts'

export type RuntimeListener = (state: RuntimeState) => void

function createDefaultCharaTalk(): CharacterTalkState {
  return {
    enabled: true,
    depthEnabled: true,
    activeSlots: [],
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
  private scriptIndex: ScriptIndex | null = null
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
  private readonly world = new WorldConditionStore()
  private stepJumpCount = 0
  private charaTalk: CharacterTalkState = createDefaultCharaTalk()
  private readonly dialogueSession = new DialogueSession()
  private selectionCentered = false
  private activeChoices: ChoicePromptState | null = null
  private activeChoiceEndPc: number | null = null
  private activeChoiceBlockRange: [number, number] | null = null
  private recordedChoices: Record<number, number> = {}
  private backlogOnly = false
  private warBoard: WarBoardState = createEmptyWarBoard()
  private gaps: GapRecord[] = []
  private loading = false
  private seekAudioHeld = false
  private error: string | null = null
  private adv: AdvCutsceneState | null = null

  private stepPauseRequested: string | null = null
  private stepExplicitCharaTalk = false
  private ended = false
  private inFlightStep: Promise<RuntimeState> | null = null
  private executionToken = 0
  private suppressEmit = false
  private lookaheadSteps = 0
  private lookaheadAbortController: AbortController | null = null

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

  /** Sets how many upcoming steps to prefetch in the background after each settled step (`0` disables). */
  setLookaheadSteps(steps: number): void {
    this.lookaheadSteps = Math.max(0, Math.floor(steps))
  }

  /** Concurrently prefetches textures, `svtScript` metadata, and BGM for the next `maxSteps` steps. */
  prefetchUpcomingSteps(maxSteps = this.lookaheadSteps): void {
    const prevLookahead = this.lookaheadAbortController
    if (!this.script || !this.stage || this.ended || maxSteps <= 0) {
      this.cancelLookahead()
      return
    }
    const plan = collectStepPreloadPlan(
      this.script,
      this.pc,
      this.characters,
      this.loader,
      {
        maxSteps,
        fullScreen: this.fullScreen,
        includeBgm: true,
      },
    )
    const controller = new AbortController()
    this.lookaheadAbortController = controller
    // Join overlapping in-flight requests under the new controller BEFORE aborting
    // the previous lookahead so still-needed downloads keep running uninterrupted.
    runStepPreloadPlan(
      plan,
      this.script.region,
      this.loader,
      this.audio,
      controller.signal,
    )
    prevLookahead?.abort()
  }

  private cancelLookahead(): void {
    if (this.lookaheadAbortController) {
      this.lookaheadAbortController.abort()
      this.lookaheadAbortController = null
    }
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
    this.world.masterGender = gender
  }

  getMasterGender(): 'male' | 'female' {
    return this.world.masterGender
  }

  setDefaultQuestCleared(cleared: boolean): void {
    this.world.defaultQuestCleared = Boolean(cleared)
    this.emit()
  }

  getDefaultQuestCleared(): boolean {
    return this.world.defaultQuestCleared
  }

  setQuestCleared(questId: string, cleared: boolean | null): void {
    if (this.world.setQuestCleared(questId, cleared)) {
      this.emit()
    }
  }

  setClearedQuests(questIds: Iterable<string>): void {
    this.world.setClearedQuests(questIds)
    this.emit()
  }

  getClearedQuests(): string[] {
    return this.world.getClearedQuests()
  }

  isQuestCleared(questId: string): boolean {
    return this.world.isQuestCleared(questId)
  }

  setDefaultRouteSelected(selected: boolean): void {
    this.world.defaultRouteSelected = Boolean(selected)
    this.emit()
  }

  getDefaultRouteSelected(): boolean {
    return this.world.defaultRouteSelected
  }

  setRouteSelected(
    questId: string,
    routeId: string,
    selected: boolean | null,
  ): void {
    if (this.world.setRouteSelected(questId, routeId, selected)) {
      this.emit()
    }
  }

  isRouteSelected(questId: string, routeId: string): boolean {
    return this.world.isRouteSelected(questId, routeId)
  }

  setRevivalEvent(enabled: boolean): void {
    this.world.revivalEvent = Boolean(enabled)
    this.emit()
  }

  getRevivalEvent(): boolean {
    return this.world.revivalEvent
  }

  setMaterialReplay(enabled: boolean): void {
    this.world.materialReplay = Boolean(enabled)
    this.emit()
  }

  getMaterialReplay(): boolean {
    return this.world.materialReplay
  }

  setDefaultOwnSvtEquip(owned: boolean): void {
    this.world.defaultOwnSvtEquip = Boolean(owned)
    this.emit()
  }

  setOwnedSvtEquip(svtEquipId: string, owned: boolean): void {
    if (this.world.setOwnedSvtEquip(svtEquipId, owned)) {
      this.emit()
    }
  }

  hasSvtEquip(svtEquipId: string): boolean {
    return this.world.hasSvtEquip(svtEquipId)
  }

  setGrandSvtCount(count: number): void {
    this.world.setGrandSvtCount(count)
    this.emit()
  }

  getGrandSvtCount(): number {
    return this.world.grandSvtCount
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
      defaultQuestCleared: this.world.defaultQuestCleared,
      questClearOverrides: this.world.getQuestClearOverridesSnapshot(),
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
      flags: this.world.getFlagsSnapshot(),
      masterGender: this.world.masterGender,
      charaTalk: {
        ...this.charaTalk,
        activeSlots: [...this.charaTalk.activeSlots],
      },
      dialogue: this.dialogueSession.getSnapshot(),
      choices: this.activeChoices
        ? {
            ...this.activeChoices,
            options: this.activeChoices.options.map((opt) => ({
              ...opt,
              params: [...opt.params],
            })),
          }
        : null,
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
      history: this.dialogueSession.getHistorySnapshot(),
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
    if (this.suppressEmit) return
    const snapshot = this.getState()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  private syncAudioPlaybackHold(): void {
    this.audio.setPlaybackHeld?.(this.loading || this.seekAudioHeld)
  }

  setLoading(loading: boolean, error: string | null = null): void {
    this.loading = loading
    this.error = error
    this.syncAudioPlaybackHold()
    const prevSuppress = this.suppressEmit
    this.suppressEmit = false
    try {
      this.emit()
    } finally {
      this.suppressEmit = prevSuppress
    }
  }

  loadParsedScript(script: ParsedScript): void {
    this.abortExecution()
    this.script = script
    this.scriptIndex = buildScriptIndex(script.nodes)
    this.recordedChoices = {}
    this.world.clearChoiceRouteOverrides()
    this.resetForLivePlayback()
  }

  /**
   * Restarts the loaded script from node 0 and plays step 1 live (typewriter,
   * fades, audio cues). Unlike `seekToStep`, which is a jump/rollback primitive
   * that snaps the landing step, this is normal forward playback from the top.
   */
  async restart(): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    this.abortExecution()
    this.resetForLivePlayback()
    return this.nextStep()
  }

  private resetForLivePlayback(): void {
    this.resetInternalState()
    this.stage?.setRenderPaused?.(false)
    this.seekAudioHeld = false
    this.syncAudioPlaybackHold()
    this.suppressEmit = false
    this.emit()
  }

  private abortExecution(): void {
    this.cancelLookahead()
    this.executionToken += 1
    this.abortController.abort()
    this.waits.settleAll()
    this.abortController = new AbortController()
    this.inFlightStep = null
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
    this.world.resetPerRun()
    this.stepJumpCount = 0
    this.charaTalk = createDefaultCharaTalk()
    this.dialogueSession.reset()
    this.selectionCentered = false
    this.activeChoices = null
    this.activeChoiceEndPc = null
    this.activeChoiceBlockRange = null
    this.backlogOnly = false
    this.warBoard = createEmptyWarBoard()
    this.gaps = []
    this.error = null
    this.adv = null
    this.stepPauseRequested = null
    this.stepExplicitCharaTalk = false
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

  /**
   * Selects a choice option while paused on a choice prompt (`pauseReason === 'choice'`),
   * records the selection for deterministic seek/rollback, updates route flags/history,
   * and advances into the selected branch.
   */
  async selectChoice(optionIndex: number): Promise<RuntimeState> {
    if (!this.script || !this.activeChoices) {
      return this.nextStep()
    }
    const block = this.activeChoices
    const clampedIdx = Math.max(
      0,
      Math.min(block.options.length - 1, Math.floor(optionIndex)),
    )
    const chosen = block.options[clampedIdx]
    if (!chosen) {
      return this.nextStep()
    }

    for (const keyStep of Object.keys(this.recordedChoices)) {
      const stepNum = Number(keyStep)
      if (stepNum > this.step) {
        delete this.recordedChoices[stepNum]
      }
    }
    this.recordedChoices[this.step] = clampedIdx

    this.applyChoiceBranchInternal(block, chosen)
    return this.nextStep()
  }

  private applyChoiceBranchInternal(
    block: ChoicePromptState,
    chosen: ChoiceOption,
  ): void {
    const questIdPrefix =
      this.script && this.script.scriptId.length >= 8
        ? this.script.scriptId.slice(0, 8)
        : (this.script?.scriptId ?? '')

    for (const opt of block.options) {
      if (!opt.routeId || !questIdPrefix) continue
      this.world.recordChoiceRoute(
        questIdPrefix,
        opt.routeId,
        opt.routeId === chosen.routeId,
      )
    }

    this.dialogueSession.pushChoiceHistory(this.step, chosen.rawText, chosen.line)

    const choiceEndPc =
      this.activeChoiceEndPc ??
      block.options[block.options.length - 1]?.endPc ??
      this.pc
    this.activeChoices = null
    this.activeChoiceEndPc = null
    this.activeChoiceBlockRange = [chosen.startPc, choiceEndPc]
    this.pc = chosen.startPc
    this.paused = false
    this.pauseReason = null
  }

  private scanChoiceBlock(firstHeaderPc: number): ChoicePromptState | null {
    const indexed = this.scriptIndex?.choiceBlocksByPc.get(firstHeaderPc)
    if (!indexed) return null

    const visibleOptions = indexed.options.filter(
      (o) => !o.isTimeoutFallback && !(o.hideFlag && this.world.isFlagTruthy(o.hideFlag)),
    )
    const options =
      visibleOptions.length > 0
        ? visibleOptions
        : indexed.options.filter((o) => !o.isTimeoutFallback)
    const finalOptions = options.length > 0 ? options : indexed.options

    this.activeChoiceEndPc = indexed.endPc
    return {
      blockLine: indexed.blockLine,
      endLine: indexed.endLine,
      centered: this.selectionCentered,
      options: finalOptions,
    }
  }

  private async runNextStepInternal(instant: boolean): Promise<RuntimeState> {
    if (!this.script) return this.getState()

    if (this.activeChoices) {
      const block = this.activeChoices
      const savedIdx = this.recordedChoices[this.step] ?? 0
      const clampedIdx = Math.max(
        0,
        Math.min(block.options.length - 1, savedIdx),
      )
      const chosen = block.options[clampedIdx]
      if (chosen) {
        this.applyChoiceBranchInternal(block, chosen)
      } else {
        this.activeChoices = null
      }
    }

    if (this.ended || this.pc >= this.script.nodes.length) {
      this.ended = true
      this.paused = true
      this.pauseReason = 'end'
      this.emit()
      return this.getState()
    }

    const runToken = this.executionToken
    const signal = this.abortController.signal
    const isStale = () => signal.aborted || runToken !== this.executionToken
    this.paused = false
    this.pauseReason = null
    this.stepPauseRequested = null
    this.stepExplicitCharaTalk = false
    this.stepJumpCount = 0
    this.dialogueSession.clearShake()
    const stepStartPc = this.pc
    let stepStartLine: number | null = null
    let stepEndLine: number | null = null
    const hasKCommand = commandRegistry.has('k')

    // When a step displays multiple textures, fire them concurrently under the
    // step's AbortSignal so sequential `await executeCommand(...)` calls join
    // already-in-flight loads with zero duplicate fetches.
    if (this.stage) {
      const stepPlan = collectStepPreloadPlan(
        this.script,
        this.pc,
        this.characters,
        this.loader,
        {
          maxSteps: 1,
          fullScreen: this.fullScreen,
          includeBgm: false,
        },
      )
      if (stepPlan.textureUrls.length >= 2) {
        runStepPreloadPlan(
          stepPlan,
          this.script.region,
          this.loader,
          this.audio,
          signal,
        )
      }
    }

    while (!this.ended && this.pc < this.script.nodes.length) {
      if (isStale()) return this.getState()

      const node = this.script.nodes[this.pc]
      this.pc += 1

      if (node.kind === 'blank' || node.kind === 'comment') {
        continue
      }

      if (node.kind === 'choiceEnd') {
        if (this.activeChoiceBlockRange) {
          this.activeChoiceBlockRange = null
        }
        continue
      }

      if (node.kind === 'choice') {
        if (
          this.activeChoiceBlockRange &&
          this.pc - 1 >= this.activeChoiceBlockRange[0] &&
          this.pc - 1 < this.activeChoiceBlockRange[1]
        ) {
          this.pc = this.activeChoiceBlockRange[1]
          this.activeChoiceBlockRange = null
          continue
        }

        const block = this.scanChoiceBlock(this.pc - 1)
        if (block && block.options.length > 0) {
          if (this.dialogueSession.hasPending()) {
            this.dialogueSession.commit(node.line, instant, this.step + 1, this.backlogOnly)
          }
          if (stepStartLine === null) stepStartLine = block.blockLine
          stepEndLine = block.endLine
          this.sourceRange = [stepStartLine, stepEndLine]
          this.activeChoices = block
          this.paused = true
          this.pauseReason = 'choice'
          break
        }
        continue
      }

      const nodeLine = node.kind === 'command' ? node.command.line : node.line
      if (stepStartLine === null) stepStartLine = nodeLine
      stepEndLine = nodeLine
      this.sourceRange = [stepStartLine, stepEndLine]

      if (node.kind === 'speaker') {
        const speakerRaw = this.dialogueSession.setSpeaker(node.raw, node.line)
        this.syncCharaTalkFromSpeaker(speakerRaw)
        continue
      }

      if (node.kind === 'text') {
        const { commands, cleanedText } = extractInlineCommands(
          node.raw,
          node.line,
          (name) => commandRegistry.has(name),
        )
        for (const inlineCmd of commands) {
          await this.runCommandWithLiveEmit(
            inlineCmd,
            instant,
            signal,
            runToken,
            true,
          )
          if (isStale()) return this.getState()
        }
        if (cleanedText.length > 0 || commands.length === 0) {
          this.dialogueSession.appendLine(cleanedText, node.line)
        }
        continue
      }

      if (node.kind === 'command') {
        const cmd = node.command
        const executed = await this.runCommandWithLiveEmit(
          cmd,
          instant,
          signal,
          runToken,
          cmd.inline ?? false,
        )
        if (isStale()) return this.getState()

        if (this.stepPauseRequested !== null) {
          this.paused = true
          this.pauseReason = this.stepPauseRequested
          break
        }

        // Before `[k]` is registered, stop after executing a registered command
        // or at `[k]`/`[end]` so every command can be stepped and inspected.
        if (!hasKCommand && (executed || cmd.name === 'k' || cmd.name === 'end')) {
          if (cmd.name === 'k' && this.dialogueSession.hasPending()) {
            this.dialogueSession.commit(cmd.line, instant, this.step + 1, this.backlogOnly)
          }
          this.paused = true
          this.pauseReason = executed ? `cmd:${cmd.name}` : cmd.name
          break
        }
      }
    }

    if (isStale()) return this.getState()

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
    if (!this.suppressEmit && !this.ended && this.lookaheadSteps > 0) {
      this.prefetchUpcomingSteps(this.lookaheadSteps)
    }
    return this.getState()
  }

  async prevStep(opts?: {
    instantTarget?: boolean
    silent?: boolean
  }): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const target = Math.max(1, this.step - 1)
    return this.seekToStep(target, opts)
  }

  /**
   * Shared lifecycle wrapper for seek operations: freezes canvas redraws,
   * suppresses intermediate emissions while fast-forwarding, snaps typewriter
   * reveal at the landing step, and cleanly restores render state on completion
   * or cancellation.
   */
  private async runSeekSession(
    opts: { resetStage: boolean; clearLoading: boolean },
    execute: (ctx: {
      isAborted: () => boolean
      setSuppressEmit: (suppress: boolean) => void
      resumeRender: () => void
    }) => Promise<void>,
  ): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    this.abortExecution()
    if (opts.resetStage) {
      this.resetInternalState()
    } else {
      this.error = null
    }
    if (opts.clearLoading) {
      this.loading = false
    }

    const runToken = this.executionToken
    const signal = this.abortController.signal
    const isAborted = () => signal.aborted || runToken !== this.executionToken
    const prevSuppress = this.suppressEmit
    let renderResumed = false
    const resumeRender = () => {
      if (!renderResumed) {
        renderResumed = true
        this.stage?.setRenderPaused?.(false)
        this.seekAudioHeld = false
        this.syncAudioPlaybackHold()
      }
    }

    this.stage?.setRenderPaused?.(true)
    this.seekAudioHeld = true
    this.syncAudioPlaybackHold()
    try {
      await execute({
        isAborted,
        setSuppressEmit: (suppress) => {
          this.suppressEmit = suppress
        },
        resumeRender,
      })

      if (isAborted()) return this.getState()

      // Ensure seek/rollback snaps typewriter reveal cleanly without re-typing.
      if (this.dialogueSession.getSnapshot().visible) {
        this.dialogueSession.setField('instantReveal', true)
      }
      this.suppressEmit = false
      resumeRender()
      this.emit()
      if (!this.ended && this.lookaheadSteps > 0) {
        this.prefetchUpcomingSteps(this.lookaheadSteps)
      }
      return this.getState()
    } finally {
      if (runToken === this.executionToken) {
        resumeRender()
      }
      this.suppressEmit = prevSuppress
    }
  }

  async seekToStep(
    targetStep: number,
    opts?: { instantTarget?: boolean; silent?: boolean },
  ): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const clampedTarget = Math.max(1, Math.floor(targetStep))
    const instantTarget = opts?.instantTarget ?? false
    const silent = opts?.silent ?? false

    return this.runSeekSession(
      { resetStage: true, clearLoading: false },
      async ({ isAborted, setSuppressEmit, resumeRender }) => {
        while (
          this.step < clampedTarget &&
          !this.ended &&
          this.pc < this.script!.nodes.length
        ) {
          if (isAborted()) return
          const isFinalTargetStep = this.step + 1 === clampedTarget
          const useInstant = !isFinalTargetStep || instantTarget
          setSuppressEmit(silent || !isFinalTargetStep)
          if (isFinalTargetStep && !silent && !instantTarget) {
            setSuppressEmit(false)
            resumeRender()
            this.emit()
          }
          await this.nextStep({ instant: useInstant })
          if (isAborted()) return
        }
      },
    )
  }

  /**
   * Click-to-seek helper for Debug Inspector Source tab: seeks to the step
   * whose execution reaches or crosses `targetLine`.
   */
  async seekToLine(targetLine: number): Promise<RuntimeState> {
    if (!this.script) return this.getState()
    const canStepForward =
      !this.loading &&
      !this.ended &&
      this.paused &&
      this.pauseReason !== 'wait:touch' &&
      this.sourceRange !== null &&
      targetLine > this.sourceRange[1]

    return this.runSeekSession(
      { resetStage: !canStepForward, clearLoading: true },
      async ({ isAborted, setSuppressEmit }) => {
        setSuppressEmit(true)
        while (!this.ended && this.pc < this.script!.nodes.length) {
          if (isAborted()) return
          await this.nextStep({ instant: true })
          if (isAborted()) return
          if (this.sourceRange && this.sourceRange[1] >= targetLine) {
            return
          }
        }
      },
    )
  }

  private runCommandWithLiveEmit(
    cmd: ParsedCommand,
    instant: boolean,
    signal: AbortSignal,
    runToken: number,
    inline = false,
  ): Promise<boolean> {
    const isStale = () => signal.aborted || runToken !== this.executionToken
    if (isStale()) return Promise.resolve(false)
    const execPromise = this.executeCommand(
      cmd,
      instant,
      signal,
      runToken,
      inline,
    )
    if (instant || this.suppressEmit) {
      return execPromise
    }
    let done = false
    void execPromise.then(
      () => {
        done = true
      },
      () => {
        done = true
      },
    )
    // Emit only if this command outlives the synchronous microtask batch (yielding on wait/fetch).
    queueMicrotask(() => {
      if (!done && !isStale() && !this.suppressEmit) {
        this.emit()
      }
    })
    return execPromise
  }

  async executeCommand(
    cmd: ParsedCommand,
    instant: boolean,
    signal: AbortSignal,
    runToken = this.executionToken,
    inline = false,
  ): Promise<boolean> {
    if (signal.aborted || runToken !== this.executionToken) return false
    const handler = commandRegistry.get(cmd.name)
    if (!handler) {
      this.recordGapInternal(
        cmd.line,
        cmd.name,
        cmd.raw,
        'Unimplemented command',
        'unimplemented',
      )
      return false
    }

    const gapCountBefore = this.gaps.length
    const ctx = this.createCommandContext(instant, signal, runToken, inline)
    try {
      await handler.execute(ctx, cmd.args, cmd.raw, cmd.line)
    } catch (err) {
      if (signal.aborted || runToken !== this.executionToken) {
        return false
      }
      throw err
    }
    if (signal.aborted || runToken !== this.executionToken) return false
    if (this.gaps.length === gapCountBefore) {
      const declaredGap = resolveCommandGap(handler, cmd.args)
      if (declaredGap) {
        this.recordGapInternal(
          cmd.line,
          cmd.name,
          cmd.raw,
          declaredGap.reason,
          declaredGap.level,
        )
      }
    }
    return true
  }

  private createGuardedStage(isStale: () => boolean): StageController | null {
    const stage = this.stage
    if (!stage) return null
    const noopWait: WaitHandle = { promise: Promise.resolve(), settleNow: () => {} }
    return new Proxy(stage, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver)
        if (typeof value !== 'function') return value
        const name = String(prop)
        if (name.startsWith('get') || name.startsWith('compute')) {
          return value.bind(target)
        }
        return (...args: unknown[]) => {
          if (isStale()) return noopWait
          return Reflect.apply(value, target, args)
        }
      },
    })
  }

  private createCommandContext(
    instant: boolean,
    signal: AbortSignal,
    runToken: number,
    inline = false,
  ): CommandContext {
    const script = this.script
    const isStale = () => signal.aborted || runToken !== this.executionToken
    const emitIfLive = () => {
      if (!instant) this.emit()
    }
    const whenLive =
      <Args extends unknown[]>(fn: (...args: Args) => void) =>
      (...args: Args): void => {
        if (!isStale()) fn(...args)
      }
    const guardedBool =
      <Args extends unknown[]>(fn: (...args: Args) => boolean) =>
      (...args: Args): boolean =>
        isStale() ? false : fn(...args)
    const guardedStage = this.createGuardedStage(isStale)
    return {
      region: script?.region ?? 'JP',
      scriptId: script?.scriptId ?? '',
      masterGender: this.world.masterGender,
      instant,
      signal,
      stage: guardedStage,
      audio: this.audio,
      loader: this.loader,
      getState: () => this.getState(),
      setCharacterSlot: whenLive((slot, state) => {
        const wasVisible = this.characters[slot]?.visible ?? false
        this.characters[slot] = { ...state }
        if (wasVisible && !state.visible) {
          this.pruneExitedCharaTalkSlot(slot)
        }
      }),
      deleteCharacterSlot: whenLive((slot) => {
        const wasVisible = this.characters[slot]?.visible ?? false
        delete this.characters[slot]
        if (wasVisible) {
          this.pruneExitedCharaTalkSlot(slot)
        }
      }),
      setCharaTalk: whenLive((state) => {
        this.stepExplicitCharaTalk = true
        this.charaTalk = {
          enabled: state.enabled,
          depthEnabled: state.depthEnabled,
          activeSlots: [...state.activeSlots],
        }
      }),
      setFullScreen: whenLive((enabled) => {
        const changed = this.fullScreen !== enabled
        this.fullScreen = enabled
        this.stage?.setFullScreen(enabled)
        if (changed && !instant && !this.suppressEmit) {
          this.emit()
        }
      }),
      setSkipEnabled: whenLive((enabled) => {
        this.skipEnabled = enabled
      }),
      setMessageSpeedForcedNormal: whenLive((enabled) => {
        if (this.dialogueSession.setField('messageSpeedForcedNormal', enabled, false)) {
          emitIfLive()
        }
      }),
      setTapSkip: whenLive((label, dontResetPress = false) => {
        this.tapSkip = label
          ? { active: true, label, dontResetPress }
          : createEmptyTapSkip()
      }),
      clearTapSkipIfLabel: whenLive((label) => {
        if (this.tapSkip.active && this.tapSkip.label === label) {
          this.tapSkip = createEmptyTapSkip()
        }
      }),
      setAutoAndBackLogEnabled: whenLive((enabled) => {
        if (this.autoAndBackLogEnabled === enabled) return
        this.autoAndBackLogEnabled = enabled
        emitIfLive()
      }),
      setDialogueAlign: whenLive((align) => {
        if (this.dialogueSession.setField('align', align, 'bottom')) {
          emitIfLive()
        }
      }),
      setDialogueWindowMode: whenLive((windowMode) => {
        if (this.dialogueSession.setField('windowMode', windowMode, 'normal')) {
          emitIfLive()
        }
      }),
      setTalkNameBack: whenLive((talkNameBack) => {
        if (this.dialogueSession.setField('talkNameBack', talkNameBack, null)) {
          emitIfLive()
        }
      }),
      isQuestCleared: (questId) => this.isQuestCleared(questId),
      isMaterialReplay: () => this.world.materialReplay,
      isRouteSelected: (questId, routeId) =>
        this.isRouteSelected(questId, routeId),
      isRevivalEvent: () => this.world.revivalEvent,
      skipNextSelectionBlock: guardedBool(() => this.skipNextSelectionBlockInternal()),
      setSelectionCentered: whenLive((centered) => {
        this.selectionCentered = centered
      }),
      hasSvtEquip: (svtEquipId) => this.hasSvtEquip(svtEquipId),
      getGrandSvtCount: () => this.world.grandSvtCount,
      setAdvState: whenLive((state) => {
        this.adv = state
          ? {
              ...state,
              hiddenActors: [...state.hiddenActors],
              animators: { ...state.animators },
            }
          : null
      }),
      setDialogueVisible: whenLive((visible) => {
        if (this.dialogueSession.setVisible(visible)) {
          emitIfLive()
        }
      }),
      setBacklogOnly: whenLive((active) => {
        this.backlogOnly = active
      }),
      updateWarBoard: whenLive((updater) => {
        this.warBoard = updater(this.warBoard)
        emitIfLive()
      }),
      startMessageShake: whenLive((options) => {
        if (this.dialogueSession.startShake(options, instant)) {
          this.emit()
        }
      }),
      stopMessageShake: whenLive(() => {
        if (this.dialogueSession.stopShake() && !instant) {
          this.emit()
        }
      }),
      hasLaterSeStop: (seId, fromLine) => this.hasLaterSeStopInternal(seId, fromLine),
      appendDialogueLine: whenLive((raw, line) => {
        this.dialogueSession.appendLine(raw, line)
      }),
      setSpeaker: whenLive((raw, line) => {
        this.dialogueSession.setSpeaker(raw, line)
      }),
      commitDialogue: whenLive((line) => {
        this.dialogueSession.commit(
          line,
          instant,
          this.step + 1,
          this.backlogOnly,
          inline,
        )
      }),
      clearPendingDialogue: whenLive(() => {
        this.dialogueSession.clearPending()
      }),
      clearDialogueText: whenLive(() => {
        if (this.dialogueSession.clearText()) {
          emitIfLive()
        }
      }),
      setTurnPageEnabled: whenLive((enabled) => {
        if (this.dialogueSession.setField('turnPageEnabled', enabled, true)) {
          emitIfLive()
        }
      }),
      requestPause: whenLive((reason) => {
        if (this.backlogOnly && reason === 'k') {
          return
        }
        this.stepPauseRequested = reason
        if (reason === 'end') {
          this.ended = true
        }
      }),
      jumpToNextLabel: guardedBool((labelName) =>
        this.jumpToNextLabelInternal(labelName),
      ),
      setFlag: whenLive((key, value) => {
        this.world.setFlag(key, value)
      }),
      getFlag: (key) => this.world.getFlag(key),
      setFsmObject: whenLive((slot, state) => {
        this.fsmObjects[slot] = {
          ...state,
          floats: { ...state.floats },
          strings: { ...state.strings },
        }
      }),
      getFsmObject: (slot) => {
        const current = this.fsmObjects[slot]
        if (!current) return undefined
        return {
          ...current,
          floats: { ...current.floats },
          strings: { ...current.strings },
        }
      },
      deleteFsmObject: whenLive((slot) => {
        delete this.fsmObjects[slot]
      }),
      enterIfClear: guardedBool((questId) => this.enterIfClearInternal(questId)),
      enterElse: guardedBool(() => this.enterElseInternal()),
      exitIfClear: whenLive(() => {
        this.exitIfClearInternal()
      }),
      registerWait: whenLive(
        (
          channel: string,
          handle: WaitHandle | Promise<void>,
          target?: string,
          subTarget?: string,
        ) => {
          this.waits.register(channel, handle, target, subTarget)
        },
      ),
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
      settleAllWaits: whenLive(() => {
        this.waits.settleAll()
      }),
      waitSeconds: (sec, waitSignal) =>
        this.waits.waitSeconds(sec, instant, waitSignal ?? signal),
      waitTouch: async (waitSignal) => {
        const effectiveSignal = waitSignal ?? signal
        if (instant || effectiveSignal.aborted || runToken !== this.executionToken) {
          return
        }
        this.paused = true
        this.pauseReason = 'wait:touch'
        this.emit()
        try {
          await this.waits.waitTouch(instant, effectiveSignal)
        } finally {
          if (!isStale() && this.pauseReason === 'wait:touch') {
            this.paused = false
            this.pauseReason = null
          }
        }
      },
      recordGap: whenLive((line, command, raw, reason, level) => {
        this.recordGapInternal(line, command, raw, reason, level)
      }),
    }
  }

  private jumpToNextLabelInternal(labelName: string): boolean {
    if (!this.script || !this.scriptIndex || !labelName) return false
    // Guard against malformed unconditional backward jump cycles within a single step.
    const MAX_JUMPS_PER_STEP = 64
    if (this.stepJumpCount >= MAX_JUMPS_PER_STEP) return false

    const targetPc = findLabelTargetPc(this.scriptIndex, labelName, this.pc)
    if (targetPc === null) return false
    this.stepJumpCount += 1
    this.pc = targetPc
    return true
  }

  private enterIfClearInternal(questId: string): boolean {
    if (this.world.hasExplicitQuestCleared(questId)) {
      this.world.ifClearMatched = true
      return true
    }
    if (!this.script) return false
    this.pc =
      this.scriptIndex?.ifClearSkipByPc.get(this.pc) ?? this.script.nodes.length
    return false
  }

  private enterElseInternal(): boolean {
    if (!this.world.ifClearMatched) {
      return true
    }
    if (!this.script) return false
    this.pc =
      this.scriptIndex?.elseSkipByPc.get(this.pc) ?? this.script.nodes.length
    return false
  }

  private exitIfClearInternal(): void {
    this.world.ifClearMatched = false
  }

  private recordGapInternal(
    line: number,
    command: string,
    raw: string,
    reason: string,
    level?: GapLevel,
  ): void {
    const exists = this.gaps.some(
      (g) => g.line === line && g.command === command && g.raw === raw,
    )
    if (!exists) {
      this.gaps.push({
        line,
        command,
        raw,
        reason,
        ...(level ? { level } : {}),
      })
    }
  }

  private skipNextSelectionBlockInternal(): boolean {
    const targetPc = this.scriptIndex?.selectionSkipByPc.get(this.pc)
    if (targetPc === undefined) return false
    this.pc = targetPc
    return true
  }

  private hasLaterSeStopInternal(seId: string, fromLine: number): boolean {
    if (!this.scriptIndex) return false
    return hasLaterSeStopFromIndex(this.scriptIndex, this.pc, seId, fromLine)
  }

  private pruneExitedCharaTalkSlot(slot: string): void {
    const nextTalk = pruneExitedTalkSlot(this.charaTalk, slot)
    if (!nextTalk) return
    this.charaTalk = nextTalk
    this.stage?.setCharaTalk?.(this.charaTalk)
  }

  private syncCharaTalkFromSpeaker(speakerRaw: string): void {
    const nextTalk = resolveSpeakerTalkState(
      speakerRaw,
      this.characters,
      this.charaTalk,
      this.stepExplicitCharaTalk,
    )
    if (!nextTalk) return
    this.charaTalk = nextTalk
    this.stage?.setCharaTalk?.(this.charaTalk)
  }

  dispose(): void {
    this.abortExecution()
    this.stage?.setRenderPaused?.(false)
    this.listeners.clear()
  }
}
