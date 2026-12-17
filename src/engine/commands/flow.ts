import { getMarkImageUrl, getMovieAssetUrl } from '../../services/atlasApi';
import type { ParsedScript, ScriptCommand, StageState } from '../types';
import { parseNum, type CommandGroup } from './helpers';

function noopGroup(names: readonly string[], reason?: string): CommandGroup {
  return {
    names,
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'NOOP',
      lineNumber,
      name: cmd,
      args: params.slice(1),
      gap: reason ? { level: 'unimplemented', name: cmd, reason } : undefined,
    }),
  };
}

const SUPPORTED_WAIT_CHANNELS = new Set([
  'fade',
  'wipe',
  'mask',
  'camera',
  'cameraMove',
  'cameraHome',
  'cameraRoll',
  'blur',
  'subCamera',
  'subCameraMove',
  'subCameraHome',
  'subCameraRoll',
  'subCameraRollMove',
  'subRender',
  'subRenderMove',
  'subRenderFade',
  'subBlur',
  'subStretch',
  'subStretchout',
  'charaMove',
  'charaMoveReturn',
  'charaScale',
  'charaRoll',
  'charaRollMove',
  'charaShake',
  'charaCrossFade',
  'charaChange',
  'charaFade',
  'charaCut',
  'charaSpecialEffect',
  'communicationChara',
  'shake',
  'scene',
  'flash',
]);

function computeChannelWaitSec(state: StageState, channel: string, targetCode?: string): number {
  const slots = targetCode
    ? state.characters[targetCode]
      ? [state.characters[targetCode]]
      : []
    : Object.values(state.characters);
  const subs = targetCode
    ? state.subCameras[targetCode]
      ? [state.subCameras[targetCode]]
      : []
    : Object.values(state.subCameras);

  switch (channel) {
    case 'fade':
      return state.fadeOverlay.durationSec;
    case 'mask':
      return state.maskOverlay.durationSec;
    case 'wipe':
      return state.wipeOverlay?.durationSec ?? 0;
    case 'camera':
      return Math.max(state.camera.durationSec, state.camera.rollDurationSec);
    case 'cameraMove':
    case 'cameraHome':
      return state.camera.durationSec;
    case 'cameraRoll':
      return state.camera.rollDurationSec;
    case 'blur':
      return state.blurTransitionSec;
    case 'subCamera':
      return subs.reduce((max, s) => Math.max(max, s.cameraDurationSec, s.cameraRollDurationSec), 0);
    case 'subCameraMove':
    case 'subCameraHome':
      return subs.reduce((max, s) => Math.max(max, s.cameraDurationSec), 0);
    case 'subCameraRoll':
    case 'subCameraRollMove':
      return subs.reduce((max, s) => Math.max(max, s.cameraRollDurationSec), 0);
    case 'subRender':
      return subs.reduce(
        (max, s) => Math.max(max, s.transitionSec, s.scaleTransitionSec, s.stretchTransitionSec),
        0
      );
    case 'subRenderMove':
      return subs.reduce((max, s) => Math.max(max, s.transitionSec), 0);
    case 'subStretch':
    case 'subStretchout':
      return subs.reduce((max, s) => Math.max(max, s.stretchTransitionSec), 0);
    case 'subRenderFade':
      return subs.reduce((max, s) => Math.max(max, s.opacityTransitionSec), 0);
    case 'subBlur':
      return subs.reduce((max, s) => Math.max(max, s.blurTransitionSec), 0);
    case 'scene':
      return state.backgroundCrossFadeSec;
    case 'flash':
      if (!state.flash) return 0;
      if (state.flash.mode === 'once') return state.flash.inSec + state.flash.outSec;
      if (state.flash.mode === 'out') return state.flash.outSec;
      return 0;
    case 'shake':
      return state.stageShake?.durationSec ?? 0;
    case 'charaMove':
    case 'charaMoveReturn':
      return slots.reduce((max, s) => {
        const d = s.moveReturn ? s.moveReturn.durationSec : s.transitionSec;
        return Math.max(max, d);
      }, 0);
    case 'charaScale':
      return slots.reduce((max, s) => Math.max(max, s.scaleTransitionSec), 0);
    case 'charaRoll':
    case 'charaRollMove':
      return slots.reduce(
        (max, s) => Math.max(max, s.rotationTransitionSec, s.rotationXTransitionSec),
        0
      );
    case 'charaShake':
      return slots.reduce((max, s) => Math.max(max, s.shake?.durationSec ?? 0), 0);
    case 'charaCrossFade':
    case 'charaChange':
      return slots.reduce((max, s) => Math.max(max, s.crossFadeSec), 0);
    case 'charaFade':
      return slots.reduce((max, s) => Math.max(max, s.opacityTransitionSec), 0);
    case 'charaCut':
      return slots.reduce((max, s) => Math.max(max, s.cutin?.durationSec ?? 0), 0);
    case 'charaSpecialEffect':
      return slots.reduce((max, s) => Math.max(max, s.specialEffect?.durationSec ?? 0), 0);
    case 'communicationChara':
      return state.characters['_COMM']?.transitionSec ?? 0;
    default:
      return 0;
  }
}

