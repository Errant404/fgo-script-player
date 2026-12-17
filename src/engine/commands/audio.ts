import {
  getBgmAssetUrl,
  getSoundEffectUrl,
  getTVoiceAssetUrl,
  getVoiceAssetUrl,
} from '../../services/atlasApi';
import type { AudioSideEffect } from '../runtime';
import type { ScriptCommand, StageState } from '../types';
import { parseNum, type CommandGroup } from './helpers';

export const audioCommandGroups: CommandGroup[] = [
  {
    names: ['bgm', 'jingle'],
    parse: (cmd, params, _raw, lineNumber, ctx) => {
      const fadeinSec = params[2] !== undefined ? parseNum(params[2]) : undefined;
      return {
        type: 'BGM',
        lineNumber,
        fileName: params[1] ?? '',
        assetUrl: getBgmAssetUrl(ctx.region, params[1] ?? ''),
        fadeinSec,
        volume: params[3] !== undefined ? parseNum(params[3], 1) : undefined,
        gap:
          cmd === 'jingle'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Played on looping BGM channel instead of one-shot jingle',
              }
            : fadeinSec && fadeinSec > 0
              ? {
                  level: 'degraded',
                  name: `${cmd}:fadein`,
                  reason: 'Starts at target volume immediately (no fade-in ramp)',
                }
              : undefined,
      };
    },
  },
  {
    names: ['bgmStop', 'bgmStopEnd'],
    parse: (cmd, params, _raw, lineNumber) => {
      const fadeoutSec = parseNum(params[2]);
      return {
        type: 'BGM_STOP',
        lineNumber,
        fileName: params[1],
        fadeoutSec,
        gap:
          fadeoutSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:fadeout`,
                reason: 'Stops BGM immediately (no fade-out ramp)',
              }
            : undefined,
      };
    },
  },
  {
    names: ['bgmVolume'],
    parse: (cmd, params, _raw, lineNumber) => {
      const durationSec = parseNum(params[3]);
      return {
        type: 'BGM_VOLUME',
        lineNumber,
        volume: parseNum(params[2], 1),
        durationSec,
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:ramp`,
                reason: 'Changes volume immediately (no gradual volume ramp)',
              }
            : undefined,
      };
    },
  },
  {
    names: ['se', 'seLoop', 'seContinue'],
    parse: (cmd, params, _raw, lineNumber, ctx) => ({
      type: 'SE',
      lineNumber,
      fileName: params[1] ?? '',
      assetUrl: getSoundEffectUrl(ctx.region, params[1] ?? ''),
      loop: cmd === 'seLoop' || cmd === 'seContinue',
    }),
  },
  {
    names: ['cueSe', 'cueSeContinue'],
    parse: (cmd, params, _raw, lineNumber, ctx) => ({
      type: 'SE',
      lineNumber,
      fileName: params[2] ?? '',
      assetUrl: getSoundEffectUrl(ctx.region, params[2] ?? '', params[1]),
      loop: cmd === 'cueSeContinue',
    }),
  },
  {
    names: ['seStop', 'cueSeStop', 'seContinueStop', 'cueSeContinueStop'],
    parse: (cmd, params, _raw, lineNumber) => {
      const fadeoutSec = parseNum(params[2]);
      return {
        type: 'SE_STOP',
        lineNumber,
        fileName: params[1],
        fadeoutSec,
        gap:
          fadeoutSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:fadeout`,
                reason: 'Stops SE immediately (no fade-out ramp)',
              }
            : undefined,
      };
    },
  },
  {
    names: ['seVolume', 'cueSeVolume', 'seContinueVolume', 'cueSeContinueVolume'],
    parse: (cmd, params, _raw, lineNumber) => {
      const durationSec = parseNum(params[2]);
      return {
        type: 'SE_VOLUME',
        lineNumber,
        fileName: params[1] ?? '',
        durationSec,
        volume: parseNum(params[3], 1),
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:ramp`,
                reason: 'Changes SE volume immediately (no gradual volume ramp)',
              }
            : undefined,
      };
    },
  },
  {
    names: ['voice'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'VOICE',
      lineNumber,
      fileName: params[1] ?? '',
      assetUrl: getVoiceAssetUrl(ctx.region, params[1] ?? ''),
    }),
  },
  {
    names: ['tVoice'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'VOICE',
      lineNumber,
      fileName: params[2] ?? params[1] ?? '',
      assetUrl: getTVoiceAssetUrl(ctx.region, params[1] ?? '', params[2] ?? ''),
    }),
  },
  {
    names: ['tVoiceUser'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'VOICE',
      lineNumber,
      fileName: params[2] ?? params[1] ?? '',
      assetUrl: getTVoiceAssetUrl(ctx.region, params[1] ?? '', params[2] ?? ''),
      femaleAssetUrl: getTVoiceAssetUrl(ctx.region, params[3] ?? params[1] ?? '', params[4] ?? params[2] ?? ''),
    }),
  },
  {
    names: ['voiceStop'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'VOICE_STOP',
      lineNumber,
      fileName: params[1],
    }),
  },
  {
    names: ['soundStopAll', 'soundStopAllEnd', 'soundStopAllFade'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'SOUND_STOP_ALL',
      lineNumber,
      fadeoutSec: cmd === 'soundStopAllFade' ? parseNum(params[1]) : undefined,
      gap:
        cmd === 'soundStopAllFade'
          ? {
              level: 'degraded',
              name: cmd,
              reason: 'Stops audio immediately (no fade-out ramp)',
            }
          : undefined,
    }),
  },
];

