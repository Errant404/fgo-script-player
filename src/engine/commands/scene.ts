import {
  ASSET_HOST,
  getBackgroundAssetUrl,
  getImageAssetUrl,
} from '../../services/atlasApi';
import { SCENE_SET_DEFAULT_DEPTH } from '../constants';
import type { ScriptCommand, StageState } from '../types';
import { normalizeColor, parseNum, parsePosition, type CommandGroup } from './helpers';

export const sceneCommandGroups: CommandGroup[] = [
  {
    names: ['enableFullScreen'],
    parse: (_cmd, _params, _raw, lineNumber, ctx) => {
      ctx.enableFullScreen = true;
      return { type: 'ENABLE_FULL_SCREEN', lineNumber };
    },
  },
  {
    names: ['scene'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const bgId = params[1] ?? '';
      const p2 = params[2];
      const p3 = params[3];
      let crossFadeSec: number | undefined;
      if (p2 !== undefined && Number.isFinite(parseFloat(p2))) {
        crossFadeSec = parseNum(p2);
      } else if (p3 !== undefined && Number.isFinite(parseFloat(p3))) {
        crossFadeSec = parseNum(p3);
      }
      return {
        type: 'SCENE',
        lineNumber,
        bgId,
        assetUrl: getBackgroundAssetUrl(ctx.region, bgId, ctx.enableFullScreen),
        crossFadeSec,
      };
    },
  },
  {
    names: ['masterScene'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const maleBg = params[1] ?? '';
      const femaleBg = params[2] ?? maleBg;
      return {
        type: 'SCENE',
        lineNumber,
        bgId: maleBg,
        assetUrl: getBackgroundAssetUrl(ctx.region, maleBg, ctx.enableFullScreen),
        femaleAssetUrl: getBackgroundAssetUrl(ctx.region, femaleBg, ctx.enableFullScreen),
        crossFadeSec: params[3] !== undefined ? parseNum(params[3]) : undefined,
      };
    },
  },
  {
    names: ['bScene'],
    parse: (cmd, params, _raw, lineNumber, ctx) => {
      const rawArg = params[1] ?? '';
      const segments = rawArg.split(',');
      const fallbackBg = (segments[segments.length - 1] ?? '').split(/[：:]/)[0] || '';
      return {
        type: 'SCENE',
        lineNumber,
        bgId: fallbackBg,
        assetUrl: getBackgroundAssetUrl(ctx.region, fallbackBg, ctx.enableFullScreen),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Uses default fallback background (no quest-clear scene selection)',
        },
      };
    },
  },
  {
    names: ['sceneSet'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const bgId = params[2] ?? '';
      return {
        type: 'SCENE_SET',
        lineNumber,
        code: params[1] ?? '',
        bgId,
        assetUrl: getBackgroundAssetUrl(ctx.region, bgId, ctx.enableFullScreen),
        basePosition: parsePosition(params[3]),
      };
    },
  },
  {
    names: ['pictureFrame', 'pictureFrameTop'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const name = params[1];
      let assetUrl: string | undefined;
      if (name) {
        assetUrl =
          name === 'cut063_cinema' && ctx.enableFullScreen
            ? `${ASSET_HOST}/${ctx.region}/Image/cut063_cinema_fs/cut063_cinema_fs.png`
            : getImageAssetUrl(ctx.region, name);
      }
      return { type: 'PICTURE_FRAME', lineNumber, assetUrl };
    },
  },
  {
    names: ['backCameraColor'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'BACK_CAMERA_COLOR',
      lineNumber,
      color: params[1] ? normalizeColor(params[1]) : '#000000',
    }),
  },
];

export function executeSceneCommand(
  cmd: ScriptCommand,
  state: StageState,
  masterGender: 'male' | 'female'
): boolean {
  switch (cmd.type) {
    case 'ENABLE_FULL_SCREEN':
      state.fullScreen = true;
      return true;
    case 'SCENE':
      state.backgroundUrl =
        masterGender === 'female' && cmd.femaleAssetUrl ? cmd.femaleAssetUrl : cmd.assetUrl;
      state.backgroundCrossFadeSec = cmd.crossFadeSec ?? 0;
      return true;
    case 'SCENE_SET':
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'scene',
        assetUrl: cmd.assetUrl,
        baseName: cmd.bgId,
        face: 0,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: cmd.basePosition.x,
        y: cmd.basePosition.y,
        scale: 1,
        depth: SCENE_SET_DEFAULT_DEPTH,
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
      return true;
    case 'PICTURE_FRAME':
      state.pictureFrameUrl = cmd.assetUrl ?? null;
      return true;
    case 'BACK_CAMERA_COLOR':
      state.backCameraColor = cmd.color;
      return true;
    default:
      return false;
  }
}