export const flowCommandGroups: CommandGroup[] = [
  {
    names: ['messageOff'],
    parse: (_cmd, _params, _raw, lineNumber) => ({
      type: 'MESSAGE_VISIBLE',
      lineNumber,
      visible: false,
    }),
  },
  {
    names: ['messageOn'],
    parse: (_cmd, _params, _raw, lineNumber) => ({
      type: 'MESSAGE_VISIBLE',
      lineNumber,
      visible: true,
    }),
  },
  {
    names: ['wt'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'WAIT',
      lineNumber,
      kind: 'time',
      durationSec: parseNum(params[1]),
    }),
  },
  {
    names: ['wait'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const waitKind = params[1] ?? 'other';
      if (waitKind === 'touch') {
        return { type: 'WAIT', lineNumber, kind: 'touch', durationSec: 0 };
      }
      if (waitKind === 'time') {
        return { type: 'WAIT', lineNumber, kind: 'time', durationSec: parseNum(params[2]) };
      }
      if (waitKind === 'voice' || waitKind === 'tVoice' || waitKind === 'voiceCancel') {
        return { type: 'WAIT', lineNumber, kind: 'voice', channel: waitKind, durationSec: 0 };
      }
      if (waitKind === 'se') {
        return {
          type: 'WAIT',
          lineNumber,
          kind: 'se',
          channel: waitKind,
          targetCode: params[2],
          durationSec: 0,
        };
      }
      if (waitKind === 'fade' || waitKind === 'wipe' || waitKind === 'mask') {
        return { type: 'WAIT', lineNumber, kind: 'fade', channel: waitKind, durationSec: 0 };
      }
      if (SUPPORTED_WAIT_CHANNELS.has(waitKind)) {
        return {
          type: 'WAIT',
          lineNumber,
          kind: 'channel',
          channel: waitKind,
          targetCode: params[2],
          durationSec: 0,
        };
      }
      return {
        type: 'WAIT',
        lineNumber,
        kind: 'other',
        channel: waitKind,
        durationSec: 0,
        gap: {
          level: 'unimplemented',
          name: `wait:${waitKind}`,
          reason: 'Animation/channel completion wait not implemented (skipped)',
        },
      };
    },
  },
  {
    names: ['criMovie', 'movie'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'CRI_MOVIE',
      lineNumber,
      movieName: params[1] ?? '',
      movieUrl: getMovieAssetUrl(ctx.region, params[1] ?? ''),
    }),
  },
  {
    names: ['label'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'LABEL',
      lineNumber,
      name: params[1] ?? '',
    }),
  },
  {
    names: ['flag'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'FLAG',
      lineNumber,
      name: params[1] ?? '',
      value: params[2] ?? '',
    }),
  },
  {
    names: ['branch'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'BRANCH',
      lineNumber,
      labelName: params[1] ?? '',
      flagName: params[2],
      flagValue: params[3],
    }),
  },
  {
    names: ['masterBranch'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'BRANCH_MASTER_GENDER',
      lineNumber,
      maleLabel: params[1] ?? '',
      femaleLabel: params[2] ?? '',
    }),
  },
  {
    names: ['branchQuestNotClear'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'BRANCH_QUEST_NOT_CLEAR',
      lineNumber,
      labelName: params[1] ?? '',
      questId: parseInt(params[2] ?? '0', 10) || 0,
      gap: {
        level: 'degraded',
        name: cmd,
        reason: 'Archive mode default branch (no player save state)',
      },
    }),
  },
  {
    names: [
      'branchQuestClear',
      'branchMaterial',
      'branchRouteSelect',
      'branchNotRouteSelect',
      'branchRouteSelectCount',
      'revivalBranch',
      'branchNotHaveSvtEquip',
      'branchSetGrandSvtCount',
      'masterNameWidth',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'BRANCH_CONDITIONAL',
      lineNumber,
      kind: cmd,
      labelName: cmd === 'masterNameWidth' ? params[3] : params[1],
      args: params.slice(1),
      gap: {
        level: 'degraded',
        name: cmd,
        reason: 'Archive mode default branch (no player save state)',
      },
    }),
  },
  {
    names: ['ifClear'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'IF_CLEAR',
      lineNumber,
      questId: params[1] ?? '',
      gap: {
        level: 'degraded',
        name: cmd,
        reason: 'Archive mode always assumes quest is cleared',
      },
    }),
  },
  {
    names: ['else'],
    parse: (_cmd, _params, _raw, lineNumber) => ({ type: 'ELSE', lineNumber }),
  },
  {
    names: ['endIf'],
    parse: (_cmd, _params, _raw, lineNumber) => ({ type: 'END_IF', lineNumber }),
  },
  {
    names: ['end'],
    parse: (_cmd, _params, _raw, lineNumber) => ({ type: 'END', lineNumber }),
  },

  // Harmless client metadata / engine hints (no visual gap)
  noopGroup([
    'skip',
    'clear',
    'enableWaitLoadAssetWhenResume',
    'tapSkip',
    'backlogStart',
    'backlogEnd',
    'autoAndBackLog',
    'selectionUse',
    'useSimpleMeshFigure',
    'questMessageOverwrite',
  ]),

  {
    names: ['s', 'speed'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const arg = params[1];
      return {
        type: 'TEXT_SPEED',
        lineNumber,
        speed: !arg || arg === '-' ? null : parseNum(arg, 0),
      };
    },
  },
  {
    names: ['messageSpeedForcedNormal'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const v = (params[1] ?? '').toLowerCase();
      return {
        type: 'TEXT_SPEED',
        lineNumber,
        forcedNormal: v === 'on' || v === 'true' || v === '1',
      };
    },
  },
  {
    names: ['messageChange'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'UI_STYLE',
      lineNumber,
      messageStyle: (params[1] ?? 'normal').toLowerCase(),
    }),
  },
  {
    names: ['messageAlign'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'UI_STYLE',
      lineNumber,
      messageAlign: params[1] ? params[1].toLowerCase() : null,
    }),
  },
  {
    names: ['selectionCentering'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const v = (params[1] ?? 'true').toLowerCase();
      return {
        type: 'UI_STYLE',
        lineNumber,
        selectionCentering: v !== 'false' && v !== 'off' && v !== '0',
      };
    },
  },
  {
    names: ['talkNameBack'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'UI_STYLE',
      lineNumber,
      talkNameBackUrl: params[1] ? getMarkImageUrl(ctx.region, params[1]) : null,
    }),
  },
  {
    names: ['turnPageOn', 'turnPageOff'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'UI_STYLE',
      lineNumber,
      turnPage:
        cmd === 'turnPageOff'
          ? 'off'
          : (params[1] ?? '').toLowerCase() === 'f'
            ? 'forced'
            : 'on',
    }),
  },

  // Unimplemented client text / UI / visual / animation systems
  noopGroup(['input'], 'Interactive player name input not implemented'),
  noopGroup(['interruption'], 'Script interruption hook not implemented'),
  noopGroup(['capture', 'captureRelease'], 'Screen capture buffer not implemented'),
  noopGroup(['spriteMaskSet', 'spriteMaskOff'], 'Sprite mask not implemented'),
  noopGroup(
    [
      'warEffectOff',
      'warEffectPiece',
      'warCharaFadein',
      'warBoardTalkScreen',
      'warMoveCameraPiece',
      'warMoveCameraPos',
      'warEventScript',
    ],
    'Grail Front / war board UI not implemented'
  ),
  noopGroup(
    [
      'fsmObjSet',
      'fsmObjSetState',
      'fsmObjLayer',
      'fsmObjDestroy',
      'fsmObjSetFloat',
      'fsmObjSetString',
      'fsmObjSendEvent',
    ],
    'Unity FSM scene object not implemented'
  ),
  noopGroup(
    [
      'insertionAnimationSet',
      'insertionAnimationSetFSSideL',
      'insertionAnimationSetFSSideR',
      'insertionAnimationStart',
      'insertionAnimationEnd',
    ],
    'Insertion animation overlay not implemented'
  ),
  noopGroup(
    [
      'advSet',
      'advSoundSet',
      'advPrepare',
      'advPlayAnimator',
      'advActorShow',
      'advActorHide',
      'advRelease',
    ],
    '3D / ADV actor animation not implemented'
  ),
];

