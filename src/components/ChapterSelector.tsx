import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { getMessages, REGION_LABELS } from '../i18n/index.ts'
import {
  buildWarPlaylist,
  extractWarQuestGroups,
  fetchWarDetail,
  fetchWarList,
  getQuestSectionLabel,
  stripQuestTitleMarkup,
  type PlaylistItem,
} from '../services/atlasApi.ts'
import type { SavedProgress } from '../services/storage.ts'
import {
  REGIONS,
  type Region,
  type WarBasic,
  type WarNice,
} from '../types/atlas.ts'

const QUEST_STRIKETHROUGH_RE = /\[dl:[^\]]*\]([\s\S]*?)\[\/dl\]/g

function renderQuestTitle(name: string): ReactNode {
  if (!name.includes('[dl:')) {
    return name
  }
  const parts: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  QUEST_STRIKETHROUGH_RE.lastIndex = 0
  while ((match = QUEST_STRIKETHROUGH_RE.exec(name)) !== null) {
    if (match.index > lastIndex) {
      parts.push(name.slice(lastIndex, match.index))
    }
    parts.push(<s key={`dl-${match.index}`}>{match[1]}</s>)
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < name.length) {
    parts.push(name.slice(lastIndex))
  }
  return parts.length > 0 ? parts : name
}

export function QuestTitleText({ name }: { name: string }) {
  return <>{renderQuestTitle(name)}</>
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
  currentSelection?: ScriptSelection | null
  lastProgress: SavedProgress | null
  onClose?: () => void
  canClose: boolean
}

type WarCategory = 'main' | 'event' | 'other'

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  )
}

function classifyWarCategory(war: WarBasic): WarCategory {
  const isMain = war.flags?.includes('mainScenario')
  if (isMain) return 'main'
  if (war.eventId > 0) return 'event'
  return 'other'
}

export function ChapterSelector({
  region,
  onSelectScript,
  currentSelection = null,
  lastProgress,
  onClose,
  canClose,
}: ChapterSelectorProps) {
  const [browseRegion, setBrowseRegion] = useState<Region>(region)
  const t = getMessages(browseRegion)

  const contextSource =
    currentSelection && currentSelection.region === browseRegion
      ? currentSelection
      : lastProgress && lastProgress.region === browseRegion
        ? lastProgress
        : null
  const contextWarId = contextSource?.warId ?? null
  const contextQuestId = contextSource?.questId ?? null
  const contextScriptId = contextSource?.scriptId ?? null

  const [warsState, setWarsState] = useState<{
    region: Region | null
    list: WarBasic[]
    error: string | null
  }>({ region: null, list: [], error: null })

  const [category, setCategory] = useState<WarCategory>('main')
  const [search, setSearch] = useState('')
  const [directScriptId, setDirectScriptId] = useState('')

  const [selectedWarId, setSelectedWarId] = useState<number | null>(
    () => currentSelection?.warId ?? (lastProgress?.region === region ? (lastProgress.warId ?? null) : null),
  )
  const [detailState, setDetailState] = useState<{
    key: string | null
    detail: WarNice | null
    error: string | null
  }>({ key: null, detail: null, error: null })
  const [selectedQuestType, setSelectedQuestType] = useState<string>('main')
  const userNavigatedRef = useRef(false)
  const currentItemRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!userNavigatedRef.current && selectedWarId === null && contextWarId !== null) {
      setSelectedWarId(contextWarId)
    }
  }, [contextWarId, selectedWarId])

  useEffect(() => {
    const controller = new AbortController()
    fetchWarList(browseRegion, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setWarsState({ region: browseRegion, list, error: null })
          if (contextWarId !== null) {
            const matchedWar = list.find((w) => w.id === contextWarId)
            if (matchedWar) {
              setCategory(classifyWarCategory(matchedWar))
            }
          }
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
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
  }, [browseRegion, contextWarId])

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
          const matchingGroup =
            groups.find((g) =>
              g.items.some(
                (item) =>
                  (contextQuestId !== null && item.quest.id === contextQuestId) ||
                  (contextScriptId !== null &&
                    item.quest.phaseScripts?.some((ps) =>
                      ps.scripts.some((sc) => sc.scriptId === contextScriptId),
                    )),
              ),
            ) ?? groups[0]
          setSelectedQuestType(matchingGroup?.questType ?? 'main')
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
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
  }, [browseRegion, selectedWarId, detailKey, contextQuestId, contextScriptId])

  useEffect(() => {
    if (detailKey === null || detailState.key !== detailKey) return
    currentItemRef.current?.scrollIntoView({ block: 'center' })
  }, [detailKey, detailState.key, selectedQuestType])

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
                userNavigatedRef.current = true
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
              {lastProgress.questName ? `${stripQuestTitleMarkup(lastProgress.questName)} ` : ''}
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
                  questName: lastProgress.questName
                    ? stripQuestTitleMarkup(lastProgress.questName)
                    : undefined,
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
                    className={
                      contextWarId === war.id ? 'war-item is-current' : 'war-item'
                    }
                    onClick={() => {
                      userNavigatedRef.current = true
                      setSelectedWarId(war.id)
                    }}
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
              <button
                type="button"
                data-testid="btn-back-to-wars"
                onClick={() => {
                  userNavigatedRef.current = true
                  setSelectedWarId(null)
                }}
              >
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
                          ref={
                            contextScriptId === openingScriptId
                              ? currentItemRef
                              : undefined
                          }
                          type="button"
                          className={
                            contextScriptId === openingScriptId
                              ? 'script-chip is-current'
                              : 'script-chip'
                          }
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
                              {renderQuestTitle(quest.name)}
                            </span>
                            <span className="war-meta">{spotName}</span>
                          </div>
                          <div className="script-chips">
                            {sortedPhases.map((ps) =>
                              ps.scripts.map((sc, idx) => {
                                const isCurrentScript =
                                  contextScriptId === sc.scriptId
                                return (
                                  <button
                                    key={`${ps.phase}-${sc.scriptId}-${idx}`}
                                    ref={isCurrentScript ? currentItemRef : undefined}
                                    type="button"
                                    className={
                                      isCurrentScript
                                        ? 'script-chip is-current'
                                        : 'script-chip'
                                    }
                                    onClick={() =>
                                    onSelectScript({
                                      region: browseRegion,
                                      scriptId: sc.scriptId,
                                      scriptUrl: sc.script,
                                      warId: warDetail.id,
                                      warName: warDetail.name,
                                      spotId,
                                      questId: quest.id,
                                      questName: stripQuestTitleMarkup(quest.name),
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
                                )
                              }),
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
