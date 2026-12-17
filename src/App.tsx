import './commands/index.ts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DialogueBox, type DialogueBoxHandle } from './components/DialogueBox.tsx'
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
import { PixiStage } from './renderer/PixiStage.ts'

interface UrlParams {
  region: Region
  scriptId: string
  step: number
  debug: boolean
}

const DEFAULT_SCRIPT_ID = '0100000010'

function parseUrlParams(): UrlParams {
  const params = new URLSearchParams(window.location.search)
  const rawRegion = (params.get('region') ?? 'JP').toUpperCase()
  const region: Region = (VALID_REGIONS as readonly string[]).includes(rawRegion)
    ? (rawRegion as Region)
    : 'JP'
  const scriptId = params.get('script')?.trim() || DEFAULT_SCRIPT_ID
  const rawStep = Number.parseInt(params.get('step') ?? '1', 10)
  const step = Number.isFinite(rawStep) && rawStep >= 1 ? rawStep : 1
  const debug = params.get('debug') === '1'
  return { region, scriptId, step, debug }
}

function syncUrlParams(params: UrlParams): void {
  const url = new URL(window.location.href)
  url.searchParams.set('region', params.region)
  url.searchParams.set('script', params.scriptId)
  url.searchParams.set('step', String(Math.max(1, params.step)))
  if (params.debug) {
    url.searchParams.set('debug', '1')
  } else {
    url.searchParams.delete('debug')
  }
  window.history.replaceState(null, '', url.toString())
}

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

type InspectorTab = 'source' | 'state' | 'gaps'

