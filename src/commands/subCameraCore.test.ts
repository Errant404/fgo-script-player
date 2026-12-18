import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { SubCameraLayer } from '../renderer/layers/SubCamera.ts'
import {
  parseCharaLayerArgs,
  parseSubCameraFilterArgs,
  parseSubRenderFadeInArgs,
  parseSubRenderFadeOutArgs,
} from './subCameraCore.ts'

describe('subCameraCore commands & SubCameraLayer', () => {
  it('parses all corpus arities and edge cases for charaLayer, subCameraFilter, fadein, and fadeout', () => {
    expect(parseCharaLayerArgs(['D', 'sub'])).toEqual({
      slot: 'D',
      plane: 'sub',
      channel: '#A',
    })
    expect(parseCharaLayerArgs(['B', 'sub', '#B'])).toEqual({
      slot: 'B',
      plane: 'sub',
      channel: '#B',
    })
    expect(parseCharaLayerArgs(['D', 'nomal'])).toEqual({
      slot: 'D',
      plane: 'normal',
      channel: '#A',
    })
    expect(parseCharaLayerArgs(['D', 'main'])).toEqual({
      slot: 'D',
      plane: 'normal',
      channel: '#A',
    })
    expect(parseCharaLayerArgs(['D'])).toBeNull()

    expect(parseSubCameraFilterArgs(['through'])).toEqual({
      channel: '#A',
      filterType: 'through',
      maskName: null,
      edgeWidth: 0,
      edgeColor: [1, 1, 1, 1],
      edgeType: 0,
    })
    expect(parseSubCameraFilterArgs(['mask', 'cut359_mask02'])).toEqual({
      channel: '#A',
      filterType: 'mask',
      maskName: 'cut359_mask02',
      edgeWidth: 0,
      edgeColor: [1, 1, 1, 1],
      edgeType: 0,
    })
    expect(
      parseSubCameraFilterArgs([
        '#A',
        'maskEdge',
        'cut359_mask05',
        '3',
        '0,0,0,255',
        '1',
      ]),
    ).toEqual({
      channel: '#A',
      filterType: 'maskEdge',
      maskName: 'cut359_mask05',
      edgeWidth: 3,
      edgeColor: [0, 0, 0, 1],
      edgeType: 1,
    })

    expect(parseSubRenderFadeInArgs(['0.4', '-1500,-350'])).toEqual({
      channel: '#A',
      durationSec: 0.4,
      x: -1500,
      y: -350,
    })
    expect(parseSubRenderFadeInArgs(['#B', '0.5', '-230,-240'])).toEqual({
      channel: '#B',
      durationSec: 0.5,
      x: -230,
      y: -240,
    })
    expect(parseSubRenderFadeInArgs(['#B', '0.5'])).toBeNull()

    expect(parseSubRenderFadeOutArgs(['0.3'])).toEqual({
      channel: '#A',
      durationSec: 0.3,
      x: undefined,
      y: undefined,
    })
    expect(parseSubRenderFadeOutArgs(['#A', '0.4', '-360,-370'])).toEqual({
      channel: '#A',
      durationSec: 0.4,
      x: -360,
      y: -370,
    })
  })

  it('manages multi-channel visibility, depth, slot reparenting, fade tweens, and clear() in SubCameraLayer', () => {
    const reparented: string[] = []
    const layer = new SubCameraLayer(1024, 576, (slot) => reparented.push(slot))

    layer.setSubCameraOn(3)
    layer.setCharaLayer('A', 'sub', '#A')
    layer.setCharaLayer('B', 'sub', '#B')
    layer.setSubRenderDepth('#A', 1)
    layer.setSubRenderDepth('#B', 3)
    expect(layer.getSlotParentContainer('A')).not.toBeNull()
    expect(layer.getSlotParentContainer('B')).not.toBeNull()
    expect(reparented).toEqual(['A', 'B'])

    layer.fadeInSubRender({ channel: '#A', durationSec: 0.5, x: 230, y: -240 })
    layer.update(0.25)
    let st = layer.getSubCameraState()
    expect(st.enabled).toBe(true)
    expect(st.count).toBe(3)
    expect(st.channels['#A'].visible).toBe(true)
    expect(st.channels['#A'].alpha).toBeCloseTo(0.5, 4)
    expect(st.channels['#A'].x).toBe(230)
    expect(st.channels['#A'].y).toBe(-240)
    expect(st.channels['#B'].depth).toBe(3)

    layer.update(0.25)
    expect(layer.getSubCameraState().channels['#A'].alpha).toBe(1)

    layer.fadeOutSubRender({ channel: '#A', durationSec: 0.4 })
    layer.update(0.4)
    st = layer.getSubCameraState()
    expect(st.channels['#A'].visible).toBe(false)
    expect(st.channels['#A'].alpha).toBe(0)

    layer.clear()
    st = layer.getSubCameraState()
    expect(st.enabled).toBe(false)
    expect(layer.getSlotParentContainer('A')).toBeNull()
    expect(reparented).toEqual(['A', 'B', 'A', 'B'])
  })

  it('executes full subCamera script via ScriptRuntime with FS offsets, wait subCamera, and rollback', async () => {
    const layer = new SubCameraLayer(1344, 576)
    const stage: StageController = {
      logicalWidth: 1344,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({
        promise: Promise.resolve(),
        settleNow: () => {},
      })),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      startFade: vi.fn(() => ({
        promise: Promise.resolve(),
        settleNow: () => {},
      })),
      waitFade: async () => {},
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
      setSubCameraOn: (n) => layer.setSubCameraOn(n),
      setSubCameraOff: () => layer.setSubCameraOff(),
      setCharaLayer: (s, p, c) => layer.setCharaLayer(s, p, c),
      setSubCameraFilter: (o) => layer.setSubCameraFilter(o),
      fadeInSubRender: (o) => layer.fadeInSubRender(o),
      fadeOutSubRender: (o) => layer.fadeOutSubRender(o),
      setSubRenderDepth: (c, d) => layer.setSubRenderDepth(c, d),
      getSubCameraState: () => layer.getSubCameraState(),
      clearSceneAndOverlays: () => layer.clear(),
    }

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.EMPTY)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    runtime.loadParsedScript(
      parseScript(
        [
          '[enableFullScreen]',
          '[subCameraOn 2]',
          '[charaLayer A sub #A]',
          '[subCameraFilter #A maskEdge cut359_mask05 3 0,0,0,255 1]',
          '[subRenderDepth #A 2]',
          '[subRenderFadeinFSSideR #A 0 230,-240]',
          '[wait subCamera]',
          'step1[k]',
          '[subRenderFadeout #A 0]',
          '[subCameraOff]',
          'step2[k]',
        ].join('\n'),
        'JP',
        '0300130010',
      ),
    )

    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    let sc = layer.getSubCameraState()
    expect(sc.enabled).toBe(true)
    expect(sc.channels['#A'].visible).toBe(true)
    expect(sc.channels['#A'].x).toBe(390) // 230 + 160 FS right offset
    expect(sc.channels['#A'].y).toBe(-240)
    expect(sc.channels['#A'].depth).toBe(2)
    expect(sc.channels['#A'].maskName).toBe('cut359_mask05')

    await runtime.nextStep()
    sc = layer.getSubCameraState()
    expect(sc.enabled).toBe(false)
    expect(sc.channels['#A'].visible).toBe(false)

    // Rollback to step 1 restores active subCamera state cleanly
    await runtime.prevStep()
    sc = layer.getSubCameraState()
    expect(sc.enabled).toBe(true)
    expect(sc.channels['#A'].visible).toBe(true)
    expect(sc.channels['#A'].slots).toEqual(['A'])
  })
})
