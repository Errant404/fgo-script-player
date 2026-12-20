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
import { ChapterSelector } from './components/ChapterSelector.tsx'
import { DebugInspector } from './components/DebugInspector.tsx'
import { DialogueBox, type DialogueBoxHandle } from './components/DialogueBox.tsx'
import { HistoryDrawer } from './components/HistoryDrawer.tsx'
import { AudioEngine } from './core/audio.ts'
import { AssetLoader } from './core/loader.ts'
import { commandRegistry } from './core/registry.ts'
import { ScriptRuntime } from './core/runtime.ts'
import {
  VALID_REGIONS,
  type AudioTelemetry,
  type Region,
  type RuntimeState,
} from './core/types.ts'
import { usePlayerControls } from './hooks/usePlayerControls.ts'
import {
  useScriptLoader,
  type InitialUrlParams,
} from './hooks/useScriptLoader.ts'
import { getMessages, REGION_LABELS } from './i18n/index.ts'
import {
  PixiStage,
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from './renderer/PixiStage.ts'
import {
  clearAtlasApiCache,
  stripQuestTitleMarkup,
} from './services/atlasApi.ts'
import {
  loadSettings,
  saveSettings,
  type PlayerSettings,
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
  const [forceLandscape, setForceLandscape] = useState<boolean>(false)
  const [rendererType, setRendererType] = useState<string>('uninitialized')
  const [stageReady, setStageReady] = useState<boolean>(false)

  const stageOuterRef = useRef<HTMLDivElement | null>(null)
  const stageHostRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<PixiStage | null>(null)
  const dialogueBoxRef = useRef<DialogueBoxHandle | null>(null)

  const services = useMemo(() => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, initialUrl.region ?? settings.region)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.setMasterGender(settings.masterGender)
    runtime.setLookaheadSteps(2)
    return { loader, audio, runtime }
    // Create engine services once for the lifetime of the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [state, setState] = useState<RuntimeState>(() =>
    services.runtime.getState(),
  )
  const closeOverlaysOnLoad = useCallback(() => {
    setShowSelector(false)
    setShowHistory(false)
  }, [])

  const {
    selection,
    parsedScript,
    lastProgress,
    loadScript,
    handleChangeRegion,
  } = useScriptLoader({
    initialUrl,
    initialSettingsRegion: settings.region,
    stageReady,
    showDebug,
    state,
    services,
    setSettings,
    onAfterSelectScript: closeOverlaysOnLoad,
  })

  const getAudioTelemetry = useCallback(
    () => services.audio.getTelemetry(),
    [services.audio],
  )
  const handleCloseDebug = useCallback(() => setShowDebug(false), [])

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

  // Detect touch-mobile portrait viewport and force 90deg landscape rotation.
  // Desktop narrow windows (fine pointer) stay un-rotated; active text inputs
  // freeze orientation flips so soft-keyboard resize never spins the viewport.
  useEffect(() => {
    const checkOrientation = () => {
      const vv = window.visualViewport
      const w = vv ? vv.width : window.innerWidth
      const h = vv ? vv.height : window.innerHeight
      const isTouchMobile =
        (window.matchMedia?.('(pointer: coarse)').matches ||
          window.matchMedia?.('(any-pointer: coarse)').matches) ??
        false
      const activeTag = document.activeElement?.tagName
      const isTypingInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA'

      let nextForceLandscape = isTouchMobile && h > w && Math.min(w, h) <= 900
      if (isTypingInput) {
        setForceLandscape((prev) => {
          nextForceLandscape = prev
          return prev
        })
      } else {
        setForceLandscape(nextForceLandscape)
      }

      const effW = nextForceLandscape ? h : w
      const effH = nextForceLandscape ? w : h
      const viewportScale = Math.min(
        effW / STAGE_WIDTH_STANDARD,
        effH / STAGE_HEIGHT,
      )
      setBarScale(Math.min(1.45, Math.max(0.85, viewportScale * 0.85)))
    }
    checkOrientation()
    window.addEventListener('resize', checkOrientation)
    window.addEventListener('orientationchange', checkOrientation)
    window.visualViewport?.addEventListener('resize', checkOrientation)
    return () => {
      window.removeEventListener('resize', checkOrientation)
      window.removeEventListener('orientationchange', checkOrientation)
      window.visualViewport?.removeEventListener('resize', checkOrientation)
    }
  }, [])

  // Compute responsive stage scale from un-rotated local layout dimensions so
  // CSS `rotate(90deg)` in `.force-landscape` does not swap width and height.
  const logicalWidth = state.fullScreen
    ? STAGE_WIDTH_FULLSCREEN
    : STAGE_WIDTH_STANDARD
  const logicalHeight = STAGE_HEIGHT

  useEffect(() => {
    const outer = stageOuterRef.current
    if (!outer) return
    const recompute = () => {
      const boxW = outer.clientWidth
      const boxH = outer.clientHeight
      if (boxW <= 0 || boxH <= 0) return
      const nextScale = Math.min(boxW / logicalWidth, boxH / logicalHeight)
      setStageScale(nextScale > 0 ? nextScale : 1)
    }
    recompute()
    const ro = new ResizeObserver(recompute)
    ro.observe(outer)
    window.addEventListener('resize', recompute)
    window.addEventListener('orientationchange', recompute)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', recompute)
      window.removeEventListener('orientationchange', recompute)
    }
  }, [logicalWidth, logicalHeight, showDebug, uiHidden, forceLandscape])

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

  const prevPlaylistItem = useMemo(() => {
    if (!selection?.playlist || playlistIndex <= 0) return null
    return selection.playlist[playlistIndex - 1] ?? null
  }, [playlistIndex, selection])

  const nextPlaylistItem = useMemo(() => {
    if (!selection?.playlist || playlistIndex === -1) return null
    return selection.playlist[playlistIndex + 1] ?? null
  }, [playlistIndex, selection])

  const navigateToPlaylistItem = useCallback(
    (item: NonNullable<typeof nextPlaylistItem>) => {
      if (!selection?.playlist) return
      loadScript({
        region: selection.region,
        warId: selection.warId,
        warName: selection.warName,
        playlist: selection.playlist,
        scriptId: item.scriptId,
        scriptUrl: item.scriptUrl,
        questId: item.questId,
        questName: item.questName,
        spotId: item.spotId,
        resumeStep: 1,
      })
    },
    [loadScript, selection],
  )

  const handleGoPrevPlaylist = useCallback(() => {
    if (prevPlaylistItem) navigateToPlaylistItem(prevPlaylistItem)
  }, [navigateToPlaylistItem, prevPlaylistItem])

  const handleGoNextPlaylist = useCallback(() => {
    if (nextPlaylistItem) navigateToPlaylistItem(nextPlaylistItem)
  }, [navigateToPlaylistItem, nextPlaylistItem])

  usePlayerControls({
    parsedScript,
    loading: state.loading,
    step: state.step,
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
  })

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

  const shellClassName = forceLandscape
    ? settings.landscapeDirection === 'ccw'
      ? 'app-shell force-landscape force-landscape-ccw'
      : 'app-shell force-landscape'
    : 'app-shell'

  return (
    <div className={shellClassName} style={shellStyle}>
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
              data-testid="btn-prev-script"
              onClick={handleGoPrevPlaylist}
              disabled={!prevPlaylistItem || state.loading}
              title={
                prevPlaylistItem
                  ? stripQuestTitleMarkup(prevPlaylistItem.questName)
                  : undefined
              }
            >
              {t.prevScript}
            </button>
            <button
              type="button"
              data-testid="btn-next-script"
              onClick={handleGoNextPlaylist}
              disabled={!nextPlaylistItem || state.loading}
              title={
                nextPlaylistItem
                  ? stripQuestTitleMarkup(nextPlaylistItem.questName)
                  : undefined
              }
            >
              {t.nextScript}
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
            {forceLandscape && (
              <button
                type="button"
                data-testid="btn-flip-landscape"
                title={t.flipLandscape}
                aria-label={t.flipLandscape}
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    landscapeDirection:
                      prev.landscapeDirection === 'ccw' ? 'cw' : 'ccw',
                  }))
                }
              >
                ↻
              </button>
            )}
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
            getAudioTelemetry={getAudioTelemetry}
            rendererType={rendererType}
            onSeekToLine={handleSeekToLine}
            onClose={handleCloseDebug}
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
