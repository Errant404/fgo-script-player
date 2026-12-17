import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { getMessages, REGION_LABELS } from '../i18n/index.ts'
import {
  buildWarPlaylist,
  extractWarQuestGroups,
  fetchWarDetail,
  fetchWarList,
  type PlaylistItem,
} from '../services/atlasApi.ts'
import type { SavedProgress } from '../services/storage.ts'
import {
  REGIONS,
  type QuestNice,
  type Region,
  type WarBasic,
  type WarNice,
} from '../types/atlas.ts'

function getQuestSectionLabel(quest: QuestNice, showSection: boolean): string {
  if (!showSection) return ''
  if (quest.chapterSubStr?.trim()) {
    return quest.chapterSubStr.trim().replace(/:$/, '')
  }
  if (quest.chapterSubId && quest.chapterSubId !== 0) {
    return String(quest.chapterSubId)
  }
  return ''
}

export interface ScriptSelection {
  region: Region
  scriptId: string
  scriptUrl?: string
  warId?: number
  warName?: string
  spotId?: number
  questId?: number
  questName?: string
  playlist?: PlaylistItem[]
  resumeStep?: number
}

interface ChapterSelectorProps {
  region: Region
  onSelectScript: (selection: ScriptSelection) => void
  lastProgress: SavedProgress | null
  onClose?: () => void
  canClose: boolean
}

type WarCategory = 'main' | 'event' | 'other'

