import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { parseEffectArgs } from './effect.ts'
import { parseEffectStopArgs } from './effectStop.ts'
import { inspectProceduralEffectGap } from './utils/gapInspectors.ts'

function executeEffectPause(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  options: {
    commandName: string
    foreground: boolean
    background: boolean
    hasSlot: boolean
  },
): void {
  let slot: string | undefined
  let effectArgs = args
  if (options.hasSlot) {
    slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        options.commandName,
        raw,
        `Missing character slot for [${options.commandName}]`,
      )
      return
    }
    effectArgs = args.slice(1)
  }

  const parsed = parseEffectArgs(effectArgs)
  if (!parsed) {
    ctx.recordGap(
      line,
      options.commandName,
      raw,
      `Missing effect name for [${options.commandName}]`,
    )
    return
  }

  let x = parsed.x
  let y = parsed.y
  if (slot) {
    const slotState = ctx.getState().characters[slot]
    if (slotState) {
      x += slotState.x ?? 0
      y += slotState.y ?? 0
    }
  }

  ctx.stage?.playEffect?.({
    name: parsed.name,
    ...(slot !== undefined ? { slot } : {}),
    x,
    y,
    flipX: parsed.flipX,
    flipY: parsed.flipY,
    scale: parsed.scale,
    foreground: options.foreground,
    background: options.background,
    paused: true,
    instant: ctx.instant,
  })
}

function executeEffectStart(
  ctx: CommandContext,
  args: string[],
  options: {
    waitChannel: string
    foreground: boolean
    background: boolean
    hasSlot: boolean
  },
): void {
  let slot: string | undefined
  let name: string | undefined
  if (options.hasSlot) {
    slot = args[0]?.trim() || undefined
    name = parseEffectStopArgs(args.slice(1))
  } else {
    name = parseEffectStopArgs(args)
  }

  const handle = ctx.stage?.resumeEffect?.(
    name,
    options.foreground,
    slot,
    options.background,
    ctx.instant,
  )
  if (handle) {
    const target = slot ?? name
    ctx.registerWait(options.waitChannel, handle, target)
  }
}

/**
 * Command: `[charaBackEffectStop <slot> [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 95 / 8,897 JP scripts (1.1%), 123 total occurrences
 *   (100% standalone, 100% exact camelCase) across 6 eras
 *   (`01*` x7, `02*` x6, `03*` x10, `04*` x1, `91*` x7, `94*` x64).
 * - **Arities**: 2-arg `[charaBackEffectStop <slot> <effectName>]` (108 hits),
 *   1-arg `[charaBackEffectStop <slot>]` (14 hits), 3-arg trailing token (1 hit).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0100061811:L273` (`[charaBackEffectStop E bit_talk_11]` — Part 1 Camelot, first appearance)
 *   - `JP/0300010531:L40` (`[charaBackEffectStop A bit_talk_06]`)
 *   - `JP/9408250120:L227` (Event)
 */
export const charaBackEffectStopCommand = registerCommand({
  name: 'charaBackEffectStop',
  description:
    'Stops a named background-plane character effect (or all background effects on the slot).',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(
        line,
        'charaBackEffectStop',
        raw,
        'Missing character slot for [charaBackEffectStop]',
      )
      return
    }
    const name = parseEffectStopArgs(args.slice(1))
    ctx.stage?.stopEffect?.(name, false, slot, true)
  },
})

/**
 * Command: `[effectForceStop [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 45 / 8,897 JP scripts (0.5%), 48 total occurrences
 *   (100% standalone, 100% exact camelCase, 100% 1-arg) across 3 eras
 *   (`03*` x13, `04*` x4, `94*` x28).
 * - **Classic Real JP Script Examples**:
 *   - `JP/0300080611:L771` (`[effectForceStop bit_talk_red_string01]` — Part 2 LB6, first appearance)
 *   - `JP/0300081170:L437` (`[effectForceStop bit_talk_light_loop]`)
 *   - `JP/0300121760:L260` (`[effectForceStop bit_talk_20]`)
 */
export const effectForceStopCommand = registerCommand({
  name: 'effectForceStop',
  description:
    'Force-stops and destroys a named active effect on the normal effect plane.',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    if (ctx.stage?.destroyEffect) {
      ctx.stage.destroyEffect(name, false, undefined, false)
    } else {
      ctx.stage?.stopEffect?.(name, false, undefined, false)
    }
  },
})

/**
 * Commands: `[effectPause <name> [x,y]]` & `[effectStart [name]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - `[effectPause]`: 17 scripts / 27 hits (`02*` x1, `94*` x16; 1-arg x23, 2-arg x4).
 * - `[effectStart]`: 18 scripts / 26 hits (`02*` x1, `94*` x17; 0-arg x7, 1-arg x19).
 * - Classic examples: `JP/0200021420:L118-L119`, `JP/9401532110:L14-L40`.
 */
