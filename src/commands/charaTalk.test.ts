import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import {
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  PixiStage,
} from '../renderer/PixiStage.ts'
import { parseCharaTalkArgs } from './charaTalk.ts'

describe('[charaTalk] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaTalk')).toBe(true)
    expect(commandRegistry.get('charaTalk')?.name).toBe('charaTalk')
  })

  it('parses single slot, multi-slot, mode toggles, case variants, and trailing numeric args', () => {
    expect(parseCharaTalkArgs([])).toBeNull()
    expect(parseCharaTalkArgs(['A'])).toEqual({ kind: 'slots', slots: ['A'] })
    expect(parseCharaTalkArgs(['?'])).toEqual({ kind: 'slots', slots: ['?'] })
    expect(parseCharaTalkArgs(['C195'])).toEqual({ kind: 'slots', slots: ['C195'] })
    expect(parseCharaTalkArgs(['L,N'])).toEqual({ kind: 'slots', slots: ['L', 'N'] })
    expect(parseCharaTalkArgs(['H,I,G'])).toEqual({ kind: 'slots', slots: ['H', 'I', 'G'] })
    expect(parseCharaTalkArgs(['F', '1.2'])).toEqual({ kind: 'slots', slots: ['F'] })
    expect(parseCharaTalkArgs(['off'])).toEqual({ kind: 'mode', enabled: false })
    expect(parseCharaTalkArgs(['Off'])).toEqual({ kind: 'mode', enabled: false })
    expect(parseCharaTalkArgs(['on'])).toEqual({ kind: 'mode', enabled: true })
    expect(parseCharaTalkArgs(['On'])).toEqual({ kind: 'mode', enabled: true })
    expect(parseCharaTalkArgs(['depthOff'])).toEqual({ kind: 'depth', depthEnabled: false })
    expect(parseCharaTalkArgs(['DepthOff'])).toEqual({ kind: 'depth', depthEnabled: false })
    expect(parseCharaTalkArgs(['depthOn'])).toEqual({ kind: 'depth', depthEnabled: true })
    expect(parseCharaTalkArgs(['depthON'])).toEqual({ kind: 'depth', depthEnabled: true })
  })

  it('updates runtime charaTalk state and PixiStage dimming/depth promotion across steps and rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet A 8001000 0 マシュ]',
      '[charaSet B 98003000 2 Dr.ロマン]',
      '[charaSet C 98002000 1 フォウ]',
      '[charaTalk A]',
      '＠マシュ',
      'ステップ1',
      '[k]',
      '[charaTalk off]',
      '＠',
      'ステップ2',
      '[k]',
      '[charaTalk depthOff]',
      '[charaTalk A,B]',
      '＠マシュ＆ロマン',
      'ステップ3',
      '[k]',
      '[charaTalk depthOn]',
      '[charaTalk C]',
      '＠フォウ',
      'ステップ4',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200011010'))

    // Step 1: single slot A highlighted + depth boosted; B dimmed
    const s1 = await runtime.nextStep()
    expect(s1.charaTalk).toEqual({
      enabled: true,
      depthEnabled: true,
      activeSlots: ['A'],
    })
    expect(stage.computeCharaTalkVisual('A', 2)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 2 + CHARA_TALK_DEPTH_BOOST,
    })
    expect(stage.computeCharaTalkVisual('B', 3)).toEqual({
      highlighted: false,
      tint: CHARA_TALK_DIM_TINT,
      zIndex: 3,
    })

    // Step 2: [charaTalk off] un-dims all slots and keeps base depth
    const s2 = await runtime.nextStep()
    expect(s2.charaTalk).toEqual({
      enabled: false,
      depthEnabled: true,
      activeSlots: [],
    })
    expect(stage.computeCharaTalkVisual('A', 2)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 2,
    })
    expect(stage.computeCharaTalkVisual('B', 3)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 3,
    })

    // Step 3: [charaTalk depthOff] + [charaTalk A,B] highlights A & B without depth boost, dims C
    const s3 = await runtime.nextStep()
    expect(s3.charaTalk).toEqual({
      enabled: true,
      depthEnabled: false,
      activeSlots: ['A', 'B'],
    })
    expect(stage.computeCharaTalkVisual('A', 2)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 2,
    })
    expect(stage.computeCharaTalkVisual('B', 3)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 3,
    })
    expect(stage.computeCharaTalkVisual('C', 4)).toEqual({
      highlighted: false,
      tint: CHARA_TALK_DIM_TINT,
      zIndex: 4,
    })

    // Step 4: [charaTalk depthOn] + [charaTalk C] promotes C above A & B
    const s4 = await runtime.nextStep()
    expect(s4.charaTalk).toEqual({
      enabled: true,
      depthEnabled: true,
      activeSlots: ['C'],
    })
    expect(stage.computeCharaTalkVisual('C', 1)).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 1 + CHARA_TALK_DEPTH_BOOST,
    })

    // Rollback to Step 3 restores depthEnabled=false and activeSlots=['A','B']
    const back = await runtime.prevStep()
    expect(back.step).toBe(3)
    expect(back.charaTalk).toEqual({
      enabled: true,
      depthEnabled: false,
      activeSlots: ['A', 'B'],
    })
    expect(stage.getCharaTalkState()).toEqual({
      enabled: true,
      depthEnabled: false,
      activeSlots: ['A', 'B'],
    })

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })

  it('executes inline dialogue [charaTalk ...] and strips tag from rendered text', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet G 1001000 1 G]',
      '[charaSet H 1002000 0 H]',
      '[charaSet I 1003000 2 I]',
      '＠テスト',
      '捕まえるだけでいいんですよ[charaTalk H,I,G]聞いてますか',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400040221'))
    const s1 = await runtime.nextStep()
    expect(s1.charaTalk.activeSlots).toEqual(['H', 'I', 'G'])
    expect(s1.dialogue.rawText).toBe('捕まえるだけでいいんですよ聞いてますか')

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when targeting an unregistered slot', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = ['[charaSet A 8001000 1 マシュ]', '[charaTalk Z]', '＠', 'hi', '[k]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.charaTalk.activeSlots).toEqual([])
    expect(s1.gaps.some((g) => g.command === 'charaTalk')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('auto-highlights the speaking visible slot from ＠speaker name or slot prefix while preserving [charaTalk off] and multi-slot [charaTalk]', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet A 8001000 2 マシュ]',
      '[charaSet E 98005000 0 オルガマリー]',
      '[charaTalk A]',
      '[charaFadein A 0 2]',
      '＠マシュ',
      'ステップ1',
      '[k]',
      '[charaFadein E 0 0]',
      '＠オルガマリー',
      'ステップ2',
      '[k]',
      '＠マシュ',
      'ステップ3',
      '[k]',
      '[charaSet F 98002000 0 ？？？]',
      '[charaSet G 98003000 2 ？？？]',
      '[charaFadeout A 0]',
      '[charaFadeout E 0]',
      '[charaFadein F 0 0]',
      '[charaFadein G 0 2]',
      '＠F：？？？',
      'ステップ4',
      '[k]',
      '[charaTalk F,G]',
      '＠G：？？？=spot[F,G]',
      'ステップ5',
      '[k]',
      '[charaTalk off]',
      '＠F：？？？',
      'ステップ6',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000850'))

    const s1 = await runtime.nextStep()
    expect(s1.charaTalk.activeSlots).toEqual(['A'])

    // Step 2: E fades in and speaks without [charaTalk E] -> E highlights & A dims
    const s2 = await runtime.nextStep()
    expect(s2.charaTalk.activeSlots).toEqual(['E'])
    expect(stage.computeCharaTalkVisual('E', 0).highlighted).toBe(true)
    expect(stage.computeCharaTalkVisual('A', 0).highlighted).toBe(false)

    // Step 3: A speaks without [charaTalk A] -> A highlights back & E dims
    const s3 = await runtime.nextStep()
    expect(s3.charaTalk.activeSlots).toEqual(['A'])

    // Step 4: explicit slot prefix ＠F：？？？ highlights F
    const s4 = await runtime.nextStep()
    expect(s4.charaTalk.activeSlots).toEqual(['F'])

    // Step 5: multi-slot [charaTalk F,G] + ＠G：？？？=spot[F,G] keeps both F & G highlighted
    const s5 = await runtime.nextStep()
    expect(s5.charaTalk.activeSlots).toEqual(['F', 'G'])

    // Step 6: [charaTalk off] keeps dimming disabled despite ＠F：？？？
    const s6 = await runtime.nextStep()
    expect(s6.charaTalk.enabled).toBe(false)
    expect(s6.charaTalk.activeSlots).toEqual([])

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })

  it('prunes exited activeSlots on [charaFadeout] while keeping explicit off-stage [charaTalk] dimming', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet A 8001000 2 マシュ]',
      '[charaSet E 98005000 0 ガウェイン]',
      '[charaSet F 98005000 0 ？？？]',
      '[charaTalk F]',
      '[charaFadein F 0 1]',
      '＠？？？',
      'ステップ1',
      '[k]',
      '[charaFadein E 0 1]',
      '[charaFadeout F 0]',
      '＠？？？',
      'ステップ2',
      '[k]',
      '[charaTalk A]',
      '＠マシュ',
      'ステップ3',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100060720'))

    const s1 = await runtime.nextStep()
    expect(s1.charaTalk.activeSlots).toEqual(['F'])

    // [charaFadeout F] prunes F -> E renders at full brightness despite unmatched ＠？？？
    const s2 = await runtime.nextStep()
    expect(s2.charaTalk.activeSlots).toEqual([])
    expect(stage.computeCharaTalkVisual('E', 0).highlighted).toBe(true)

    // Explicit off-stage [charaTalk A] keeps activeSlots=['A'] -> on-stage E dims cleanly
    const s3 = await runtime.nextStep()
    expect(s3.charaTalk.activeSlots).toEqual(['A'])
    expect(stage.computeCharaTalkVisual('E', 0).highlighted).toBe(false)

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })
})
