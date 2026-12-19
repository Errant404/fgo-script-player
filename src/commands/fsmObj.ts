import { registerCommand } from '../core/registry.ts'
import type { CommandContext, FsmObjectState, WaitHandle } from '../core/types.ts'
import { resolvedWaitHandle } from '../renderer/Tween.ts'

/**
 * Parses an optional comma-separated `x,y` screen offset argument for
 * `[fsmObjLayer <slot> <layer> [x,y]]` (e.g. `-269,15`, `-295,0`, `-2500,-2500`).
 */
export function parseFsmLayerOffset(raw?: string): { x: number; y: number } | null {
  if (!raw) return { x: 0, y: 0 }
  const parts = raw.split(',')
  if (parts.length !== 2) return null
  const x = Number.parseFloat(parts[0].trim())
  const y = Number.parseFloat(parts[1].trim())
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * Registers a `'fsmObjFinished'` wait handle for `<slot>`.
 *
 * When a positive `TIME` float parameter has been set on the FSM object (e.g.
 * `ScriptUI/Wipe/Roll` or `ScriptUI/Wipe/RectangleStripHorizontal`) and playback
 * is not in instant-seek mode, the handle resolves after `TIME` seconds (or
 * immediately on `settleNow()` / `ctx.signal` abort). Otherwise it settles
 * immediately so `[wait fsmObjFinished <slot>]` never deadlocks.
 */
function registerFsmFinishedWait(
  ctx: CommandContext,
  slot: string,
  fsm: FsmObjectState,
): void {
  const durationSec = fsm.floats.TIME
  if (
    !ctx.instant &&
    typeof durationSec === 'number' &&
    Number.isFinite(durationSec) &&
    durationSec > 0
  ) {
    let settled = false
    let timerId: ReturnType<typeof setTimeout> | null = null
    let resolveFn: () => void = () => {}

    const finish = () => {
      if (settled) return
      settled = true
      if (timerId !== null) {
        clearTimeout(timerId)
        timerId = null
      }
      ctx.signal.removeEventListener('abort', finish)
      resolveFn()
    }

    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
      if (ctx.signal.aborted) {
        finish()
        return
      }
      ctx.signal.addEventListener('abort', finish, { once: true })
      timerId = setTimeout(finish, durationSec * 1000)
    })

    const handle: WaitHandle = { promise, settleNow: finish }
    ctx.registerWait('fsmObjFinished', handle, slot)
    return
  }

  ctx.registerWait('fsmObjFinished', resolvedWaitHandle(), slot)
}

function getOrCreateFsmObject(ctx: CommandContext, slot: string): FsmObjectState {
  return (
    ctx.getFsmObject?.(slot) ?? {
      slot,
      assetPath: '',
      objectName: '',
      layer: null,
      x: 0,
      y: 0,
      state: null,
      lastEvent: null,
      floats: {},
      strings: {},
    }
  )
}

/**
 * Command: `[fsmObjSet <slot> <assetPath> <objectName>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts, 17 total occurrences (100% standalone,
 *   0 inline, 100% 3-arg, `05*` x3, `94*` x14).
 * - **Prefabs observed**: `ScriptUI/SelectPanel/select01`,
 *   `ScriptUI/CommentView/comment*`, `ScriptUI/Wipe/Roll`,
 *   `ScriptUI/Wipe/RectangleStripHorizontal` (Unity PlayMaker FSM prefabs; not
 *   standalone CDN image assets).
 * - **Semantics**: Instantiates/registers an FSM object record in runtime state
 *   keyed by `<slot>`, deterministically reset on `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0500015121:L540` (`[fsmObjSet K ScriptUI/SelectPanel/select01 select01]`)
 * - `JP/9413890120:L578` (`[fsmObjSet K ScriptUI/CommentView/comment01_1 comment01_1]`)
 * - `JP/9413890430:L522` (`[fsmObjSet L ScriptUI/Wipe/Roll obj]`)
 */
export const fsmObjSetCommand = registerCommand({
  name: 'fsmObjSet',
  description: 'Registers a PlayMaker FSM object slot in runtime state.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const assetPath = args[1]?.trim()
    const objectName = args[2]?.trim()
    if (!slot || !assetPath || !objectName) {
      ctx.recordGap(line, 'fsmObjSet', raw, `Expected [fsmObjSet <slot> <assetPath> <objectName>]: ${raw}`)
      return
    }
    ctx.setFsmObject?.(slot, {
      slot,
      assetPath,
      objectName,
      layer: null,
      x: 0,
      y: 0,
      state: null,
      lastEvent: null,
      floats: {},
      strings: {},
    })
  },
})

/**
 * Command: `[fsmObjLayer <slot> <layer> [x,y]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts, 21 total occurrences (100% standalone,
 *   2-arg x5, 3-arg x16, `05*` x3, `94*` x18; all target `ui` layer with
 *   optional offsets `-269,15`, `-295,0`, `-2500,-2500`).
 */
