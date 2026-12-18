import './commands/index.ts'
import './App.css'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import {
  ChapterSelector,
  type ScriptSelection,
} from './components/ChapterSelector.tsx'
import { DebugInspector } from './components/DebugInspector.tsx'
import { DialogueBox, type DialogueBoxHandle } from './components/DialogueBox.tsx'
import { HistoryDrawer } from './components/HistoryDrawer.tsx'
import { AudioEngine } from './core/audio.ts'
import { AssetLoader } from './core/loader.ts'
import { parseScript } from './core/parser.ts'
import { commandRegistry } from './core/registry.ts'
import { ScriptRuntime } from './core/runtime.ts'
import {
  VALID_REGIONS,
  type AudioTelemetry,
  type ParsedScript,
  type Region,
  type RuntimeState,
} from './core/types.ts'
import { getMessages, REGION_LABELS } from './i18n/index.ts'
import {
  PixiStage,
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from './renderer/PixiStage.ts'
import {
  buildWarPlaylist,
  clearAtlasApiCache,
  fetchScriptMeta,
  fetchWarDetail,
  stripQuestTitleMarkup,
} from './services/atlasApi.ts'
import {
  loadLastProgress,
  loadSettings,
  saveLastProgress,
  saveSettings,
  type PlayerSettings,
  type SavedProgress,
} from './services/storage.ts'
import { REGIONS } from './types/atlas.ts'

declare global {
  interface Window {
    __FGO_PLAYER__?: {
      runtime: ScriptRuntime
      audio: AudioEngine
      stage: PixiStage
      loader: AssetLoader
      getState: () => RuntimeState
      getAudioTelemetry: () => AudioTelemetry
      listRegisteredCommands: () => string[]
    }
  }
}

interface InitialUrlParams {
  region: Region | null
  scriptId: string | null
  step: number
  debug: boolean
}

function parseInitialUrl(): InitialUrlParams {
  if (typeof window === 'undefined') {
    return { region: null, scriptId: null, step: 1, debug: false }
  }
  const params = new URLSearchParams(window.location.search)
  const rawRegion = params.get('region')?.toUpperCase() ?? ''
  const region = (VALID_REGIONS as readonly string[]).includes(rawRegion)
    ? (rawRegion as Region)
    : null
  const scriptId = params.get('script')?.trim() || null
  const rawStep = Number.parseInt(params.get('step') ?? '1', 10)
  const step = Number.isFinite(rawStep) && rawStep >= 1 ? rawStep : 1
  const debug = params.get('debug') === '1'
  return { region, scriptId, step, debug }
}

export function App() {
  const initialUrl = useMemo(() => parseInitialUrl(), [])

  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings())
  const [savedProgress] = useState<SavedProgress | null>(() =>
    loadLastProgress(),
  )

  const [selection, setSelection] = useState<ScriptSelection | null>(() =>
    initialUrl.scriptId
      ? {
          region: initialUrl.region ?? loadSettings().region,
          scriptId: initialUrl.scriptId,
          resumeStep: initialUrl.step,
        }
      : null,
  )
  const [parsedScript, setParsedScript] = useState<ParsedScript | null>(null)
  const [showSelector, setShowSelector] = useState<boolean>(
    () => !initialUrl.scriptId,
  )
  const [showHistory, setShowHistory] = useState<boolean>(false)
  const [showSettings, setShowSettings] = useState<boolean>(false)
  const [showDebug, setShowDebug] = useState<boolean>(initialUrl.debug)
  const [uiHidden, setUiHidden] = useState<boolean>(false)
  const [isDialogueTyping, setIsDialogueTyping] = useState<boolean>(false)

  const [stageScale, setStageScale] = useState<number>(1)
  const [barScale, setBarScale] = useState<number>(1)
  const [rendererType, setRendererType] = useState<string>('uninitialized')
  const [stageReady, setStageReady] = useState<boolean>(false)

  const stageOuterRef = useRef<HTMLDivElement | null>(null)
  const stageHostRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<PixiStage | null>(null)
  const dialogueBoxRef = useRef<DialogueBoxHandle | null>(null)
  const autoTimerRef = useRef<number | null>(null)
  const loadAbortRef = useRef<AbortController | null>(null)
  const selectionRef = useRef<ScriptSelection | null>(selection)
  useEffect(() => {
    selectionRef.current = selection
  }, [selection])

  const services = useMemo(() => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, initialUrl.region ?? settings.region)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.setMasterGender(settings.masterGender)
    return { loader, audio, runtime }
    // Create engine services once for the lifetime of the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [state, setState] = useState<RuntimeState>(() =>
    services.runtime.getState(),
  )
  const [liveAudio, setLiveAudio] = useState<AudioTelemetry>(() =>
    services.audio.getTelemetry(),
  )

  const activeRegion: Region = selection?.region ?? settings.region
  const t = getMessages(activeRegion)

  // Persist settings and sync audio engine volumes/mute.
  useEffect(() => {
    saveSettings(settings)
    services.audio.setMuted(settings.muted)
    services.audio.setBgmVolume(settings.bgmVolume)
    services.audio.setSeVolume(settings.seVolume)
    services.audio.setVoiceVolume(settings.voiceVolume)
    services.runtime.setMasterGender(settings.masterGender)
  }, [settings, services.audio, services.runtime])

  // Mount PixiJS v8 WebGL2 stage (StrictMode-safe: fresh PixiStage per mount).
  useEffect(() => {
    const host = stageHostRef.current
    if (!host) return
    let active = true
    const stage = new PixiStage()
    stageRef.current = stage

    window.__FGO_PLAYER__ = {
      runtime: services.runtime,
      audio: services.audio,
      stage,
      loader: services.loader,
      getState: () => services.runtime.getState(),
      getAudioTelemetry: () => services.audio.getTelemetry(),
      listRegisteredCommands: () => commandRegistry.listNames(),
    }

    void stage.init(host).then(() => {
      if (!active) return
      setRendererType(stage.rendererType)
      services.runtime.attachStage(stage)
      setStageReady(true)
    })

    const unsubscribe = services.runtime.subscribe((next) => {
      setState(next)
      setLiveAudio(next.audio)
    })

    const onUserGesture = () => {
      void services.audio.resumeOnUserGesture()
    }
    window.addEventListener('pointerdown', onUserGesture, { passive: true })
    window.addEventListener('keydown', onUserGesture, { passive: true })

    return () => {
      active = false
      setStageReady(false)
      unsubscribe()
      window.removeEventListener('pointerdown', onUserGesture)
      window.removeEventListener('keydown', onUserGesture)
      services.runtime.attachStage(null)
      stage.destroy()
      if (stageRef.current === stage) {
        stageRef.current = null
      }
      services.audio.stopAll()
      delete window.__FGO_PLAYER__
    }
  }, [services])

  // Poll live AnalyserNode audio telemetry while debug panel is open.
  useEffect(() => {
    if (!showDebug) return
    const timer = window.setInterval(() => {
      setLiveAudio(services.audio.getTelemetry())
    }, 200)
    return () => window.clearInterval(timer)
  }, [showDebug, services.audio])

  // Compute responsive stage scale & toolbar scale from stage outer container.
  const logicalWidth = state.fullScreen
    ? STAGE_WIDTH_FULLSCREEN
    : STAGE_WIDTH_STANDARD
  const logicalHeight = STAGE_HEIGHT

  useEffect(() => {
    const outer = stageOuterRef.current
    if (!outer) return
    const recompute = () => {
      const rect = outer.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const nextScale = Math.min(
        rect.width / logicalWidth,
        rect.height / logicalHeight,
      )
      setStageScale(nextScale > 0 ? nextScale : 1)
      const vw = window.innerWidth
      setBarScale(vw >= 1800 ? 1.15 : vw >= 1400 ? 1.05 : 1)
    }
    recompute()
    const ro = new ResizeObserver(recompute)
    ro.observe(outer)
    window.addEventListener('resize', recompute)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', recompute)
    }
  }, [logicalWidth, logicalHeight, showDebug, uiHidden])

  // Execute async script fetch + runtime seek without synchronous React state updates.
  const executeScriptLoad = useCallback(
    (sel: ScriptSelection) => {
      loadAbortRef.current?.abort()
      const controller = new AbortController()
      loadAbortRef.current = controller

      services.audio.setDefaultRegion(sel.region)
      services.runtime.setLoading(true, null)

      const targetStep = Math.max(1, sel.resumeStep ?? 1)

      void services.loader
        .loadScript(sel.region, sel.scriptId, controller.signal, sel.scriptUrl)
        .then(async (rawText) => {
          if (controller.signal.aborted) return
          const parsed = parseScript(rawText, sel.region, sel.scriptId)
          setParsedScript(parsed)
          services.runtime.loadParsedScript(parsed)
          if (targetStep > 1) {
            await services.runtime.seekToStep(targetStep, {
              instantTarget: true,
              silent: true,
            })
            if (controller.signal.aborted) return
            if (services.runtime.getState().loading) {
              services.runtime.setLoading(false, null)
            }
          } else {
            services.runtime.setLoading(false, null)
            await services.runtime.seekToStep(1)
          }

          // Enrich quest name / war playlist in the background when loaded via URL or direct ID.
          if (!sel.playlist && !sel.questName) {
            void fetchScriptMeta(sel.region, sel.scriptId, controller.signal)
              .then(async (meta) => {
                if (controller.signal.aborted || !meta?.quests?.length) return
                const q = meta.quests[0]
                let playlist = sel.playlist
                try {
                  const war = await fetchWarDetail(
                    sel.region,
                    q.warId,
                    controller.signal,
                  )
                  playlist = buildWarPlaylist(
                    war,
                    sel.scriptId,
                    q.type,
                    q.id,
                  )
                } catch {
                  // Optional metadata enrichment; ignore errors.
                }
                if (controller.signal.aborted) return
                setSelection((prev) =>
                  prev &&
                  prev.region === sel.region &&
                  prev.scriptId === sel.scriptId
                    ? {
                        ...prev,
                        warId: prev.warId ?? q.warId,
                        warName: prev.warName ?? q.warLongName,
                        questId: prev.questId ?? q.id,
                        questName:
                          prev.questName ?? stripQuestTitleMarkup(q.name),
                        spotId: prev.spotId ?? q.spotId,
                        playlist: prev.playlist ?? playlist,
                      }
                    : prev,
                )
              })
              .catch(() => {})
          }
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          const msg = err instanceof Error ? err.message : String(err)
          services.runtime.setLoading(false, msg)
        })
    },
    [services],
  )

  // Load a script selection through AssetLoader + ScriptRuntime.
  const loadScript = useCallback(
    (sel: ScriptSelection) => {
      setSelection(sel)
      setShowSelector(false)
      setShowHistory(false)
      executeScriptLoad(sel)
    },
    [executeScriptLoad],
  )

  // Initial URL script load once PixiJS stage is mounted (StrictMode-safe).
  const initialRegion = useMemo(
    () => initialUrl.region ?? loadSettings().region,
    [initialUrl.region],
  )
  useEffect(() => {
    if (!stageReady || !initialUrl.scriptId) return
    executeScriptLoad({
      region: initialRegion,
      scriptId: initialUrl.scriptId,
      resumeStep: initialUrl.step,
    })
    return () => {
      loadAbortRef.current?.abort()
    }
  }, [stageReady, initialUrl, initialRegion, executeScriptLoad])

  // Derive latest progress and persist to localStorage whenever step changes.
  const currentProgress = useMemo<SavedProgress | null>(() => {
    if (!selection || !parsedScript || state.loading || state.step < 1) {
      return null
    }
    if (
      parsedScript.region !== selection.region ||
      parsedScript.scriptId !== selection.scriptId
    ) {
      return null
    }
    return {
      region: selection.region,
      warId: selection.warId,
      warName: selection.warName,
      spotId: selection.spotId,
      questId: selection.questId,
      questName: selection.questName,
      scriptId: selection.scriptId,
      scriptUrl: selection.scriptUrl,
      stepIndex: state.step,
      pc: state.pc,
      updatedAt: 0,
    }
  }, [selection, parsedScript, state.loading, state.step, state.pc])

  const lastProgress = currentProgress ?? savedProgress

  useEffect(() => {
    if (!currentProgress) return
    saveLastProgress({ ...currentProgress, updatedAt: Date.now() })
  }, [currentProgress])

  // Sync URL query params (?region=&script=&step=&debug=1).
  useEffect(() => {
    const url = new URL(window.location.href)
    if (
      selection &&
      parsedScript &&
      !state.loading &&
      parsedScript.region === selection.region &&
      parsedScript.scriptId === selection.scriptId
    ) {
      url.searchParams.set('region', selection.region)
      url.searchParams.set('script', selection.scriptId)
      url.searchParams.set('step', String(Math.max(1, state.step)))
    }
    if (showDebug) {
      url.searchParams.set('debug', '1')
    } else {
      url.searchParams.delete('debug')
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`
    const currUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextUrl !== currUrl) {
      window.history.replaceState(null, '', nextUrl)
    }
  }, [selection, parsedScript, state.loading, state.step, showDebug])

  const isEnded = state.pauseReason === 'end'
  const isWaitingTouch = state.pauseReason === 'wait:touch'
  const isChoicePaused =
    state.pauseReason === 'choice' && Boolean(state.choices?.options.length)

  const handleAdvance = useCallback(() => {
    if (!parsedScript || state.loading) return
    void services.audio.resumeOnUserGesture()
    if (
      state.dialogue.visible &&
      dialogueBoxRef.current &&
      !dialogueBoxRef.current.isComplete()
    ) {
      dialogueBoxRef.current.snapComplete()
      return
    }
    if (isEnded || isChoicePaused) return
    void services.runtime.nextStep()
  }, [
    isChoicePaused,
    isEnded,
    parsedScript,
    services,
    state.dialogue.visible,
    state.loading,
  ])

  const handlePrevStep = useCallback(() => {
    if (!parsedScript || state.loading || state.step <= 1) return
    void services.audio.resumeOnUserGesture()
    void services.runtime.prevStep({ instantTarget: true, silent: true })
  }, [parsedScript, services, state.loading, state.step])

  const handleNextStep = useCallback(() => {
    if (!parsedScript || state.loading || isEnded) return
    void services.audio.resumeOnUserGesture()
    void services.runtime.nextStep()
  }, [isEnded, parsedScript, services, state.loading])

  const handleReplay = useCallback(() => {
    if (!parsedScript || state.loading) return
    void services.audio.resumeOnUserGesture()
    void services.runtime.seekToStep(1)
  }, [parsedScript, services, state.loading])

  const handleRollback = useCallback(
    (step: number) => {
      setShowHistory(false)
      void services.audio.resumeOnUserGesture()
      void services.runtime.seekToStep(step, {
        instantTarget: true,
        silent: true,
      })
    },
    [services],
  )

  const handleSeekToLine = useCallback(
    (lineNumber: number) => {
      if (!parsedScript) return
      void services.audio.resumeOnUserGesture()
      void services.runtime.seekToLine(lineNumber)
    },
    [parsedScript, services],
  )

  // Playlist navigation (used on End of Script card when loaded from a War).
  const playlistIndex = useMemo(() => {
    if (!selection?.playlist) return -1
    return selection.playlist.findIndex((p) => p.scriptId === selection.scriptId)
  }, [selection])

  const nextPlaylistItem = useMemo(() => {
    if (!selection?.playlist || playlistIndex === -1) return null
    return selection.playlist[playlistIndex + 1] ?? null
  }, [playlistIndex, selection])

  const handleGoNextPlaylist = useCallback(() => {
    if (!selection?.playlist || !nextPlaylistItem) return
    loadScript({
      region: selection.region,
      warId: selection.warId,
      warName: selection.warName,
      playlist: selection.playlist,
      scriptId: nextPlaylistItem.scriptId,
      scriptUrl: nextPlaylistItem.scriptUrl,
      questId: nextPlaylistItem.questId,
      questName: nextPlaylistItem.questName,
      spotId: nextPlaylistItem.spotId,
      resumeStep: 1,
    })
  }, [loadScript, nextPlaylistItem, selection])

  const handleChangeRegion = useCallback(
    (newRegion: Region) => {
      setSettings((prev) => ({ ...prev, region: newRegion }))
      const currentSelection = selectionRef.current
      if (currentSelection) {
        loadScript({
          region: newRegion,
          scriptId: currentSelection.scriptId,
          warId: currentSelection.warId,
          warName: currentSelection.warName,
          questId: currentSelection.questId,
          questName: currentSelection.questName,
          resumeStep: Math.max(1, services.runtime.getState().step),
        })
      }
    },
    [loadScript, services.runtime],
  )

  // Auto-play timer.
  useEffect(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current)
      autoTimerRef.current = null
    }
    const canAutoAdvance =
      settings.autoPlay &&
      Boolean(parsedScript) &&
      !state.loading &&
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
    state.loading,
    state.step,
    uiHidden,
  ])

  // Keyboard shortcuts.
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
    showHistory,
    showSelector,
    showSettings,
    uiHidden,
  ])

  const shellStyle = useMemo(() => {
    const uiScale = Math.min(2.4, Math.max(0.7, stageScale))
    return {
      '--stage-scale': String(stageScale),
      '--ui-scale': String(uiScale),
      '--bar-scale': String(barScale),
    } as CSSProperties
  }, [stageScale, barScale])

  const stageCanvasStyle = useMemo(
    () =>
      ({
        width: `${Math.round(logicalWidth * stageScale)}px`,
        height: `${Math.round(logicalHeight * stageScale)}px`,
      }) as CSSProperties,
    [logicalWidth, logicalHeight, stageScale],
  )

  return (
    <div className="app-shell" style={shellStyle}>
      {/* Top minimal toolbar */}
      {!uiHidden && (
        <header className="top-bar">
          <div className="top-bar-left">
            <button
              type="button"
              data-testid="btn-chapters"
              onClick={() => setShowSelector(true)}
            >
              {t.chapters}
            </button>
            <select
              aria-label={t.region}
              data-testid="select-region"
              value={activeRegion}
              onChange={(e) => handleChangeRegion(e.target.value as Region)}
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {selection && (
              <span
                className="current-script-label"
                data-testid="status-script"
                title={selection.scriptId}
              >
                {selection.questName
                  ? `${stripQuestTitleMarkup(selection.questName)} · `
                  : ''}
                {selection.scriptId}
              </span>
            )}
          </div>

          <div className="top-bar-right">
            <button
              type="button"
              data-testid="btn-prev"
              onClick={handlePrevStep}
              disabled={!parsedScript || state.loading || state.step <= 1}
            >
              {t.prevStep}
            </button>
            <button
              type="button"
              data-testid="btn-next"
              onClick={handleNextStep}
              disabled={!parsedScript || state.loading || isEnded}
            >
              {t.nextStep}
            </button>
            <button
              type="button"
              data-testid="btn-history"
              disabled={state.autoAndBackLogEnabled === false}
              onClick={() => setShowHistory(true)}
            >
              {t.history} ({state.history.length})
            </button>
            <button
              type="button"
              data-testid="btn-auto"
              disabled={state.autoAndBackLogEnabled === false}
              className={settings.autoPlay ? 'active' : ''}
              onClick={() =>
                setSettings((prev) => ({ ...prev, autoPlay: !prev.autoPlay }))
              }
            >
              {t.auto}
            </button>
            <button
              type="button"
              data-testid="btn-mute"
              onClick={() =>
                setSettings((prev) => ({ ...prev, muted: !prev.muted }))
              }
            >
              {settings.muted ? t.unmute : t.mute}
            </button>
            <button
              type="button"
              data-testid="btn-hide-ui"
              onClick={() => setUiHidden(true)}
            >
              {t.hideUI}
            </button>
            <button
              type="button"
              data-testid="btn-settings"
              onClick={() => setShowSettings((v) => !v)}
            >
              {t.settings}
            </button>
          </div>
        </header>
      )}

      {/* Main workspace: Stage + optional split-screen Script Inspector */}
      <div className="workspace-body">
        <main className="player-main">
          {state.loading && <div className="loading-overlay">{t.loading}</div>}
          {state.error && (
            <div className="error-overlay">
              <div>
                {t.error}: {state.error}
              </div>
              <button type="button" onClick={() => setShowSelector(true)}>
                {t.chapters}
              </button>
            </div>
          )}

          <div
            ref={stageOuterRef}
            className="stage-outer"
            onClick={handleAdvance}
          >
            <div
              className="stage-canvas"
              data-testid="stage-frame"
              style={stageCanvasStyle}
            >
              <div
                ref={stageHostRef}
                className="stage-pixi-host"
                data-testid="pixi-host"
              />
            </div>
          </div>

          {!uiHidden && parsedScript && !state.loading && !state.error && (
            <DialogueBox
              ref={dialogueBoxRef}
              dialogue={state.dialogue}
              choices={state.choices}
              masterGender={settings.masterGender}
              region={activeRegion}
              awaitingAdvance={state.paused && state.pauseReason === 'k'}
              ended={isEnded}
              waitingTouch={isWaitingTouch}
              onAdvanceClick={handleAdvance}
              onSelectChoice={(idx) => {
                void services.audio.resumeOnUserGesture()
                void services.runtime.selectChoice(idx)
              }}
              onReplayScript={handleReplay}
              onNextScript={nextPlaylistItem ? handleGoNextPlaylist : undefined}
              onTypingChange={setIsDialogueTyping}
              labels={{
                tapToContinue: t.tapToContinue,
                scriptEnd: t.scriptEnd,
                nextScript: nextPlaylistItem
                  ? `${t.nextScript}: ${nextPlaylistItem.questName}`
                  : t.nextScript,
                replay: t.replay,
              }}
            />
          )}

          {uiHidden && (
            <button
              type="button"
              className="restore-ui-btn"
              data-testid="btn-show-ui"
              onClick={() => setUiHidden(false)}
            >
              {t.showUI}
            </button>
          )}
        </main>

        {showDebug && !uiHidden && (
          <DebugInspector
            script={parsedScript}
            state={state}
            liveAudio={liveAudio}
            rendererType={rendererType}
            onSeekToLine={handleSeekToLine}
            onClose={() => setShowDebug(false)}
          />
        )}
      </div>

      {/* Minimal footer status bar */}
      {!uiHidden && (
        <footer className="status-bar">
          <div className="status-bar-left">
            <span data-testid="status-step">
              {t.step}: {state.step}
              {parsedScript ? ` · PC ${state.pc}/${state.totalNodes}` : ''}
            </span>
            <span>
              {t.bufferStatus}: {services.loader.getCachedCount()}
            </span>
          </div>
          <button
            type="button"
            className="link-btn"
            data-testid="btn-debug-toggle"
            onClick={() => setShowDebug((v) => !v)}
          >
            {t.showDebug}
          </button>
        </footer>
      )}

      {/* Minimal Settings Modal */}
      {showSettings && (
        <div
          className="modal-backdrop"
          data-testid="settings-modal"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="modal-panel settings-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>{t.settings}</h2>
              <button type="button" onClick={() => setShowSettings(false)}>
                {t.close}
              </button>
            </div>
            <div className="settings-form">
              <label>
                <span>{t.region}</span>
                <select
                  value={activeRegion}
                  onChange={(e) => handleChangeRegion(e.target.value as Region)}
                >
                  {REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {REGION_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t.masterName}</span>
                <input
                  type="text"
                  value={settings.masterName}
                  placeholder={t.defaultMasterName}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      masterName: e.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>{t.masterGender}</span>
                <select
                  value={settings.masterGender}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      masterGender: e.target.value as 'male' | 'female',
                    }))
                  }
                >
                  <option value="male">{t.male}</option>
                  <option value="female">{t.female}</option>
                </select>
              </label>
              <div className="settings-actions">
                <button
                  type="button"
                  onClick={() => {
                    clearAtlasApiCache()
                    void services.loader.clearCache()
                  }}
                >
                  {t.clearCache}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chapter Selector Modal */}
      {showSelector && (
        <ChapterSelector
          region={activeRegion}
          currentSelection={selection}
          onSelectScript={loadScript}
          lastProgress={lastProgress}
          onClose={() => setShowSelector(false)}
          canClose={parsedScript !== null}
        />
      )}

      {/* History / Rollback Drawer */}
      {showHistory && (
        <HistoryDrawer
          entries={state.history}
          region={activeRegion}
          masterGender={settings.masterGender}
          onRollback={handleRollback}
          onClose={() => setShowHistory(false)}
          labels={{
            history: t.history,
            noHistory: t.noHistory,
            rollback: t.rollback,
            close: t.close,
            narration: t.narration,
            choiceSelected: t.choiceSelected,
          }}
        />
      )}
    </div>
  )
}

export default App
