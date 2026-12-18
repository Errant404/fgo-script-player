import { VALID_REGIONS, type Region } from '../core/types.ts'

export type { Region }

export const REGIONS: readonly Region[] = VALID_REGIONS

export interface WarBasic {
  id: number
  age: string
  name: string
  longName: string
  flags: string[]
  eventId: number
  eventName: string
}

export interface PhaseScriptEntry {
  scriptId: string
  script: string
}

export interface PhaseScripts {
  phase: number
  scripts: PhaseScriptEntry[]
}

export interface QuestNice {
  id: number
  name: string
  type: string
  consumeType?: string
  consume?: number
  spotId: number
  spotName?: string
  warId: number
  warLongName?: string
  chapterId?: number
  chapterSubId?: number
  chapterSubStr?: string
  priority?: number
  phaseScripts?: PhaseScripts[]
}

export interface SpotNice {
  id: number
  joinSpotIds?: number[]
  name: string
  quests: QuestNice[]
}

export interface WarNice {
  id: number
  age: string
  name: string
  longName: string
  flags: string[]
  eventId: number
  eventName: string
  scriptId?: string
  spots: SpotNice[]
}
