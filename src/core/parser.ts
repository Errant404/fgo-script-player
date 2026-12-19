import type { ParsedCommand, ParsedScript, Region, ScriptNode } from './types.ts'

/**
 * Splits a bracketed command body like `bgm BGM_EVENT_2 0.1` into name + args.
 * Preserves exact token strings (e.g. leading zeros in `charaGraphId`).
 */
export function parseCommandTag(
  rawTag: string,
  line: number,
  inline = false,
): ParsedCommand | null {
  if (!rawTag.startsWith('[') || !rawTag.endsWith(']')) {
    return null
  }
  const inner = rawTag.slice(1, -1).trim()
  if (!inner) {
    return null
  }
  const tokens = inner.split(/\s+/)
  const name = tokens[0]
  if (!name) {
    return null
  }
  return {
    name,
    args: tokens.slice(1),
    raw: rawTag,
    line,
    inline,
  }
}

/**
 * Checks whether a trimmed line consists solely of one or more `[...]` tags
 * (with optional whitespace between them), such as `[soundStopAll]` or
 * `[fadein black 1][wait fade]`.
 *
 * Excludes inline/standalone dialogue text formatting tags that start with `#`, `&`,
 * `%`, `-`, or 6/8-digit hex colors (`[RRGGBB]` / `[RRGGBBAA]`, e.g. `[FFFFFF]??[-]`
 * at `JP/0100040310:L588`, standalone `[c3b1c6]` at `JP/0200021640:L59`,
 * `[FF4040]` at `JP/0500015121:L551`, `[ff0000]` at `JP/9407271110:L221`,
 * and `[FFFFFFFF]？[-]` at `JP/9400610111:L294`).
 */
