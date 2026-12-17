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
 * Excludes inline text formatting tags that start with `#`, `&`, `%`, `-`, or
 * 6-digit hex colors like `[51d4ff]` when they wrap dialogue text.
 */
const STANDALONE_TAGS_RE = /^(\[[^[\]]+\]\s*)+$/
const INLINE_FORMAT_PREFIX_RE = /^(?:[#&%-]|[0-9a-fA-F]{6}$)/
const INLINE_TEXT_ONLY_COMMANDS = new Set(['r', 'line', 'f', 's', 'speed'])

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
    if (INLINE_TEXT_ONLY_COMMANDS.has(head)) return false
  }
  return true
}

/**
 * Parses inline `[k]` splits inside a dialogue line so mid-line `[k]`
 * (e.g. `JP/9408880220:L455`) commits the preceding text, pauses, and
 * continues executing remaining text/commands on the same line.
 */
function parseDialogueLineNodes(rawLine: string, line: number): ScriptNode[] {
  if (!rawLine.includes('[k]')) {
    return [{ kind: 'text', raw: rawLine, line }]
  }

  const result: ScriptNode[] = []
  const parts = rawLine.split('[k]')
  for (let i = 0; i < parts.length; i++) {
    const segment = parts[i]
    if (segment.length > 0) {
      if (isPureCommandLine(segment.trim())) {
        const tags = segment.trim().match(/\[[^[\]]+\]/g) ?? []
        for (const tag of tags) {
          const cmd = parseCommandTag(tag, line, true)
          if (cmd) result.push({ kind: 'command', command: cmd })
        }
      } else {
        result.push({ kind: 'text', raw: segment, line })
      }
    }
    if (i < parts.length - 1) {
      result.push({
        kind: 'command',
        command: { name: 'k', args: [], raw: '[k]', line, inline: true },
      })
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
    if (INLINE_TEXT_ONLY_COMMANDS.has(parsed.name)) return match
    if (isRegisteredCommand(parsed.name)) {
      commands.push(parsed)
      return ''
    }
    return match
  })
  return { commands, cleanedText }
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

    if (trimmed.startsWith('＄') || trimmed.startsWith('//') || /^？(?:[1-9]：|！)/.test(trimmed)) {
      nodes.push({ kind: 'comment', raw: trimmed, line: lineNum })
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
