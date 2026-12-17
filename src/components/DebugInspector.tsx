import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CommandGap,
  CommandGapLevel,
  ParsedScript,
  StageState,
} from '../engine/types';

interface DebugInspectorProps {
  script: ParsedScript | null;
  state: StageState;
  onSeekToPc: (targetPc: number) => void;
  onClose: () => void;
}

type InspectorTab = 'source' | 'state' | 'gaps';
type GapFilter = 'all' | CommandGapLevel;

const LEVEL_PRIORITY: Record<CommandGapLevel, number> = {
  unparsed: 0,
  unimplemented: 1,
  degraded: 2,
};

const LEVEL_BADGE: Record<CommandGapLevel, string> = {
  unparsed: 'UNPARSED',
  unimplemented: 'UNIMPL',
  degraded: 'DEGRADED',
};

export function DebugInspector({
  script,
  state,
  onSeekToPc,
  onClose,
}: DebugInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('source');
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [gapFilter, setGapFilter] = useState<GapFilter>('all');
  const [copied, setCopied] = useState(false);
  const activeLineRef = useRef<HTMLDivElement | null>(null);
  const codeListRef = useRef<HTMLDivElement | null>(null);

  // Static script metadata (only recomputed when script changes, not on every PC advance)
  const { gapLines, lineToPc, gapGroups, gapCounts } = useMemo(() => {
    const gapsByLine = new Map<number, CommandGap>();
    const l2pc = new Map<number, number>();
    const groups = new Map<
      string,
      {
        level: CommandGapLevel;
        name: string;
        reason: string;
        count: number;
        items: Array<{ line: number; pc: number }>;
      }
    >();
    const counts = { total: 0, unparsed: 0, unimplemented: 0, degraded: 0 };

    if (!script) {
      return {
        gapLines: gapsByLine,
        lineToPc: l2pc,
        gapGroups: [],
        gapCounts: counts,
      };
    }

    const recordGap = (gap: CommandGap, lineNumber: number, pc: number) => {
      counts.total++;
      counts[gap.level]++;
      const existingLineGap = gapsByLine.get(lineNumber);
      if (!existingLineGap || LEVEL_PRIORITY[gap.level] < LEVEL_PRIORITY[existingLineGap.level]) {
        gapsByLine.set(lineNumber, gap);
      }
      const key = `${gap.level}:${gap.name}`;
      const g = groups.get(key) ?? {
        level: gap.level,
        name: gap.name,
        reason: gap.reason,
        count: 0,
        items: [],
      };
      g.count++;
      g.items.push({ line: lineNumber, pc });
      groups.set(key, g);
    };

    for (let i = 0; i < script.commands.length; i++) {
      const cmd = script.commands[i];
      const cmdEndLine =
        cmd.type === 'DIALOGUE' && cmd.endLineNumber ? cmd.endLineNumber : cmd.lineNumber;
      for (let ln = cmd.lineNumber; ln <= cmdEndLine; ln++) {
        if (!l2pc.has(ln)) l2pc.set(ln, i);
      }
      if (cmd.type === 'CHOICES' && cmd.optionLineNumbers) {
        for (const optLn of cmd.optionLineNumbers) {
          if (!l2pc.has(optLn)) l2pc.set(optLn, i);
        }
      }
      if (cmd.gap) {
        recordGap(cmd.gap, cmd.lineNumber, i);
      }
      if (cmd.type === 'DIALOGUE' && cmd.inlineCommands.length > 0) {
        for (const inlineCmd of cmd.inlineCommands) {
          if (inlineCmd.gap) {
            recordGap(inlineCmd.gap, inlineCmd.lineNumber, i);
          }
        }
      }
    }

    const sortedGroups = Array.from(groups.values()).sort(
      (a, b) => LEVEL_PRIORITY[a.level] - LEVEL_PRIORITY[b.level] || b.count - a.count
    );

    return {
      gapLines: gapsByLine,
      lineToPc: l2pc,
      gapGroups: sortedGroups,
      gapCounts: counts,
    };
  }, [script]);

  const executedPcs = state.executedPcs;

  // Active executed lines for the current step (prefers exact executedPcs; falls back to startPc..endPc)
  const { activeLines, focusActiveLine } = useMemo(() => {
    const active = new Set<number>();
    let focusActive = -1;
    if (!script) return { activeLines: active, focusActiveLine: focusActive };

    const markCommandPc = (pcIdx: number) => {
      const cmd = script.commands[pcIdx];
      if (!cmd) return;
      if (cmd.type === 'DIALOGUE') {
        const cmdEndLine = cmd.endLineNumber ?? cmd.lineNumber;
        for (let ln = cmd.lineNumber; ln <= cmdEndLine; ln++) {
          active.add(ln);
          focusActive = ln;
        }
      } else if (cmd.type === 'CHOICES' && cmd.optionLineNumbers?.length) {
        for (const optLn of cmd.optionLineNumbers) {
          active.add(optLn);
          focusActive = optLn;
        }
      } else {
        active.add(cmd.lineNumber);
        focusActive = cmd.lineNumber;
      }
    };

    if (executedPcs && executedPcs.length > 0) {
      for (const pcIdx of executedPcs) {
        markCommandPc(pcIdx);
      }
    } else {
      const startPc = Math.max(0, Math.min(state.lastStepStartPc, state.pc));
      const endPc = Math.min(script.commands.length, state.pc);
      for (let i = startPc; i < endPc; i++) {
        markCommandPc(i);
      }
    }

    if (state.dialogue && active.size === 0) {
      active.add(state.dialogue.lineNumber);
      focusActive = state.dialogue.lineNumber;
    }

    return { activeLines: active, focusActiveLine: focusActive };
  }, [script, executedPcs, state.dialogue, state.lastStepStartPc, state.pc]);

  // Auto-scroll to the latest executed line inside the code list (instant on large jumps, smooth nearby)
  useEffect(() => {
    const container = codeListRef.current;
    const el = activeLineRef.current;
    if (tab !== 'source' || !container || !el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const targetTop = Math.max(
      0,
      container.scrollTop + (eRect.top - cRect.top) - container.clientHeight / 2 + eRect.height / 2
    );
    const delta = Math.abs(container.scrollTop - targetTop);
    container.scrollTo({
      top: targetTop,
      behavior: delta > container.clientHeight * 1.5 ? 'instant' : 'smooth',
    });
  }, [tab, focusActiveLine, state.pc]);

  const handleLineClick = (lineNumber: number) => {
    if (!script) return;
    const direct = lineToPc.get(lineNumber);
    if (direct !== undefined) {
      onSeekToPc(direct);
      return;
    }
    const nearest = script.commands.findIndex((c) => c.lineNumber >= lineNumber);
    if (nearest !== -1) {
      onSeekToPc(nearest);
    }
  };

  const handleCopyReproUrl = () => {
    if (!script) return;
    const url = new URL(window.location.href);
    url.searchParams.set('region', script.region);
    url.searchParams.set('script', script.scriptId);
    url.searchParams.set('step', String(state.stepIndex));
    url.searchParams.set('debug', '1');
    navigator.clipboard?.writeText(url.toString()).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const atlasUrl = script
    ? `https://apps.atlasacademy.io/db/${script.region}/script/${script.scriptId}`
    : null;

  const visibleChars = Object.values(state.characters).filter((c) => c.visible);
  const filteredGapGroups =
    gapFilter === 'all' ? gapGroups : gapGroups.filter((g) => g.level === gapFilter);

  return (
    <aside className="debug-inspector" onClick={(e) => e.stopPropagation()}>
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
          <button type="button" onClick={onClose}>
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
              Step {state.stepIndex} · PC {state.lastStepStartPc}→{state.pc}/{script.commands.length}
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
            {script.rawLines.map((line, idx) => {
              const lineNumber = idx + 1;
              const gap = gapLines.get(lineNumber);
              if (onlyGaps && !gap) return null;
              const isActive = activeLines.has(lineNumber);
              const isFocus = lineNumber === focusActiveLine;
              const gapClass = gap ? `is-gap-${gap.level}` : '';
              return (
                <div
                  key={lineNumber}
                  ref={isFocus ? activeLineRef : undefined}
                  className={`inspector-line ${isActive ? 'is-active' : ''} ${gapClass}`}
                  onClick={() => handleLineClick(lineNumber)}
                  title={
                    gap
                      ? `[${LEVEL_BADGE[gap.level]}] ${gap.reason} — Click to jump`
                      : 'Click to jump to this line'
                  }
                >
                  <span className="inspector-ln">{lineNumber}</span>
                  <span className="inspector-text">{line || ' '}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : tab === 'state' ? (
        <div className="inspector-state-wrap">
          <div className="inspector-kv">
            <div><span>Script</span><code>{script.region} / {script.scriptId}</code></div>
            <div><span>Step / PC</span><code>{state.stepIndex} / {state.pc}</code></div>
            <div><span>FullScreen</span><code>{String(state.fullScreen)}</code></div>
            <div><span>Talk</span><code>{state.talkingCode ?? 'none'} (on:{String(state.charaTalkOn)})</code></div>
            <div><span>BGM</span><code>{state.bgm?.fileName ?? 'none'}</code></div>
            <div><span>Camera</span><code>x:{state.camera.x} y:{state.camera.y} s:{state.camera.scale} filter:{state.cameraFilter}</code></div>
            <div><span>Fade</span><code>{state.fadeOverlay.color} α={state.fadeOverlay.alpha}</code></div>
            <div>
              <span>Background</span>
              {state.backgroundUrl ? (
                <a href={state.backgroundUrl} target="_blank" rel="noreferrer">
                  {state.backgroundUrl.split('/').pop()}
                </a>
              ) : (
                <code>none</code>
              )}
            </div>
            <div>
              <span>PictureFrame</span>
              {state.pictureFrameUrl ? (
                <a href={state.pictureFrameUrl} target="_blank" rel="noreferrer">
                  {state.pictureFrameUrl.split('/').pop()}
                </a>
              ) : (
                <code>none</code>
              )}
            </div>
            <div>
              <span>Flags</span>
              <code>{Object.keys(state.flags).length ? JSON.stringify(state.flags) : '{}'}</code>
            </div>
          </div>

          <div className="inspector-section-title">
            Visible Slots ({visibleChars.length} / {Object.keys(state.characters).length})
          </div>
          {visibleChars.length === 0 ? (
            <div className="inspector-empty">None</div>
          ) : (
            <div className="inspector-slots">
              {visibleChars.map((c) => (
                <div key={c.code} className="inspector-slot-card">
                  <div>
                    <strong>{c.code}</strong> ({c.assetType}
                    {c.charaGraphId ? ` #${c.charaGraphId}` : ''}) · face:{c.face}
                  </div>
                  <div className="inspector-slot-meta">
                    pos:({c.x},{c.y}) scale:{c.scale} depth:{c.depth} α:{c.alpha} filter:{c.filter}
                  </div>
                  {c.assetUrl && (
                    <a href={c.assetUrl} target="_blank" rel="noreferrer">
                      {c.assetUrl.split('/').pop()}
                    </a>
                  )}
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
              <div key={`${g.level}:${g.name}`} className="inspector-unparsed-row">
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
                  {g.items.slice(0, 12).map((it, idx) => (
                    <button
                      key={`${g.level}-${g.name}-${it.line}-${idx}`}
                      type="button"
                      onClick={() => {
                        onSeekToPc(it.pc);
                        setTab('source');
                      }}
                    >
                      L{it.line}
                    </button>
                  ))}
                  {g.items.length > 12 && <span>+{g.items.length - 12}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
