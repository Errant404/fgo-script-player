import { useEffect, useMemo, useRef, useState } from 'react'
import { extractInlineCommands } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import type { AudioTelemetry, ParsedScript, RuntimeState } from '../core/types.ts'

interface DebugInspectorProps {
  script: ParsedScript | null
  state: RuntimeState
  liveAudio: AudioTelemetry
  rendererType: string
  onSeekToLine: (lineNumber: number) => void
  onClose: () => void
}

type InspectorTab = 'source' | 'state' | 'gaps'
type GapLevel = 'unparsed' | 'unimplemented' | 'degraded'
type GapFilter = 'all' | GapLevel

interface LineGap {
  level: GapLevel
  name: string
  reason: string
}

const LEVEL_PRIORITY: Record<GapLevel, number> = {
  unparsed: 0,
  unimplemented: 1,
  degraded: 2,
}

const LEVEL_BADGE: Record<GapLevel, string> = {
  unparsed: 'UNPARSED',
  unimplemented: 'UNIMPL',
  degraded: 'DEGRADED',
}

function formatHexColor(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`
}

export function DebugInspector({
  script,
  state,
  liveAudio,
  rendererType,
  onSeekToLine,
  onClose,
}: DebugInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('source')
  const [onlyGaps, setOnlyGaps] = useState(false)
  const [gapFilter, setGapFilter] = useState<GapFilter>('all')
  const [copied, setCopied] = useState(false)
  const activeLineRef = useRef<HTMLDivElement | null>(null)
  const codeListRef = useRef<HTMLDivElement | null>(null)
  const pendingClickedLineRef = useRef<number | null>(null)

  const { gapLines, gapGroups, gapCounts } = useMemo(() => {
    const gapsByLine = new Map<number, LineGap>()
    const groups = new Map<
      string,
      {
        level: GapLevel
        name: string
        reason: string
        count: number
        lines: number[]
      }
    >()
    const counts = { total: 0, unparsed: 0, unimplemented: 0, degraded: 0 }
    const seenLineCommand = new Set<string>()

    if (!script) {
      return {
        gapLines: gapsByLine,
        gapGroups: [],
        gapCounts: counts,
      }
    }

    const recordGap = (
      level: GapLevel,
      name: string,
      reason: string,
      lineNumber: number,
    ) => {
      const dedupeKey = `${lineNumber}:${name}`
      if (seenLineCommand.has(dedupeKey)) return
      seenLineCommand.add(dedupeKey)

      counts.total++
      counts[level]++
      const existing = gapsByLine.get(lineNumber)
      if (!existing || LEVEL_PRIORITY[level] < LEVEL_PRIORITY[existing.level]) {
        gapsByLine.set(lineNumber, { level, name, reason })
      }
      const key = `${level}:${name}`
      const g = groups.get(key) ?? {
        level,
        name,
        reason,
        count: 0,
        lines: [],
      }
      g.count++
      g.lines.push(lineNumber)
      groups.set(key, g)
    }

    for (const node of script.nodes) {
      if (node.kind === 'command') {
        if (!commandRegistry.has(node.command.name)) {
          recordGap(
            'unimplemented',
            node.command.name,
            'Unimplemented command',
            node.command.line,
          )
        }
      } else if (node.kind === 'text') {
        const { commands } = extractInlineCommands(
          node.raw,
          node.line,
          (name) => commandRegistry.has(name),
        )
        for (const cmd of commands) {
          if (!commandRegistry.has(cmd.name)) {
            recordGap('unimplemented', cmd.name, 'Unimplemented command', cmd.line)
          }
        }
      }
    }

    for (const g of state.gaps) {
      const level: GapLevel = commandRegistry.has(g.command)
        ? 'degraded'
        : 'unimplemented'
      recordGap(level, g.command, g.reason, g.line)
    }

    const sortedGroups = Array.from(groups.values()).sort(
      (a, b) =>
        LEVEL_PRIORITY[a.level] - LEVEL_PRIORITY[b.level] || b.count - a.count,
    )

    return {
      gapLines: gapsByLine,
      gapGroups: sortedGroups,
      gapCounts: counts,
    }
  }, [script, state.gaps])

  const { activeLines, focusActiveLine } = useMemo(() => {
    const active = new Set<number>()
    let focus = -1
    if (state.sourceRange) {
      for (let ln = state.sourceRange[0]; ln <= state.sourceRange[1]; ln++) {
        active.add(ln)
        focus = ln
      }
    }
    return { activeLines: active, focusActiveLine: focus }
  }, [state.sourceRange])

  useEffect(() => {
    const container = codeListRef.current
    const el = activeLineRef.current
    if (tab !== 'source' || !container || !el) return
    const clickedLine = pendingClickedLineRef.current
    if (
      clickedLine !== null &&
      state.sourceRange &&
      clickedLine >= state.sourceRange[0] &&
      clickedLine <= state.sourceRange[1]
    ) {
      pendingClickedLineRef.current = null
      return
    }
    const cRect = container.getBoundingClientRect()
    const eRect = el.getBoundingClientRect()
    const targetTop = Math.max(
      0,
      container.scrollTop +
        (eRect.top - cRect.top) -
        container.clientHeight / 2 +
        eRect.height / 2,
    )
    const delta = Math.abs(container.scrollTop - targetTop)
    container.scrollTo({
      top: targetTop,
      behavior: delta > container.clientHeight * 1.5 ? 'instant' : 'smooth',
    })
  }, [tab, focusActiveLine, state.pc, state.sourceRange])

  const handleCopyReproUrl = () => {
    if (!script) return
    const url = new URL(window.location.href)
    url.searchParams.set('region', script.region)
    url.searchParams.set('script', script.scriptId)
    url.searchParams.set('step', String(Math.max(1, state.step)))
    url.searchParams.set('debug', '1')
    navigator.clipboard?.writeText(url.toString()).catch(() => {})
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const atlasUrl = script
    ? `https://apps.atlasacademy.io/db/${script.region}/script/${script.scriptId}`
    : null

  const allChars = Object.values(state.characters)
  const visibleChars = allChars.filter((c) => c.visible)
  const filteredGapGroups =
    gapFilter === 'all'
      ? gapGroups
      : gapGroups.filter((g) => g.level === gapFilter)

  return (
    <aside
      className="debug-inspector"
      data-testid="debug-inspector"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="inspector-header">
        <strong>Inspector</strong>
        <div className="inspector-actions">
          {script && (
            <>
              <button type="button" onClick={handleCopyReproUrl}>
                {copied ? 'Copied!' : 'Copy URL'}
              </button>
              {atlasUrl && (
                <a
                  href={atlasUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inspector-link-btn"
                >
                  Atlas DB ↗
                </a>
              )}
            </>
          )}
          <button type="button" onClick={onClose} aria-label="Close Inspector">
            ×
          </button>
        </div>
      </div>

      <div className="inspector-tabs">
        <button
          type="button"
          className={tab === 'source' ? 'active' : ''}
          onClick={() => setTab('source')}
        >
          Source
        </button>
        <button
          type="button"
          className={tab === 'state' ? 'active' : ''}
          onClick={() => setTab('state')}
        >
          State
        </button>
        <button
          type="button"
          className={tab === 'gaps' ? 'active' : ''}
          onClick={() => setTab('gaps')}
        >
          Gaps ({gapCounts.total})
        </button>
      </div>

      {!script ? (
        <div className="inspector-empty">No script loaded</div>
      ) : tab === 'source' ? (
        <div className="inspector-source-wrap">
          <div className="inspector-subbar">
            <span>
              Step {state.step} · PC {state.pc}/{state.totalNodes}
            </span>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={onlyGaps}
                onChange={(e) => setOnlyGaps(e.target.checked)}
              />
              Only gaps ({gapLines.size})
            </label>
          </div>
          <div ref={codeListRef} className="inspector-code-list">
            {script.lines.map((line, idx) => {
              const lineNumber = idx + 1
              const gap = gapLines.get(lineNumber)
              if (onlyGaps && !gap) return null
              const isActive = activeLines.has(lineNumber)
              const isFocus = lineNumber === focusActiveLine
              const gapClass = gap ? `is-gap-${gap.level}` : ''
              return (
                <div
                  key={lineNumber}
                  ref={isFocus ? activeLineRef : undefined}
                  className={`inspector-line ${isActive ? 'is-active' : ''} ${gapClass}`}
                  onClick={() => {
                    pendingClickedLineRef.current = lineNumber
                    onSeekToLine(lineNumber)
                  }}
                  title={
                    gap
                      ? `[${LEVEL_BADGE[gap.level]}] ${gap.reason} — Click to jump`
                      : 'Click to jump to this line'
                  }
                >
                  <span className="inspector-ln">{lineNumber}</span>
                  <span className="inspector-text">{line || ' '}</span>
                </div>
              )
            })}
          </div>
        </div>
      ) : tab === 'state' ? (
        <div className="inspector-state-wrap">
          <div className="inspector-kv">
            <div>
              <span>Script</span>
              <code>
                {script.region} / {script.scriptId}
              </code>
            </div>
            <div>
              <span>Step / PC</span>
              <code>
                {state.step} / {state.pc} ({state.totalNodes})
              </code>
            </div>
            <div>
              <span>Renderer</span>
              <code>PixiJS v8 ({rendererType})</code>
            </div>
            <div>
              <span>FullScreen</span>
              <code>
                {String(state.fullScreen)} ({state.fullScreen ? '1344x576' : '1024x576'})
              </code>
            </div>
            <div>
              <span>Pause</span>
              <code>{state.pauseReason ?? 'running'}</code>
            </div>
            <div>
              <span>BGM</span>
              <code>
                {liveAudio.bgm
                  ? `${liveAudio.bgm.name} (gain:${liveAudio.bgm.currentGain.toFixed(2)} rms:${liveAudio.bgm.rms.toFixed(3)})`
                  : 'none'}
              </code>
            </div>
            <div>
              <span>Audio</span>
              <code data-testid="audio-telemetry">
                ctx:{liveAudio.audioContextState} muted:{String(liveAudio.muted)} se:{liveAudio.seCount}
              </code>
            </div>
            <div>
              <span>Fade</span>
              <code>
                {formatHexColor(state.fade.color)} α={state.fade.alpha.toFixed(2)}
              </code>
            </div>
            <div>
              <span>Background</span>
              <code>
                {state.background.bgId
                  ? `back${state.background.bgId}${state.background.fullWidth ? ' (full)' : ''}`
                  : 'none'}
              </code>
            </div>
            <div>
              <span>Dialogue</span>
              <code>
                {state.dialogue.visible
                  ? `${state.dialogue.speaker || 'narration'} (#${state.dialogue.commitId})`
                  : 'hidden'}
              </code>
            </div>
          </div>

          <div className="inspector-section-title">
            Character Slots ({visibleChars.length} visible / {allChars.length} set)
          </div>
          {allChars.length === 0 ? (
            <div className="inspector-empty">None</div>
          ) : (
            <div className="inspector-slots">
              {allChars.map((c) => (
                <div key={c.slot} className="inspector-slot-card">
                  <div>
                    <strong>{c.slot}</strong> (#{c.charaGraphId}) · {c.baseName || 'unnamed'} · face:{c.face}
                  </div>
                  <div className="inspector-slot-meta">
                    visible:{String(c.visible)} pos:{c.basePosition} scale:{c.scale} depth:{c.depth} α:{c.alpha}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="inspector-unparsed-wrap">
          <div className="inspector-gap-filters">
            <button
              type="button"
              className={gapFilter === 'all' ? 'active' : ''}
              onClick={() => setGapFilter('all')}
            >
              All ({gapCounts.total})
            </button>
            <button
              type="button"
              className={gapFilter === 'unparsed' ? 'active' : ''}
              onClick={() => setGapFilter('unparsed')}
            >
              Unparsed ({gapCounts.unparsed})
            </button>
            <button
              type="button"
              className={gapFilter === 'unimplemented' ? 'active' : ''}
              onClick={() => setGapFilter('unimplemented')}
            >
              Unimpl ({gapCounts.unimplemented})
            </button>
            <button
              type="button"
              className={gapFilter === 'degraded' ? 'active' : ''}
              onClick={() => setGapFilter('degraded')}
            >
              Degraded ({gapCounts.degraded})
            </button>
          </div>
          {filteredGapGroups.length === 0 ? (
            <div className="inspector-empty">0 matching command gaps</div>
          ) : (
            filteredGapGroups.map((g) => (
              <div
                key={`${g.level}:${g.name}`}
                className="inspector-unparsed-row"
              >
                <div className="inspector-unparsed-head">
                  <div className="inspector-gap-title">
                    <span className={`inspector-gap-badge is-${g.level}`}>
                      {LEVEL_BADGE[g.level]}
                    </span>
                    <code>{g.name}</code>
                  </div>
                  <span>×{g.count}</span>
                </div>
                <div className="inspector-gap-reason">{g.reason}</div>
                <div className="inspector-unparsed-links">
                  {g.lines.slice(0, 12).map((lineNum, idx) => (
                    <button
                      key={`${g.level}-${g.name}-${lineNum}-${idx}`}
                      type="button"
                      onClick={() => {
                        onSeekToLine(lineNum)
                        setTab('source')
                      }}
                    >
                      L{lineNum}
                    </button>
                  ))}
                  {g.lines.length > 12 && <span>+{g.lines.length - 12}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  )
}
