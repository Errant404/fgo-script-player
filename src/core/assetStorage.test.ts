import { describe, expect, it } from 'vitest'
import {
  AssetStorageCatalog,
  type RawAssetStorageEntry,
} from './assetStorage.ts'

const SAMPLE_ENTRIES: RawAssetStorageEntry[] = [
  { path: 'Back/back10000', folder: 'Back', fileName: 'back10000' },
  { path: 'Back/back93400', folder: 'Back', fileName: 'back93400' },
  { path: 'Image/cut063_cinema', folder: 'Image', fileName: 'cut063_cinema' },
  { path: 'Image/cut063_cinema_fs', folder: 'Image', fileName: 'cut063_cinema_fs' },
  { path: 'Image/cut258_scope', folder: 'Image', fileName: 'cut258_scope' },
  { path: 'Image/cut258_scope_fs', folder: 'Image', fileName: 'cut258_scope_fs' },
  { path: 'CharaFigure/8001000', folder: 'CharaFigure', fileName: '8001000' },
  { path: 'Audio/Bgm/BGM_EVENT_1.cpk.bytes', folder: 'Audio/Bgm', fileName: 'BGM_EVENT_1.cpk.bytes' },
  { path: 'Audio/ChrVoice_1000100.cpk.bytes', folder: 'Audio', fileName: 'ChrVoice_1000100.cpk.bytes' },
  { path: 'Audio/Servants_701100.cpk.bytes', folder: 'Audio', fileName: 'Servants_701100.cpk.bytes' },
  { path: 'Audio/ValVoice_1000100.cpk.bytes', folder: 'Audio', fileName: 'ValVoice_1000100.cpk.bytes' },
  { path: 'Audio/NoblePhantasm_700900.cpk.bytes', folder: 'Audio', fileName: 'NoblePhantasm_700900.cpk.bytes' },
  { path: 'Movie/talk_mov001.usm', folder: 'Movie', fileName: 'talk_mov001.usm' },
  { path: 'Effect/Talk/bit_talk_41_fs', folder: 'Effect/Talk', fileName: 'bit_talk_41_fs' },
  { path: 'Wipe/wormEaten', folder: 'Wipe', fileName: 'wormEaten' },
  {
    path: 'InsertionAnimations/ac_fude_v_open_close_DtoU/ac_fude_v_open_close_DtoU',
    folder: 'InsertionAnimations/ac_fude_v_open_close_DtoU',
    fileName: 'ac_fude_v_open_close_DtoU',
  },
]

describe('AssetStorageCatalog', () => {
  it('resolves Image, Back, CharaFigure, and _fs variants directly from manifest', () => {
    const catalog = new AssetStorageCatalog()

    // Before load: built-in _fs fallback covers all 4 real *_fs bases
    expect(catalog.resolveFullScreenImageName('JP', 'cut258_scope')).toBe('cut258_scope_fs')
    expect(catalog.resolveFullScreenImageName('JP', 'cut063_cinema')).toBe('cut063_cinema_fs')
    expect(catalog.resolveFullScreenImageName('JP', 'cut297_frame17')).toBeNull()

    catalog.setEntries('JP', SAMPLE_ENTRIES)

    expect(catalog.resolveImageUrl('JP', 'cut063_cinema')).toBe(
      'https://static.atlasacademy.io/JP/Image/cut063_cinema/cut063_cinema.png',
    )
    // Numeric imageSet backed by Back/ resolves directly without hitting Image/ 404
    expect(catalog.resolveImageUrl('JP', '93400')).toBe(
      'https://static.atlasacademy.io/JP/Back/back93400.png',
    )
    // Character figure referenced via imageSet resolves directly to CharaFigure/
    expect(catalog.resolveImageUrl('JP', '8001000')).toBe(
      'https://static.atlasacademy.io/JP/CharaFigure/8001000/8001000.png',
    )
    expect(catalog.resolveFullScreenImageName('JP', 'cut258_scope')).toBe(
      'cut258_scope_fs',
    )
  })

  it('normalizes BGM casing, checks Movie presence, and routes Voice banks without blind fallbacks', () => {
    const catalog = new AssetStorageCatalog()
    catalog.setEntries('JP', SAMPLE_ENTRIES)

    expect(catalog.resolveBgmUrl('JP', 'bgm_event_1')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Bgm/BGM_EVENT_1/BGM_EVENT_1.mp3',
    )
    expect(catalog.resolveMovieUrl('JP', 'TALK_MOV001')).toEqual({
      exists: true,
      url: 'https://static.atlasacademy.io/JP/Movie/talk_mov001.mp4',
    })
    expect(catalog.resolveMovieUrl('JP', 'missing_mov')).toEqual({
      exists: false,
      url: null,
    })

    // Only ChrVoice_1000100 + ValVoice_1000100 exist -> prefers ChrVoice_ then ValVoice_ (never Servants_)
    expect(catalog.resolveVoiceUrls('JP', '1000100_0_M010')).toEqual({
      primary: 'https://static.atlasacademy.io/JP/Audio/ChrVoice_1000100/0_M010.mp3',
      fallback: 'https://static.atlasacademy.io/JP/Audio/ValVoice_1000100/0_M010.mp3',
    })
    // Only Servants_701100 exists -> primary only, fallback null (avoids guaranteed 404)
    expect(catalog.resolveVoiceUrls('JP', '701100_0_B100')).toEqual({
      primary: 'https://static.atlasacademy.io/JP/Audio/Servants_701100/0_B100.mp3',
      fallback: null,
    })
  })
})
