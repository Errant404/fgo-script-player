import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  countRevealUnits,
  parseDialogueTokens,
  parseSpeakerTokens,
  type DialogueFontSize,
  type DialogueToken,
} from '../core/dialogueText.ts'
import type { DialogueState } from '../core/types.ts'

export interface DialogueBoxHandle {
  isComplete(): boolean
  snapComplete(): void
}

export interface DialogueBoxProps {
  dialogue: DialogueState
  awaitingAdvance: boolean
  onAdvanceClick?: () => void
}

const DEFAULT_CPS = 36

function fontSizeToEm(size: DialogueFontSize): string | undefined {
  if (size === 'large') return '1.22em'
  if (size === 'small') return '0.85em'
  return undefined
}

function renderTokens(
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

export const DialogueBox = forwardRef<DialogueBoxHandle, DialogueBoxProps>(
  function DialogueBox({ dialogue, awaitingAdvance, onAdvanceClick }, ref) {
    const tokens = useMemo(
      () => parseDialogueTokens(dialogue.rawText),
      [dialogue.rawText],
    )
    const speakerTokens = useMemo(
      () => parseSpeakerTokens(dialogue.speaker),
      [dialogue.speaker],
    )
    const totalUnits = useMemo(() => countRevealUnits(tokens), [tokens])

    // Key typewriter state by commitId so post-dialogue waits or unrelated
    // state updates never re-trigger the reveal animation.
    const [revealState, setRevealState] = useState<{
      commitId: number
      count: number
    }>(() => ({
      commitId: dialogue.commitId,
      count: dialogue.instantReveal ? totalUnits : 0,
    }))

    const rafIdRef = useRef<number | null>(null)
    const revealedCount =
      dialogue.instantReveal || totalUnits === 0
        ? totalUnits
        : revealState.commitId === dialogue.commitId
          ? Math.min(revealState.count, totalUnits)
          : 0

    const isComplete = revealedCount >= totalUnits

    useImperativeHandle(
      ref,
      () => ({
        isComplete: () => isComplete,
        snapComplete: () => {
          if (rafIdRef.current !== null) {
            window.cancelAnimationFrame(rafIdRef.current)
            rafIdRef.current = null
          }
          setRevealState({ commitId: dialogue.commitId, count: totalUnits })
        },
      }),
      [dialogue.commitId, isComplete, totalUnits],
    )

    useEffect(() => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }

      if (!dialogue.visible || dialogue.instantReveal || totalUnits === 0) {
        return
      }

      // Build per-unit speed lookup for smooth inline [s N] / [speed N] pacing.
      const unitSpeeds: number[] = []
      for (const token of tokens) {
        if (token.kind !== 'br') {
          unitSpeeds.push(token.speedCps ?? DEFAULT_CPS)
        }
      }

      let currentCount = 0
      let accumUnits = 0
      let lastTime = performance.now()

      const tick = (now: number) => {
        const dtSec = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
        lastTime = now
        const cps = unitSpeeds[currentCount] ?? DEFAULT_CPS
        accumUnits += dtSec * cps
        const nextCount = Math.min(totalUnits, Math.floor(accumUnits))

        if (nextCount > currentCount) {
          currentCount = nextCount
          setRevealState({ commitId: dialogue.commitId, count: currentCount })
        }

        if (currentCount < totalUnits) {
          rafIdRef.current = window.requestAnimationFrame(tick)
        } else {
          rafIdRef.current = null
        }
      }

      rafIdRef.current = window.requestAnimationFrame(tick)

      return () => {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current)
          rafIdRef.current = null
        }
      }
    }, [dialogue.commitId, dialogue.instantReveal, dialogue.visible, tokens, totalUnits])

    if (!dialogue.visible) {
      return null
    }

    const renderedSpeaker =
      speakerTokens.length > 0
        ? renderTokens(speakerTokens, countRevealUnits(speakerTokens))
        : null
    const renderedBody = renderTokens(tokens, revealedCount)

    return (
      <div
        className="dialogue-box"
        data-testid="dialogue-box"
        data-commit-id={dialogue.commitId}
        data-revealed={revealedCount}
        data-total={totalUnits}
        data-complete={isComplete ? 'true' : 'false'}
        onClick={(e) => {
          e.stopPropagation()
          if (!isComplete) {
            if (rafIdRef.current !== null) {
              window.cancelAnimationFrame(rafIdRef.current)
              rafIdRef.current = null
            }
            setRevealState({ commitId: dialogue.commitId, count: totalUnits })
          } else {
            onAdvanceClick?.()
          }
        }}
      >
        {renderedSpeaker && (
          <div className="dialogue-speaker" data-testid="dialogue-speaker">
            {renderedSpeaker}
          </div>
        )}
        <div className="dialogue-text" data-testid="dialogue-text">
          {renderedBody}
        </div>
        {isComplete && awaitingAdvance && (
          <span
            className="dialogue-advance-indicator"
            data-testid="dialogue-advance-indicator"
            aria-hidden="true"
          >
            ▾
          </span>
        )}
      </div>
    )
  },
)