export function ChapterSelector({
  region,
  onSelectScript,
  lastProgress,
  onClose,
  canClose,
}: ChapterSelectorProps) {
  const [browseRegion, setBrowseRegion] = useState<Region>(region)
  const t = getMessages(browseRegion)

  const [warsState, setWarsState] = useState<{
    region: Region | null
    list: WarBasic[]
    error: string | null
  }>({ region: null, list: [], error: null })

  const [category, setCategory] = useState<WarCategory>('main')
  const [search, setSearch] = useState('')
  const [directScriptId, setDirectScriptId] = useState('')

  const [selectedWarId, setSelectedWarId] = useState<number | null>(null)
  const [detailState, setDetailState] = useState<{
    key: string | null
    detail: WarNice | null
    error: string | null
  }>({ key: null, detail: null, error: null })
  const [selectedQuestType, setSelectedQuestType] = useState<string>('main')

  useEffect(() => {
    const controller = new AbortController()
    fetchWarList(browseRegion, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setWarsState({ region: browseRegion, list, error: null })
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setWarsState({
            region: browseRegion,
            list: [],
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })

    return () => {
      controller.abort()
    }
  }, [browseRegion])

  const detailKey =
    selectedWarId !== null ? `${browseRegion}:${selectedWarId}` : null

  useEffect(() => {
    if (selectedWarId === null || detailKey === null) return
    const controller = new AbortController()

    fetchWarDetail(browseRegion, selectedWarId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) {
          setDetailState({ key: detailKey, detail, error: null })
          const groups = extractWarQuestGroups(detail)
          setSelectedQuestType(groups[0]?.questType ?? 'main')
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setDetailState({
            key: detailKey,
            detail: null,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })

    return () => {
      controller.abort()
    }
  }, [browseRegion, selectedWarId, detailKey])

  const loadingWars = warsState.region !== browseRegion
  const wars = useMemo(
    () => (warsState.region === browseRegion ? warsState.list : []),
    [warsState, browseRegion],
  )
  const loadingDetail = detailKey !== null && detailState.key !== detailKey
  const warDetail =
    detailKey !== null && detailState.key === detailKey
      ? detailState.detail
      : null
  const error =
    selectedWarId !== null
      ? detailState.key === detailKey
        ? detailState.error
        : null
      : warsState.region === browseRegion
        ? warsState.error
        : null

  const filteredWars = useMemo(() => {
    const q = search.trim().toLowerCase()
    return wars.filter((w) => {
      const isMain = w.flags?.includes('mainScenario')
      const isEvent = w.eventId > 0
      if (category === 'main' && !isMain) return false
      if (category === 'event' && (!isEvent || isMain)) return false
      if (category === 'other' && (isMain || isEvent)) return false

      if (!q) return true
      return (
        w.name.toLowerCase().includes(q) ||
        w.longName.toLowerCase().includes(q) ||
        String(w.id).includes(q) ||
        w.eventName.toLowerCase().includes(q)
      )
    })
  }, [wars, category, search])

  const questGroups = useMemo(
    () => (warDetail ? extractWarQuestGroups(warDetail) : []),
    [warDetail],
  )

  const activeGroup = useMemo(
    () =>
      questGroups.find((g) => g.questType === selectedQuestType) ??
      questGroups[0] ??
      null,
    [questGroups, selectedQuestType],
  )

  const activeGroupPlaylist = useMemo(
    () =>
      warDetail && activeGroup && activeGroup.questType !== 'friendship'
        ? buildWarPlaylist(warDetail, undefined, activeGroup.questType)
        : [],
    [warDetail, activeGroup],
  )

  const openingScriptId =
    warDetail?.scriptId &&
    warDetail.scriptId !== 'NONE' &&
    warDetail.scriptId !== '0'
      ? warDetail.scriptId
      : null

  const handleDirectLoad = (e: FormEvent) => {
    e.preventDefault()
    const id = directScriptId.trim()
    if (!id) return
    onSelectScript({ region: browseRegion, scriptId: id, resumeStep: 1 })
  }

  return (
    <div
      className="modal-backdrop"
      data-testid="chapter-selector"
      onClick={() => {
        if (canClose && onClose) onClose()
      }}
    >
      <div
        className="modal-panel selector-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{t.chapters}</h2>
          <div className="modal-header-actions">
            <select
              aria-label={t.region}
              value={browseRegion}
              onChange={(e) => {
                setBrowseRegion(e.target.value as Region)
                setSelectedWarId(null)
              }}
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {REGION_LABELS[r]}
                </option>
              ))}
            </select>
            {canClose && onClose && (
              <button type="button" onClick={onClose}>
                {t.close}
              </button>
            )}
          </div>
        </div>

        {lastProgress && (
          <div className="resume-bar">
            <div className="resume-info">
              <strong>{t.resumeLast}:</strong> [{lastProgress.region}]{' '}
              {lastProgress.warName ? `${lastProgress.warName} / ` : ''}
              {lastProgress.questName ? `${lastProgress.questName} ` : ''}
              ({lastProgress.scriptId} · {t.step} {lastProgress.stepIndex})
            </div>
            <button
              type="button"
              onClick={() =>
                onSelectScript({
                  region: lastProgress.region,
                  scriptId: lastProgress.scriptId,
                  scriptUrl: lastProgress.scriptUrl,
                  warId: lastProgress.warId,
                  warName: lastProgress.warName,
                  spotId: lastProgress.spotId,
                  questId: lastProgress.questId,
                  questName: lastProgress.questName,
                  resumeStep: Math.max(1, lastProgress.stepIndex),
                })
              }
            >
              {t.load}
            </button>
          </div>
        )}

        <form className="direct-script-form" onSubmit={handleDirectLoad}>
          <input
            type="text"
            value={directScriptId}
            onChange={(e) => setDirectScriptId(e.target.value)}
            placeholder={`${t.directScriptId} (e.g. 0100000010)`}
          />
          <button type="submit">{t.load}</button>
        </form>

        {error && (
          <div className="error-banner">
            {t.error}: {error}
          </div>
        )}

        {selectedWarId === null ? (
          <>
            <div className="selector-toolbar">
              <div className="tab-group">
                <button
                  type="button"
                  className={category === 'main' ? 'active' : ''}
                  onClick={() => setCategory('main')}
                >
                  {t.mainStory}
                </button>
                <button
                  type="button"
                  className={category === 'event' ? 'active' : ''}
                  onClick={() => setCategory('event')}
                >
                  {t.events}
                </button>
                <button
                  type="button"
                  className={category === 'other' ? 'active' : ''}
                  onClick={() => setCategory('other')}
                >
                  {t.others}
                </button>
              </div>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
              />
            </div>

            <div className="selector-list">
              {loadingWars ? (
                <div className="status-text">{t.loading}</div>
              ) : (
                filteredWars.map((war) => (
                  <button
                    key={war.id}
                    type="button"
                    className="war-item"
                    onClick={() => setSelectedWarId(war.id)}
                  >
                    <span className="war-title">
                      {war.longName.replace(/\n/g, ' — ')}
                    </span>
                    <span className="war-meta">
                      #{war.id} {war.age ? `· ${war.age}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          </>
        ) : (
          <>
            <div className="selector-toolbar">
              <button type="button" onClick={() => setSelectedWarId(null)}>
                ← {t.backToWars}
              </button>
              <strong>
                {warDetail ? warDetail.longName.replace(/\n/g, ' — ') : ''}
              </strong>
            </div>

            {questGroups.length > 1 && (
              <div className="selector-toolbar">
                <div className="tab-group">
                  {questGroups.map((g) => (
                    <button
                      key={g.questType}
                      type="button"
                      className={
                        activeGroup?.questType === g.questType ? 'active' : ''
                      }
                      onClick={() => setSelectedQuestType(g.questType)}
                    >
                      {t.questTypes[g.questType] ?? g.questType} (
                      {g.items.length})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="selector-list">
              {loadingDetail ? (
                <div className="status-text">{t.loading}</div>
              ) : warDetail ? (
                <>
                  {openingScriptId && (
                    <div className="spot-group">
                      <div className="quest-header">
                        <span className="quest-title">{t.openingScript}</span>
                      </div>
                      <div className="script-chips">
                        <button
                          type="button"
                          className="script-chip"
                          onClick={() =>
                            onSelectScript({
                              region: browseRegion,
                              scriptId: openingScriptId,
                              warId: warDetail.id,
                              warName: warDetail.name,
                              questName: t.openingScript,
                              resumeStep: 1,
                            })
                          }
                        >
                          {openingScriptId}
                        </button>
                      </div>
                    </div>
                  )}
                  {!activeGroup || activeGroup.items.length === 0 ? (
                    !openingScriptId ? (
                      <div className="status-text">{t.noScripts}</div>
                    ) : null
                  ) : (
                    activeGroup.items.map(({ quest, spotId, spotName }) => {
                      const sortedPhases = [...(quest.phaseScripts ?? [])].sort(
                        (a, b) => a.phase - b.phase,
                      )
                      const section = getQuestSectionLabel(
                        quest,
                        activeGroup.questType === 'main',
                      )
                      return (
                        <div key={quest.id} className="spot-group">
                          <div className="quest-header">
                            <span className="quest-title">
                              {section ? `[${section}] ` : ''}
                              {quest.name}
                            </span>
                            <span className="war-meta">{spotName}</span>
                          </div>
                          <div className="script-chips">
                            {sortedPhases.map((ps) =>
                              ps.scripts.map((sc, idx) => (
                                <button
                                  key={`${ps.phase}-${sc.scriptId}-${idx}`}
                                  type="button"
                                  className="script-chip"
                                  onClick={() =>
                                    onSelectScript({
                                      region: browseRegion,
                                      scriptId: sc.scriptId,
                                      scriptUrl: sc.script,
                                      warId: warDetail.id,
                                      warName: warDetail.name,
                                      spotId,
                                      questId: quest.id,
                                      questName: quest.name,
                                      playlist:
                                        activeGroup.questType === 'friendship'
                                          ? buildWarPlaylist(
                                              warDetail,
                                              sc.scriptId,
                                              quest.type,
                                              quest.id,
                                            )
                                          : activeGroupPlaylist,
                                      resumeStep: 1,
                                    })
                                  }
                                >
                                  P{ps.phase}-{idx + 1} ({sc.scriptId})
                                </button>
                              )),
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
