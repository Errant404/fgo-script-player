export type Region = 'JP' | 'NA' | 'CN' | 'TW' | 'KR';

export const REGIONS: Region[] = ['JP', 'NA', 'CN', 'TW', 'KR'];

export interface WarBasic {
  id: number;
  age: string;
  name: string;
  longName: string;
  flags: string[];
  eventId: number;
  eventName: string;
}

export interface PhaseScriptEntry {
  scriptId: string;
  script: string;
}

export interface PhaseScripts {
  phase: number;
  scripts: PhaseScriptEntry[];
}

export interface QuestNice {
  id: number;
  name: string;
  type: string;
  consumeType?: string;
  consume?: number;
  spotId: number;
  spotName?: string;
  warId: number;
  warLongName?: string;
  chapterId?: number;
  chapterSubId?: number;
  chapterSubStr?: string;
  phaseScripts?: PhaseScripts[];
}

export interface SpotNice {
  id: number;
  joinSpotIds?: number[];
  name: string;
  quests: QuestNice[];
}

export interface WarNice {
  id: number;
  age: string;
  name: string;
  longName: string;
  flags: string[];
  eventId: number;
  eventName: string;
  scriptId?: string;
  spots: SpotNice[];
}

export interface SvtScriptExtendData {
  faceSize?: number;
  faceSizeRect?: [number, number];
  [key: string]: unknown;
}

export interface SvtScript {
  id: number;
  form: number;
  faceX: number;
  faceY: number;
  bgImageId: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  offsetXMyroom?: number;
  offsetYMyroom?: number;
  extendData: SvtScriptExtendData;
}
