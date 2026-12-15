import { getImageAssetUrl } from '../../services/atlasApi';
import type { ScriptCommand, StageState } from '../types';
import {
  applyFsOffset,
  getOrCreateSubCamera,
  parseFsOffset,
  parseNum,
  parsePosition,
  type CommandGroup,
} from './helpers';

function parseRgbaCsv(raw?: string): string {
  if (!raw) return 'rgba(255,255,255,0)';
  const parts = raw.split(',').map((s) => parseFloat(s));
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
    return 'rgba(255,255,255,0)';
  }
  const r = Math.max(0, Math.min(255, Math.round(parts[0])));
  const g = Math.max(0, Math.min(255, Math.round(parts[1])));
  const b = Math.max(0, Math.min(255, Math.round(parts[2])));
  const a = parts[3] !== undefined ? Math.max(0, Math.min(1, parts[3] / 255)) : 1;
  return `rgba(${r},${g},${b},${a})`;
}

export const cameraCommandGroups: CommandGroup[] = [
  {
    names: ['cameraMove'],
    parse: (_cmd, params, _raw, lineNumber) => {
      // [cameraMove <duration> <x,y> <scale>]
      const pos = parsePosition(params[2]);
      return {
        type: 'CAMERA_MOVE',
        lineNumber,
        durationSec: parseNum(params[1]),
        x: pos.x,
        y: pos.y,
        scale: parseNum(params[3], 1),
      };
    },
  },
  {
    names: ['cameraMoveEase'],
    parse: (_cmd, params, _raw, lineNumber) => {
      // [cameraMoveEase <x,y> <duration> <easing> <scale>]
      const pos = parsePosition(params[1]);
      return {
        type: 'CAMERA_MOVE',
        lineNumber,
        x: pos.x,
        y: pos.y,
        durationSec: parseNum(params[2]),
        easing: params[3],
        scale: parseNum(params[4], 1),
      };
    },
  },
  {
    names: ['cameraHome'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CAMERA_HOME',
      lineNumber,
      durationSec: parseNum(params[1]),
    }),
  },
  {
    names: ['cameraRoll'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CAMERA_ROLL',
      lineNumber,
      angle: parseNum(params[1]),
      durationSec: 0,
    }),
  },
  {
    names: ['cameraRollMove'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CAMERA_ROLL',
      lineNumber,
      durationSec: parseNum(params[1]),
      angle: parseNum(params[2]),
    }),
  },
  {
    names: ['cameraFilter'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const filter = (params[1] ?? 'normal').toLowerCase();
      const supported =
        filter === 'normal' ||
        filter === 'gray' ||
        filter === 'inversion' ||
        filter === 'invert' ||
        filter === 'darkred' ||
        filter === 'aberration' ||
        filter === 'sepia';
      return {
        type: 'CAMERA_FILTER',
        lineNumber,
        filter,
        gap: !supported
          ? {
              level: 'degraded',
              name: `cameraFilter:${filter}`,
              reason: 'Unsupported camera filter name',
            }
          : undefined,
      };
    },
  },
  {
    names: ['blur'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'BLUR',
      lineNumber,
      amount: parseNum(params[3] ?? params[2]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['blurOff'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'BLUR',
      lineNumber,
      amount: 0,
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: [
      'subCameraOn',
      'subCameraOff',
      'subCameraFilter',
      'subCameraMove',
      'subCameraMoveEase',
      'subCameraHome',
      'subCameraRoll',
      'subCameraRollMove',
      'subRenderFadein',
      'subRenderFadeinFSL',
      'subRenderFadeinFSR',
      'subRenderFadeinFSSideL',
      'subRenderFadeinFSSideR',
      'subRenderFadeout',
      'subRenderMove',
      'subRenderMoveFSL',
      'subRenderMoveFSR',
      'subRenderMoveFSSideL',
      'subRenderMoveFSSideR',
      'subRenderMoveEase',
      'subRenderMoveEaseFSL',
      'subRenderMoveEaseFSR',
      'subRenderMoveEaseFSSideL',
      'subRenderMoveEaseFSSideR',
      'subRenderScale',
      'subRenderMoveScale',
      'subRenderMoveScaleEase',
      'subRenderDepth',
      'subRenderShake',
      'subRenderShakeStop',
      'subBlur',
      'subBlurOff',
      'subBlur2',
      'subBlur2Off',
      'subStretch',
      'subStretchout',
    ],
    parse: (cmd, params, _raw, lineNumber, ctx) => {
      const target = params[1]?.startsWith('#') ? params[1] : undefined;
      const base = {
        type: 'SUB_CAMERA' as const,
        lineNumber,
        action: cmd,
        target,
        args: params.slice(1),
        fsOffset: parseFsOffset(cmd),
      };

      if (cmd === 'subCameraFilter') {
        // [subCameraFilter #A maskEdge cut359_mask10 5 255,255,255,255] or [subCameraFilter #A through]
        const mode = params[2] ?? '';
        const maskName = mode.startsWith('mask') ? params[3] : undefined;
        return {
          ...base,
          maskUrl: maskName ? getImageAssetUrl(ctx.region, maskName) : undefined,
          edgeWidth: mode === 'maskEdge' ? parseNum(params[4]) : 0,
          edgeColor: mode === 'maskEdge' ? parseRgbaCsv(params[5]) : 'rgba(255,255,255,0)',
        };
      }
      if (cmd.startsWith('subRenderFadein')) {
        // [subRenderFadein* #A <dur> <x,y>]
        return {
          ...base,
          durationSec: parseNum(params[2]),
          position: params[3] !== undefined ? parsePosition(params[3]) : undefined,
        };
      }
      if (cmd === 'subRenderFadeout') {
        return { ...base, durationSec: parseNum(params[2]) };
      }
      if (cmd.startsWith('subRenderMoveEase') || cmd.startsWith('subRenderMove')) {
        if (cmd.includes('Scale')) {
          return {
            ...base,
            scale: parseNum(params[2], 1),
            durationSec: parseNum(params[3]),
            easing: cmd.includes('Ease') ? params[4] : undefined,
          };
        }
        // [subRenderMove* #A <x,y> <dur> [easing]]
        return {
          ...base,
          position: parsePosition(params[2]),
          durationSec: parseNum(params[3]),
          easing: cmd.includes('Ease') ? params[4] : undefined,
        };
      }
      if (cmd === 'subRenderScale') {
        return { ...base, scale: parseNum(params[2], 1), durationSec: 0 };
      }
      if (cmd === 'subRenderDepth') {
        return { ...base, depth: parseNum(params[2]) };
      }
      if (cmd === 'subCameraMove') {
        // [subCameraMove #A <dur> <x,y> <scale>]
        return {
          ...base,
          durationSec: parseNum(params[2]),
          position: parsePosition(params[3]),
          scale: parseNum(params[4], 1),
        };
      }
      if (cmd === 'subCameraMoveEase') {
        // [subCameraMoveEase #A <x,y> <dur> <easing> <scale>]
        return {
          ...base,
          position: parsePosition(params[2]),
          durationSec: parseNum(params[3]),
          easing: params[4],
          scale: parseNum(params[5], 1),
        };
      }
      if (cmd === 'subCameraHome') {
        return { ...base, durationSec: parseNum(params[2]) };
      }
      if (cmd === 'subCameraRoll') {
        return { ...base, scale: parseNum(params[2]), durationSec: 0 };
      }
      if (cmd === 'subCameraRollMove') {
        return { ...base, durationSec: parseNum(params[2]), scale: parseNum(params[3]) };
      }
      if (cmd === 'subBlur' || cmd === 'subBlur2') {
        return {
          ...base,
          durationSec: parseNum(params[3]),
          blurAmount: parseNum(params[5] ?? params[4]),
        };
      }
      if (cmd === 'subBlurOff' || cmd === 'subBlur2Off') {
        return {
          ...base,
          durationSec: parseNum(params[3]),
          blurAmount: 0,
        };
      }
      if (cmd === 'subStretch' || cmd === 'subStretchout') {
        return {
          ...base,
          gap: {
            level: 'unimplemented',
            name: cmd,
            reason: 'Sub-camera stretch distortion shader not implemented',
          },
        };
      }
      return base;
    },
  },
];

export function executeCameraCommand(cmd: ScriptCommand, state: StageState): boolean {
  switch (cmd.type) {
    case 'CAMERA_MOVE':
      state.camera = {
        x: cmd.x,
        y: cmd.y,
        scale: cmd.scale || 1,
        rotation: state.camera.rotation,
        durationSec: cmd.durationSec,
        easing: cmd.easing,
      };
      return true;
    case 'CAMERA_HOME':
      state.camera = {
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        durationSec: cmd.durationSec,
        easing: undefined,
      };
      return true;
    case 'CAMERA_ROLL':
      state.camera = {
        ...state.camera,
        rotation: cmd.angle,
        durationSec: cmd.durationSec,
      };
      return true;
    case 'CAMERA_FILTER':
      state.cameraFilter = cmd.filter;
      return true;
    case 'BLUR':
      state.blurAmount = cmd.amount;
      state.blurTransitionSec = cmd.durationSec;
      return true;
    case 'SUB_CAMERA': {
      if (cmd.action === 'subCameraOff') {
        state.subCameras = {};
        return true;
      }
      if (cmd.action === 'subCameraOn') {
        return true;
      }
      const id = cmd.target ?? '#A';
      const sub = getOrCreateSubCamera(state.subCameras, id);
      if (cmd.action === 'subCameraFilter') {
        sub.maskUrl = cmd.maskUrl;
        sub.edgeWidth = cmd.edgeWidth ?? 0;
        sub.edgeColor = cmd.edgeColor ?? 'rgba(255,255,255,0)';
      } else if (cmd.action.startsWith('subRenderFadein')) {
        sub.visible = true;
        sub.alpha = 1;
        sub.opacityTransitionSec = cmd.durationSec ?? 0;
        if (cmd.position) {
          sub.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
          sub.y = cmd.position.y;
          sub.transitionSec = 0;
        }
      } else if (cmd.action === 'subRenderFadeout') {
        sub.visible = false;
        sub.alpha = 0;
        sub.opacityTransitionSec = cmd.durationSec ?? 0;
      } else if (cmd.action.startsWith('subRenderMove') && !cmd.action.includes('Scale')) {
        if (cmd.position) {
          sub.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
          sub.y = cmd.position.y;
        }
        sub.transitionSec = cmd.durationSec ?? 0;
        sub.moveEasing = cmd.easing;
      } else if (cmd.action === 'subRenderScale' || cmd.action.includes('MoveScale')) {
        sub.scale = cmd.scale ?? 1;
        sub.transitionSec = cmd.durationSec ?? 0;
        sub.moveEasing = cmd.easing;
      } else if (cmd.action === 'subRenderDepth') {
        sub.depth = cmd.depth ?? 0;
      } else if (cmd.action === 'subCameraMove' || cmd.action === 'subCameraMoveEase') {
        if (cmd.position) {
          sub.cameraX = cmd.position.x;
          sub.cameraY = cmd.position.y;
        }
        sub.cameraScale = cmd.scale ?? 1;
        sub.cameraDurationSec = cmd.durationSec ?? 0;
        sub.cameraEasing = cmd.easing;
      } else if (cmd.action === 'subCameraHome') {
        sub.cameraX = 0;
        sub.cameraY = 0;
        sub.cameraScale = 1;
        sub.cameraRotation = 0;
        sub.cameraDurationSec = cmd.durationSec ?? 0;
      } else if (cmd.action === 'subCameraRoll' || cmd.action === 'subCameraRollMove') {
        sub.cameraRotation = cmd.scale ?? 0;
        sub.cameraDurationSec = cmd.durationSec ?? 0;
      } else if (cmd.action.startsWith('subBlur')) {
        sub.blurAmount = cmd.blurAmount ?? 0;
        sub.blurTransitionSec = cmd.durationSec ?? 0;
      } else if (cmd.action === 'subRenderShake') {
        sub.shake = {
          intervalSec: parseNum(cmd.args[1]),
          powerX: parseNum(cmd.args[2]),
          powerY: parseNum(cmd.args[3]),
          durationSec: parseNum(cmd.args[4]),
          nonce: (sub.shake?.nonce ?? 0) + 1,
        };
      } else if (cmd.action === 'subRenderShakeStop') {
        sub.shake = null;
      }
      return true;
    }
    default:
      return false;
  }
}
