import type { ChoiceOption, ScriptNode } from './types.ts'

export interface IndexedChoiceBlock {
  blockLine: number
  endLine: number
  endPc: number
  options: ChoiceOption[]
}

export type IndexedSeEvent =
  | { pc: number; line: number; kind: 'reset' }
  | { pc: number; line: number; kind: 'startSe'; seId: string }
  | { pc: number; line: number; kind: 'waitSe'; seId: string | null }
  | { pc: number; line: number; kind: 'stopSe'; seId: string | null }

export interface ScriptIndex {
  readonly labelPcs: ReadonlyMap<string, readonly number[]>
  readonly ifClearSkipByPc: ReadonlyMap<number, number>
  readonly elseSkipByPc: ReadonlyMap<number, number>
  readonly choiceBlocksByPc: ReadonlyMap<number, IndexedChoiceBlock>
  readonly selectionSkipByPc: ReadonlyMap<number, number>
  readonly seEvents: readonly IndexedSeEvent[]
}

const INLINE_SE_EVENT_RE =
  /\[(cueSeContinueStop|seContinueStop|cueSeStop|seStop|cueSeContinue|seContinue|cueSe|se)(?=\s|\])(?:\s+([^\s\]]+))?(?:\s+([^\s\]]+))?[^\]]*\]/g

function scanSelectionSkipTarget(
  nodes: readonly ScriptNode[],
  fromPc: number,
): number | null {
  let seenChoiceStart = false
  for (let i = fromPc; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.kind === 'choiceEnd') {
      return i + 1
    }
    if (node.kind === 'choice') {
      seenChoiceStart = true
    } else if (
      seenChoiceStart &&
      node.kind === 'command' &&
      node.command.name === 'selectionUse'
    ) {
      return i
    }
  }
  return null
}

function scanChoiceBlockAt(
  nodes: readonly ScriptNode[],
  firstHeaderPc: number,
): { block: IndexedChoiceBlock; nextPc: number } | null {
  const headers: Array<{
    pc: number
    index: number | null
    rawText: string
    routeId?: string
    hideFlag?: string
    params: string[]
    isTimeoutFallback: boolean
    line: number
  }> = []
  let endPc = nodes.length
  let endLine =
    nodes[firstHeaderPc]?.kind === 'choice' ? nodes[firstHeaderPc].line : 1

  for (let i = firstHeaderPc; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.kind === 'choice') {
      headers.push({
        pc: i,
        index: n.index,
        rawText: n.rawText,
        routeId: n.routeId,
        hideFlag: n.hideFlag,
        params: [...n.params],
        isTimeoutFallback: n.isTimeoutFallback,
        line: n.line,
      })
      endLine = n.line
    } else if (n.kind === 'choiceEnd') {
      endPc = i + 1
      endLine = n.line
      break
    } else if (
      headers.length > 0 &&
      n.kind === 'command' &&
      n.command.name === 'selectionUse'
    ) {
      endPc = i
      break
    }
  }

  if (headers.length === 0) return null

  const options: ChoiceOption[] = headers.map((hdr, idx) => ({
    index: hdr.index,
    rawText: hdr.rawText,
    ...(hdr.routeId ? { routeId: hdr.routeId } : {}),
    ...(hdr.hideFlag ? { hideFlag: hdr.hideFlag } : {}),
    params: hdr.params,
    isTimeoutFallback: hdr.isTimeoutFallback,
    line: hdr.line,
    startPc: hdr.pc + 1,
    endPc:
      idx + 1 < headers.length
        ? headers[idx + 1].pc
        : Math.max(hdr.pc + 1, endPc - 1),
  }))

  return {
    block: {
      blockLine: headers[0].line,
      endLine,
      endPc,
      options,
    },
    nextPc: endPc,
  }
}

/**
 * Builds precomputed O(1)/compact lookup tables for labels, `[ifClear]`/`[else]`,
 * choice blocks, `[selectionUse]` block skips, and `[se]` stop lookahead.
 */
