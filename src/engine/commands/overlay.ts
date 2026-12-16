import type { ScriptCommand, StageState } from '../types';
import {
  normalizeColor,
  parseColorWithAlpha,
  parseNum,
  parsePosition,
  type CommandGroup,
} from './helpers';

export const overlayCommandGroups: CommandGroup[] = [
  {
    names: ['fadeout', 'endFade'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FADE',
      lineNumber,
      direction: 'out',
      color: normalizeColor(params[1]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['fadein'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FADE',
      lineNumber,
      direction: 'in',
      color: normalizeColor(params[1]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['maskout'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'MASK',
      lineNumber,
      direction: 'out',
      color: normalizeColor(params[1]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['maskin'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'MASK',
      lineNumber,
      direction: 'in',
      color: normalizeColor(params[1]),
      durationSec: parseNum(params[2]),
    }),
  },
  {
    names: ['fadeMove'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FADE',
      lineNumber,
      direction: 'out',
      color: normalizeColor(params[1]),
      durationSec: parseNum(params[2]),
      alpha: Math.max(0, Math.min(1, parseNum(params[3]))),
    }),
  },
  {
    names: ['wipeout'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'WIPE',
      lineNumber,
      direction: 'out',
      style: params[1] ?? 'leftToRight',
      color: '#000000',
      durationSec: parseNum(params[2]),
      feather: parseNum(params[3]),
    }),
  },
  {
    names: ['wipeFilter'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'WIPE',
      lineNumber,
      direction: 'out',
      style: params[1] ?? 'circleIn',
      color: '#000000',
      durationSec: 0,
      staticProgress: Math.max(0, Math.min(1, parseNum(params[2], 0.5))),
      feather: parseNum(params[3]),
    }),
  },
  {
    names: ['wipein'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'WIPE',
      lineNumber,
      direction: 'in',
      style: params[1] ?? 'leftToRight',
      color: '#000000',
      durationSec: parseNum(params[2]),
      feather: parseNum(params[3]),
    }),
  },
  {
    names: ['wipeOff'],
    parse: (_cmd, _params, _raw, lineNumber) => ({
      type: 'WIPE',
      lineNumber,
      direction: 'off',
      style: '',
      color: '#000000',
      durationSec: 0,
    }),
  },
  {
    names: ['flashin'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const c1 = parseColorWithAlpha(params[4] ?? 'white', 1);
      const c2 = parseColorWithAlpha(params[5] ?? '00000000', 0);
      return {
        type: 'FLASH',
        lineNumber,
        mode: params[1] === 'loop' ? 'loop' : 'once',
        inSec: parseNum(params[2]),
        outSec: parseNum(params[3]),
        color: c1.color,
        alpha: c1.alpha,
        color2: c2.color,
        alpha2: c2.alpha,
      };
    },
  },
  {
    names: ['flashout'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FLASH',
      lineNumber,
      mode: 'out',
      color: '#ffffff',
      alpha: 0,
      inSec: 0,
      outSec: parseNum(params[1]),
    }),
  },
  {
    names: ['flashOff'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FLASH',
      lineNumber,
      mode: 'off',
      color: '#ffffff',
      alpha: 0,
      inSec: 0,
      outSec: parseNum(params[1]),
    }),
  },
  {
    names: ['overlayFadein'],
    parse: (_cmd, params, _raw, lineNumber) => {
      // Slot form used across FGO scripts: [overlayFadein <code> <duration> [x,y]]
      if (params[1] && /^[A-Za-z_][A-Za-z0-9_]*$/.test(params[1])) {
        return {
          type: 'CHARA_FADE_IN',
          lineNumber,
          code: params[1],
          durationSec: parseNum(params[2]),
          position: params[3] !== undefined ? parsePosition(params[3]) : undefined,
          overlay: true,
        };
      }
      return {
        type: 'OVERLAY',
        lineNumber,
        color: normalizeColor(params[3] ?? 'black'),
        alpha: parseNum(params[2]),
        durationSec: parseNum(params[1]),
      };
    },
  },
  {
    names: ['overlayFadeout'],
    parse: (_cmd, params, _raw, lineNumber) => {
      if (params[1] && /^[A-Za-z_][A-Za-z0-9_]*$/.test(params[1])) {
        return {
          type: 'CHARA_FADE_OUT',
          lineNumber,
          code: params[1],
          durationSec: parseNum(params[2]),
        };
      }
      return {
        type: 'OVERLAY',
        lineNumber,
        color: '#000000',
        alpha: 0,
        durationSec: parseNum(params[1]),
      };
    },
  },
  {
    names: ['shake', 'shakeStop', 'messageShake', 'messageShakeStop'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'SHAKE',
      lineNumber,
      target: cmd.startsWith('messageShake') ? 'message' : 'stage',
      intervalSec: parseNum(params[1]),
      powerX: parseNum(params[2]),
      powerY: parseNum(params[3]),
      durationSec: parseNum(params[4]),
      stop: cmd.endsWith('Stop'),
    }),
  },
  {
    names: [
      'effect',
      'backEffect',
      'fowardEffect',
      'effectPause',
      'effectStart',
      'backEffectPause',
      'backEffectStart',
      'fowardEffectPause',
      'fowardEffectStart',
      'effectmessage',
      'specialEffect',
      'distortionstart',
      'stretchin',
      'stretchout',
    ],
    parse: (cmd, params, _raw, lineNumber) => {
      const effect = params[1] ?? cmd;
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    },
  },
  {
    names: [
      'effectStop',
      'effectForceStop',
      'backEffectStop',
      'fowardEffectStop',
      'effectmessageStop',
      'distortionstop',
    ],
    parse: (cmd, params, _raw, lineNumber) => {
      const effect = params[1] ?? '';
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        stop: true,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    },
  },
  {
    names: ['effectDestroy', 'backEffectDestroy', 'fowardEffectDestroy'],
    parse: (cmd, params, _raw, lineNumber) => {
      const effect = params[1] ?? '';
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        destroy: true,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    },
  },
];

