import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { parseDialogueTokens } from '../core/dialogueText.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import {
  parseAutoAndBackLogArgs,
  parseMessageAlignArgs,
  parseMessageChangeArgs,
  parseTalkNameBackArgs,
} from './dialogueTextExtras.ts'

describe('[i], [messageAlign], [messageChange], [talkNameBack], [autoAndBackLog]', () => {
  it('parses all corpus parameter forms and rejects invalid values', () => {
    expect(parseMessageAlignArgs([])).toBe('bottom')
    expect(parseMessageAlignArgs(['top'])).toBe('top')
    expect(parseMessageAlignArgs(['bottom'])).toBe('bottom')
    expect(parseMessageAlignArgs(['middle'])).toBeNull()

    expect(parseMessageChangeArgs([])).toBe('normal')
    expect(parseMessageChangeArgs(['cinema'])).toBe('cinema')
    expect(parseMessageChangeArgs(['cinemaWithBase'])).toBe('cinemaWithBase')
    expect(parseMessageChangeArgs(['unknown'])).toBeNull()

    expect(parseTalkNameBackArgs([])).toBeNull()
    expect(parseTalkNameBackArgs(['img_talk_namebg02'])).toBe(
      'img_talk_namebg02',
    )

    expect(parseAutoAndBackLogArgs(['false'])).toBe(false)
    expect(parseAutoAndBackLogArgs(['true'])).toBe(true)
    expect(parseAutoAndBackLogArgs(['bogus'])).toBeNull()
  })

  it('parses inline and standalone [i <markName>] as Marks image glyph tokens (alias of [image])', () => {
    const tokens = parseDialogueTokens('距離[i berserker_language_1]！')
    expect(tokens.some((t) => t.kind === 'image' && t.name === 'berserker_language_1')).toBe(
      true,
    )

    // Standalone [i <markName>] stays a text node (not dropped as unknown command)
    const parsed = parseScript('[i npc_language_18]\n[k]')
    expect(parsed.nodes.some((n) => n.kind === 'text' && n.raw.includes('[i npc_language_18]'))).toBe(
      true,
    )
  })

  it('updates dialogue align/windowMode/talkNameBack and autoAndBackLogEnabled with clean prevStep() rollback', async () => {
    const scriptText = [
      'Normal[k]',
      '[messageChange cinema]',
      '[messageAlign top]',
      '[talkNameBack img_talk_namebg02]',
      '[autoAndBackLog false]',
      '＠アビゲイル',
      'Cinema line[k]',
      '[messageChange]',
      '[messageAlign]',
      '[talkNameBack]',
      '[autoAndBackLog true]',
      'Restored[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.loadParsedScript(parseScript(scriptText))

    let st = await runtime.nextStep() // step 1
    expect(st.dialogue.windowMode ?? 'normal').toBe('normal')
    expect(st.dialogue.align ?? 'bottom').toBe('bottom')
    expect(st.dialogue.talkNameBack ?? null).toBeNull()
    expect(st.autoAndBackLogEnabled).toBe(true)

    st = await runtime.nextStep() // step 2
    expect(st.dialogue.windowMode).toBe('cinema')
    expect(st.dialogue.align).toBe('top')
    expect(st.dialogue.talkNameBack).toBe('img_talk_namebg02')
    expect(st.autoAndBackLogEnabled).toBe(false)
    expect(st.gaps).toEqual([
      expect.objectContaining({ command: 'talkNameBack', level: 'degraded' }),
    ])

    st = await runtime.nextStep() // step 3
    expect(st.dialogue.windowMode).toBe('normal')
    expect(st.dialogue.align).toBe('bottom')
    expect(st.dialogue.talkNameBack).toBeNull()
    expect(st.autoAndBackLogEnabled).toBe(true)

    // Rollback to step 2 restores cinema/top/custom-back/disabled auto+backlog
    st = await runtime.prevStep()
    expect(st.dialogue.windowMode).toBe('cinema')
    expect(st.dialogue.align).toBe('top')
    expect(st.dialogue.talkNameBack).toBe('img_talk_namebg02')
    expect(st.autoAndBackLogEnabled).toBe(false)

    // Rollback to step 1 restores defaults
    st = await runtime.prevStep()
    expect(st.dialogue.windowMode ?? 'normal').toBe('normal')
    expect(st.autoAndBackLogEnabled).toBe(true)

    audio.dispose()
  })
})
