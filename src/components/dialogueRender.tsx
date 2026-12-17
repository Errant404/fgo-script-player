import type { CSSProperties, ReactNode } from 'react'
import {
  countRevealUnits,
  type DialogueFontSize,
  type DialogueToken,
  type DialogueVerticalAlign,
} from '../core/dialogueText.ts'

/**
 * W3C CSS Fonts Module Level 4 §3.5 absolute-size keyword scale ratios
 * relative to `medium` (`1em`):
 * - `x-small`: `3/4` (`0.75em`)
 * - `small`: `8/9` (`0.89em`)
 * - `medium` (`normal`): `1/1` (inherits base dialogue size)
 * - `large`: `6/5` (`1.2em`)
 * - `x-large`: `3/2` (`1.5em`)
 */
export const DIALOGUE_FONT_SIZE_EM: Record<DialogueFontSize, string | undefined> = {
  'x-small': '0.75em',
  small: '0.89em',
  normal: undefined,
  large: '1.2em',
  'x-large': '1.5em',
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
  let runVerticalAlign: DialogueVerticalAlign | undefined
  let runEmphasis = false
  let keyCounter = 0

  const flushRun = () => {
    if (!textRun) return
    const style: CSSProperties = {}
    if (runColor) style.color = runColor
    const em = DIALOGUE_FONT_SIZE_EM[runFontSize]
    if (em) style.fontSize = em
    if (runVerticalAlign) style.verticalAlign = runVerticalAlign
    if (runEmphasis) {
      style.textEmphasis = 'dot'
      style.textEmphasisPosition = 'over right'
    }

    if (style.color || style.fontSize || style.verticalAlign || runEmphasis) {
      nodes.push(
        <span
          key={`r-${keyCounter++}`}
          style={style}
          data-font-size={runFontSize !== 'normal' ? runFontSize : undefined}
        >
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
      const em = DIALOGUE_FONT_SIZE_EM[token.fontSize]
      if (em) style.fontSize = em
      if (token.verticalAlign) style.verticalAlign = token.verticalAlign
      nodes.push(
        <ruby
          key={`rb-${keyCounter++}`}
          style={style}
          data-font-size={token.fontSize !== 'normal' ? token.fontSize : undefined}
        >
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
      token.verticalAlign !== runVerticalAlign ||
      tokenEmphasis !== runEmphasis
    ) {
      flushRun()
      runColor = token.color
      runFontSize = token.fontSize
      runVerticalAlign = token.verticalAlign
      runEmphasis = tokenEmphasis
    }
    textRun += token.text
  }

  flushRun()
  return nodes
}
