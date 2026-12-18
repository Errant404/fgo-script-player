import type { QuestNice, Region, WarBasic, WarNice } from '../types/atlas.ts'

import { ATLAS_API_BASE } from '../core/constants.ts'

export const API_HOST = ATLAS_API_BASE

const jsonMemoryCache = new Map<string, unknown>()
const inFlightJsonRequests = new Map<string, Promise<unknown>>()

function createAbortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError')
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(createAbortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

async function fetchJsonCached<T>(url: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) {
    throw createAbortError()
  }
  if (jsonMemoryCache.has(url)) {
    return jsonMemoryCache.get(url) as T
  }
  let req = inFlightJsonRequests.get(url) as Promise<T> | undefined
  if (!req) {
    // Do not bind shared in-flight fetches to a single caller's AbortSignal;
    // StrictMode / quick modal toggles would otherwise abort shared callers.
    req = (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching ${url}`)
        }
        const data = (await res.json()) as T
        jsonMemoryCache.set(url, data)
        return data
      } finally {
        inFlightJsonRequests.delete(url)
      }
    })()
    inFlightJsonRequests.set(url, req)
  }
  return awaitWithSignal(req, signal)
}

export function clearAtlasApiCache(): void {
  jsonMemoryCache.clear()
  inFlightJsonRequests.clear()
}

export async function fetchWarList(
  region: Region,
  signal?: AbortSignal,
): Promise<WarBasic[]> {
  return fetchJsonCached<WarBasic[]>(
    `${API_HOST}/export/${region}/basic_war.json`,
    signal,
  )
}

export async function fetchWarDetail(
  region: Region,
  warId: number,
  signal?: AbortSignal,
): Promise<WarNice> {
  return fetchJsonCached<WarNice>(
    `${API_HOST}/nice/${region}/war/${warId}`,
    signal,
  )
}

export interface ScriptMetaQuest {
  id: number
  name: string
  type?: string
  spotId: number
  warId: number
  warLongName?: string
}

export interface ScriptMetaNice {
  scriptId: string
  script: string
  quests: ScriptMetaQuest[]
}

export async function fetchScriptMeta(
  region: Region,
  scriptId: string,
  signal?: AbortSignal,
): Promise<ScriptMetaNice | null> {
  try {
    return await fetchJsonCached<ScriptMetaNice>(
      `${API_HOST}/nice/${region}/script/${scriptId}`,
      signal,
    )
  } catch {
    return null
  }
}

export const QUEST_TYPE_ORDER = [
  'main',
  'free',
  'event',
  'friendship',
  'warBoard',
  'heroballad',
  'autoExecute',
] as const

export interface WarQuestItem {
  quest: QuestNice
  spotId: number
  spotName: string
}

export interface WarQuestGroup {
  questType: string
  items: WarQuestItem[]
}

// FGO assigns sentinel chapterSubIds (>= 85, e.g. 91/92 digests, 98/99 fragments) to non-sequential sections.
const SENTINEL_CHAPTER_SUB_ID = 85

/** Strips FGO quest-title `[dl:...]`/`[/dl]` inline strikethrough tags for plain text labels. */
export function stripQuestTitleMarkup(name: string): string {
  return name.replace(/\[dl:[^\]]*\]|\[\/dl\]/g, '')
}

/** Resolves the display section label for a main quest, suppressing whitespace-only overrides and sentinel IDs. */
export function getQuestSectionLabel(
  quest: QuestNice,
  showSection: boolean,
): string {
  if (!showSection) return ''
  if (quest.chapterSubStr !== undefined && quest.chapterSubStr !== '') {
    return quest.chapterSubStr.trim().replace(/:$/, '')
  }
  if (
    quest.chapterSubId &&
    quest.chapterSubId > 0 &&
    quest.chapterSubId < SENTINEL_CHAPTER_SUB_ID
  ) {
    return String(quest.chapterSubId)
  }
  return ''
}

export function extractWarQuestGroups(war: WarNice): WarQuestGroup[] {
  const byType = new Map<string, WarQuestItem[]>()
  const seenQuestIds = new Set<number>()

  for (const spot of war.spots ?? []) {
    for (const quest of spot.quests ?? []) {
      if (!quest.phaseScripts || quest.phaseScripts.length === 0) continue
      if (seenQuestIds.has(quest.id)) continue
      seenQuestIds.add(quest.id)
      const qType = quest.type || 'other'
      let arr = byType.get(qType)
      if (!arr) {
        arr = []
        byType.set(qType, arr)
      }
      arr.push({
        quest,
        spotId: spot.id,
        spotName: spot.name || `Spot #${spot.id}`,
      })
    }
  }

  for (const arr of byType.values()) {
    arr.sort((a, b) => {
      const pa = a.quest.priority
      const pb = b.quest.priority
      if (typeof pa === 'number' && typeof pb === 'number' && pa !== pb) {
        return pb - pa
      }
      return a.quest.id - b.quest.id
    })
  }

  const orderedTypes = Array.from(byType.keys()).sort((a, b) => {
    const ia = QUEST_TYPE_ORDER.indexOf(a as (typeof QUEST_TYPE_ORDER)[number])
    const ib = QUEST_TYPE_ORDER.indexOf(b as (typeof QUEST_TYPE_ORDER)[number])
    if (ia !== -1 && ib !== -1) return ia - ib
    if (ia !== -1) return -1
    if (ib !== -1) return 1
    return a.localeCompare(b)
  })

  return orderedTypes.map((questType) => ({
    questType,
    items: byType.get(questType)!,
  }))
}

export interface PlaylistItem {
  scriptId: string
  scriptUrl: string
  questId: number
  questName: string
  questType?: string
  spotId: number
}

export function buildWarPlaylist(
  war: WarNice,
  currentScriptId?: string,
  questType?: string,
  currentQuestId?: number,
): PlaylistItem[] {
  const groups = extractWarQuestGroups(war)
  if (groups.length === 0) return []

  let resolvedType = questType
  let resolvedQuestId = currentQuestId

  if ((!resolvedType || resolvedQuestId === undefined) && currentScriptId) {
    outer: for (const g of groups) {
      for (const item of g.items) {
        if (
          item.quest.phaseScripts?.some((p) =>
            p.scripts.some((sc) => sc.scriptId === currentScriptId),
          )
        ) {
          resolvedType = resolvedType ?? g.questType
          resolvedQuestId = resolvedQuestId ?? item.quest.id
          break outer
        }
      }
    }
  }

  const targetGroup =
    (resolvedType
      ? groups.find((g) => g.questType === resolvedType)
      : undefined) ?? groups[0]

  const targetItems =
    targetGroup.questType === 'friendship' && resolvedQuestId !== undefined
      ? targetGroup.items.filter((item) => item.quest.id === resolvedQuestId)
      : targetGroup.items

  const list: PlaylistItem[] = []
  const seenScripts = new Set<string>()
  for (const item of targetItems) {
    const phases = [...(item.quest.phaseScripts ?? [])].sort(
      (a, b) => a.phase - b.phase,
    )
    for (const phase of phases) {
      for (const sc of phase.scripts ?? []) {
        if (seenScripts.has(sc.scriptId)) continue
        seenScripts.add(sc.scriptId)
        list.push({
          scriptId: sc.scriptId,
          scriptUrl: sc.script,
          questId: item.quest.id,
          questName: stripQuestTitleMarkup(item.quest.name),
          questType: item.quest.type,
          spotId: item.spotId,
        })
      }
    }
  }
  return list
}