const STANDALONE_TAGS_RE = /^(\[[^[\]]+\]\s*)+$/
const INLINE_FORMAT_PREFIX_RE = /^(?:[#&%-]|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$)/
const INLINE_TEXT_ONLY_COMMANDS = new Set([
  'r',
  'line',
  'f',
  'font',
  'fontSize',
  'align',
  's',
  'speed',
  'image',
  'i',
  'servantName',
  'tRoute',
  'tRaidShortName',
  'scrollStop',
])
const INLINE_LINE_TYPO_RE = /^line\d+$/

function isInlineTextOnlyCommand(name: string): boolean {
  return INLINE_TEXT_ONLY_COMMANDS.has(name) || INLINE_LINE_TYPO_RE.test(name)
}

/**
 * Matches all FGO choice-block directive lines observed across the 8,897-script JP corpus:
 * - Standard numbered choice: `？1：...` (58,379 hits, e.g. `JP/0100000011:L29`)
 * - Choice-block terminator: `？！` (37,675 hits, e.g. `JP/0100000011:L33`)
 * - Route/flag parameterized choice: `？1,5010：...` (121 hits, e.g. `JP/9406041120:L556`,
 *   `JP/0300052111:L623`, `JP/0400040740:L703`, `JP/0500010320:L180`, `JP/9120530230:L973`)
 * - Multi-parameter choice flags: `？1,1000,saveMaterial：...` (18 hits, e.g. `JP/0300090260:L270`)
 *   and `？1,7000,none,trueRoute：...` (2 hits, `JP/9406280830:L391,L393`)
 * - Timed/no-selection fallback choice: `？？,5006：選択無し：...` (3 hits, `JP/9408791260:L379,L388,L397`)
 *
 * Excludes bare dialogue lines starting with `？` (e.g. `？` at `JP/0400070710:L81`,
 * `？？？` at `JP/9413931610:L831`).
 */
const CHOICE_OPTION_RE = /^？([1-9]\d*|？)((?:,[^：\s]+)*)：(.*)$/
const CHOICE_HIDE_FLAG_RE = /\s*；([^\s；]+)$/

function parseChoiceNode(trimmed: string, line: number): ScriptNode | null {
  if (trimmed === '？！') {
    return { kind: 'choiceEnd', line }
  }
  const match = CHOICE_OPTION_RE.exec(trimmed)
  if (!match) {
    return null
  }
  const headToken = match[1]
  const isTimeoutFallback = headToken === '？'
  const index = isTimeoutFallback ? null : Number.parseInt(headToken, 10)
  const params = match[2] ? match[2].slice(1).split(',').filter(Boolean) : []
  const routeId = params.find((p) => /^\d+$/.test(p))
  const rawBody = match[3]
  const hideMatch = CHOICE_HIDE_FLAG_RE.exec(rawBody)
  const hideFlag = hideMatch?.[1]
  const rawText = hideMatch
    ? rawBody.slice(0, hideMatch.index).trimEnd()
    : rawBody
  return {
    kind: 'choice',
    index,
    rawText,
    ...(routeId ? { routeId } : {}),
    ...(hideFlag ? { hideFlag } : {}),
    params,
    isTimeoutFallback,
    line,
  }
}

function isPureCommandLine(trimmed: string): boolean {
  if (!STANDALONE_TAGS_RE.test(trimmed)) {
    return false
  }
  const tags = trimmed.match(/\[[^[\]]+\]/g)
  if (!tags || tags.length === 0) {
    return false
  }
  for (const tag of tags) {
    const inner = tag.slice(1, -1).trim()
    const head = inner.split(/\s+/)[0] ?? ''
    if (!head) return false
    if (INLINE_FORMAT_PREFIX_RE.test(head)) return false
    if (isInlineTextOnlyCommand(head)) return false
  }
  return true
}

/**
 * Parses inline `[k]` and `[q]` splits inside a dialogue line so mid-line `[k]`
 * (e.g. `JP/9408880220:L455`) or trailing inline `[q]` (e.g. `JP/0400070720:L1230`,
 * `JP/9413930120:L322`) commits the preceding text cleanly before continuing.
 */
function parseDialogueLineNodes(rawLine: string, line: number): ScriptNode[] {
  if (!rawLine.includes('[k]') && !rawLine.includes('[q]')) {
    return [{ kind: 'text', raw: rawLine, line }]
  }

  const result: ScriptNode[] = []
  const parts = rawLine.split(/(\[(?:k|q)\])/)
  for (const part of parts) {
    if (part.length === 0) continue
    if (part === '[k]' || part === '[q]') {
      const name = part === '[k]' ? 'k' : 'q'
      result.push({
        kind: 'command',
        command: { name, args: [], raw: part, line, inline: true },
      })
      continue
    }
    if (isPureCommandLine(part.trim())) {
      const tags = part.trim().match(/\[[^[\]]+\]/g) ?? []
      for (const tag of tags) {
        const cmd = parseCommandTag(tag, line, true)
        if (cmd) result.push({ kind: 'command', command: cmd })
      }
    } else {
      result.push({ kind: 'text', raw: part, line })
    }
  }
  return result
}

/**
 * Extracts inline executable commands embedded inside a dialogue line
 * (for example `[bgm ...]`, `[scene ...]`, `[fadein ...]`, `[fadeout ...]`,
 * `[wait ...]`, `[charaSet ...]`) while leaving visual formatting tags intact.
 */
export function extractInlineCommands(
  rawText: string,
  line: number,
  isRegisteredCommand: (name: string) => boolean,
): { commands: ParsedCommand[]; cleanedText: string } {
  const commands: ParsedCommand[] = []
  const cleanedText = rawText.replace(/\[[^[\]]+\]/g, (match) => {
    const parsed = parseCommandTag(match, line, true)
    if (!parsed) return match
    if (INLINE_FORMAT_PREFIX_RE.test(parsed.name)) return match
    if (isInlineTextOnlyCommand(parsed.name)) return match
    if (isRegisteredCommand(parsed.name)) {
      commands.push(parsed)
      return ''
    }
    return match
  })
  return { commands, cleanedText }
}

/**
 * Finds unimplemented or degraded inline bracket tags embedded in a dialogue line
 * (including unregistered inline commands, `[scrollStop]`, `[%5]`, and `[tRaidShortName]`).
 */
export function findInlineGapTags(
  rawText: string,
  line: number,
  isRegisteredCommand: (name: string) => boolean,
): Array<{
  level: 'unimplemented' | 'degraded'
  name: string
  reason: string
  line: number
}> {
  const gaps: Array<{
    level: 'unimplemented' | 'degraded'
    name: string
    reason: string
    line: number
  }> = []
  const matches = rawText.match(/\[[^[\]]+\]/g) ?? []
  for (const tag of matches) {
    const parsed = parseCommandTag(tag, line, true)
    if (!parsed) continue
    if (parsed.name === '%5') {
      gaps.push({
        level: 'degraded',
        name: '%5',
        reason: 'Degraded: dynamic [%5] count placeholder outputs literal "？"',
        line,
      })
      continue
    }
    if (parsed.name === 'tRaidShortName') {
      gaps.push({
        level: 'degraded',
        name: 'tRaidShortName',
        reason:
          'Degraded: [tRaidShortName] outputs synthetic placeholder "標的N"',
        line,
      })
      continue
    }
    if (parsed.name === 'scrollStop') {
      gaps.push({
        level: 'unimplemented',
        name: 'scrollStop',
        reason: 'Unimplemented [scrollStop] dialogue scroll pause',
        line,
      })
      continue
    }
    if (INLINE_FORMAT_PREFIX_RE.test(parsed.name)) continue
    if (isInlineTextOnlyCommand(parsed.name)) continue
    if (!isRegisteredCommand(parsed.name)) {
      gaps.push({
        level: 'unimplemented',
        name: parsed.name,
        reason: 'Unimplemented inline command',
        line,
      })
    }
  }
  return gaps
}

/**
 * Parses an FGO script text file into an ordered list of ScriptNodes.
 * Line numbers are 1-based to match raw `.txt` files (`JP/<id>:L<line>`).
 */
export function parseScript(
  rawText: string,
  region: Region = 'JP',
  scriptId = '',
): ParsedScript {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  const nodes: ScriptNode[] = []

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1
    const rawLine = lines[i]
    const trimmed = rawLine.trim()

    if (trimmed === '') {
      nodes.push({ kind: 'blank', line: lineNum })
      continue
    }

    if (trimmed.startsWith('＄') || trimmed.startsWith('//')) {
      nodes.push({ kind: 'comment', raw: trimmed, line: lineNum })
      continue
    }

    const choiceNode = parseChoiceNode(trimmed, lineNum)
    if (choiceNode) {
      nodes.push(choiceNode)
      continue
    }

    if (trimmed.startsWith('＠')) {
      nodes.push({ kind: 'speaker', raw: trimmed, line: lineNum })
      continue
    }

    if (isPureCommandLine(trimmed)) {
      const tags = trimmed.match(/\[[^[\]]+\]/g) ?? []
      for (const tag of tags) {
        const cmd = parseCommandTag(tag, lineNum, false)
        if (cmd) {
          nodes.push({ kind: 'command', command: cmd })
        }
      }
      continue
    }

    nodes.push(...parseDialogueLineNodes(rawLine, lineNum))
  }

  return {
    region,
    scriptId,
    rawText: normalized,
    lines,
    nodes,
  }
}
