import { useEffect, useRef } from 'react'
import type { ParsedScript } from '../core/types.ts'
import type { PlayerSettings } from '../services/storage.ts'

interface UsePlayerControlsOptions {
  parsedScript: ParsedScript | null
  loading: boolean
  step: number
  isEnded: boolean
  isChoicePaused: boolean
  isDialogueTyping: boolean
  showSelector: boolean
  showHistory: boolean
  showSettings: boolean
  uiHidden: boolean
  settings: PlayerSettings
  setSettings: React.Dispatch<React.SetStateAction<PlayerSettings>>
  setShowHistory: React.Dispatch<React.SetStateAction<boolean>>
  setShowSettings: React.Dispatch<React.SetStateAction<boolean>>
  setShowSelector: React.Dispatch<React.SetStateAction<boolean>>
  setShowDebug: React.Dispatch<React.SetStateAction<boolean>>
  setUiHidden: React.Dispatch<React.SetStateAction<boolean>>
  handleAdvance: () => void
  handlePrevStep: () => void
}

/**
 * Coordinates player Auto-Play timer cadence and global keyboard shortcuts
 * (`Space`/`Enter`/`ArrowRight` advance, `ArrowLeft` prev, `H` history, `A` auto,
 * `M` mute, `D` debug, `Escape` close modals/restore UI).
 */
export function usePlayerControls({
  parsedScript,
  loading,
  step,
  isEnded,
  isChoicePaused,
  isDialogueTyping,
  showSelector,
  showHistory,
  showSettings,
  uiHidden,
  settings,
  setSettings,
  setShowHistory,
  setShowSettings,
  setShowSelector,
  setShowDebug,
  setUiHidden,
  handleAdvance,
  handlePrevStep,
}: UsePlayerControlsOptions): void {
  const autoTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
    const canAutoAdvance =
      settings.autoPlay &&
      Boolean(parsedScript) &&
      !loading &&
      !showSelector &&
      !showHistory &&
      !showSettings &&
      !uiHidden &&
      !isEnded &&
      !isChoicePaused &&
      !isDialogueTyping

    if (!canAutoAdvance) return

    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null
      handleAdvance()
    }, settings.autoDelayMs)

    return () => {
      if (autoTimerRef.current !== null) {
        window.clearTimeout(autoTimerRef.current)
        autoTimerRef.current = null
      }
    }
  }, [
    handleAdvance,
    isDialogueTyping,
    isChoicePaused,
    isEnded,
    parsedScript,
    settings.autoDelayMs,
    settings.autoPlay,
    showHistory,
    showSelector,
    showSettings,
    loading,
    step,
    uiHidden,
  ])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return
      }
      if (e.key === 'Escape') {
        if (showHistory) setShowHistory(false)
        else if (showSettings) setShowSettings(false)
        else if (showSelector && parsedScript) setShowSelector(false)
        else if (uiHidden) setUiHidden(false)
        return
      }
      if (showSelector || showHistory || showSettings) return

      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault()
        handleAdvance()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        handlePrevStep()
      } else if (e.key === 'h' || e.key === 'H') {
        setShowHistory((v) => !v)
      } else if (e.key === 'a' || e.key === 'A') {
        setSettings((prev) => ({ ...prev, autoPlay: !prev.autoPlay }))
      } else if (e.key === 'm' || e.key === 'M') {
        setSettings((prev) => ({ ...prev, muted: !prev.muted }))
      } else if (e.key === 'd' || e.key === 'D') {
        setShowDebug((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleAdvance,
    handlePrevStep,
    parsedScript,
    setSettings,
    setShowDebug,
    setShowHistory,
    setShowSelector,
    setShowSettings,
    setUiHidden,
    showHistory,
    showSelector,
    showSettings,
    uiHidden,
  ])
}
