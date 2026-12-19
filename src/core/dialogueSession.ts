import { joinDialogueLines } from './dialogueText.ts'
import type {
  CharacterSlotState,
  CharacterTalkState,
  DialogueState,
  HistoryEntry,
} from './types.ts'

export interface MessageShakeStartOptions {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
}

export function createEmptyDialogue(): DialogueState {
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

/**
 * Resolves automatic `[charaTalk]` highlight changes from a `＠<speaker>` line,
 * handling explicit `<slot>：` prefixes (`＠A：？？？`) and unique visible
 * `baseName` matches without overriding explicit multi-speaker `[charaTalk]`
 * lists within the same step. Returns `null` when no change is needed.
 */
export function resolveSpeakerTalkState(
  speakerRaw: string,
  characters: Record<string, CharacterSlotState>,
  currentTalk: CharacterTalkState,
  explicitInStep: boolean,
): CharacterTalkState | null {
  if (!currentTalk.enabled) return null
  const cleaned = speakerRaw.replace(/=spot\[[^[\]]+\]$/i, '').trim()
  if (!cleaned) return null

  let targetSlot: string | null = null
  const prefixMatch = /^([A-Za-z0-9?Ā]+)：(.*)$/.exec(cleaned)
  if (prefixMatch) {
    const candidate = prefixMatch[1]
    if (characters[candidate]?.visible) {
      targetSlot = candidate
    }
  } else {
    const visibleMatches = Object.values(characters).filter(
      (c) => c.visible && c.baseName === cleaned,
    )
    if (visibleMatches.length === 1) {
      targetSlot = visibleMatches[0].slot
    }
  }

  if (!targetSlot) return null
  if (
    explicitInStep &&
    currentTalk.activeSlots.length > 1 &&
    currentTalk.activeSlots.includes(targetSlot)
  ) {
    return null
  }
  if (
    currentTalk.activeSlots.length === 1 &&
    currentTalk.activeSlots[0] === targetSlot
  ) {
    return null
  }

  return {
    enabled: true,
    depthEnabled: currentTalk.depthEnabled,
    activeSlots: [targetSlot],
  }
}

/**
 * Removes an exited/faded-out slot from `activeSlots` when `[charaTalk]`
 * dimming is active so a hidden slot never keeps dimming visible ones.
 * Returns `null` when `currentTalk` is unchanged.
 */
export function pruneExitedTalkSlot(
  currentTalk: CharacterTalkState,
  slot: string,
): CharacterTalkState | null {
  if (!currentTalk.enabled || !currentTalk.activeSlots.includes(slot)) {
    return null
  }
  return {
    ...currentTalk,
    activeSlots: currentTalk.activeSlots.filter((s) => s !== slot),
  }
}

/**
 * Owns pending dialogue lines/speaker buffering, committed `DialogueState`,
 * message shake sequencing, and backlog `HistoryEntry` accumulation for a
 * running `ScriptRuntime`.
 */
export class DialogueSession {
  private dialogue: DialogueState = createEmptyDialogue()
  private history: HistoryEntry[] = []
  private pendingSpeaker = ''
  private pendingTextLines: string[] = []
  private pendingStartLine: number | null = null
  private pendingEndLine: number | null = null
  private shakeTriggerSeq = 0

  reset(): void {
    this.dialogue = createEmptyDialogue()
    this.history = []
    this.clearPending()
  }

  hasPending(): boolean {
    return this.pendingTextLines.length > 0 || this.pendingSpeaker !== ''
  }

  setSpeaker(raw: string, line: number): string {
    const normalized = raw.replace(/^＠/, '')
    this.pendingSpeaker = normalized
    this.touchPendingLines(line)
    return normalized
  }

  appendLine(raw: string, line: number): void {
    this.pendingTextLines.push(raw)
    this.touchPendingLines(line)
  }

  clearPending(): void {
    this.pendingSpeaker = ''
    this.pendingTextLines = []
    this.pendingStartLine = null
    this.pendingEndLine = null
  }

  clearText(): boolean {
    this.clearPending()
    if (
      this.dialogue.speaker === '' &&
      this.dialogue.rawText === '' &&
      this.dialogue.shake === null
    ) {
      return false
    }
    this.dialogue = {
      ...this.dialogue,
      speaker: '',
      rawText: '',
      shake: null,
    }
    return true
  }

  setField<K extends keyof DialogueState>(
    key: K,
    value: DialogueState[K],
    defaultValue?: DialogueState[K],
  ): boolean {
    const current = this.dialogue[key] ?? defaultValue
    if (current === value) return false
    this.dialogue = { ...this.dialogue, [key]: value }
    return true
  }

  setVisible(visible: boolean): boolean {
    const nextShake = visible ? (this.dialogue.shake ?? null) : null
    if (this.dialogue.visible === visible && this.dialogue.shake === nextShake) {
      return false
    }
    this.dialogue = { ...this.dialogue, visible, shake: nextShake }
    return true
  }

  clearShake(): void {
    if (this.dialogue.shake) {
      this.dialogue = { ...this.dialogue, shake: null }
    }
  }

  startShake(options: MessageShakeStartOptions, instant: boolean): boolean {
    if (instant) {
      this.clearShake()
      return false
    }
    this.shakeTriggerSeq += 1
    this.dialogue = {
      ...this.dialogue,
      shake: {
        active: true,
        triggerId: this.shakeTriggerSeq,
        cycleSec: options.cycleSec,
        xAmp: options.xAmp,
        yAmp: options.yAmp,
        durationSec: options.durationSec,
      },
    }
    return this.dialogue.visible
  }

  stopShake(): boolean {
    if (!this.dialogue.shake) return false
    this.dialogue = { ...this.dialogue, shake: null }
    return this.dialogue.visible
  }

  commit(
    line: number,
    instant: boolean,
    stepNumber: number,
    backlogOnly: boolean,
    preserveSpeaker = false,
  ): void {
    const rawText = joinDialogueLines(this.pendingTextLines)
    const startLine = this.pendingStartLine ?? line
    const endLine = Math.max(this.pendingEndLine ?? line, line)
    const range: [number, number] = [startLine, endLine]

    if (!backlogOnly) {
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
      step: stepNumber,
      speaker: this.pendingSpeaker,
      rawText,
      sourceRange: range,
    })

    const savedSpeaker = this.pendingSpeaker
    this.clearPending()
    if (preserveSpeaker) {
      this.pendingSpeaker = savedSpeaker
    }
  }

  pushChoiceHistory(step: number, rawText: string, line: number): void {
    this.history.push({
      step,
      speaker: '',
      rawText,
      sourceRange: [line, line],
      isChoice: true,
    })
  }

  getSnapshot(): DialogueState {
    return {
      ...this.dialogue,
      sourceRange: this.dialogue.sourceRange
        ? [...this.dialogue.sourceRange]
        : null,
      shake: this.dialogue.shake ? { ...this.dialogue.shake } : null,
    }
  }

  getHistorySnapshot(): HistoryEntry[] {
    return this.history.map((h) => ({
      ...h,
      sourceRange: h.sourceRange ? [...h.sourceRange] : null,
    }))
  }

  private touchPendingLines(line: number): void {
    if (this.pendingStartLine === null) {
      this.pendingStartLine = line
    }
    this.pendingEndLine = line
  }
}