export function executeAudioCommand(
  cmd: ScriptCommand,
  state: StageState,
  audioEffects: AudioSideEffect[],
  masterGender: 'male' | 'female' = 'male'
): boolean {
  switch (cmd.type) {
    case 'BGM':
      state.bgm = {
        fileName: cmd.fileName,
        assetUrl: cmd.assetUrl,
        volume: cmd.volume ?? 1,
      };
      audioEffects.push({
        type: 'bgm',
        fileName: cmd.fileName,
        assetUrl: cmd.assetUrl,
        volume: cmd.volume,
        fadeSec: cmd.fadeinSec,
      });
      return true;
    case 'BGM_STOP':
      state.bgm = null;
      audioEffects.push({ type: 'bgmStop', fadeSec: cmd.fadeoutSec });
      return true;
    case 'BGM_VOLUME':
      if (state.bgm) state.bgm.volume = cmd.volume;
      audioEffects.push({ type: 'bgmVolume', volume: cmd.volume, fadeSec: cmd.durationSec });
      return true;
    case 'SE':
      if (cmd.loop && cmd.fileName) {
        if (!state.activeLoopSe) state.activeLoopSe = {};
        state.activeLoopSe[cmd.fileName] = { url: cmd.assetUrl, volume: 1 };
      }
      audioEffects.push({
        type: 'se',
        fileName: cmd.fileName,
        assetUrl: cmd.assetUrl,
        loop: cmd.loop,
      });
      return true;
    case 'SE_STOP':
      if (state.activeLoopSe) {
        if (cmd.fileName) {
          delete state.activeLoopSe[cmd.fileName];
        } else {
          state.activeLoopSe = {};
        }
      }
      audioEffects.push({ type: 'seStop', fileName: cmd.fileName, fadeSec: cmd.fadeoutSec });
      return true;
    case 'SE_VOLUME':
      if (state.activeLoopSe && cmd.fileName && state.activeLoopSe[cmd.fileName]) {
        state.activeLoopSe[cmd.fileName] = {
          ...state.activeLoopSe[cmd.fileName],
          volume: cmd.volume,
        };
      }
      audioEffects.push({
        type: 'seVolume',
        fileName: cmd.fileName,
        volume: cmd.volume,
        fadeSec: cmd.durationSec,
      });
      return true;
    case 'VOICE': {
      const url = masterGender === 'female' && cmd.femaleAssetUrl ? cmd.femaleAssetUrl : cmd.assetUrl;
      audioEffects.push({ type: 'voice', fileName: cmd.fileName, assetUrl: url });
      return true;
    }
    case 'VOICE_STOP':
      audioEffects.push({ type: 'voiceStop', fileName: cmd.fileName });
      return true;
    case 'SOUND_STOP_ALL':
      state.bgm = null;
      state.activeLoopSe = {};
      audioEffects.push({ type: 'soundStopAll' });
      return true;
    default:
      return false;
  }
}