export function executeOverlayCommand(cmd: ScriptCommand, state: StageState): boolean {
  switch (cmd.type) {
    case 'FADE':
      // fadeOverlay, maskOverlay, and wipeOverlay are three independent curtains in FGO Unity:
      // scripts routinely combine wipeout -> maskout -> wipeOff -> fadeMove -> wipeFilter -> maskin.
      state.fadeOverlay = {
        color: cmd.color,
        alpha: cmd.alpha ?? (cmd.direction === 'out' ? 1 : 0),
        durationSec: cmd.durationSec,
      };
      return true;
    case 'MASK':
      state.maskOverlay = {
        color: cmd.color,
        alpha: cmd.direction === 'out' ? 1 : 0,
        durationSec: cmd.durationSec,
      };
      return true;
    case 'WIPE':
      if (cmd.direction === 'off') {
        state.wipeOverlay = null;
      } else {
        state.wipeOverlay = {
          direction: cmd.direction,
          style: cmd.style,
          color: cmd.color ?? '#000000',
          durationSec: cmd.durationSec,
          staticProgress: cmd.staticProgress,
          feather: cmd.feather,
          nonce: (state.wipeOverlay?.nonce ?? 0) + 1,
        };
      }
      return true;
    case 'FLASH':
      if (cmd.mode === 'off') {
        state.flash = null;
      } else if (cmd.mode === 'out') {
        state.flash =
          state.flash && cmd.outSec > 0
            ? {
                mode: 'out',
                color: state.flash.color,
                alpha: 0,
                inSec: 0,
                outSec: cmd.outSec,
                nonce: state.flash.nonce + 1,
              }
            : null;
      } else {
        state.flash = {
          mode: cmd.mode,
          color: cmd.color,
          alpha: cmd.alpha ?? 1,
          color2: cmd.color2,
          alpha2: cmd.alpha2 ?? 0,
          inSec: cmd.inSec,
          outSec: cmd.outSec,
          nonce: (state.flash?.nonce ?? 0) + 1,
        };
      }
      return true;
    case 'OVERLAY':
      state.tintOverlay = {
        color: cmd.color,
        alpha: cmd.alpha,
        durationSec: cmd.durationSec,
      };
      return true;
    case 'SHAKE':
      if (cmd.target === 'message') {
        state.messageShake = cmd.stop
          ? null
          : {
              intervalSec: cmd.intervalSec,
              powerX: cmd.powerX,
              powerY: cmd.powerY,
              durationSec: cmd.durationSec,
              nonce: (state.messageShake?.nonce ?? 0) + 1,
            };
      } else {
        state.stageShake = cmd.stop
          ? null
          : {
              intervalSec: cmd.intervalSec,
              powerX: cmd.powerX,
              powerY: cmd.powerY,
              durationSec: cmd.durationSec,
              nonce: (state.stageShake?.nonce ?? 0) + 1,
            };
      }
      return true;
    case 'EFFECT':
      if (cmd.stop || cmd.destroy) {
        if (!cmd.effect) state.activeEffects = [];
        else state.activeEffects = state.activeEffects.filter((e) => e !== cmd.effect);
      } else if (cmd.effect && !state.activeEffects.includes(cmd.effect)) {
        state.activeEffects.push(cmd.effect);
      }
      return true;
    default:
      return false;
  }
}
