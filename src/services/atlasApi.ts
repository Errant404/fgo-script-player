import type { QuestNice, Region, SvtScript, WarBasic, WarNice } from '../types/atlas';
import { resourceCache } from './cache';

export const API_HOST = 'https://api.atlasacademy.io';
export const ASSET_HOST = 'https://static.atlasacademy.io';

export function getScriptAssetUrl(region: Region, scriptId: string): string {
  let scriptPath = '';
  if (scriptId === 'WarEpilogue108') {
    scriptPath = '01/WarEpilogue108';
  } else if (scriptId[0] === '0' || scriptId[0] === '9') {
    if (scriptId.slice(0, 2) === '94') {
      scriptPath = `94/${scriptId.slice(0, 4)}/${scriptId}`;
    } else {
      scriptPath = `${scriptId.slice(0, 2)}/${scriptId}`;
    }
  } else {
    scriptPath = `Common/${scriptId}`;
  }
  return `${ASSET_HOST}/${region}/Script/${scriptPath}.txt`;
}

export function getCharaFigureMergedUrl(region: Region, charaGraphId: number | string): string {
  return `${ASSET_HOST}/${region}/CharaFigure/${charaGraphId}/${charaGraphId}_merged.png`;
}

export function getCharaFigureBaseUrl(region: Region, charaGraphId: number | string): string {
  return `${ASSET_HOST}/${region}/CharaFigure/${charaGraphId}/${charaGraphId}.png`;
}

export function getEquipAssetUrl(region: Region, equipId: string): string {
  return `${ASSET_HOST}/${region}/CharaGraph/${equipId}/${equipId}a.png`;
}

export function getImageAssetUrl(region: Region, imageName: string): string {
  return `${ASSET_HOST}/${region}/Image/${imageName}/${imageName}.png`;
}

export function getBackgroundAssetUrl(
  region: Region,
  bgId: string,
  enableFullScreen: boolean
): string {
  return enableFullScreen
    ? `${ASSET_HOST}/${region}/Back/back${bgId}_1344_626.png`
    : `${ASSET_HOST}/${region}/Back/back${bgId}.png`;
}

export function getMarkImageUrl(region: Region, imageName: string): string {
  return `${ASSET_HOST}/${region}/Marks/${imageName}.png`;
}

export function getBgmAssetUrl(region: Region, fileName: string): string {
  return `${ASSET_HOST}/${region}/Audio/Bgm/${fileName}/${fileName}.mp3`;
}

export function getSoundEffectUrl(region: Region, fileName: string, folderOverride?: string): string {
  let folder = 'SE';
  switch (fileName.slice(0, 2)) {
    case 'ba':
      folder = 'Battle';
      break;
    case 'ad':
      folder = 'SE';
      break;
    case 'ar':
      folder = 'ResidentSE';
      break;
    case '21':
      folder = 'SE_21';
      break;
  }
  return `${ASSET_HOST}/${region}/Audio/${folderOverride ?? folder}/${fileName}.mp3`;
}

export function getVoiceAssetUrl(region: Region, scriptVoice: string): string {
  const splitted = scriptVoice.split('_');
  const voiceLine = splitted[splitted.length - 1] ?? '';
  const fileName = splitted.slice(1).join('_');
  const folderName = voiceLine.startsWith('B') ? 'Servants' : 'ChrVoice';
  const folder = `${folderName}_${splitted[0]}`;
  return `${ASSET_HOST}/${region}/Audio/${folder}/${fileName}.mp3`;
}

export function getTVoiceAssetUrl(region: Region, folder: string, fileName: string): string {
  return `${ASSET_HOST}/${region}/Audio/${folder}/${fileName}.mp3`;
}

export function getMovieAssetUrl(region: Region, movieName: string): string {
  return `${ASSET_HOST}/${region}/Movie/${movieName}.mp4`;
}

export async function fetchWarList(region: Region): Promise<WarBasic[]> {
  return resourceCache.fetchJson<WarBasic[]>(`${API_HOST}/export/${region}/basic_war.json`);
}

export async function fetchWarDetail(region: Region, warId: number): Promise<WarNice> {
  return resourceCache.fetchJson<WarNice>(`${API_HOST}/nice/${region}/war/${warId}`);
}

