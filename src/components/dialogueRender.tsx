import type { CSSProperties, ReactNode } from 'react'
import {
  countRevealUnits,
  type DialogueFontSize,
  type DialogueToken,
} from '../core/dialogueText.ts'

function fontSizeToEm(size: DialogueFontSize): string | undefined {
  if (size === 'large') return '1.22em'
  if (size === 'small') return '0.85em'
  return undefined
}

export function renderDialogueTokens(
  tokens: readonly DialogueToken[],
  visibleUnits: number,
): ReactNode[] {
  const nodes: ReactNode[] = []
  let unitIdx = 0
  let textRun = ''
  let runColor: string | undefined
  let runFontSize: DialogueFontSize = 'normal'
  let runEmphasis = false
  let keyCounter = 0

  const flushRun = () => {
    if (!textRun) return
    const style: CSSProperties = {}
    if (runColor) style.color = runColor
    const em = fontSizeToEm(runFontSize)
    if (em) style.fontSize = em
    if (runEmphasis) {
      style.textEmphasis = 'dot'
      style.textEmphasisPosition = 'over right'
    }

    if (style.color || style.fontSize || runEmphasis) {
      nodes.push(
        <span key={`r-${keyCounter++}`} style={style}>
          {textRun}
        </span>,
      )
    } else {
      nodes.push(textRun)
    }
    textRun = ''
  }

  for (const token of tokens) {
    if (token.kind === 'br') {
      if (unitIdx >= visibleUnits && visibleUnits < countRevealUnits(tokens)) {
        break
      }
      flushRun()
      nodes.push(<br key={`br-${keyCounter++}`} />)
      continue
    }

    if (unitIdx >= visibleUnits) {
      break
    }
    unitIdx += 1

    if (token.kind === 'ruby') {
      flushRun()
      const style: CSSProperties = {}
      if (token.color) style.color = token.color
      const em = fontSizeToEm(token.fontSize)
      if (em) style.fontSize = em
      nodes.push(
        <ruby key={`rb-${keyCounter++}`} style={style}>
          {token.base}
          <rt>{token.ruby}</rt>
        </ruby>,
      )
      continue
    }

    const tokenEmphasis = Boolean(token.emphasis)
    if (
      token.color !== runColor ||
      token.fontSize !== runFontSize ||
      tokenEmphasis !== runEmphasis
    ) {
      flushRun()
      runColor = token.color
      runFontSize = token.fontSize
      runEmphasis = tokenEmphasis
    }
    textRun += token.text
  }

  flushRun()
  return nodes
}
