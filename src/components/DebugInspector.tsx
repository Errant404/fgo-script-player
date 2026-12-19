import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { extractInlineCommands, findInlineGapTags } from '../core/parser.ts'
import { commandRegistry, resolveCommandGap } from '../core/registry.ts'
import type {
  AudioTelemetry,
  GapLevel,
  ParsedScript,
  RuntimeState,
} from '../core/types.ts'

interface DebugInspectorProps {
  script: ParsedScript | null
  state: RuntimeState
  liveAudio?: AudioTelemetry
  getAudioTelemetry?: () => AudioTelemetry
  rendererType: string
  onSeekToLine: (lineNumber: number) => void
  onClose: () => void
}

const VIRTUALIZE_LINE_THRESHOLD = 150
const ESTIMATED_LINE_HEIGHT = 19
const WINDOW_OVERSCAN = 60
const WINDOW_SIZE = 180

type InspectorTab = 'source' | 'state' | 'gaps'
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

interface SourceLineRowProps {
  lineNumber: number
  text: string
  isActive: boolean
  gap?: LineGap
  rowRef?: RefObject<HTMLDivElement | null>
  onLineClick: (lineNumber: number) => void
}

const SourceLineRow = memo(function SourceLineRow({
  lineNumber,
  text,
  isActive,
  gap,
  rowRef,
  onLineClick,
}: SourceLineRowProps) {
  const gapClass = gap ? `is-gap-${gap.level}` : ''
  return (
    <div
      ref={rowRef}
      className={`inspector-line ${isActive ? 'is-active' : ''} ${gapClass}`}
      onClick={() => onLineClick(lineNumber)}
      title={
        gap
          ? `[${LEVEL_BADGE[gap.level]}] ${gap.reason} — Click to jump`
          : 'Click to jump to this line'
      }
    >
      <span className="inspector-ln">{lineNumber}</span>
      <span className="inspector-text">{text || ' '}</span>
    </div>
  )
})

/** Polls live audio telemetry strictly while the State tab is visible so Source/playback never re-render at 5Hz. */
function InspectorAudioTelemetryRows({
  fallbackAudio,
  getAudioTelemetry,
}: {
  fallbackAudio: AudioTelemetry
  getAudioTelemetry?: () => AudioTelemetry
}) {
  const [polled, setPolled] = useState<AudioTelemetry>(() =>
    getAudioTelemetry ? getAudioTelemetry() : fallbackAudio,
  )

  useEffect(() => {
    if (!getAudioTelemetry) return
    const timer = window.setInterval(() => {
      setPolled(getAudioTelemetry())
    }, 200)
    return () => window.clearInterval(timer)
  }, [getAudioTelemetry])

  const audio = getAudioTelemetry ? polled : fallbackAudio
  return (
    <>
      <div>
        <span>BGM</span>
        <code>
          {audio.bgm
            ? `${audio.bgm.name} (gain:${audio.bgm.currentGain.toFixed(2)} rms:${audio.bgm.rms.toFixed(3)})`
            : 'none'}
        </code>
      </div>
      <div>
        <span>Audio</span>
        <code data-testid="audio-telemetry">
          ctx:{audio.audioContextState} muted:{String(audio.muted)} se:{audio.seCount}
        </code>
      </div>
    </>
  )
}

