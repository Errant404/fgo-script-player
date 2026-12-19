import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { computeMessageShakeOffset } from '../commands/messageShake.ts'
import {
  advanceTypewriterReveal,
  countRevealUnits,
  parseDialogueTokens,
  parseSpeakerTokens,
} from '../core/dialogueText.ts'
import type { ChoicePromptState, DialogueState, Region } from '../core/types.ts'
import { renderDialogueTokens } from './utils/dialogueRender.tsx'

export interface DialogueBoxHandle {
  isComplete(): boolean
  snapComplete(): void
}

export interface DialogueBoxProps {
  dialogue: DialogueState
  choices?: ChoicePromptState | null
  masterGender?: 'male' | 'female'
  region?: Region
  awaitingAdvance: boolean
  ended?: boolean
  waitingTouch?: boolean
  onAdvanceClick?: () => void
  onSelectChoice?: (index: number) => void
  onReplayScript?: () => void
  onNextScript?: () => void
  onTypingChange?: (typing: boolean) => void
  labels?: {
    tapToContinue: string
    scriptEnd: string
    nextScript: string
    replay: string
  }
}

const DEFAULT_CPS = 36

export const DialogueBox = forwardRef<DialogueBoxHandle, DialogueBoxProps>(
  function DialogueBox(
    {
      dialogue,
      choices = null,
      masterGender = 'male',
      region = 'JP',
      awaitingAdvance,
      ended = false,
      waitingTouch = false,
      onAdvanceClick,
      onSelectChoice,
      onReplayScript,
      onNextScript,
      onTypingChange,
      labels,
    },
    ref,
  ) {
    const tokens = useMemo(
      () => parseDialogueTokens(dialogue.rawText),
      [dialogue.rawText],
    )
    const speakerTokens = useMemo(
      () => parseSpeakerTokens(dialogue.speaker),
      [dialogue.speaker],
    )
    const totalUnits = useMemo(() => countRevealUnits(tokens), [tokens])
    const initialRevealCount = useMemo(() => {
      if (dialogue.instantReveal || totalUnits === 0) {
        return totalUnits
      }
      let leadingInstant = 0
      for (const token of tokens) {
        if (token.kind === 'br') continue
        if (token.speedCps === Number.POSITIVE_INFINITY) {
          leadingInstant += 1
        } else {
          break
        }
      }
      return leadingInstant
    }, [dialogue.instantReveal, tokens, totalUnits])

    // Key typewriter state by commitId so post-dialogue waits or unrelated
    // state updates never re-trigger the reveal animation.
    const [revealState, setRevealState] = useState<{
      commitId: number
      count: number
    }>(() => ({
      commitId: dialogue.commitId,
      count: initialRevealCount,
    }))

    const rafIdRef = useRef<number | null>(null)
    const shakeRafIdRef = useRef<number | null>(null)
    const revealProgressRef = useRef<{ commitId: number; count: number }>({
      commitId: dialogue.commitId,
      count: initialRevealCount,
    })
    const [shakeState, setShakeState] = useState<{
      triggerId: number
      x: number
      y: number
    }>({ triggerId: 0, x: 0, y: 0 })
    const revealedCount =
      dialogue.instantReveal || totalUnits === 0
        ? totalUnits
        : revealState.commitId === dialogue.commitId
          ? Math.min(Math.max(revealState.count, initialRevealCount), totalUnits)
          : initialRevealCount

    const isComplete = revealedCount >= totalUnits
    const isTyping = dialogue.visible && !ended && !isComplete

    useEffect(() => {
      onTypingChange?.(isTyping)
    }, [isTyping, onTypingChange])

    useImperativeHandle(
      ref,
      () => ({
        isComplete: () => isComplete,
        snapComplete: () => {
          if (rafIdRef.current !== null) {
            window.cancelAnimationFrame(rafIdRef.current)
            rafIdRef.current = null
          }
          revealProgressRef.current = {
            commitId: dialogue.commitId,
            count: totalUnits,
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

      if (revealProgressRef.current.commitId !== dialogue.commitId) {
        revealProgressRef.current = {
          commitId: dialogue.commitId,
          count: initialRevealCount,
        }
      }

      if (
        !dialogue.visible ||
        dialogue.instantReveal ||
        totalUnits === 0 ||
        initialRevealCount >= totalUnits
      ) {
        return
      }

      const unitSpeeds: number[] = []
      for (const token of tokens) {
        if (token.kind !== 'br') {
          unitSpeeds.push(token.speedCps ?? DEFAULT_CPS)
        }
      }

      let currentCount = Math.max(
        initialRevealCount,
        revealProgressRef.current.count,
      )
      if (currentCount >= totalUnits) {
        return
      }
      let fracUnit = 0
      let lastTime = performance.now()

      const tick = (now: number) => {
        const dtSec = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
        lastTime = now
        const stepped = advanceTypewriterReveal(
          unitSpeeds,
          currentCount,
          fracUnit,
          dtSec,
          DEFAULT_CPS,
        )
        fracUnit = stepped.fracUnit

        if (stepped.count > currentCount) {
          currentCount = stepped.count
          revealProgressRef.current = {
            commitId: dialogue.commitId,
            count: currentCount,
          }
          setRevealState((prev) =>
            prev.commitId === dialogue.commitId && prev.count >= currentCount
              ? prev
              : { commitId: dialogue.commitId, count: currentCount },
          )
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
    }, [
      dialogue.commitId,
      dialogue.instantReveal,
      dialogue.visible,
      initialRevealCount,
      tokens,
      totalUnits,
    ])

    const shake = dialogue.shake
    const shakeOffset =
      dialogue.visible &&
      !ended &&
      shake?.active &&
      shakeState.triggerId === shake.triggerId
        ? { x: shakeState.x, y: shakeState.y }
        : { x: 0, y: 0 }

    useEffect(() => {
      if (shakeRafIdRef.current !== null) {
        window.cancelAnimationFrame(shakeRafIdRef.current)
        shakeRafIdRef.current = null
      }

      if (
        !dialogue.visible ||
        ended ||
        !shake?.active ||
        (shake.xAmp <= 0 && shake.yAmp <= 0)
      ) {
        return
      }

      const triggerId = shake.triggerId
      const startTime = performance.now()

      const tickShake = (now: number) => {
        const elapsedSec = Math.max(0, (now - startTime) / 1000)
        if (shake.durationSec > 0 && elapsedSec >= shake.durationSec) {
          shakeRafIdRef.current = null
          setShakeState({ triggerId, x: 0, y: 0 })
          return
        }
        const next = computeMessageShakeOffset(
          elapsedSec,
          shake.cycleSec,
          shake.xAmp,
          shake.yAmp,
        )
        setShakeState((prev) =>
          prev.triggerId === triggerId && prev.x === next.x && prev.y === next.y
            ? prev
            : { triggerId, x: next.x, y: next.y },
        )
        shakeRafIdRef.current = window.requestAnimationFrame(tickShake)
      }

      shakeRafIdRef.current = window.requestAnimationFrame(tickShake)

      return () => {
        if (shakeRafIdRef.current !== null) {
          window.cancelAnimationFrame(shakeRafIdRef.current)
          shakeRafIdRef.current = null
        }
      }
    }, [
      dialogue.visible,
      ended,
      shake?.active,
      shake?.triggerId,
      shake?.cycleSec,
      shake?.xAmp,
      shake?.yAmp,
      shake?.durationSec,
    ])

    if (ended) {
      return (
        <div
          className="dialogue-panel dialogue-ended"
          data-testid="dialogue-ended"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="dialogue-ended-title">
            {labels?.scriptEnd ?? '—— End of Script ——'}
          </div>
          <div className="dialogue-ended-actions">
            {onReplayScript && (
              <button type="button" onClick={onReplayScript}>
                {labels?.replay ?? 'Replay'}
              </button>
            )}
            {onNextScript && (
              <button type="button" onClick={onNextScript}>
                {labels?.nextScript ?? 'Next'}
              </button>
            )}
          </div>
        </div>
      )
    }

    const hasChoices = Boolean(choices && choices.options.length > 0)
    if (hasChoices && choices) {
      const choicesClass = choices.centered
        ? 'choices-panel choices-panel--centered'
        : 'choices-panel'
      return (
        <div
          className={choicesClass}
          data-testid="choice-list"
          data-centered={choices.centered ? 'true' : 'false'}
          onClick={(e) => e.stopPropagation()}
        >
          {choices.options.map((opt, idx) => {
            const optTokens = parseDialogueTokens(opt.rawText, {
              gender: masterGender,
            })
            const renderedOption = renderDialogueTokens(
              optTokens,
              countRevealUnits(optTokens),
              { region },
            )
            return (
              <button
                key={`${choices.blockLine}-${opt.line}-${idx}`}
                type="button"
                className="choice-btn"
                data-testid={`choice-option-${idx + 1}`}
                data-choice-index={opt.index ?? ''}
                data-choice-route={opt.routeId ?? ''}
                onClick={(e) => {
                  e.stopPropagation()
                  onSelectChoice?.(idx)
                }}
              >
                {renderedOption}
              </button>
            )
          })}
        </div>
      )
    }

    if (!dialogue.visible && waitingTouch) {
      return (
        <div
          className="dialogue-panel dialogue-touch-hint"
          data-testid="dialogue-touch-hint"
          onClick={(e) => {
            e.stopPropagation()
            onAdvanceClick?.()
          }}
        >
          <span>{labels?.tapToContinue ?? 'Click or press Space to continue'}</span>
        </div>
      )
    }

    if (!dialogue.visible) {
      return null
    }

    const renderedSpeaker =
      speakerTokens.length > 0
        ? renderDialogueTokens(speakerTokens, countRevealUnits(speakerTokens), {
            region,
          })
        : null
    const renderedBody = renderDialogueTokens(tokens, revealedCount, { region })

    const isShaking = shakeOffset.x !== 0 || shakeOffset.y !== 0
    const align = dialogue.align ?? 'bottom'
    const windowMode = dialogue.windowMode ?? 'normal'
    const talkNameBack = dialogue.talkNameBack ?? null
    const panelClasses = [
      'dialogue-panel',
      align === 'top' ? 'dialogue-panel--pos-top' : 'dialogue-panel--pos-bottom',
      windowMode === 'cinema' ? 'dialogue-panel--cinema' : '',
      windowMode === 'cinemaWithBase' ? 'dialogue-panel--cinema-with-base' : '',
    ]
      .filter(Boolean)
      .join(' ')

    return (
      <div
        className={panelClasses}
        data-testid="dialogue-box"
        data-commit-id={dialogue.commitId}
        data-revealed={revealedCount}
        data-total={totalUnits}
        data-complete={isComplete ? 'true' : 'false'}
        data-message-align={align}
        data-window-mode={windowMode}
        data-talk-name-back={talkNameBack ?? ''}
        data-shake-active={isShaking ? 'true' : 'false'}
        data-shake-offset={`${shakeOffset.x},${shakeOffset.y}`}
        data-speed-forced-normal={
          dialogue.messageSpeedForcedNormal ? 'true' : 'false'
        }
        style={
          isShaking
            ? {
                translate: `calc(${shakeOffset.x}px * var(--ui-scale, 1)) calc(${shakeOffset.y}px * var(--ui-scale, 1))`,
              }
            : undefined
        }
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
          <div className="dialogue-header">
            <div
              className={
                talkNameBack
                  ? 'dialogue-speaker dialogue-speaker--custom-back'
                  : 'dialogue-speaker'
              }
              data-testid="dialogue-speaker"
              data-talk-name-back={talkNameBack ?? ''}
            >
              {renderedSpeaker}
            </div>
          </div>
        )}
        <div className="dialogue-body" data-testid="dialogue-text">
          {renderedBody}
        </div>
        {isComplete && awaitingAdvance && dialogue.turnPageEnabled !== false && (
          <span
            className="dialogue-turn-page"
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
