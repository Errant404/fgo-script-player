import { ATLAS_STATIC_BASE } from '../core/constants.ts'
import {
  registerCommand,
  type CommandGapDeclaration,
} from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'

export type MovieAudioMode = 'bgmPlay' | 'bgmStop' | 'seStop'

export interface ParsedMovieArgs {
  movieName: string
  audioMode: MovieAudioMode
  skippable: boolean
}

const VALID_AUDIO_MODES = new Set<MovieAudioMode>([
  'bgmPlay',
  'bgmStop',
  'seStop',
])

/**
 * Parses arguments for `[movie <movieName>]` and
 * `[criMovie <movieName> [bgmPlay|bgmStop|seStop] [true|false]]`:
 * - 1-arg `<movieName>`: defaults to `audioMode = 'bgmPlay'`, `skippable = true`.
 * - 2-arg `<movieName> <audioMode>` (e.g. `JP/0300052920:L786 [criMovie talk_mov040 seStop]`).
 * - 3-arg `<movieName> <audioMode> <true|false>` (417 hits, e.g. `[criMovie talk_mov043 bgmPlay false]`).
 */
export function parseMovieArgs(args: string[]): ParsedMovieArgs | null {
  const movieName = args[0]?.trim()
  if (!movieName) {
    return null
  }

  let audioMode: MovieAudioMode = 'bgmPlay'
  const second = args[1]?.trim()
  if (second && VALID_AUDIO_MODES.has(second as MovieAudioMode)) {
    audioMode = second as MovieAudioMode
  }

  let skippable = true
  const third = args[2]?.trim().toLowerCase()
  if (third === 'false') {
    skippable = false
  } else if (third === 'true') {
    skippable = true
  }

  return { movieName, audioMode, skippable }
}

function inspectMovieGap(args: string[]): CommandGapDeclaration | null {
  const parsed = parseMovieArgs(args)
  if (!parsed || parsed.skippable) return null
  return {
    level: 'degraded',
    reason: 'Degraded: skippable=false lock is not enforced during playback',
  }
}

async function executeMoviePlayback(
  ctx: CommandContext,
  commandName: 'movie' | 'criMovie',
  args: string[],
  raw: string,
  line: number,
): Promise<void> {
  const parsed = parseMovieArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Missing [${commandName}] movie name argument: ${raw}`,
    )
    return
  }

  if (parsed.audioMode === 'bgmStop') {
    ctx.audio.stopBgm(0)
  } else if (parsed.audioMode === 'seStop') {
    for (const id of ctx.audio.getTelemetry().activeSeIds) {
      ctx.audio.stopSe(id, 0)
    }
  }

  if (ctx.instant || ctx.signal.aborted) {
    ctx.stage?.stopMovie?.()
    return
  }

  if (ctx.loader.hasMovie?.(ctx.region, parsed.movieName) === false) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Movie "${parsed.movieName}" is not present in ${ctx.region} asset_storage.json`,
    )
    return
  }

  const url = ctx.loader.getMovieUrl
    ? ctx.loader.getMovieUrl(ctx.region, parsed.movieName)
    : `${ATLAS_STATIC_BASE}/${ctx.region}/Movie/${encodeURIComponent(parsed.movieName)}.mp4`

  const handle = ctx.stage?.playMovie?.({
    name: parsed.movieName,
    url,
    muted: ctx.audio.getTelemetry().muted,
    instant: false,
  })
  if (!handle) {
    return
  }

  ctx.registerWait('movie', handle, parsed.movieName)

  const onAbort = (): void => {
    handle.settleNow()
  }
  ctx.signal.addEventListener('abort', onAbort, { once: true })
  try {
    await handle.promise
  } finally {
    ctx.signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Command: `[movie <movieName>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 10 / 8,897 JP scripts (0.1%), 10 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 1-arg) across
 *   `03*` (1, `JP/0300042040:L283 [movie talk_mov010]`) and `94*` (9, e.g.
 *   `JP/9403130310:L685 [movie talk_mov001]`).
 * - **Asset URL**: `${ATLAS_STATIC_BASE}/${region}/Movie/${movieName}.mp4`
 *   (verified HTTP 200 `video/mp4`).
 *
 * ## Semantics
 * Plays the in-story MP4 video on `MovieLayer` (above characters/effects, below
 * fade curtains and DOM UI) and awaits completion (or user skip via Next/click
 * settling the `'movie'` wait handle). Skips cleanly during `ctx.instant` seek
 * and rollback so `seekToStep`/`prevStep` never block on video playback.
 */
export const movieCommand = registerCommand({
  name: 'movie',
  description: 'Plays an in-story MP4 video on MovieLayer.',
  inspectGap: inspectMovieGap,
  async execute(ctx, args, raw, line) {
    await executeMoviePlayback(ctx, 'movie', args, raw, line)
  },
})

/**
 * Command: `[criMovie <movieName> [bgmPlay|bgmStop|seStop] [true|false]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 337 / 8,897 JP scripts (3.8%), 457 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase) across 5 eras
 *   (`03*` x92, `04*` x87, `05*` x5, `91*` x1, `94*` x272; 395 unique movies).
 * - **Arities**:
 *   - 1-arg `[criMovie <name>]`: 39 hits (`JP/0300052920:L910`).
 *   - 2-arg `[criMovie <name> seStop]`: 1 hit (`JP/0300052920:L786`).
 *   - 3-arg `[criMovie <name> <bgmPlay|bgmStop> <true|false>]`: 417 hits
 *     (`bgmPlay false` x297, `bgmPlay true` x114, `bgmStop false` x3, `bgmStop true` x3).
 *
 * ## Semantics
 * Applies the optional `bgmStop`/`seStop` audio directive, then plays the MP4
 * asset on `MovieLayer` and awaits completion or user skip. Skips cleanly during
 * `ctx.instant` seek and rollback.
 */
export const criMovieCommand = registerCommand({
  name: 'criMovie',
  description:
    'Plays a CRI Sofdec2 in-story MP4 video on MovieLayer with optional BGM/SE stop handling.',
  inspectGap: inspectMovieGap,
  async execute(ctx, args, raw, line) {
    await executeMoviePlayback(ctx, 'criMovie', args, raw, line)
  },
})
