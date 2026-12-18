import { describe, expect, it } from 'vitest'
import {
  DialogueSession,
  pruneExitedTalkSlot,
  resolveSpeakerTalkState,
} from './dialogueSession.ts'
import type { CharacterSlotState, CharacterTalkState } from './types.ts'

function makeSlot(slot: string, baseName: string, visible = true): CharacterSlotState {
  return {
    slot,
    charaGraphId: '1001000',
    basePosition: 1,
    baseName,
    visible,
    scale: 1,
    depth: 0,
    shadow: false,
    face: 0,
    alpha: visible ? 1 : 0,
  }
}

describe('DialogueSession & talk slot resolution', () => {
  it('buffers speaker/lines, commits into DialogueState + history, and resets pending lines', () => {
    const session = new DialogueSession()
    session.setSpeaker('＠玛修=spot[A]', 10)
    session.appendLine('Line 1', 11)
    session.appendLine('Line 2', 12)
    expect(session.hasPending()).toBe(true)

    session.commit(13, false, 1, false)
    expect(session.hasPending()).toBe(false)
    const snap = session.getSnapshot()
    expect(snap.visible).toBe(true)
    expect(snap.speaker).toBe('玛修=spot[A]')
    expect(snap.rawText).toBe('Line 1\nLine 2')
    expect(snap.commitId).toBe(1)
    expect(snap.sourceRange).toEqual([10, 13])

    const hist = session.getHistorySnapshot()
    expect(hist).toHaveLength(1)
    expect(hist[0].step).toBe(1)
  })

  it('resolves unique speaker talk slots and respects explicit multi-slot turns', () => {
    const chars = {
      A: makeSlot('A', '玛修'),
      E: makeSlot('E', '奥尔加玛丽'),
      F: makeSlot('F', '奥尔加玛丽', false),
    }
    const baseTalk: CharacterTalkState = {
      enabled: true,
      depthEnabled: true,
      activeSlots: ['A'],
    }

    expect(resolveSpeakerTalkState('奥尔加玛丽', chars, baseTalk, false)).toEqual({
      enabled: true,
      depthEnabled: true,
      activeSlots: ['E'],
    })

    const multiTalk: CharacterTalkState = {
      enabled: true,
      depthEnabled: true,
      activeSlots: ['A', 'E'],
    }
    expect(resolveSpeakerTalkState('奥尔加玛丽', chars, multiTalk, true)).toBeNull()
    expect(pruneExitedTalkSlot(multiTalk, 'A')).toEqual({
      enabled: true,
      depthEnabled: true,
      activeSlots: ['E'],
    })
  })
})
