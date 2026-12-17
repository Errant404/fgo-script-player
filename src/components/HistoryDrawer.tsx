import {
  countRevealUnits,
  parseDialogueTokens,
  parseSpeakerTokens,
} from '../core/dialogueText.ts'
import type { HistoryEntry, Region } from '../core/types.ts'
import { renderDialogueTokens } from './utils/dialogueRender.tsx'

interface HistoryDrawerProps {
  entries: HistoryEntry[]
  region?: Region
  onRollback: (step: number) => void
  onClose: () => void
  labels: {
    history: string
    noHistory: string
    rollback: string
    close: string
    narration: string
  }
}

export function HistoryDrawer({
  entries,
  region = 'JP',
  onRollback,
  onClose,
  labels,
}: HistoryDrawerProps) {
  return (
    <div
      className="modal-backdrop"
      data-testid="history-drawer"
      onClick={onClose}
    >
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
            entries.map((entry, idx) => {
              const speakerTokens = parseSpeakerTokens(entry.speaker)
              const bodyTokens = parseDialogueTokens(entry.rawText)
              const renderedSpeaker =
                speakerTokens.length > 0
                  ? renderDialogueTokens(
                      speakerTokens,
                      countRevealUnits(speakerTokens),
                      { region },
                    )
                  : labels.narration
              const renderedBody = renderDialogueTokens(
                bodyTokens,
                countRevealUnits(bodyTokens),
                { region },
              )

              return (
                <div key={`${entry.step}-${idx}`} className="history-item">
                  <div className="history-item-meta">
                    <span className="history-speaker">{renderedSpeaker}</span>
                    <div className="history-item-actions">
                      <button
                        type="button"
                        onClick={() => onRollback(entry.step)}
                      >
                        {labels.rollback} (#{entry.step})
                      </button>
                    </div>
                  </div>
                  <div className="history-item-body">{renderedBody}</div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
