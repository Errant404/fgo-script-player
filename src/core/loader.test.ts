import { describe, expect, it } from 'vitest'
import { AssetLoader } from './loader.ts'

describe('AssetLoader.getScriptUrl', () => {
  const loader = new AssetLoader()

  it('routes 01-05 and 91 scripts under 2-digit prefix', () => {
    expect(loader.getScriptUrl('JP', '0100000010')).toBe(
      'https://static.atlasacademy.io/JP/Script/01/0100000010.txt',
    )
    expect(loader.getScriptUrl('NA', '0200010110')).toBe(
      'https://static.atlasacademy.io/NA/Script/02/0200010110.txt',
    )
    expect(loader.getScriptUrl('JP', '0300000110')).toBe(
      'https://static.atlasacademy.io/JP/Script/03/0300000110.txt',
    )
    expect(loader.getScriptUrl('JP', '0400000110')).toBe(
      'https://static.atlasacademy.io/JP/Script/04/0400000110.txt',
    )
    expect(loader.getScriptUrl('JP', '9100000110')).toBe(
      'https://static.atlasacademy.io/JP/Script/91/9100000110.txt',
    )
  })

  it('routes 94* event scripts under two-level 94/<first4> prefix', () => {
    expect(loader.getScriptUrl('JP', '9400050110')).toBe(
      'https://static.atlasacademy.io/JP/Script/94/9400/9400050110.txt',
    )
    expect(loader.getScriptUrl('JP', '9408790510')).toBe(
      'https://static.atlasacademy.io/JP/Script/94/9408/9408790510.txt',
    )
  })

  it('routes WarEpilogue108 and Common scripts accurately', () => {
    expect(loader.getScriptUrl('JP', 'WarEpilogue108')).toBe(
      'https://static.atlasacademy.io/JP/Script/01/WarEpilogue108.txt',
    )
    expect(loader.getScriptUrl('JP', 'CommonScript')).toBe(
      'https://static.atlasacademy.io/JP/Script/Common/CommonScript.txt',
    )
  })
})