export const fsmObjLayerCommand = registerCommand({
  name: 'fsmObjLayer',
  description: 'Assigns layer and optional screen offset to an FSM object slot.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const layer = args[1]?.trim()
    const offset = parseFsmLayerOffset(args[2]?.trim())
    if (!slot || !layer || !offset) {
      ctx.recordGap(line, 'fsmObjLayer', raw, `Expected [fsmObjLayer <slot> <layer> [x,y]]: ${raw}`)
      return
    }
    const fsm = getOrCreateFsmObject(ctx, slot)
    fsm.layer = layer
    fsm.x = offset.x
    fsm.y = offset.y
    ctx.setFsmObject?.(slot, fsm)
  },
})

/**
 * Command: `[fsmObjSetFloat <slot> <key> <value>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts (`JP/9413890430:L529-L530`,
 *   `JP/9413890540:L221-L568`), 8 total occurrences (100% standalone, 100% 3-arg;
 *   keys `TIME` and `LEVEL`).
 */
export const fsmObjSetFloatCommand = registerCommand({
  name: 'fsmObjSetFloat',
  description: 'Sets a floating-point variable on an FSM object slot.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const key = args[1]?.trim()
    const value = Number.parseFloat(args[2] ?? '')
    if (!slot || !key || !Number.isFinite(value)) {
      ctx.recordGap(line, 'fsmObjSetFloat', raw, `Expected [fsmObjSetFloat <slot> <key> <number>]: ${raw}`)
      return
    }
    const fsm = getOrCreateFsmObject(ctx, slot)
    fsm.floats[key] = value
    ctx.setFsmObject?.(slot, fsm)
  },
})

/**
 * Command: `[fsmObjSetString <slot> <key> <value>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts (`JP/9413890430:L531,L540`,
 *   `JP/9413890540:L223-L627`), 8 total occurrences (100% standalone, 100% 3-arg;
 *   key `MODE` with values `wipeout` / `wipein`).
 */
export const fsmObjSetStringCommand = registerCommand({
  name: 'fsmObjSetString',
  description: 'Sets a string variable on an FSM object slot.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const key = args[1]?.trim()
    const value = args[2]?.trim()
    if (!slot || !key || value === undefined || value === '') {
      ctx.recordGap(line, 'fsmObjSetString', raw, `Expected [fsmObjSetString <slot> <key> <value>]: ${raw}`)
      return
    }
    const fsm = getOrCreateFsmObject(ctx, slot)
    fsm.strings[key] = value
    ctx.setFsmObject?.(slot, fsm)
  },
})

/**
 * Command: `[fsmObjSetState <slot> <stateName>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts, 421 total occurrences (100% standalone,
 *   100% 2-arg, `05*` x3, `94*` x418; states `SCROLL_COMMENT`,
 *   `WAIT_SELECTED_ANIMATION`, `ROLL_RIGHT`, `ROLL_LEFT`, `RIGHT_TO_LEFT`,
 *   `LEFT_TO_RIGHT`). Paired with 401 `[wait fsmObjFinished <slot>]` hits.
 */
export const fsmObjSetStateCommand = registerCommand({
  name: 'fsmObjSetState',
  description: 'Transitions an FSM object slot to a named state and registers fsmObjFinished wait.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const stateName = args[1]?.trim()
    if (!slot || !stateName) {
      ctx.recordGap(line, 'fsmObjSetState', raw, `Expected [fsmObjSetState <slot> <stateName>]: ${raw}`)
      return
    }
    const fsm = getOrCreateFsmObject(ctx, slot)
    fsm.state = stateName
    ctx.setFsmObject?.(slot, fsm)
    registerFsmFinishedWait(ctx, slot, fsm)
  },
})

/**
 * Command: `[fsmObjSendEvent <slot> <eventName>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 3 / 8,897 JP scripts (`JP/0500015121:L543`,
 *   `JP/0500015321:L476`, `JP/0500015421:L477`), 3 total occurrences (100%
 *   standalone, 100% 2-arg, event `START`). Paired with `[wait fsmObjFinished K]`.
 */
export const fsmObjSendEventCommand = registerCommand({
  name: 'fsmObjSendEvent',
  description: 'Dispatches a PlayMaker FSM event to a slot and registers fsmObjFinished wait.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    const eventName = args[1]?.trim()
    if (!slot || !eventName) {
      ctx.recordGap(line, 'fsmObjSendEvent', raw, `Expected [fsmObjSendEvent <slot> <eventName>]: ${raw}`)
      return
    }
    const fsm = getOrCreateFsmObject(ctx, slot)
    fsm.lastEvent = eventName
    ctx.setFsmObject?.(slot, fsm)
    registerFsmFinishedWait(ctx, slot, fsm)
  },
})

/**
 * Command: `[fsmObjDestroy <slot>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 14 / 8,897 JP scripts, 16 total occurrences (100% standalone,
 *   100% 1-arg, `05*` x3, `94*` x13).
 */
export const fsmObjDestroyCommand = registerCommand({
  name: 'fsmObjDestroy',
  description: 'Destroys and removes an FSM object slot from runtime state.',
  gapLevel: 'unimplemented',
  gapReason: 'Unimplemented: state-only tracking without PlayMaker FSM prefab rendering',
  execute(ctx, args, raw, line) {
    const slot = args[0]?.trim()
    if (!slot) {
      ctx.recordGap(line, 'fsmObjDestroy', raw, `Expected [fsmObjDestroy <slot>]: ${raw}`)
      return
    }
    ctx.deleteFsmObject?.(slot)
  },
})
