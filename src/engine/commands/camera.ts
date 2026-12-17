import { getImageAssetUrl } from '../../services/atlasApi';
import type { ScriptCommand, StageState } from '../types';
import {
  allocEffectNonce,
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
      amount: parseNum(params[4] ?? params[3] ?? params[2]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['blurOff'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const p1 = params[1];
      const p2 = params[2];
      const dur =
        params.length === 2
          ? parseNum(p1)
          : p2 !== undefined && Number.isFinite(parseFloat(p2))
            ? parseNum(p2)
            : parseNum(p1);
      return {
        type: 'BLUR',
        lineNumber,
        amount: 0,
        durationSec: dur,
      };
    },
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
      const hasExplicitTarget = Boolean(params[1]?.startsWith('#'));
      const target = hasExplicitTarget ? params[1] : undefined;
      const argOffset = hasExplicitTarget ? 1 : 0;
      const p = (idx: number) => params[idx + argOffset];
      const base = {
        type: 'SUB_CAMERA' as const,
        lineNumber,
        action: cmd,
        target,
        args: params.slice(1),
        fsOffset: parseFsOffset(cmd),
      };

      if (cmd === 'subCameraFilter') {
        // [subCameraFilter #A maskEdge(&gray) cut359_mask10 5 255,255,255,255] or [subCameraFilter #A gray/inversion/through/normal]
        const mode = p(1) ?? '';
        const tokens = mode.toLowerCase().split('&');
        const hasMask = tokens.includes('mask') || tokens.includes('maskedge');
        const isMaskEdge = tokens.includes('maskedge');
        const maskName = hasMask ? p(2) : undefined;
        const colorFilter =
          tokens.find(
            (t) =>
              t === 'gray' ||
              t === 'inversion' ||
              t === 'invert' ||
              t === 'darkred' ||
              t === 'sepia' ||
              t === 'aberration'
          ) ?? 'normal';
        return {
          ...base,
          maskUrl: maskName && !maskName.startsWith('#') ? getImageAssetUrl(ctx.region, maskName) : undefined,
          edgeWidth: isMaskEdge ? parseNum(p(3)) : 0,
          edgeColor: isMaskEdge ? parseRgbaCsv(p(4)) : 'rgba(255,255,255,0)',
          filter: colorFilter,
        };
      }
      if (cmd.startsWith('subRenderFadein')) {
        // [subRenderFadein* [#A] <dur> <x,y>]
        return {
          ...base,
          durationSec: parseNum(p(1)),
          position: p(2) !== undefined ? parsePosition(p(2)) : undefined,
        };
      }
      if (cmd === 'subRenderFadeout') {
        return { ...base, durationSec: parseNum(p(1)) };
      }
      if (cmd.startsWith('subRenderMoveEase') || cmd.startsWith('subRenderMove')) {
        if (cmd.includes('Scale')) {
          return {
            ...base,
            scale: parseNum(p(1), 1),
            durationSec: parseNum(p(2)),
            easing: cmd.includes('Ease') ? p(3) : undefined,
          };
        }
        // [subRenderMove* [#A] <x,y> <dur> [easing]]
        return {
          ...base,
          position: parsePosition(p(1)),
          durationSec: parseNum(p(2)),
          easing: cmd.includes('Ease') ? p(3) : undefined,
        };
      }
      if (cmd === 'subRenderScale') {
        return { ...base, scale: parseNum(p(1), 1), durationSec: 0 };
      }
      if (cmd === 'subRenderDepth') {
        return { ...base, depth: parseNum(p(1)) };
      }
      if (cmd === 'subCameraMove') {
        // [subCameraMove #A <dur> <x,y> <scale>]
        return {
          ...base,
          durationSec: parseNum(p(1)),
          position: parsePosition(p(2)),
          scale: parseNum(p(3), 1),
        };
      }
      if (cmd === 'subCameraMoveEase') {
        // [subCameraMoveEase #A <x,y> <dur> <easing> <scale>]
        return {
          ...base,
          position: parsePosition(p(1)),
          durationSec: parseNum(p(2)),
          easing: p(3),
          scale: parseNum(p(4), 1),
        };
      }
      if (cmd === 'subCameraHome') {
        return { ...base, durationSec: parseNum(p(1)) };
      }
      if (cmd === 'subCameraRoll') {
        return { ...base, scale: parseNum(p(1)), durationSec: 0 };
      }
      if (cmd === 'subCameraRollMove') {
        return { ...base, durationSec: parseNum(p(1)), scale: parseNum(p(2)) };
      }
      if (cmd === 'subBlur' || cmd === 'subBlur2') {
        return {
          ...base,
          durationSec: parseNum(p(2)),
          blurAmount: parseNum(p(4) ?? p(3)),
        };
      }
      if (cmd === 'subBlurOff' || cmd === 'subBlur2Off') {
        return {
          ...base,
          durationSec: parseNum(p(2)),
          blurAmount: 0,
        };
      }
      if (cmd === 'subStretch') {
        // Supports [subStretch [#A] on|off], [subStretch [#A] <dur> <sx,sy>], [subStretch [#A] <dur> <sx> [sy]], or [subStretch [#A] <sx,sy> <dur>]
        const a1 = p(1);
        const a2 = p(2);
        const a3 = p(3);
        const a1Low = a1?.toLowerCase();
        if (a1Low === 'on' || a1Low === 'off') {
          return {
            ...base,
            durationSec: 0,
            stretchX: 1,
            stretchY: 1,
            stretchEnabled: a1Low === 'on',
          };
        }
        let durationSec = 0;
        let stretchX = 1;
        let stretchY = 1;
        if (a1 && a1.includes(',')) {
          const pair = parsePosition(a1);
          stretchX = pair.x || 1;
          stretchY = pair.y || 1;
          durationSec = parseNum(a2);
        } else if (a2 && a2.includes(',')) {
          durationSec = parseNum(a1);
          const pair = parsePosition(a2);
          stretchX = pair.x || 1;
          stretchY = pair.y || 1;
        } else {
          durationSec = parseNum(a1);
          stretchX = parseNum(a2, 1) || 1;
          stretchY = a3 !== undefined ? parseNum(a3, 1) || 1 : stretchX;
        }
        return {
          ...base,
          durationSec,
          stretchX,
          stretchY,
        };
      }
      if (cmd === 'subStretchout') {
        const a1 = p(1);
        const a2 = p(2);
        const a3 = p(3);
        const a1IsNum = a1 !== undefined && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(a1);
        if (a1 && !a1IsNum) {
          const targetScale = a3 !== undefined ? parseNum(a3, 1) || 1 : 1;
          return {
            ...base,
            durationSec: parseNum(a2),
            scale: a3 !== undefined ? targetScale : undefined,
            stretchX: targetScale,
            stretchY: targetScale,
          };
        }
        return {
          ...base,
          durationSec: parseNum(a1),
          stretchX: 1,
          stretchY: 1,
        };
      }
      if (cmd === 'subRenderShake') {
        return {
          ...base,
          shakeIntervalSec: parseNum(p(1)),
          shakePowerX: parseNum(p(2)),
          shakePowerY: parseNum(p(3)),
          shakeDurationSec: parseNum(p(4)),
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
        rollDurationSec: state.camera.rollDurationSec,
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
        rollDurationSec: cmd.durationSec,
        easing: undefined,
      };
      return true;
    case 'CAMERA_ROLL':
      state.camera = {
        ...state.camera,
        rotation: cmd.angle,
        rollDurationSec: cmd.durationSec,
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
        const count = Math.max(1, Math.min(8, parseInt(cmd.args[0] ?? '1', 10) || 1));
        for (let i = 0; i < count; i++) {
          const id = `#${String.fromCharCode(65 + i)}`;
          getOrCreateSubCamera(state.subCameras, id);
        }
        return true;
      }
      const id = cmd.target ?? '#A';
      const sub = getOrCreateSubCamera(state.subCameras, id);
      if (cmd.action === 'subCameraFilter') {
        sub.maskUrl = cmd.maskUrl;
        sub.edgeWidth = cmd.edgeWidth ?? 0;
        sub.edgeColor = cmd.edgeColor ?? 'rgba(255,255,255,0)';
        sub.filter = cmd.filter ?? 'normal';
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
        sub.scaleTransitionSec = cmd.durationSec ?? 0;
        sub.scaleEasing = cmd.easing;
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
        sub.cameraRollDurationSec = cmd.durationSec ?? 0;
        sub.cameraEasing = undefined;
      } else if (cmd.action === 'subCameraRoll' || cmd.action === 'subCameraRollMove') {
        sub.cameraRotation = cmd.scale ?? 0;
        sub.cameraRollDurationSec = cmd.durationSec ?? 0;
      } else if (cmd.action.startsWith('subBlur')) {
        sub.blurAmount = cmd.blurAmount ?? 0;
        sub.blurTransitionSec = cmd.durationSec ?? 0;
      } else if (cmd.action === 'subStretch' || cmd.action === 'subStretchout') {
        if (cmd.stretchEnabled === false) {
          sub.stretchX = 1;
          sub.stretchY = 1;
          sub.stretchTransitionSec = 0;
        } else if (cmd.stretchEnabled === undefined) {
          sub.stretchX = cmd.stretchX ?? 1;
          sub.stretchY = cmd.stretchY ?? 1;
          sub.stretchTransitionSec = cmd.durationSec ?? 0;
        }
      } else if (cmd.action === 'subRenderShake') {
        sub.shake = {
          intervalSec: cmd.shakeIntervalSec ?? parseNum(cmd.args[1]),
          powerX: cmd.shakePowerX ?? parseNum(cmd.args[2]),
          powerY: cmd.shakePowerY ?? parseNum(cmd.args[3]),
          durationSec: cmd.shakeDurationSec ?? parseNum(cmd.args[4]),
          nonce: allocEffectNonce(state),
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
