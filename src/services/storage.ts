import { detectDefaultRegion } from '../i18n/index.ts'
import type { Region } from '../types/atlas.ts'

const STORAGE_KEY_SETTINGS = 'fgo_player_settings_v1'
const STORAGE_KEY_LAST_PROGRESS = 'fgo_player_last_progress_v1'

export interface PlayerSettings {
  region: Region
  masterGender: 'male' | 'female'
  masterName: string
  muted: boolean
  bgmVolume: number
  seVolume: number
  voiceVolume: number
  autoPlay: boolean
  autoDelayMs: number
  landscapeDirection: 'cw' | 'ccw'
}

export interface SavedProgress {
  region: Region
  warId?: number
  warName?: string
  spotId?: number
  questId?: number
  questName?: string
  scriptId: string
  scriptUrl?: string
  stepIndex: number
  pc: number
  updatedAt: number
}

export function loadSettings(): PlayerSettings {
  const defaultRegion = detectDefaultRegion()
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
    landscapeDirection: 'cw',
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS)
    if (!raw) return defaults
    return { ...defaults, ...(JSON.parse(raw) as Partial<PlayerSettings>) }
  } catch {
    return defaults
  }
}

export function saveSettings(settings: PlayerSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings))
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastProgress(): SavedProgress | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LAST_PROGRESS)
    if (!raw) return null
    return JSON.parse(raw) as SavedProgress
  } catch {
    return null
  }
}

export function saveLastProgress(progress: SavedProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY_LAST_PROGRESS, JSON.stringify(progress))
  } catch {
    // Ignore storage quota errors
  }
}
