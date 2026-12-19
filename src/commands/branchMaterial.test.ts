import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseBranchMaterialArgs } from './branchMaterial.ts'

describe('[branchMaterial] command', () => {
  it('auto-registers branchMaterial and parses 1-arg label', () => {
    expect(commandRegistry.has('branchMaterial')).toBe(true)
    expect(parseBranchMaterialArgs(['lblMaterial'])).toEqual({
      label: 'lblMaterial',
    })
    expect(parseBranchMaterialArgs([])).toBeNull()
  })

  it('jumps to <label> in default Material replay mode, falls through when disabled, and preserves mode across rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[branchMaterial lblMaterial]',
      '[flag path live]',
      '[branch lblEnd]',
      '[label lblMaterial]',
      '[flag path material]',
      '[label lblEnd]',
      '＠エジソン',
      'ボーナスを受け取りたまえ！',
      '[k]',
      '＠エジソン',
      '次へ進もう！',
      '[k]',
    ].join('\n')

    // Default: materialReplay = true -> jumps to lblMaterial
    expect(runtime.getMaterialReplay()).toBe(true)
    runtime.loadParsedScript(parseScript(script, 'JP', '9404770310'))
    const s1Mat = await runtime.nextStep()
    expect(s1Mat.gaps).toHaveLength(0)
    expect(s1Mat.flags?.path).toBe('material')

    // Live quest mode: materialReplay = false -> falls through
    runtime.setMaterialReplay(false)
    expect(runtime.getMaterialReplay()).toBe(false)
    runtime.loadParsedScript(parseScript(script, 'JP', '9404770310'))
    const s1Live = await runtime.nextStep()
    expect(s1Live.gaps).toHaveLength(0)
    expect(s1Live.flags?.path).toBe('live')

    // Rollback preserves materialReplay = false
    await runtime.nextStep()
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.flags?.path).toBe('live')
    expect(runtime.getMaterialReplay()).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on missing label argument or unresolved target label', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[branchMaterial]',
      '[branchMaterial lblMissing]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300090560'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'branchMaterial')).toHaveLength(
      2,
    )

    runtime.dispose()
    audio.dispose()
  })
})