export function buildScriptIndex(nodes: readonly ScriptNode[]): ScriptIndex {
  const labelPcs = new Map<string, number[]>()
  const ifClearSkipByPc = new Map<number, number>()
  const elseSkipByPc = new Map<number, number>()
  const choiceBlocksByPc = new Map<number, IndexedChoiceBlock>()
  const selectionSkipByPc = new Map<number, number>()
  const seEvents: IndexedSeEvent[] = []

  let nextIfClearBoundary = nodes.length
  let nextEndIf = nodes.length
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]
    if (node.kind !== 'command') continue
    const name = node.command.name
    if (name === 'ifClear') {
      ifClearSkipByPc.set(i + 1, nextIfClearBoundary)
      nextIfClearBoundary = i
    } else if (name === 'else') {
      ifClearSkipByPc.set(i + 1, nextIfClearBoundary)
      elseSkipByPc.set(i + 1, nextEndIf)
      nextIfClearBoundary = i
    } else if (name === 'endIf') {
      nextIfClearBoundary = i
      nextEndIf = i
    }
  }

  let choiceSkipUntilPc = -1
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.kind === 'choice') {
      if (i >= choiceSkipUntilPc) {
        const scanned = scanChoiceBlockAt(nodes, i)
        if (scanned) {
          choiceBlocksByPc.set(i, scanned.block)
          choiceSkipUntilPc = scanned.nextPc
        }
      }
      continue
    }

    if (node.kind === 'text') {
      if (
        node.raw.includes('[se') ||
        node.raw.includes('[cueSe')
      ) {
        INLINE_SE_EVENT_RE.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = INLINE_SE_EVENT_RE.exec(node.raw)) !== null) {
          const cmdName = m[1]
          if (cmdName === 'se') {
            if (m[2]) {
              seEvents.push({
                pc: i,
                line: node.line,
                kind: 'startSe',
                seId: m[2],
              })
            }
          } else if (cmdName === 'cueSe') {
            if (m[3]) {
              seEvents.push({
                pc: i,
                line: node.line,
                kind: 'startSe',
                seId: m[3],
              })
            }
          } else if (cmdName !== 'seContinue' && cmdName !== 'cueSeContinue') {
            seEvents.push({
              pc: i,
              line: node.line,
              kind: 'stopSe',
              seId: m[2] ?? null,
            })
          }
        }
      }
      continue
    }

    if (node.kind !== 'command') continue

    const { name, args, line } = node.command
    if (name === 'label' && args[0]) {
      const list = labelPcs.get(args[0]) ?? []
      list.push(i + 1)
      labelPcs.set(args[0], list)
    } else if (name === 'selectionUse') {
      const target = scanSelectionSkipTarget(nodes, i + 1)
      if (target !== null) {
        selectionSkipByPc.set(i + 1, target)
      }
    } else if (
      name === 'soundStopAll' ||
      name === 'soundStopAllEnd' ||
      name === 'soundStopAllFade' ||
      name === 'end'
    ) {
      seEvents.push({ pc: i, line, kind: 'reset' })
    } else if (name === 'se' && args[0]) {
      seEvents.push({ pc: i, line, kind: 'startSe', seId: args[0] })
    } else if (name === 'cueSe' && args[1]) {
      seEvents.push({ pc: i, line, kind: 'startSe', seId: args[1] })
    } else if (name === 'wait' && args[0] === 'se') {
      seEvents.push({ pc: i, line, kind: 'waitSe', seId: args[1] ?? null })
    } else if (
      name === 'seStop' ||
      name === 'cueSeStop' ||
      name === 'seContinueStop' ||
      name === 'cueSeContinueStop'
    ) {
      seEvents.push({
        pc: i,
        line,
        kind: 'stopSe',
        seId: args[0] ?? null,
      })
      if (args[1] && args[1] !== args[0]) {
        seEvents.push({
          pc: i,
          line,
          kind: 'stopSe',
          seId: args[1],
        })
      }
    }
  }

  return {
    labelPcs,
    ifClearSkipByPc,
    elseSkipByPc,
    choiceBlocksByPc,
    selectionSkipByPc,
    seEvents,
  }
}

export function findLabelTargetPc(
  index: ScriptIndex,
  labelName: string,
  fromPc: number,
): number | null {
  const targets = index.labelPcs.get(labelName)
  if (!targets || targets.length === 0) return null
  for (const target of targets) {
    if (target >= fromPc) {
      return target
    }
  }
  return targets[0]
}

export function hasLaterSeStopFromIndex(
  index: ScriptIndex,
  fromPc: number,
  seId: string,
  fromLine: number,
): boolean {
  for (const ev of index.seEvents) {
    if (ev.pc < fromPc || ev.line < fromLine) continue
    if (ev.kind === 'reset') return false
    if (ev.kind === 'startSe' && ev.seId === seId) return false
    if (ev.kind === 'waitSe' && (ev.seId === null || ev.seId === seId)) {
      return false
    }
    if (ev.kind === 'stopSe' && (ev.seId === null || ev.seId === seId)) {
      return true
    }
  }
  return false
}
