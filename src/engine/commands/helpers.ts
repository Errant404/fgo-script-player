import type { Region } from '../../types/atlas';
import { FS_SIDE_OFFSET_X } from '../constants';
import type { CharacterSlotState, ScriptCommand, ScriptPosition, StageState, SubCameraState } from '../types';

export function allocEffectNonce(state: StageState): number {
  const n = state.nextEffectNonce > 0 ? state.nextEffectNonce : 1;
  state.nextEffectNonce = n + 1;
  return n;
}

export interface ParseContext {
  region: Region;
  enableFullScreen: boolean;
  charaGraphIds: Set<number>;
  unparsedCount: number;
}

export type CommandParseFn = (
  cmd: string,
  params: string[],
  raw: string,
  lineNumber: number,
  ctx: ParseContext
) => ScriptCommand;

export interface CommandGroup {
  names: readonly string[];
  parse: CommandParseFn;
}

export const POSITION_LIST: ScriptPosition[] = [
  { x: -256, y: 0 },
  { x: 0, y: 0 },
  { x: 256, y: 0 },
  { x: -438, y: 0 },
  { x: -512, y: 0 },
  { x: 438, y: 0 },
  { x: 512, y: 0 },
];

export function parsePosition(posStr?: string): ScriptPosition {
  if (!posStr) return { x: 0, y: 0 };
  if (posStr.includes(',')) {
    const [xs, ys] = posStr.split(',');
    const x = parseFloat(xs);
    const y = parseFloat(ys);
    return {
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
    };
  }
  const idx = parseInt(posStr, 10);
  if (Number.isFinite(idx) && POSITION_LIST[idx]) {
    return { ...POSITION_LIST[idx] };
  }
  return { x: 0, y: 0 };
}

export function parseNum(val: string | undefined, fallback = 0): number {
  if (val === undefined) return fallback;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeColor(c: string | undefined): string {
  if (!c) return '#000000';
  const low = c.toLowerCase();
  if (low === 'black') return '#000000';
  if (low === 'white') return '#ffffff';
  if (low === 'red') return '#cc1111';
  if (low === 'blue') return '#1133aa';
  if (/^[0-9a-f]{8}$/i.test(low)) return `#${low.slice(0, 6)}`;
  if (/^[0-9a-f]{6}$/i.test(low)) return `#${low}`;
  if (/^#[0-9a-f]{6}$/i.test(low)) return low;
  return '#000000';
}

export function parseColorWithAlpha(
  c: string | undefined,
  defaultAlpha = 1
): { color: string; alpha: number } {
  if (!c) return { color: '#000000', alpha: defaultAlpha };
  const low = c.toLowerCase();
  if (/^[0-9a-f]{8}$/i.test(low)) {
    const a = parseInt(low.slice(6, 8), 16) / 255;
    return { color: `#${low.slice(0, 6)}`, alpha: Math.max(0, Math.min(1, a)) };
  }
  return { color: normalizeColor(c), alpha: defaultAlpha };
}

export function parseFsOffset(cmd: string): 'left' | 'right' | undefined {
  if (cmd.includes('FSL') || cmd.includes('SideL')) return 'left';
  if (cmd.includes('FSR') || cmd.includes('SideR')) return 'right';
  return undefined;
}

export function applyFsOffset(x: number, fsOffset?: 'left' | 'right'): number {
  if (fsOffset === 'left') return x - FS_SIDE_OFFSET_X;
  if (fsOffset === 'right') return x + FS_SIDE_OFFSET_X;
  return x;
}

export function getOrCreateSlot(
  characters: Record<string, CharacterSlotState>,
  code: string
): CharacterSlotState {
  if (!characters[code]) {
    characters[code] = {
      code,
      assetType: 'chara',
      assetUrl: '',
      baseName: '',
      face: 0,
      faceTransitionSec: 0,
      crossFadeSec: 0,
      visible: false,
      alpha: 1,
      x: 0,
      y: 0,
      scale: 1,
      depth: 0,
      filter: 'normal',
      flipX: false,
      flipY: false,
      rotation: 0,
      rotationX: 0,
      transitionSec: 0,
      scaleTransitionSec: 0,
      rotationTransitionSec: 0,
      rotationXTransitionSec: 0,
      opacityTransitionSec: 0,
      shake: null,
      activeEffects: [],
    };
  }
  return characters[code];
}

export function getOrCreateSubCamera(
  subCameras: Record<string, SubCameraState>,
  id: string
): SubCameraState {
  if (!subCameras[id]) {
    subCameras[id] = {
      id,
      visible: false,
      alpha: 0,
      opacityTransitionSec: 0,
      x: 0,
      y: 0,
      scale: 1,
      stretchX: 1,
      stretchY: 1,
      depth: 0,
      transitionSec: 0,
      scaleTransitionSec: 0,
      stretchTransitionSec: 0,
      cameraX: 0,
      cameraY: 0,
      cameraScale: 1,
      cameraDurationSec: 0,
      cameraRotation: 0,
      cameraRollDurationSec: 0,
      blurAmount: 0,
      blurTransitionSec: 0,
      edgeWidth: 0,
      edgeColor: 'rgba(255,255,255,0)',
      filter: 'normal',
      shake: null,
    };
  }
  return subCameras[id];
}