export const effectPauseCommand = registerCommand({
  name: 'effectPause',
  description: 'Preloads a normal-plane effect in a paused state until [effectStart].',
  inspectGap: (args) =>
    inspectProceduralEffectGap(parseEffectArgs(args)?.name, false, true),
  execute(ctx, args, raw, line) {
    executeEffectPause(ctx, args, raw, line, {
      commandName: 'effectPause',
      foreground: false,
      background: false,
      hasSlot: false,
    })
  },
})

export const effectStartCommand = registerCommand({
  name: 'effectStart',
  description: 'Starts/resumes a paused normal-plane effect.',
  execute(ctx, args) {
    executeEffectStart(ctx, args, {
      waitChannel: 'effectStart',
      foreground: false,
      background: false,
      hasSlot: false,
    })
  },
})

/**
 * Commands: `[fowardEffectPause <name> ...]` & `[fowardEffectStart [name]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - `[fowardEffectPause]`: 15 scripts / 17 hits (`02*` x4, `94*` x11; 1-arg x15, 3-arg x2).
 * - `[fowardEffectStart]`: 15 scripts / 15 hits (`02*` x4, `94*` x11; 0-arg x14, 3-arg x1).
 * - Classic examples: `JP/0200040250:L934-L936`, `JP/0200040320:L28-L30`.
 */
export const fowardEffectPauseCommand = registerCommand({
  name: 'fowardEffectPause',
  description: 'Preloads a foreground-plane effect in a paused state until [fowardEffectStart].',
  inspectGap: (args) =>
    inspectProceduralEffectGap(parseEffectArgs(args)?.name, false, true),
  execute(ctx, args, raw, line) {
    executeEffectPause(ctx, args, raw, line, {
      commandName: 'fowardEffectPause',
      foreground: true,
      background: false,
      hasSlot: false,
    })
  },
})

export const fowardEffectStartCommand = registerCommand({
  name: 'fowardEffectStart',
  description: 'Starts/resumes a paused foreground-plane effect.',
  execute(ctx, args) {
    executeEffectStart(ctx, args, {
      waitChannel: 'fowardEffectStart',
      foreground: true,
      background: false,
      hasSlot: false,
    })
  },
})

/**
 * Commands: `[charaEffectPause <slot> <name> [x,y]]` & `[charaEffectStart <slot> [name]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - `[charaEffectPause]`: 20 scripts / 40 hits (`03*` x1, `04*` x2, `91*` x1, `94*` x16; 2-arg x16, 3-arg x22, 4-arg x2).
 * - `[charaEffectStart]`: 20 scripts / 40 hits (`03*` x1, `04*` x2, `91*` x1, `94*` x16; 1-arg x34, 2-arg x6).
 * - Classic examples: `JP/0300031331:L773-L775`, `JP/0400041750:L43-L65`.
 */
export const charaEffectPauseCommand = registerCommand({
  name: 'charaEffectPause',
  description: 'Preloads a character-bound effect in a paused state until [charaEffectStart].',
  inspectGap: (args) =>
    args[0]?.trim()
      ? inspectProceduralEffectGap(parseEffectArgs(args.slice(1))?.name, true, true)
      : null,
  execute(ctx, args, raw, line) {
    executeEffectPause(ctx, args, raw, line, {
      commandName: 'charaEffectPause',
      foreground: false,
      background: false,
      hasSlot: true,
    })
  },
})

export const charaEffectStartCommand = registerCommand({
  name: 'charaEffectStart',
  description: 'Starts/resumes a paused character-bound effect.',
  execute(ctx, args) {
    executeEffectStart(ctx, args, {
      waitChannel: 'charaEffectStart',
      foreground: false,
      background: false,
      hasSlot: true,
    })
  },
})

/**
 * Commands: `[backEffectPause <name>]` & `[backEffectStart [name]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - `[backEffectPause]`: 6 scripts / 6 hits (`94*` x6, 100% 1-arg).
 * - `[backEffectStart]`: 6 scripts / 6 hits (`94*` x6, 100% 0-arg).
 * - Classic examples: `JP/9401190010:L18,L614`, `JP/9401190110:L12,L104`.
 */
export const backEffectPauseCommand = registerCommand({
  name: 'backEffectPause',
  description: 'Preloads a background-plane effect in a paused state until [backEffectStart].',
  inspectGap: (args) =>
    inspectProceduralEffectGap(parseEffectArgs(args)?.name, false, true),
  execute(ctx, args, raw, line) {
    executeEffectPause(ctx, args, raw, line, {
      commandName: 'backEffectPause',
      foreground: false,
      background: true,
      hasSlot: false,
    })
  },
})

export const backEffectStartCommand = registerCommand({
  name: 'backEffectStart',
  description: 'Starts/resumes a paused background-plane effect.',
  execute(ctx, args) {
    executeEffectStart(ctx, args, {
      waitChannel: 'backEffectStart',
      foreground: false,
      background: true,
      hasSlot: false,
    })
  },
})