export const DebugInspector = memo(function DebugInspector({
  script,
  state,
  liveAudio,
  getAudioTelemetry,
  rendererType,
  onSeekToLine,
  onClose,
}: DebugInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('source')
  const [onlyGaps, setOnlyGaps] = useState(false)
  const [gapFilter, setGapFilter] = useState<GapFilter>('all')
  const [copied, setCopied] = useState(false)
  const [scrollAnchor, setScrollAnchor] = useState<{
    script: ParsedScript | null
    start: number
  }>(() => ({ script, start: 0 }))
  const activeLineRef = useRef<HTMLDivElement | null>(null)
  const codeListRef = useRef<HTMLDivElement | null>(null)
  const pendingClickedLineRef = useRef<number | null>(null)

  const staticGaps = useMemo(() => {
    const entries: Array<{
      level: GapLevel
      name: string
      reason: string
      line: number
    }> = []
    if (!script) return entries
    for (const node of script.nodes) {
      if (node.kind === 'command') {
        const handler = commandRegistry.get(node.command.name)
        if (!handler) {
          entries.push({
            level: 'unimplemented',
            name: node.command.name,
            reason: 'Unimplemented command',
            line: node.command.line,
          })
        } else {
          const declared = resolveCommandGap(handler, node.command.args)
          if (declared) {
            entries.push({
              level: declared.level,
              name: node.command.name,
              reason: declared.reason,
              line: node.command.line,
            })
          }
        }
      } else if (node.kind === 'text') {
        const { commands: inlineCommands } = extractInlineCommands(
          node.raw,
          node.line,
          (name) => commandRegistry.has(name),
        )
        for (const cmd of inlineCommands) {
          const handler = commandRegistry.get(cmd.name)
          const declared = handler ? resolveCommandGap(handler, cmd.args) : null
          if (declared) {
            entries.push({
              level: declared.level,
              name: cmd.name,
              reason: declared.reason,
              line: cmd.line,
            })
          }
        }
        for (const inlineGap of findInlineGapTags(
          node.raw,
          node.line,
          (name) => commandRegistry.has(name),
        )) {
          entries.push(inlineGap)
        }
      }
    }
    return entries
  }, [script])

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

    for (const g of state.gaps) {
      const level: GapLevel =
        g.level ?? (commandRegistry.has(g.command) ? 'degraded' : 'unimplemented')
      recordGap(level, g.command, g.reason, g.line)
    }

    for (const g of staticGaps) {
      recordGap(g.level, g.name, g.reason, g.line)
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
  }, [script, staticGaps, state.gaps])

  const sourceRangeStart = state.sourceRange?.[0] ?? -1
  const sourceRangeEnd = state.sourceRange?.[1] ?? -1

  const { activeLines, focusActiveLine } = useMemo(() => {
    const active = new Set<number>()
    let focus = -1
    if (sourceRangeStart > 0 && sourceRangeEnd >= sourceRangeStart) {
      for (let ln = sourceRangeStart; ln <= sourceRangeEnd; ln++) {
        active.add(ln)
        focus = ln
      }
    }
    return { activeLines: active, focusActiveLine: focus }
  }, [sourceRangeStart, sourceRangeEnd])

  const totalLines = script?.lines.length ?? 0
  const isVirtualized = !onlyGaps && totalLines > VIRTUALIZE_LINE_THRESHOLD
  const currentStart = scrollAnchor.script === script ? scrollAnchor.start : 0
  const clampedWindowStart = isVirtualized
    ? Math.max(0, Math.min(currentStart, Math.max(0, totalLines - WINDOW_SIZE)))
    : 0
  const clampedWindowEnd = isVirtualized
    ? Math.min(totalLines, clampedWindowStart + WINDOW_SIZE)
    : totalLines

  const handleCodeListScroll = useCallback(() => {
    const container = codeListRef.current
    if (!container || !isVirtualized) return
    const firstVisible = Math.floor(container.scrollTop / ESTIMATED_LINE_HEIGHT)
    const desiredStart = Math.max(
      0,
      Math.min(
        firstVisible - WINDOW_OVERSCAN,
        Math.max(0, totalLines - WINDOW_SIZE),
      ),
    )
    if (
      firstVisible < clampedWindowStart + 15 ||
      firstVisible + 30 > clampedWindowEnd - 15
    ) {
      setScrollAnchor({ script, start: desiredStart })
    }
  }, [clampedWindowEnd, clampedWindowStart, isVirtualized, script, totalLines])

  const handleLineClick = useCallback(
    (lineNumber: number) => {
      pendingClickedLineRef.current = lineNumber
      onSeekToLine(lineNumber)
    },
    [onSeekToLine],
  )

  useEffect(() => {
    const container = codeListRef.current
    if (tab !== 'source' || !container || focusActiveLine <= 0) return
    const clickedLine = pendingClickedLineRef.current
    if (
      clickedLine !== null &&
      sourceRangeStart > 0 &&
      clickedLine >= sourceRangeStart &&
      clickedLine <= sourceRangeEnd
    ) {
      pendingClickedLineRef.current = null
      return
    }
    const focusIdx = focusActiveLine - 1
    const el = activeLineRef.current
    if (!el) {
      if (isVirtualized) {
        // Setting scrollTop triggers `onScroll` (`handleCodeListScroll`) to re-window cleanly.
        container.scrollTop = Math.max(
          0,
          focusIdx * ESTIMATED_LINE_HEIGHT - container.clientHeight / 2,
        )
      }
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
    if (delta < 4) return
    container.scrollTo({
      top: targetTop,
      behavior: delta > container.clientHeight * 1.5 ? 'instant' : 'smooth',
    })
  }, [
    tab,
    script,
    focusActiveLine,
    sourceRangeStart,
    sourceRangeEnd,
    isVirtualized,
    totalLines,
  ])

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
          <div
            ref={codeListRef}
            className="inspector-code-list"
            onScroll={handleCodeListScroll}
          >
            {onlyGaps ? (
              script.lines.map((line, idx) => {
                const lineNumber = idx + 1
                const gap = gapLines.get(lineNumber)
                if (!gap) return null
                return (
                  <SourceLineRow
                    key={lineNumber}
                    lineNumber={lineNumber}
                    text={line}
                    isActive={activeLines.has(lineNumber)}
                    gap={gap}
                    rowRef={lineNumber === focusActiveLine ? activeLineRef : undefined}
                    onLineClick={handleLineClick}
                  />
                )
              })
            ) : (
              <>
                {clampedWindowStart > 0 && (
                  <div
                    style={{ height: clampedWindowStart * ESTIMATED_LINE_HEIGHT }}
                    aria-hidden="true"
                  />
                )}
                {script.lines
                  .slice(clampedWindowStart, clampedWindowEnd)
                  .map((line, sliceIdx) => {
                    const lineNumber = clampedWindowStart + sliceIdx + 1
                    return (
                      <SourceLineRow
                        key={lineNumber}
                        lineNumber={lineNumber}
                        text={line}
                        isActive={activeLines.has(lineNumber)}
                        gap={gapLines.get(lineNumber)}
                        rowRef={
                          lineNumber === focusActiveLine ? activeLineRef : undefined
                        }
                        onLineClick={handleLineClick}
                      />
                    )
                  })}
                {clampedWindowEnd < totalLines && (
                  <div
                    style={{
                      height: (totalLines - clampedWindowEnd) * ESTIMATED_LINE_HEIGHT,
                    }}
                    aria-hidden="true"
                  />
                )}
              </>
            )}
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
            <InspectorAudioTelemetryRows
              fallbackAudio={liveAudio ?? state.audio}
              getAudioTelemetry={getAudioTelemetry}
            />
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
            <div>
              <span>Wipe</span>
              <code>
                {state.wipe.active
                  ? `${state.wipe.pattern ?? 'wipe'} (r:${state.wipe.range.toFixed(2)})`
                  : 'none'}
              </code>
            </div>
            <div>
              <span>Effects</span>
              <code>
                {state.effects && state.effects.length > 0
                  ? `${state.effects.length} (${state.effects.map((e) => e.name).slice(0, 3).join(', ')})`
                  : 'none'}
              </code>
            </div>
            <div>
              <span>Skip / Flags</span>
              <code>
                skip:{String(state.skipEnabled)} flags:{Object.keys(state.flags ?? {}).length}
              </code>
            </div>
            {state.fsmObjects && Object.keys(state.fsmObjects).length > 0 && (
              <div>
                <span>FSM Objects</span>
                <code>
                  {Object.entries(state.fsmObjects)
                    .map(([k, v]) => `${k}:${v.assetPath}#${v.state ?? '-'}`)
                    .join(', ')}
                </code>
              </div>
            )}
            {state.adv?.active && (
              <div>
                <span>ADV 3D</span>
                <code>scene:{state.adv.sceneId ?? '-'}</code>
              </div>
            )}
            {state.warBoard?.talkScreen && (
              <div>
                <span>WarBoard</span>
                <code>
                  fx:{Object.keys(state.warBoard.activePieceEffects).length} cam:{state.warBoard.lastCameraMove?.mode ?? '-'}
                </code>
              </div>
            )}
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
})
