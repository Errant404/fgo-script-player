import { describe, expect, it } from 'vitest'
import {
  advanceTypewriterReveal,
  joinDialogueLines,
  parseDialogueTokens,
  tokensToPlainText,
} from '../core/dialogueText.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  WaitHandle,
} from '../core/types.ts'
import './dialoguePacing.ts'
import './k.ts'
import './label.ts'
import './wt.ts'

function createMockAudio(): AudioController {
  const telemetry: AudioTelemetry = {
    bgm: null,
    seCount: 0,
    activeSeIds: [],
    seRms: 0,
    sePeak: 0,
    voicePlaying: false,
    muted: false,
    masterVolume: 1,
    bgmVolume: 1,
    seVolume: 1,
    voiceVolume: 1,
    masterRms: 0,
    masterPeak: 0,
    audioContextState: 'running',
    stopAllCount: 0,
    prefetchedBgmNames: [],
  }
  const resolvedHandle: WaitHandle = {
    promise: Promise.resolve(),
    settleNow: () => {},
  }
  return {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe: async () => resolvedHandle,
    stopSe: () => {},
    playVoice: async () => resolvedHandle,
    stopVoice: () => {},
    stopAll: () => {},
    getBgmState: () => null,
    getTelemetry: () => telemetry,
    setMuted: () => {},
    setMasterVolume: () => {},
    setBgmVolume: () => {},
    setSeVolume: () => {},
    setVoiceVolume: () => {},
    resumeOnUserGesture: async () => {},
    dispose: () => {},
  }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    loadScript: async () => '',
    loadTexture: async () => {
      throw new Error('Not used in unit test')
    },
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

import {
  parseMessageSpeedForcedNormalArg,
  parseTapSkipArgs,
} from './dialoguePacing.ts'

describe('dialoguePacing commands ([speed], [messageSpeedForcedNormal], [tapSkip])', () => {
  describe('[speed <cps>] / [speed -]', () => {
    it('parses inline [speed 32]...[speed -] and [speed 10000] tokens cleanly', () => {
      const tokens = parseDialogueTokens(
        '[speed 32]では、[r]始めましょう[speed -]！',
      )
      expect(tokensToPlainText(tokens)).toBe('では、\n始めましょう！')
      const chars = tokens.filter((t) => t.kind === 'char')
      expect(chars[0]?.speedCps).toBe(32)
      expect(chars[chars.length - 1]?.speedCps).toBeUndefined()

      const fast = parseDialogueTokens('[speed 10000]高速')
      const fastChars = fast.filter((t) => t.kind === 'char')
      expect(fastChars[0]?.speedCps).toBe(10000)

      const stepped = advanceTypewriterReveal([32, 32, 32, 32], 0, 0, 0.1, 36)
      expect(stepped.count).toBe(3)
    })

    it('attaches standalone [speed 100] lines without spurious line breaks (JP/9400583110:L95)', async () => {
      const script = parseScript(
        [
          '＠清姫',
          '[speed 100]',
          'いうか毎週の休みに手入れで雑草を抜く際に',
          '[k]',
        ].join('\n'),
        'JP',
        '9400583110',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      const state = await runtime.nextStep({ instant: true })
      expect(state.gaps).toEqual([])
      expect(state.dialogue.rawText).toBe(
        joinDialogueLines([
          '[speed 100]',
          'いうか毎週の休みに手入れで雑草を抜く際に',
        ]),
      )
      expect(state.dialogue.rawText.includes('\n')).toBe(false)

      const tokens = parseDialogueTokens(state.dialogue.rawText)
      expect(tokens.every((t) => t.kind === 'char' && t.speedCps === 100)).toBe(
        true,
      )
    })
  })

  describe('[messageSpeedForcedNormal <on|off>]', () => {
    it('parses on/off/true/false and rejects missing/invalid args', () => {
      expect(parseMessageSpeedForcedNormalArg(['on'])).toEqual({
        ok: true,
        enabled: true,
      })
      expect(parseMessageSpeedForcedNormalArg(['OFF'])).toEqual({
        ok: true,
        enabled: false,
      })
      expect(parseMessageSpeedForcedNormalArg(['true'])).toEqual({
        ok: true,
        enabled: true,
      })
      expect(parseMessageSpeedForcedNormalArg(['false'])).toEqual({
        ok: true,
        enabled: false,
      })
      expect(parseMessageSpeedForcedNormalArg([]).ok).toBe(false)
      expect(parseMessageSpeedForcedNormalArg(['fast']).ok).toBe(false)
    })

    it('toggles dialogue.messageSpeedForcedNormal and restores cleanly on rollback', async () => {
      const script = parseScript(
        [
          '＠？？？',
          '通常速度の台詞。',
          '[k]',
          '[messageSpeedForcedNormal on]',
          '＠アナスタシア',
          '[speed 32]強制通常速度の台詞。[speed -]',
          '[k]',
          '[messageSpeedForcedNormal off]',
          '＠マシュ',
          '元に戻った台詞。',
          '[k]',
        ].join('\n'),
        'JP',
        '0300011720',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      const s1 = await runtime.nextStep({ instant: true })
      expect(s1.gaps).toEqual([])
      expect(s1.dialogue.messageSpeedForcedNormal).toBe(false)

      const s2 = await runtime.nextStep({ instant: true })
      expect(s2.gaps).toEqual([])
      expect(s2.dialogue.messageSpeedForcedNormal).toBe(true)

      const s3 = await runtime.nextStep({ instant: true })
      expect(s3.gaps).toEqual([])
      expect(s3.dialogue.messageSpeedForcedNormal).toBe(false)

      const rb2 = await runtime.prevStep()
      expect(rb2.step).toBe(2)
      expect(rb2.dialogue.messageSpeedForcedNormal).toBe(true)

      const rb1 = await runtime.prevStep()
      expect(rb1.step).toBe(1)
      expect(rb1.dialogue.messageSpeedForcedNormal).toBe(false)
    })

    it('records a non-fatal gap on invalid argument', async () => {
      const script = parseScript(
        ['[messageSpeedForcedNormal bogus]', '台詞', '[k]'].join('\n'),
        'JP',
        'test',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      const state = await runtime.nextStep({ instant: true })
      expect(state.gaps).toHaveLength(1)
      expect(state.gaps[0]?.command).toBe('messageSpeedForcedNormal')
    })
  })

  describe('[tapSkip [label] [dontResetPress]]', () => {
    it('parses 0-arg disarm, 1-arg label, and 2-arg dontResetPress', () => {
      expect(parseTapSkipArgs([])).toEqual({
        ok: true,
        label: null,
        dontResetPress: false,
      })
      expect(parseTapSkipArgs(['stop_tapSkip'])).toEqual({
        ok: true,
        label: 'stop_tapSkip',
        dontResetPress: false,
      })
      expect(parseTapSkipArgs(['stop_tapSkip1', 'dontResetPress'])).toEqual({
        ok: true,
        label: 'stop_tapSkip1',
        dontResetPress: true,
      })
      expect(parseTapSkipArgs(['stop_tapSkip1', 'invalidOpt']).ok).toBe(false)
    })

    it('arms tapSkip, disarms at matching [label] or 0-arg [tapSkip], and resets on rollback', async () => {
      const script = parseScript(
        [
          '＠マシュ',
          '開始。',
          '[k]',
          '[tapSkip stop_tapSkip1 dontResetPress]',
          '＠マシュ',
          '武装中。',
          '[k]',
          '[label stop_tapSkip1]',
          '＠マシュ',
          'ラベル到達で解除。',
          '[k]',
          '[tapSkip manual_skip]',
          '[tapSkip]',
          '＠マシュ',
          '明示解除。',
          '[k]',
        ].join('\n'),
        'JP',
        '9413890120',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      const s1 = await runtime.nextStep({ instant: true })
      expect(s1.tapSkip).toEqual({
        active: false,
        label: null,
        dontResetPress: false,
      })

      const s2 = await runtime.nextStep({ instant: true })
      expect(s2.gaps).toEqual([])
      expect(s2.tapSkip).toEqual({
        active: true,
        label: 'stop_tapSkip1',
        dontResetPress: true,
      })

      const s3 = await runtime.nextStep({ instant: true })
      expect(s3.gaps).toEqual([])
      expect(s3.tapSkip).toEqual({
        active: false,
        label: null,
        dontResetPress: false,
      })

      const s4 = await runtime.nextStep({ instant: true })
      expect(s4.gaps).toEqual([])
      expect(s4.tapSkip).toEqual({
        active: false,
        label: null,
        dontResetPress: false,
      })

      const rb2 = await runtime.seekToStep(2)
      expect(rb2.tapSkip).toEqual({
        active: true,
        label: 'stop_tapSkip1',
        dontResetPress: true,
      })
    })

    it('jumps to the armed target label when tapped during an in-flight [wt]', async () => {
      const script = parseScript(
        [
          '[tapSkip stop_tapSkip1 dontResetPress]',
          '[wt 5.0]',
          '＠？？？',
          'スキップされる台詞。',
          '[k]',
          '[label stop_tapSkip1]',
          '＠マシュ',
          'スキップ先の台詞。',
          '[k]',
        ].join('\n'),
        'JP',
        '9413890120',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      // Start step 1 (suspends on [wt 5.0] with tapSkip armed).
      const stepPromise = runtime.nextStep({ instant: false })
      await new Promise((r) => setTimeout(r, 20))
      expect(runtime.getState().tapSkip).toEqual({
        active: true,
        label: 'stop_tapSkip1',
        dontResetPress: true,
      })

      // Tap/advance while waiting triggers tapSkip -> jumps to [label stop_tapSkip1].
      const settled = await runtime.nextStep({ instant: false })
      await stepPromise
      expect(settled.gaps).toEqual([])
      expect(settled.dialogue.rawText).toBe('スキップ先の台詞。')
      expect(settled.tapSkip).toEqual({
        active: false,
        label: null,
        dontResetPress: false,
      })
    })

    it('records a non-fatal gap on invalid second option', async () => {
      const script = parseScript(
        ['[tapSkip lbl1 badOption]', '台詞', '[k]'].join('\n'),
        'JP',
        'test',
      )
      const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
      runtime.loadParsedScript(script)

      const state = await runtime.nextStep({ instant: true })
      expect(state.gaps).toHaveLength(1)
      expect(state.gaps[0]?.command).toBe('tapSkip')
    })
  })
})
