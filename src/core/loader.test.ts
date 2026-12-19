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
    expect(fetchMock).toHaveBeenNthCalledWith(1, metaUrl)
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

describe('AssetLoader.loadSvtScript', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('parses faceSizeRect, offsetX/offsetY, scale<=0 default, and preserves missing faceX/faceY as undefined', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: 98002000,
            form: 0,
            offsetX: 25,
            offsetY: 118,
            scale: 0,
            extendData: { faceSizeRect: [192, 160] },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const loader = new AssetLoader()
    const meta = await loader.loadSvtScript('JP', '98002000')
    expect(meta).toEqual({
      id: 98002000,
      form: 0,
      faceX: undefined,
      faceY: undefined,
      faceSize: 192,
      faceWidth: 192,
      faceHeight: 160,
      offsetX: 25,
      offsetY: 118,
      scale: 1,
    })
  })
})

describe('AssetLoader + asset_storage.json routing', () => {
  it('resolves exact CDN URLs, _fs variants, voice banks, BGM case, and Movie existence when seeded', () => {
    const loader = new AssetLoader()
    loader.seedAssetStorage('JP', [
      { path: 'Back/back93400', folder: 'Back', fileName: 'back93400' },
      { path: 'Image/cut258_scope', folder: 'Image', fileName: 'cut258_scope' },
      { path: 'Image/cut258_scope_fs', folder: 'Image', fileName: 'cut258_scope_fs' },
      { path: 'CharaFigure/8001000', folder: 'CharaFigure', fileName: '8001000' },
      {
        path: 'Audio/Bgm/BGM_EVENT_11.cpk.bytes',
        folder: 'Audio/Bgm',
        fileName: 'BGM_EVENT_11.cpk.bytes',
      },
      {
        path: 'Audio/ChrVoice_1000100.cpk.bytes',
        folder: 'Audio',
        fileName: 'ChrVoice_1000100.cpk.bytes',
      },
      { path: 'Movie/talk_mov001.usm', folder: 'Movie', fileName: 'talk_mov001.usm' },
    ])

    expect(loader.getImageUrl('JP', '93400')).toBe(
      'https://static.atlasacademy.io/JP/Back/back93400.png',
    )
    expect(loader.getImageUrl('JP', '8001000')).toBe(
      'https://static.atlasacademy.io/JP/CharaFigure/8001000/8001000.png',
    )
    expect(loader.resolveFullScreenImageName('JP', 'cut258_scope')).toBe(
      'cut258_scope_fs',
    )
    expect(loader.getBgmUrl('JP', 'bgm_event_11')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Bgm/BGM_EVENT_11/BGM_EVENT_11.mp3',
    )
    expect(loader.getVoiceUrl('JP', '1000100_0_M010')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_1000100/0_M010.mp3',
    )
    expect(loader.getVoiceFallbackUrl('JP', '1000100_0_M010')).toBeNull()
    expect(loader.getMovieUrl('JP', 'talk_mov001')).toBe(
      'https://static.atlasacademy.io/JP/Movie/talk_mov001.mp4',
    )
    expect(loader.hasMovie('JP', 'talk_mov001')).toBe(true)
    expect(loader.hasMovie('JP', 'nonexistent_mov')).toBe(false)
  })

  it('deduplicates concurrent in-flight loadSvtScript requests and aborts underlying fetch only when all waiters abort', async () => {
    const seenSignals: Array<AbortSignal | undefined> = []
    let resolveFetch: ((res: Response) => void) | null = null
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) => {
        seenSignals.push(init?.signal ?? undefined)
        return new Promise<Response>((resolve, reject) => {
          resolveFetch = resolve
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      },
    )

    const loader = new AssetLoader()
    const abortA = new AbortController()
    const abortB = new AbortController()
    const pA = loader.loadSvtScript('JP', '98002000', abortA.signal)
    const pB = loader.loadSvtScript('JP', '98002000', abortB.signal)

    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Aborting caller A rejects only A; shared fetch stays active for caller B.
    abortA.abort()
    await expect(pA).rejects.toMatchObject({ name: 'AbortError' })
    expect(seenSignals[0]?.aborted).toBe(false)

    resolveFetch!(
      new Response(JSON.stringify([{ id: 98002000, form: 0, scale: 1 }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const metaB = await pB
    expect(metaB?.id).toBe(98002000)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // When the sole caller aborts, the underlying HTTP fetch signal is aborted too.
    const abortC = new AbortController()
    const pC = loader.loadSvtScript('JP', '98003000', abortC.signal)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    abortC.abort()
    await expect(pC).rejects.toMatchObject({ name: 'AbortError' })
    expect(seenSignals[1]?.aborted).toBe(true)
  })
})