export function App() {
  const initialParams = useMemo(() => parseUrlParams(), [])

  const [region] = useState<Region>(initialParams.region)
  const [scriptId] = useState<string>(initialParams.scriptId)
  const [debugOpen, setDebugOpen] = useState<boolean>(initialParams.debug)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('source')
  const [onlyGaps, setOnlyGaps] = useState<boolean>(false)
  const [parsedScript, setParsedScript] = useState<ParsedScript | null>(null)
  const [copied, setCopied] = useState<boolean>(false)

  const stageHostRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<PixiStage | null>(null)
  const dialogueBoxRef = useRef<DialogueBoxHandle | null>(null)
  const activeSourceLineRef = useRef<HTMLDivElement | null>(null)
  const [rendererType, setRendererType] = useState<string>('uninitialized')
  const [stageReady, setStageReady] = useState<boolean>(false)

  const services = useMemo(() => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, initialParams.region)
    const runtime = new ScriptRuntime(audio, loader, null)
    return { loader, audio, runtime }
  }, [initialParams.region])

  const [state, setState] = useState<RuntimeState>(() =>
    services.runtime.getState(),
  )
  const [liveAudio, setLiveAudio] = useState<AudioTelemetry>(() =>
    services.audio.getTelemetry(),
  )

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
    if (!debugOpen) return
    const timer = window.setInterval(() => {
      setLiveAudio(services.audio.getTelemetry())
    }, 200)
    return () => window.clearInterval(timer)
  }, [debugOpen, services.audio])

  // Load initial script and seek to URL step once the PixiJS stage is mounted.
  useEffect(() => {
    if (!stageReady) return
    const controller = new AbortController()
    services.audio.setDefaultRegion(region)
    services.runtime.setLoading(true, null)

    void services.loader
      .loadScript(region, scriptId, controller.signal)
      .then(async (rawText) => {
        if (controller.signal.aborted) return
        const parsed = parseScript(rawText, region, scriptId)
        setParsedScript(parsed)
        services.runtime.loadParsedScript(parsed)
        services.runtime.setLoading(false, null)
        await services.runtime.seekToStep(initialParams.step)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const msg = err instanceof Error ? err.message : String(err)
        services.runtime.setLoading(false, msg)
      })

    return () => controller.abort()
  }, [region, scriptId, initialParams.step, services, stageReady])

  // Keep URL query params synchronized via history.replaceState.
  useEffect(() => {
    syncUrlParams({
      region,
      scriptId,
      step: Math.max(1, state.step),
      debug: debugOpen,
    })
  }, [region, scriptId, state.step, debugOpen])

  // Smoothly scroll Source tab to active line range.
  useEffect(() => {
    if (debugOpen && inspectorTab === 'source' && activeSourceLineRef.current) {
      activeSourceLineRef.current.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      })
    }
  }, [debugOpen, inspectorTab, state.sourceRange])

  const handleNext = useCallback(() => {
    if (state.loading || state.pauseReason === 'end') return
    void services.audio.resumeOnUserGesture()
    void services.runtime.nextStep()
  }, [services, state.loading, state.pauseReason])

  const handleStageClick = useCallback(() => {
    if (state.loading) return
    void services.audio.resumeOnUserGesture()
    if (state.dialogue.visible && dialogueBoxRef.current && !dialogueBoxRef.current.isComplete()) {
      dialogueBoxRef.current.snapComplete()
      return
    }
    if (state.pauseReason === 'end') return
    void services.runtime.nextStep()
  }, [services, state.dialogue.visible, state.loading, state.pauseReason])

  const handlePrev = useCallback(() => {
    void services.audio.resumeOnUserGesture()
    void services.runtime.prevStep()
  }, [services])

  const handleReplay = useCallback(() => {
    void services.audio.resumeOnUserGesture()
    void services.runtime.seekToStep(1)
  }, [services])

  const handleToggleMute = useCallback(() => {
    services.audio.setMuted(!liveAudio.muted)
    setLiveAudio(services.audio.getTelemetry())
  }, [liveAudio.muted, services.audio])

  const handleCopyUrl = useCallback(() => {
    void navigator.clipboard?.writeText(window.location.href)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }, [])

  const gapLineSet = useMemo(
    () => new Set(state.gaps.map((g) => g.line)),
    [state.gaps],
  )

  const atlasDbUrl = `https://apps.atlasacademy.io/db/${region}/script/${scriptId}`
  const registeredCommands = useMemo(() => commandRegistry.listNames(), [])

  return (
    <div className="app-shell">
      <header className="top-bar">
        <span className="script-label" data-testid="status-script">
          {region} · {scriptId}
        </span>
        <div className="top-controls">
          <button
            type="button"
            className="btn"
            onClick={handlePrev}
            disabled={state.loading || state.step <= 1}
            data-testid="btn-prev"
          >
            Prev
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleNext}
            disabled={state.loading || state.pauseReason === 'end'}
            data-testid="btn-next"
          >
            Next
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleReplay}
            disabled={state.loading}
            data-testid="btn-replay"
          >
            Replay
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleToggleMute}
            data-testid="btn-mute"
          >
            {liveAudio.muted ? 'Unmute' : 'Mute'}
          </button>
        </div>
      </header>

      <div className="workspace">
        <main className="player-main">
          <div
            className={`stage-canvas${state.fullScreen ? ' fullscreen-ratio' : ''}`}
            data-testid="stage-frame"
            onClick={handleStageClick}
          >
            <div ref={stageHostRef} className="pixi-host" data-testid="pixi-host" />
            <DialogueBox
              ref={dialogueBoxRef}
              dialogue={state.dialogue}
              awaitingAdvance={state.paused && state.pauseReason === 'k'}
              onAdvanceClick={handleNext}
            />
          </div>
          {state.error && <div className="error-banner">{state.error}</div>}
        </main>

        {debugOpen && (
          <aside className="inspector-pane" data-testid="debug-inspector">
            <div className="inspector-header">
              <span>Inspector</span>
              <div className="inspector-actions">
                <button
                  type="button"
                  className="inspector-action"
                  onClick={handleCopyUrl}
                >
                  {copied ? 'Copied' : 'Copy URL'}
                </button>
                <a
                  className="inspector-action"
                  href={atlasDbUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Atlas DB
                </a>
                <button
                  type="button"
                  className="inspector-action"
                  onClick={() => setDebugOpen(false)}
                  aria-label="Close Inspector"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="inspector-tabs">
              <button
                type="button"
                className={`tab-btn${inspectorTab === 'source' ? ' active' : ''}`}
                onClick={() => setInspectorTab('source')}
              >
                Source
              </button>
              <button
                type="button"
                className={`tab-btn${inspectorTab === 'state' ? ' active' : ''}`}
                onClick={() => setInspectorTab('state')}
              >
                State
              </button>
              <button
                type="button"
                className={`tab-btn${inspectorTab === 'gaps' ? ' active' : ''}`}
                onClick={() => setInspectorTab('gaps')}
              >
                Gaps ({state.gaps.length})
              </button>
            </div>

            <div className="inspector-body">
              {inspectorTab === 'source' && parsedScript && (
                <div>
                  {parsedScript.lines.map((lineText, idx) => {
                    const lineNum = idx + 1
                    const isActive =
                      state.sourceRange !== null &&
                      lineNum >= state.sourceRange[0] &&
                      lineNum <= state.sourceRange[1]
                    const isFirstActive =
                      state.sourceRange !== null &&
                      lineNum === state.sourceRange[0]
                    return (
                      <div
                        key={lineNum}
                        ref={isFirstActive ? activeSourceLineRef : undefined}
                        className={`source-line${isActive ? ' active' : ''}`}
                        onClick={() => {
                          void services.runtime.seekToLine(lineNum)
                        }}
                      >
                        <span className="source-ln">{lineNum}</span>
                        <span>{lineText || ' '}</span>
                      </div>
                    )
                  })}
                </div>
              )}

              {inspectorTab === 'state' && (
                <div>
                  <div className="state-section">
                    <div className="state-label">Audio</div>
                    <pre className="state-pre" data-testid="audio-telemetry">
                      {JSON.stringify(liveAudio, null, 2)}
                    </pre>
                  </div>
                  <div className="state-section">
                    <div className="state-label">Stage (PixiJS v8 {rendererType})</div>
                    <pre className="state-pre">
                      {JSON.stringify(
                        {
                          logicalSize: state.fullScreen
                            ? '1344x576'
                            : '1024x576',
                          fullScreen: state.fullScreen,
                          background: state.background,
                          fade: state.fade,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </div>
                  <div className="state-section">
                    <div className="state-label">
                      Characters ({Object.keys(state.characters).length})
                    </div>
                    <pre className="state-pre">
                      {JSON.stringify(state.characters, null, 2)}
                    </pre>
                  </div>
                  <div className="state-section">
                    <div className="state-label">Runtime</div>
                    <pre className="state-pre">
                      {JSON.stringify(
                        {
                          pauseReason: state.pauseReason,
                          registeredCommands,
                          dialogue: state.dialogue,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </div>
                </div>
              )}

              {inspectorTab === 'gaps' && (
                <div>
                  <label style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={onlyGaps}
                      onChange={(e) => setOnlyGaps(e.target.checked)}
                    />
                    Only gaps
                  </label>
                  {onlyGaps
                    ? state.gaps.map((g) => (
                        <div
                          key={`${g.line}:${g.raw}`}
                          className="source-line"
                          onClick={() => {
                            void services.runtime.seekToLine(g.line)
                          }}
                        >
                          <span className="source-ln">{g.line}</span>
                          <span>
                            {g.raw} ({g.reason})
                          </span>
                        </div>
                      ))
                    : parsedScript?.lines.map((lineText, idx) => {
                        const lineNum = idx + 1
                        const isGap = gapLineSet.has(lineNum)
                        return (
                          <div
                            key={lineNum}
                            className="source-line"
                            style={isGap ? { color: '#f87171' } : undefined}
                            onClick={() => {
                              void services.runtime.seekToLine(lineNum)
                            }}
                          >
                            <span className="source-ln">{lineNum}</span>
                            <span>{lineText || ' '}</span>
                          </div>
                        )
                      })}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      <footer className="status-bar">
        <div className="status-left">
          <span data-testid="status-step">
            Step {state.step} · PC {state.pc}/{state.totalNodes}
          </span>
          <span>Cache {services.loader.getCachedCount()}</span>
        </div>
        <button
          type="button"
          className="status-btn"
          onClick={() => setDebugOpen((prev) => !prev)}
          data-testid="btn-debug-toggle"
        >
          Debug
        </button>
      </footer>
    </div>
  )
}

export default App
