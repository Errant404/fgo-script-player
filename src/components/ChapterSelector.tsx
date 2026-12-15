import { useEffect, useMemo, useState } from 'react';
import { REGIONS, type Region, type WarBasic, type WarNice } from '../types/atlas';
import {
  buildWarPlaylist,
  extractWarQuestsByGroup,
  fetchWarDetail,
  fetchWarList,
  type QuestGroup,
} from '../services/atlasApi';
import { getMessages, REGION_LABELS } from '../i18n';
import type { SavedProgress } from '../services/storage';

export interface ScriptSelection {
  region: Region;
  scriptId: string;
  scriptUrl?: string;
  warId?: number;
  warName?: string;
  spotId?: number;
  questId?: number;
  questName?: string;
  /** Ordered list of scripts in this war for prev/next navigation */
  playlist?: Array<{
    scriptId: string;
    scriptUrl: string;
    questId: number;
    questName: string;
    spotId: number;
  }>;
  resumeStep?: number;
  resumeFlags?: Record<string, string>;
  resumeChoices?: Record<number, number>;
}

interface ChapterSelectorProps {
  region: Region;
  onChangeRegion: (region: Region) => void;
  onSelectScript: (selection: ScriptSelection) => void;
  lastProgress: SavedProgress | null;
  onClose?: () => void;
  canClose: boolean;
}

type WarCategory = 'main' | 'event' | 'other';

export function ChapterSelector({
  region,
  onChangeRegion,
  onSelectScript,
  lastProgress,
  onClose,
  canClose,
}: ChapterSelectorProps) {
  const t = getMessages(region);
  const [wars, setWars] = useState<WarBasic[]>([]);
  const [loadingWars, setLoadingWars] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<WarCategory>('main');
  const [search, setSearch] = useState('');
  const [directScriptId, setDirectScriptId] = useState('');

  const [selectedWarId, setSelectedWarId] = useState<number | null>(null);
  const [warDetail, setWarDetail] = useState<WarNice | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [questGroup, setQuestGroup] = useState<QuestGroup>('main');

  useEffect(() => {
    let cancelled = false;
    setLoadingWars(true);
    setError(null);
    setSelectedWarId(null);
    setWarDetail(null);

    fetchWarList(region)
      .then((list) => {
        if (!cancelled) setWars(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingWars(false);
      });

    return () => {
      cancelled = true;
    };
  }, [region]);

  useEffect(() => {
    if (selectedWarId === null) {
      setWarDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setError(null);

    fetchWarDetail(region, selectedWarId)
      .then((detail) => {
        if (!cancelled) {
          setWarDetail(detail);
          const grouped = extractWarQuestsByGroup(detail);
          setQuestGroup(
            grouped.main.length > 0
              ? 'main'
              : grouped.friendship.length > 0
                ? 'friendship'
                : 'other'
          );
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [region, selectedWarId]);

  const filteredWars = useMemo(() => {
    const q = search.trim().toLowerCase();
    return wars.filter((w) => {
      const isMain = w.flags?.includes('mainScenario');
      const isEvent = w.eventId > 0;
      if (category === 'main' && !isMain) return false;
      if (category === 'event' && (!isEvent || isMain)) return false;
      if (category === 'other' && (isMain || isEvent)) return false;

      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.longName.toLowerCase().includes(q) ||
        String(w.id).includes(q) ||
        w.eventName.toLowerCase().includes(q)
      );
    });
  }, [wars, category, search]);

  const groupedQuests = useMemo(
    () => (warDetail ? extractWarQuestsByGroup(warDetail) : null),
    [warDetail]
  );

  const activeGroupPlaylist = useMemo(
    () => (warDetail ? buildWarPlaylist(warDetail, undefined, questGroup) : []),
    [warDetail, questGroup]
  );

  const handleDirectLoad = (e: React.FormEvent) => {
    e.preventDefault();
    const id = directScriptId.trim();
    if (!id) return;
    onSelectScript({ region, scriptId: id, resumeStep: 0 });
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-panel selector-panel">
        <div className="modal-header">
          <h2>{t.chapters}</h2>
          <div className="modal-header-actions">
            <select
              aria-label={t.region}
              value={region}
              onChange={(e) => onChangeRegion(e.target.value as Region)}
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

        {/* Resume last progress bar */}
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
                  resumeStep: lastProgress.stepIndex,
                  resumeFlags: lastProgress.flags,
                  resumeChoices: lastProgress.choiceSelections,
                })
              }
            >
              {t.load}
            </button>
          </div>
        )}

        {/* Direct Script ID input */}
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
              <span className="war-detail-title">
                {warDetail ? warDetail.longName.replace(/\n/g, ' — ') : `#${selectedWarId}`}
              </span>
            </div>

            {groupedQuests &&
              (['main', 'friendship', 'other'] as const).filter((g) => groupedQuests[g].length > 0)
                .length > 1 && (
                <div className="selector-toolbar">
                  <div className="tab-group">
                    {(['main', 'friendship', 'other'] as const).map((g) => {
                      const count = groupedQuests[g].length;
                      if (count === 0) return null;
                      const label =
                        g === 'main'
                          ? t.questGroupMain
                          : g === 'friendship'
                            ? t.questGroupFriendship
                            : t.questGroupOther;
                      return (
                        <button
                          key={g}
                          type="button"
                          className={questGroup === g ? 'active' : ''}
                          onClick={() => setQuestGroup(g)}
                        >
                          {label} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

            <div className="selector-list">
              {loadingDetail ? (
                <div className="status-text">{t.loading}</div>
              ) : warDetail && groupedQuests ? (
                (() => {
                  const items = groupedQuests[questGroup];
                  if (items.length === 0) {
                    return <div className="status-text">{t.noScripts}</div>;
                  }
                  return items.map(({ quest, spotId, spotName }) => {
                    const sortedPhases = [...(quest.phaseScripts ?? [])].sort(
                      (a, b) => a.phase - b.phase
                    );
                    return (
                      <div key={quest.id} className="spot-group">
                        <div className="quest-header">
                          <span className="quest-title">
                            {quest.chapterSubStr?.trim() ? `[${quest.chapterSubStr.trim()}] ` : ''}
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
                                    region,
                                    scriptId: sc.scriptId,
                                    scriptUrl: sc.script,
                                    warId: warDetail.id,
                                    warName: warDetail.name,
                                    spotId,
                                    questId: quest.id,
                                    questName: quest.name,
                                    playlist: activeGroupPlaylist,
                                    resumeStep: 0,
                                  })
                                }
                              >
                                P{ps.phase}-{idx + 1} ({sc.scriptId})
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  });
                })()
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
