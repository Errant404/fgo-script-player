import type { HistoryEntry } from '../engine/types';
import type { ExecutionContext } from '../engine/runtime';
import { renderDialogueNodes } from './DialogueBox';

interface HistoryDrawerProps {
  entries: HistoryEntry[];
  ctx: ExecutionContext;
  onRollback: (entry: HistoryEntry) => void;
  onReplayVoice: (url: string) => void;
  onClose: () => void;
  labels: {
    history: string;
    noHistory: string;
    rollback: string;
    close: string;
    choiceSelected: string;
    narration: string;
    voice: string;
  };
}

export function HistoryDrawer({
  entries,
  ctx,
  onRollback,
  onReplayVoice,
  onClose,
  labels,
}: HistoryDrawerProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel history-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>
            {labels.history} ({entries.length})
          </h2>
          <button type="button" onClick={onClose}>
            {labels.close}
          </button>
        </div>

        <div className="history-list">
          {entries.length === 0 ? (
            <div className="status-text">{labels.noHistory}</div>
          ) : (
            entries.map((entry) => (
              <div key={entry.id} className="history-item">
                <div className="history-item-meta">
                  <span className="history-speaker">
                    {entry.kind === 'choice'
                      ? `[${labels.choiceSelected}]`
                      : entry.speakerName || labels.narration}
                  </span>
                  <div className="history-item-actions">
                    {entry.voiceUrl && (
                      <button
                        type="button"
                        onClick={() => onReplayVoice(entry.voiceUrl!)}
                      >
                        {labels.voice}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRollback(entry)}
                    >
                      {labels.rollback} (#{entry.stepIndex})
                    </button>
                  </div>
                </div>
                <div className="history-item-body">
                  {entry.kind === 'choice' ? (
                    <em>{entry.chosenText}</em>
                  ) : entry.nodes ? (
                    renderDialogueNodes(entry.nodes, ctx, `h-${entry.id}`)
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
