import { useEffect, useMemo, useRef, useState } from 'react';
import type { ParsedScript, StageState } from '../engine/types';

interface DebugInspectorProps {
  script: ParsedScript | null;
  state: StageState;
  onSeekToPc: (targetPc: number) => void;
  onClose: () => void;
}

type InspectorTab = 'source' | 'state' | 'unparsed';

export function DebugInspector({
  script,
  state,
  onSeekToPc,
  onClose,
}: DebugInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('source');
  const [onlyUnparsed, setOnlyUnparsed] = useState(false);
  const [copied, setCopied] = useState(false);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  // Map raw 1-based line numbers to command info
  const { activeLines, firstActiveLine, unparsedLines, lineToPc, unparsedGroups } =
    useMemo(() => {
      const active = new Set<number>();
      let firstActive = -1;
      const unparsed = new Set<number>();
      const l2pc = new Map<number, number>();
      const groups = new Map<string, { count: number; items: Array<{ line: number; pc: number }> }>();

      if (!script) {
        return {
          activeLines: active,
          firstActiveLine: firstActive,
          unparsedLines: unparsed,
          lineToPc: l2pc,
          unparsedGroups: [],
        };
      }

      const startPc = Math.max(0, Math.min(state.lastStepStartPc, state.pc));
      const endPc = Math.min(script.commands.length, state.pc);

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
        if (i >= startPc && i < endPc) {
          if (cmd.type === 'DIALOGUE') {
            for (let ln = cmd.lineNumber; ln <= cmdEndLine; ln++) {
              active.add(ln);
              if (firstActive === -1) firstActive = ln;
            }
          } else if (cmd.type === 'CHOICES' && cmd.optionLineNumbers?.length) {
            for (const optLn of cmd.optionLineNumbers) {
              active.add(optLn);
              if (firstActive === -1) firstActive = optLn;
            }
          } else {
            active.add(cmd.lineNumber);
            if (firstActive === -1) firstActive = cmd.lineNumber;
          }
        }
        if (cmd.type === 'UNPARSED') {
          unparsed.add(cmd.lineNumber);
          const name = cmd.parameters[0] || cmd.raw.slice(0, 24);
          const g = groups.get(name) ?? { count: 0, items: [] };
          g.count++;
          g.items.push({ line: cmd.lineNumber, pc: i });
          groups.set(name, g);
        }
      }

      // Also mark dialogue span lines between dialogue start line and next command line
      if (state.dialogue) {
        active.add(state.dialogue.lineNumber);
        if (firstActive === -1) firstActive = state.dialogue.lineNumber;
      }

      const sortedGroups = Array.from(groups.entries())
        .map(([name, info]) => ({ name, ...info }))
        .sort((a, b) => b.count - a.count);

      return {
        activeLines: active,
        firstActiveLine: firstActive,
        unparsedLines: unparsed,
        lineToPc: l2pc,
        unparsedGroups: sortedGroups,
      };
    }, [script, state.dialogue, state.lastStepStartPc, state.pc]);

  // Auto-scroll to current executed line when step changes
  useEffect(() => {
    if (tab === 'source' && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [tab, firstActiveLine, state.pc]);

  const handleLineClick = (lineNumber: number) => {
    if (!script) return;
    const direct = lineToPc.get(lineNumber);
    if (direct !== undefined) {
      onSeekToPc(direct);
      return;
    }
    // Find nearest command at or after this line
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
          className={tab === 'unparsed' ? 'active' : ''}
          onClick={() => setTab('unparsed')}
        >
          Unparsed ({script?.unparsedCount ?? 0})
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
                checked={onlyUnparsed}
                onChange={(e) => setOnlyUnparsed(e.target.checked)}
              />
              Only unparsed
            </label>
          </div>
          <div className="inspector-code-list">
            {script.rawLines.map((line, idx) => {
              const lineNumber = idx + 1;
              const isUnparsed = unparsedLines.has(lineNumber);
              if (onlyUnparsed && !isUnparsed) return null;
              const isActive = activeLines.has(lineNumber);
              const isFirst = lineNumber === firstActiveLine;
              return (
                <div
                  key={lineNumber}
                  ref={isFirst ? activeLineRef : undefined}
                  className={`inspector-line ${isActive ? 'is-active' : ''} ${isUnparsed ? 'is-unparsed' : ''}`}
                  onClick={() => handleLineClick(lineNumber)}
                  title="Click to jump to this line"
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
          {unparsedGroups.length === 0 ? (
            <div className="inspector-empty">0 unparsed commands</div>
          ) : (
            unparsedGroups.map((g) => (
              <div key={g.name} className="inspector-unparsed-row">
                <div className="inspector-unparsed-head">
                  <code>{g.name}</code>
                  <span>×{g.count}</span>
                </div>
                <div className="inspector-unparsed-links">
                  {g.items.slice(0, 12).map((it) => (
                    <button
                      key={`${g.name}-${it.line}`}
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
