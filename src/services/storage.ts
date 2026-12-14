import type { Region } from '../types/atlas';
import { detectDefaultRegion } from '../i18n';

const STORAGE_KEY_SETTINGS = 'fgo_player_settings_v1';
const STORAGE_KEY_LAST_PROGRESS = 'fgo_player_last_progress_v1';
const STORAGE_KEY_SCRIPT_BOOKMARKS = 'fgo_player_script_bookmarks_v1';

export interface PlayerSettings {
  region: Region;
  masterGender: 'male' | 'female';
  masterName: string;
  muted: boolean;
  bgmVolume: number;
  seVolume: number;
  voiceVolume: number;
  autoPlay: boolean;
  autoDelayMs: number;
}

export interface SavedProgress {
  region: Region;
  warId?: number;
  warName?: string;
  spotId?: number;
  questId?: number;
  questName?: string;
  scriptId: string;
  scriptUrl?: string;
  stepIndex: number;
  pc: number;
  flags: Record<string, string>;
  choiceSelections?: Record<number, number>;
  updatedAt: number;
}

export function loadSettings(): PlayerSettings {
  const defaultRegion = detectDefaultRegion();
  const defaults: PlayerSettings = {
    region: defaultRegion,
    masterGender: 'male',
    masterName: '',
    muted: false,
    bgmVolume: 0.45,
    seVolume: 0.7,
    voiceVolume: 0.9,
    autoPlay: false,
    autoDelayMs: 2200,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: PlayerSettings) {
  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastProgress(): SavedProgress | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LAST_PROGRESS);
    if (!raw) return null;
    return JSON.parse(raw) as SavedProgress;
  } catch {
    return null;
  }
}

export function saveLastProgress(progress: SavedProgress) {
  try {
    localStorage.setItem(STORAGE_KEY_LAST_PROGRESS, JSON.stringify(progress));
    const bookmarks = loadScriptBookmarks();
    bookmarks[`${progress.region}:${progress.scriptId}`] = {
      stepIndex: progress.stepIndex,
      pc: progress.pc,
      flags: progress.flags,
      choiceSelections: progress.choiceSelections,
      updatedAt: progress.updatedAt,
    };
    // Keep at most 100 bookmarks
    const entries = Object.entries(bookmarks);
    if (entries.length > 100) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const trimmed = Object.fromEntries(entries.slice(0, 100));
      localStorage.setItem(STORAGE_KEY_SCRIPT_BOOKMARKS, JSON.stringify(trimmed));
    } else {
      localStorage.setItem(STORAGE_KEY_SCRIPT_BOOKMARKS, JSON.stringify(bookmarks));
    }
  } catch {
    // Ignore
  }
}

export interface ScriptBookmark {
  stepIndex: number;
  pc: number;
  flags: Record<string, string>;
  choiceSelections?: Record<number, number>;
  updatedAt: number;
}

export function loadScriptBookmarks(): Record<string, ScriptBookmark> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SCRIPT_BOOKMARKS);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, ScriptBookmark>;
  } catch {
    return {};
  }
}

export function getScriptBookmark(region: Region, scriptId: string): ScriptBookmark | null {
  const bookmarks = loadScriptBookmarks();
  return bookmarks[`${region}:${scriptId}`] ?? null;
}
