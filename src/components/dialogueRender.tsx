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
  let keyCounter = 0

  const flushRun = () => {
    if (!textRun) return
    const style: CSSProperties = {}
    if (runColor) style.color = runColor
    const em = fontSizeToEm(runFontSize)
    if (em) style.fontSize = em

    if (style.color || style.fontSize) {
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

    if (token.color !== runColor || token.fontSize !== runFontSize) {
      flushRun()
      runColor = token.color
      runFontSize = token.fontSize
    }
    textRun += token.text
  }

  flushRun()
  return nodes
}
