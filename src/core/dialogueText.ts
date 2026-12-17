export type DialogueFontSize = 'normal' | 'large' | 'small'

export type DialogueToken =
  | {
      kind: 'char'
      text: string
      color?: string
      fontSize: DialogueFontSize
      speedCps?: number
    }
  | {
      kind: 'ruby'
      base: string
      ruby: string
      color?: string
      fontSize: DialogueFontSize
      speedCps?: number
    }
  | {
      kind: 'br'
    }

export interface DialogueParseOptions {
  playerName?: string
  gender?: 'male' | 'female'
}

const DEFAULT_PLAYER_NAME = '藤丸'
const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/
const SPEAKER_SLOT_PREFIX_RE = /^[A-Za-z0-9?Ā]+：/

/**
 * Parses an FGO dialogue string (or speaker string) into renderable
 * typewriter units, handling `[r]`, `[#kanji:ruby]`, `[RRGGBB]...[-]`,
 * `[line N]`, `[%1]`, `[&male:female]`, `[f large|small|medium|-]`, and
 * `[s N]` / `[speed N]`.
 *
 * Unknown bracketed command tags (such as unimplemented inline commands)
 * are omitted from the visible display output.
 */
export function parseDialogueTokens(
  rawText: string,
  options?: DialogueParseOptions,
): DialogueToken[] {
  const playerName = options?.playerName ?? DEFAULT_PLAYER_NAME
  const gender = options?.gender ?? 'male'

  const tokens: DialogueToken[] = []
  const colorStack: string[] = []
  let fontSize: DialogueFontSize = 'normal'
  let speedCps: number | undefined

  const pushText = (str: string) => {
    const color = colorStack[colorStack.length - 1]
    for (const ch of str) {
      if (ch === '\n') {
        tokens.push({ kind: 'br' })
      } else {
        tokens.push({
          kind: 'char',
          text: ch,
          color,
          fontSize,
          speedCps,
        })
      }
    }
  }

  let idx = 0
  while (idx < rawText.length) {
    const open = rawText.indexOf('[', idx)
    if (open === -1) {
      pushText(rawText.slice(idx))
      break
    }

    if (open > idx) {
      pushText(rawText.slice(idx, open))
    }

    const close = rawText.indexOf(']', open + 1)
    if (close === -1) {
      pushText(rawText.slice(open))
      break
    }

    const inner = rawText.slice(open + 1, close)
    idx = close + 1

    if (inner === 'r') {
      tokens.push({ kind: 'br' })
      continue
    }

    if (inner === '-') {
      if (colorStack.length > 0) {
        colorStack.pop()
      }
      continue
    }

    if (HEX_COLOR_RE.test(inner)) {
      colorStack.push(`#${inner}`)
      continue
    }

    if (inner.startsWith('#')) {
      const colonIdx = inner.indexOf(':')
      if (colonIdx !== -1) {
        const base = inner.slice(1, colonIdx)
        const ruby = inner.slice(colonIdx + 1)
        const color = colorStack[colorStack.length - 1]
        tokens.push({
          kind: 'ruby',
          base,
          ruby,
          color,
          fontSize,
          speedCps,
        })
        continue
      }
    }

    if (inner.startsWith('&')) {
      const colonIdx = inner.indexOf(':')
      if (colonIdx !== -1) {
        const maleText = inner.slice(1, colonIdx)
        const femaleText = inner.slice(colonIdx + 1)
        pushText(gender === 'female' ? femaleText : maleText)
        continue
      }
    }

    if (inner === '%1') {
      pushText(playerName)
      continue
    }

    const parts = inner.trim().split(/\s+/)
    const cmd = parts[0]

    if (cmd === 'line') {
      const count = Number.parseInt(parts[1] ?? '1', 10)
      const safeCount = Number.isFinite(count) && count > 0 ? Math.min(count, 64) : 1
      pushText('─'.repeat(safeCount))
      continue
    }

    if (cmd === 'f' || cmd === 'fontSize') {
      const arg = (parts[1] ?? '').toLowerCase()
      if (arg === 'large' || arg === 'big') {
        fontSize = 'large'
      } else if (arg === 'small') {
        fontSize = 'small'
      } else {
        fontSize = 'normal'
      }
      continue
    }

    if (cmd === 's' || cmd === 'speed') {
      const arg = parts[1] ?? '-'
      if (arg === '-' || arg === 'default') {
        speedCps = undefined
      } else {
        const parsed = Number.parseFloat(arg)
        if (Number.isFinite(parsed) && parsed > 0) {
          speedCps = parsed
        }
      }
      continue
    }

    // Any other bracketed tag (e.g. unimplemented inline command) is omitted from display.
  }

  return tokens
}

/**
 * Normalizes a raw speaker string (after leading `＠` is removed) by stripping
 * slot prefixes like `A：？？？` -> `？？？`, then parses inline formatting tags.
 */
export function parseSpeakerTokens(
  rawSpeaker: string,
  options?: DialogueParseOptions,
): DialogueToken[] {
  const trimmed = rawSpeaker.trim()
  if (!trimmed) return []
  const displaySpeaker = trimmed.replace(SPEAKER_SLOT_PREFIX_RE, '')
  return parseDialogueTokens(displaySpeaker, options)
}

/**
 * Counts the number of visible revealable units (characters + ruby atoms)
 * in a parsed token list, excluding `<br />` breaks.
 */
export function countRevealUnits(tokens: readonly DialogueToken[]): number {
  let count = 0
  for (const token of tokens) {
    if (token.kind !== 'br') {
      count += 1
    }
  }
  return count
}

/**
 * Returns the plain text representation of parsed tokens (useful for tests
 * and telemetry).
 */
export function tokensToPlainText(tokens: readonly DialogueToken[]): string {
  let out = ''
  for (const token of tokens) {
    if (token.kind === 'br') {
      out += '\n'
    } else if (token.kind === 'ruby') {
      out += token.base
    } else {
      out += token.text
    }
  }
  return out
}
