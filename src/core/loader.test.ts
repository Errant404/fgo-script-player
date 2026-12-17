import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearAtlasApiCache } from '../services/atlasApi.ts'
import { AssetLoader } from './loader.ts'

describe('AssetLoader.loadScript', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearAtlasApiCache()
  })

  it('fetches directly when an authoritative scriptUrl is provided', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('[soundStopAll]\n[end]\n', { status: 200 }),
    )

    const loader = new AssetLoader()
    const directUrl = 'https://static.atlasacademy.io/JP/Script/94/9400/9400050110.txt'
    const text = await loader.loadScript('JP', '9400050110', undefined, directUrl)

    expect(text).toBe('[soundStopAll]\n[end]\n')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(directUrl, { signal: undefined })
  })

  it('resolves authoritative meta.script URL via Atlas Academy API when scriptUrl is omitted', async () => {
    const metaUrl = 'https://api.atlasacademy.io/nice/JP/script/9400050110'
    const scriptUrl = 'https://static.atlasacademy.io/JP/Script/94/9400/9400050110.txt'

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === metaUrl) {
        return new Response(
          JSON.stringify({
            scriptId: '9400050110',
            script: scriptUrl,
            quests: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === scriptUrl) {
        return new Response('[scene 10000]\n[end]\n', { status: 200 })
      }
      return new Response('Not Found', { status: 404 })
    })

    const loader = new AssetLoader()
    const text1 = await loader.loadScript('JP', '9400050110')
    const text2 = await loader.loadScript('JP', '9400050110')

    expect(text1).toBe('[scene 10000]\n[end]\n')
    expect(text2).toBe(text1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenNthCalledWith(1, metaUrl, { signal: undefined })
    expect(fetchMock).toHaveBeenNthCalledWith(2, scriptUrl, { signal: undefined })
  })

  it('throws a clear error when Atlas Academy API cannot resolve script metadata', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Not Found', { status: 404 }),
    )

    const loader = new AssetLoader()
    await expect(loader.loadScript('JP', '9999999999')).rejects.toThrow(
      'Failed to resolve script URL for JP/9999999999',
    )
  })
})
