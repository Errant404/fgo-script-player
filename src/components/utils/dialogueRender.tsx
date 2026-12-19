import type { CSSProperties, ReactNode } from 'react'
import {
  countRevealUnits,
  type DialogueFontSize,
  type DialogueTextAlign,
  type DialogueToken,
  type DialogueVerticalAlign,
} from '../../core/dialogueText.ts'
import { getMarkImageUrl } from '../../core/loader.ts'
import type { Region } from '../../core/types.ts'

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

export interface RenderDialogueOptions {
  region?: Region
}

export function renderDialogueTokens(
  tokens: readonly DialogueToken[],
  visibleUnits: number,
  options?: RenderDialogueOptions,
): ReactNode[] {
  const hasExplicitAlign = tokens.some(
    (t) => t.kind !== 'br' && t.textAlign !== undefined && t.textAlign !== 'left',
  )
  if (!hasExplicitAlign) {
    return renderFlatDialogueTokens(tokens, visibleUnits, options)
  }

  // Group tokens by line so each line receives its own block-level CSS `textAlign`.
  const lines: DialogueToken[][] = [[]]
  for (const token of tokens) {
    if (token.kind === 'br') {
      lines.push([])
    } else {
      lines[lines.length - 1].push(token)
    }
  }

  const totalReveal = countRevealUnits(tokens)
  let remaining = visibleUnits
  const lineBlocks: ReactNode[] = []

  for (let i = 0; i < lines.length; i++) {
    const lineTokens = lines[i]
    if (remaining <= 0 && visibleUnits < totalReveal) {
      break
    }
    const lineUnits = countRevealUnits(lineTokens)
    const sliceVisible = Math.min(remaining, lineUnits)
    remaining -= sliceVisible

    let lineAlign: DialogueTextAlign = 'left'
    for (const t of lineTokens) {
      if (t.kind !== 'br' && t.textAlign && t.textAlign !== 'left') {
        lineAlign = t.textAlign
        break
      }
    }

    const lineNodes = renderFlatDialogueTokens(lineTokens, sliceVisible, options)
    lineBlocks.push(
      <span
        key={`al-${i}`}
        data-text-align={lineAlign}
        style={{ display: 'block', textAlign: lineAlign }}
      >
        {lineNodes.length > 0 ? lineNodes : '\u00A0'}
      </span>,
    )
  }

  return lineBlocks
}

function renderFlatDialogueTokens(
  tokens: readonly DialogueToken[],
  visibleUnits: number,
  options?: RenderDialogueOptions,
): ReactNode[] {
  const region: Region = options?.region ?? 'JP'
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

    if (token.kind === 'image') {
      flushRun()
      const imgStyle: CSSProperties = {
        display: 'inline-block',
        height: `${token.scale ?? 1}em`,
        width: 'auto',
        verticalAlign: token.verticalAlign ?? 'text-bottom',
      }
      if (token.offsetX !== undefined || token.offsetY !== undefined) {
        imgStyle.transform = `translate(${token.offsetX ?? 0}px, ${token.offsetY ?? 0}px)`
      }
      const imgEl = (
        <img
          key={`img-${keyCounter++}`}
          src={getMarkImageUrl(region, token.name)}
          alt={token.ruby ?? token.name}
          data-image-mark={token.name}
          style={imgStyle}
        />
      )
      if (token.ruby) {
        const rubyStyle: CSSProperties = {}
        if (token.color) rubyStyle.color = token.color
        const em = DIALOGUE_FONT_SIZE_EM[token.fontSize]
        if (em) rubyStyle.fontSize = em
        if (token.verticalAlign) rubyStyle.verticalAlign = token.verticalAlign
        nodes.push(
          <ruby
            key={`imgrb-${keyCounter++}`}
            style={rubyStyle}
            data-image-mark-ruby={token.name}
          >
            {imgEl}
            <rt>{token.ruby}</rt>
          </ruby>,
        )
      } else {
        nodes.push(imgEl)
      }
      continue
    }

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