export interface ScriptMetaQuest {
  id: number;
  name: string;
  type?: string;
  spotId: number;
  warId: number;
  warLongName?: string;
}

export interface ScriptMetaNice {
  scriptId: string;
  script: string;
  quests: ScriptMetaQuest[];
}

export async function fetchScriptMeta(
  region: Region,
  scriptId: string
): Promise<ScriptMetaNice | null> {
  try {
    return await resourceCache.fetchJson<ScriptMetaNice>(
      `${API_HOST}/nice/${region}/script/${scriptId}`
    );
  } catch {
    return null;
  }
}

/** Standard Atlas Academy DB NiceQuestType display order (unknown future types append dynamically). */
export const QUEST_TYPE_ORDER = [
  'main',
  'free',
  'event',
  'friendship',
  'warBoard',
  'heroballad',
  'autoExecute',
] as const;

export interface WarQuestItem {
  quest: QuestNice;
  spotId: number;
  spotName: string;
}

export interface WarQuestGroup {
  questType: string;
  items: WarQuestItem[];
}

/**
 * Extracts all quests containing story scripts from a war, dynamically grouped by exact
 * `quest.type` (matching Atlas Academy DB's `WarPage` grouping) and sorted chronologically by `quest.id`.
 */
export function extractWarQuestGroups(war: WarNice): WarQuestGroup[] {
  const byType = new Map<string, WarQuestItem[]>();
  const seenQuestIds = new Set<number>();

  for (const spot of war.spots ?? []) {
    for (const quest of spot.quests ?? []) {
      if (!quest.phaseScripts || quest.phaseScripts.length === 0) continue;
      if (seenQuestIds.has(quest.id)) continue;
      seenQuestIds.add(quest.id);
      const qType = quest.type || 'other';
      let arr = byType.get(qType);
      if (!arr) {
        arr = [];
        byType.set(qType, arr);
      }
      arr.push({
        quest,
        spotId: spot.id,
        spotName: spot.name || `Spot #${spot.id}`,
      });
    }
  }

  for (const arr of byType.values()) {
    arr.sort((a, b) => a.quest.id - b.quest.id);
  }

  const orderedTypes = Array.from(byType.keys()).sort((a, b) => {
    const ia = QUEST_TYPE_ORDER.indexOf(a as (typeof QUEST_TYPE_ORDER)[number]);
    const ib = QUEST_TYPE_ORDER.indexOf(b as (typeof QUEST_TYPE_ORDER)[number]);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  return orderedTypes.map((questType) => ({
    questType,
    items: byType.get(questType)!,
  }));
}

export interface PlaylistItem {
  scriptId: string;
  scriptUrl: string;
  questId: number;
  questName: string;
  questType?: string;
  spotId: number;
}

/**
 * Builds a chronological (`quest.id` + `phase`) script playlist scoped to the exact `quest.type`
 * of the current script (and for `friendship` interludes, scoped to the current quest only so
 * Next never jumps into an unrelated Servant's interlude), deduplicating repeated `scriptId`s.
 */
export function buildWarPlaylist(
  war: WarNice,
  currentScriptId?: string,
  questType?: string,
  currentQuestId?: number
): PlaylistItem[] {
  const groups = extractWarQuestGroups(war);
  if (groups.length === 0) return [];

  let resolvedType = questType;
  let resolvedQuestId = currentQuestId;

  if ((!resolvedType || resolvedQuestId === undefined) && currentScriptId) {
    outer: for (const g of groups) {
      for (const item of g.items) {
        if (
          item.quest.phaseScripts?.some((p) =>
            p.scripts.some((sc) => sc.scriptId === currentScriptId)
          )
        ) {
          resolvedType = resolvedType ?? g.questType;
          resolvedQuestId = resolvedQuestId ?? item.quest.id;
          break outer;
        }
      }
    }
  }

  const targetGroup =
    (resolvedType ? groups.find((g) => g.questType === resolvedType) : undefined) ?? groups[0];

  // Interludes (`friendship`) are independent per-Servant stories sharing a Singularity map:
  // keep prev/next within the current interlude quest instead of jumping to another Servant.
  const targetItems =
    targetGroup.questType === 'friendship' && resolvedQuestId !== undefined
      ? targetGroup.items.filter((item) => item.quest.id === resolvedQuestId)
      : targetGroup.items;

  const list: PlaylistItem[] = [];
  const seenScripts = new Set<string>();
  for (const item of targetItems) {
    const phases = [...(item.quest.phaseScripts ?? [])].sort((a, b) => a.phase - b.phase);
    for (const phase of phases) {
      for (const sc of phase.scripts ?? []) {
        if (seenScripts.has(sc.scriptId)) continue;
        seenScripts.add(sc.scriptId);
        list.push({
          scriptId: sc.scriptId,
          scriptUrl: sc.script,
          questId: item.quest.id,
          questName: item.quest.name,
          questType: item.quest.type,
          spotId: item.spotId,
        });
      }
    }
  }
  return list;
}

export async function fetchScriptText(region: Region, scriptId: string, customUrl?: string): Promise<string> {
  const url = customUrl || getScriptAssetUrl(region, scriptId);
  return resourceCache.fetchText(url);
}

const svtScriptCache = new Map<string, SvtScript | null>();
const svtScriptFailureCooldown = new Map<string, { retryAt: number; attempts: number }>();
const SVT_SCRIPT_BASE_COOLDOWN_MS = 3_000;
const SVT_SCRIPT_MAX_COOLDOWN_MS = 60_000;

resourceCache.subscribeInvalidation((revokedUrl) => {
  if (revokedUrl === undefined) {
    svtScriptCache.clear();
    svtScriptFailureCooldown.clear();
  }
});

export async function fetchSvtScripts(
  region: Region,
  charaIds: number[]
): Promise<Map<number, SvtScript>> {
  const uniqueIds = Array.from(new Set(charaIds.filter((id) => Number.isFinite(id) && id > 0)));
  const result = new Map<number, SvtScript>();
  const missing: number[] = [];
  const now = Date.now();

  for (const id of uniqueIds) {
    const key = `${region}:${id}`;
    if (svtScriptCache.has(key)) {
      const cached = svtScriptCache.get(key);
      if (cached) {
        result.set(id, cached);
      }
      continue;
    }
    const cooldown = svtScriptFailureCooldown.get(key);
    if (cooldown && cooldown.retryAt > now) {
      continue;
    }
    missing.push(id);
  }

  if (missing.length > 0) {
    // Batch in chunks of 30 to avoid URL length limits
    for (let i = 0; i < missing.length; i += 30) {
      const chunk = missing.slice(i, i + 30);
      const params = chunk.map((id) => `charaId=${id}`).join('&');
      try {
        const list = await resourceCache.fetchJson<SvtScript[]>(
          `${API_HOST}/raw/${region}/svtScript?${params}`
        );
        const foundIds = new Set<number>();
        for (const item of list) {
          foundIds.add(item.id);
          const key = `${region}:${item.id}`;
          svtScriptFailureCooldown.delete(key);
          const existing = svtScriptCache.get(key);
          if (!existing || item.form === 0) {
            svtScriptCache.set(key, item);
          }
          if (!result.has(item.id) || item.form === 0) {
            result.set(item.id, item);
          }
        }
        // Negative-cache absent IDs from a successful API response so callers don't re-fetch every frame
        for (const id of chunk) {
          if (!foundIds.has(id)) {
            const key = `${region}:${id}`;
            svtScriptFailureCooldown.delete(key);
            svtScriptCache.set(key, null);
          }
        }
      } catch {
        // Apply exponential cooldown backoff on failure to prevent live HTTP error storms
        const failNow = Date.now();
        for (const id of chunk) {
          const key = `${region}:${id}`;
          const prev = svtScriptFailureCooldown.get(key);
          const attempts = (prev?.attempts ?? 0) + 1;
          const backoffMs = Math.min(
            SVT_SCRIPT_MAX_COOLDOWN_MS,
            SVT_SCRIPT_BASE_COOLDOWN_MS * Math.pow(2, attempts - 1)
          );
          svtScriptFailureCooldown.set(key, { retryAt: failNow + backoffMs, attempts });
        }
      }
    }
  }

  return result;
}

export function getCachedSvtScript(region: Region, charaId: number): SvtScript | null | undefined {
  return svtScriptCache.get(`${region}:${charaId}`);
}
