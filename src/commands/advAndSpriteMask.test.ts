import { Sprite } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { parseDialogueTokens, tokensToPlainText } from '../core/dialogueText.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { SpriteMaskLayer } from '../renderer/layers/SpriteMask.ts'
import './advAndSpriteMask.ts'
import './k.ts'
import './wait.ts'

describe('cmd/advAndSpriteMask', () => {
  it('tracks all 7 adv* commands, settles [wait advPlayAnimator], and resets cleanly on [advRelease] & rollback', async () => {
    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    const script = parseScript(
      [
        '[advSet 1000000]',
        '[advSoundSet CampaignVoice_800100]',
        '[advPrepare RootObject]',
        '[advActorHide タブレット]',
        '[advPlayAnimator マシュ 001]',
        '[wait advPlayAnimator マシュ]',
        '＠マシュ',
        '準備完了です！',
        '[k]',
        '[advActorShow タブレット]',
        '[advRelease]',
        '＠',
        '解放完了',
        '[k]',
      ].join('\n'),
      'JP',
      '9405240111',
    )

    runtime.loadParsedScript(script)
    const s1 = await runtime.nextStep({ instant: true })
    expect(s1.gaps).toHaveLength(5)
    expect(s1.gaps.every((g) => g.level === 'unimplemented')).toBe(true)
    expect(s1.adv).toEqual({
      active: true,
      sceneId: '1000000',
      soundBank: 'CampaignVoice_800100',
      rootObject: 'RootObject',
      hiddenActors: ['タブレット'],
      animators: { マシュ: '001' },
    })

    const s2 = await runtime.nextStep({ instant: true })
    expect(s2.gaps).toHaveLength(7)
    expect(s2.gaps.every((g) => g.level === 'unimplemented')).toBe(true)
    expect(s2.adv).toBeNull()

    const rb = await runtime.prevStep()
    expect(rb.adv?.sceneId).toBe('1000000')
    expect(rb.adv?.hiddenActors).toEqual(['タブレット'])
  })

  it('attaches and clears split masks via SpriteMaskLayer without mutating CharacterLayer', async () => {
    const spriteE = new Sprite()
    const spriteF = new Sprite()
    const sprites = new Map<string, Sprite>([
      ['E', spriteE],
      ['F', spriteF],
    ])
    const maskLayer = new SpriteMaskLayer(1024, 576, (slot) => sprites.get(slot) ?? null)

    const stage = {
      clearSceneAndOverlays: () => maskLayer.clear(),
      setSpriteMask: (id: string) => maskLayer.setSpriteMask(id),
      setCharaMask: (slot: string, mode: 'inside' | 'outside' | 'none') =>
        maskLayer.setCharaMask(slot, mode),
      clearSpriteMask: () => maskLayer.clearSpriteMask(),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
    } as unknown as StageController

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    const script = parseScript(
      [
        '[spriteMaskSet 0001]',
        '[charaMask E inside]',
        '[charaMask F outside]',
        '＠',
        'split active',
        '[k]',
        '[spriteMaskOff]',
        '＠',
        'split off',
        '[k]',
      ].join('\n'),
      'JP',
      '9404491020',
    )

    runtime.loadParsedScript(script)
    const s1 = await runtime.nextStep({ instant: true })
    expect(s1.gaps).toHaveLength(3)
    expect(s1.gaps.every((g) => g.level === 'degraded')).toBe(true)
    expect(maskLayer.getState()).toEqual({
      activeMaskId: '0001',
      slotModes: { E: 'inside', F: 'outside' },
    })
    expect(spriteE.mask).not.toBeNull()
    expect(spriteF.mask).not.toBeNull()

    const s2 = await runtime.nextStep({ instant: true })
    expect(s2.gaps).toHaveLength(3)
    expect(maskLayer.getState()).toEqual({
      activeMaskId: null,
      slotModes: {},
    })
    expect(spriteE.mask).toBeFalsy()
    expect(spriteF.mask).toBeFalsy()

    maskLayer.destroy()
    spriteE.destroy()
    spriteF.destroy()
  })

  it('parses 8-digit RGBA inline hex color tags like [FFFFFFFF]？[-] cleanly', () => {
    const tokens = parseDialogueTokens('[FFFFFFFF]？[-]')
    expect(tokensToPlainText(tokens)).toBe('？')
    expect(tokens).toEqual([
      expect.objectContaining({
        kind: 'char',
        text: '？',
        color: '#FFFFFFFF',
      }),
    ])
    expect(vi.fn()).toBeDefined()
  })
})