export function executeFlowCommand(
  cmd: ScriptCommand,
  state: StageState,
  script: ParsedScript,
  masterGender: 'male' | 'female'
): {
  handled: boolean;
  jumpPc?: number;
  waitMs?: number;
  waitChannel?: { channel: string; targetCode?: string };
  waitVoice?: boolean;
  waitSe?: string;
  stop?: boolean;
} {
  switch (cmd.type) {
    case 'MESSAGE_VISIBLE':
      state.messageVisible = cmd.visible;
      if (!cmd.visible) state.dialogue = null;
      return { handled: true };
    case 'TEXT_SPEED':
      if (cmd.speed !== undefined) state.textSpeed = cmd.speed;
      if (cmd.forcedNormal !== undefined) state.messageSpeedForcedNormal = cmd.forcedNormal;
      return { handled: true };
    case 'UI_STYLE':
      if (cmd.messageStyle !== undefined) state.uiStyle.messageStyle = cmd.messageStyle;
      if (cmd.messageAlign !== undefined) state.uiStyle.messageAlign = cmd.messageAlign;
      if (cmd.selectionCentering !== undefined) {
        state.uiStyle.selectionCentering = cmd.selectionCentering;
      }
      if (cmd.talkNameBackUrl !== undefined) state.uiStyle.talkNameBackUrl = cmd.talkNameBackUrl;
      if (cmd.turnPage !== undefined) state.uiStyle.turnPage = cmd.turnPage;
      return { handled: true };
    case 'WAIT':
      if (cmd.kind === 'touch') {
        state.waitingTouch = true;
        return { handled: true, stop: true };
      }
      if (cmd.kind === 'fade' || cmd.kind === 'channel') {
        const channel = cmd.channel ?? 'fade';
        const sec = computeChannelWaitSec(state, channel, cmd.targetCode) || cmd.durationSec;
        const ms = Math.max(0, Math.round(sec * 1000));
        if (ms > 0) {
          return {
            handled: true,
            waitMs: ms,
            waitChannel: { channel, targetCode: cmd.targetCode },
          };
        }
      }
      if (cmd.kind === 'time') {
        const ms = Math.max(0, Math.round(cmd.durationSec * 1000));
        if (ms > 0) return { handled: true, waitMs: ms };
      }
      if (cmd.kind === 'voice') {
        return { handled: true, waitVoice: true };
      }
      if (cmd.kind === 'se') {
        return { handled: true, waitSe: cmd.targetCode ?? '' };
      }
      return { handled: true };
    case 'CRI_MOVIE':
      state.movie = { movieName: cmd.movieName, movieUrl: cmd.movieUrl };
      state.dialogue = null;
      return { handled: true, stop: true };
    case 'LABEL':
    case 'IF_CLEAR':
    case 'END_IF':
    case 'BRANCH_QUEST_NOT_CLEAR':
    case 'NOOP':
    case 'UNPARSED':
      return { handled: true };
    case 'FLAG':
      state.flags[cmd.name] = cmd.value;
      return { handled: true };
    case 'BRANCH': {
      const target = script.labels[cmd.labelName];
      if (target === undefined) return { handled: true };
      if (cmd.flagName === undefined || state.flags[cmd.flagName] === cmd.flagValue) {
        return { handled: true, jumpPc: target };
      }
      return { handled: true };
    }
    case 'BRANCH_MASTER_GENDER': {
      const label = masterGender === 'male' ? cmd.maleLabel : cmd.femaleLabel;
      const target = script.labels[label];
      return target !== undefined ? { handled: true, jumpPc: target } : { handled: true };
    }
    case 'BRANCH_CONDITIONAL': {
      if (
        (cmd.kind === 'revivalBranch' || cmd.kind === 'masterNameWidth') &&
        cmd.labelName &&
        script.labels[cmd.labelName] !== undefined
      ) {
        return { handled: true, jumpPc: script.labels[cmd.labelName] };
      }
      return { handled: true };
    }
    case 'ELSE':
      return cmd.endIfPc !== undefined ? { handled: true, jumpPc: cmd.endIfPc } : { handled: true };
    case 'JUMP':
      return { handled: true, jumpPc: cmd.targetPc };
    case 'CHOICES':
      state.choices = cmd.options;
      state.waitingTouch = false;
      state.movie = null;
      return { handled: true, stop: true };
    case 'END':
      state.ended = true;
      state.dialogue = null;
      state.choices = null;
      state.movie = null;
      return { handled: true, stop: true };
    default:
      return { handled: false };
  }
}
