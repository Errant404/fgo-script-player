import {
  getCharaFigureMergedUrl,
  getEquipAssetUrl,
  getImageAssetUrl,
} from '../../services/atlasApi';
import {
  COMM_CHARA_ALPHA,
  COMM_CHARA_DEPTH,
  COMM_CHARA_TRANSITION_SEC,
  COMM_CHARA_VERTICAL_OFFSET,
  EQUIP_DEFAULT_DEPTH,
  IMAGE_FULLSCREEN_DEFAULT_SCALE,
  removeTalkingSlot,
} from '../constants';
import type { CharacterSlotState, LoopMoveWaypoint, ScriptCommand, StageState } from '../types';
import {
  allocEffectNonce,
  applyFsOffset,
  getOrCreateSlot,
  parseFsOffset,
  parseNum,
  parsePosition,
  type CommandGroup,
} from './helpers';

const RESET_LAYER_KEYWORDS = new Set(['normal', 'main', 'nomal', 'nnormal', 'noraml']);

function hideSlot(
  state: StageState,
  slot: CharacterSlotState,
  durationSec: number,
  clearProcedural = false
): void {
  slot.visible = false;
  slot.alpha = 0;
  slot.opacityTransitionSec = durationSec;
  slot.fadeLoop = undefined;
  if (clearProcedural) {
    slot.loopMove = undefined;
    slot.moveReturn = undefined;
    slot.shake = null;
    slot.cutin = undefined;
  }
  state.talkingCode = removeTalkingSlot(state.talkingCode, slot.code);
}

export const charaCommandGroups: CommandGroup[] = [
  {
    names: ['charaSet'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'CHARA_SET',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        basePosition: parsePosition(params[3]),
        baseName: params[4] ?? '',
      };
    },
  },
  {
    names: ['masterSet'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const maleId = parseInt(params[2] ?? '0', 10) || 0;
      const femaleId = parseInt(params[3] ?? '0', 10) || maleId;
      if (maleId > 0) ctx.charaGraphIds.add(maleId);
      if (femaleId > 0) ctx.charaGraphIds.add(femaleId);
      return {
        type: 'CHARA_SET',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId: maleId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        femaleCharaGraphId: femaleId,
        femaleAssetUrl: getCharaFigureMergedUrl(ctx.region, params[3] ?? params[2] ?? '0'),
        basePosition: parsePosition(params[4]),
        baseName: params[5] ?? '',
      };
    },
  },
  {
    names: ['imageChange'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const imageName = params[2] ?? '';
      return {
        type: 'IMAGE_CHANGE',
        lineNumber,
        code: params[1] ?? '',
        imageName,
        assetUrl: getImageAssetUrl(ctx.region, imageName),
        durationSec: parseNum(params[4]),
      };
    },
  },
  {
    names: ['imageSet', 'verticalImageSet', 'horizontalImageSet', 'masterImageSet'],
    parse: (cmd, params, _raw, lineNumber, ctx) => {
      const variant =
        cmd === 'verticalImageSet'
          ? 'vertical'
          : cmd === 'horizontalImageSet'
            ? 'horizontal'
            : 'normal';
      const isMaster = cmd === 'masterImageSet';
      const imageName = params[2] ?? '';
      const femaleImageName = isMaster ? params[3] : undefined;
      const posToken = isMaster ? params[4] : params[3];
      const fsFlagToken = isMaster ? params[5] : params[4];
      return {
        type: 'IMAGE_SET',
        lineNumber,
        code: params[1] ?? '',
        imageName,
        assetUrl: getImageAssetUrl(ctx.region, imageName),
        femaleAssetUrl: femaleImageName ? getImageAssetUrl(ctx.region, femaleImageName) : undefined,
        variant,
        basePosition: parsePosition(posToken),
        fullScreenScale: variant === 'normal' && fsFlagToken === '1',
      };
    },
  },
  {
    names: ['equipSet'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => ({
      type: 'EQUIP_SET',
      lineNumber,
      code: params[1] ?? '',
      equipId: params[2] ?? '',
      assetUrl: getEquipAssetUrl(ctx.region, params[2] ?? ''),
      basePosition: parsePosition(params[3]),
      baseName: params[4] ?? '',
    }),
  },
  {
    names: ['charaChange'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'CHARA_CHANGE',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        baseFace: parseInt(params[3] ?? '1', 10) || 0,
        durationSec: parseNum(params[5]),
      };
    },
  },
  {
    names: ['charaCrossFade'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'CHARA_CROSS_FADE',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        baseFace: parseInt(params[3] ?? '1', 10) || 0,
        durationSec: parseNum(params[4]),
      };
    },
  },
  {
    names: ['charaTalk'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const target = (params[1] ?? '').trim();
      const low = target.toLowerCase();
      if (low === 'on') return { type: 'CHARA_TALK_TOGGLE', lineNumber, toggle: 'on' };
      if (low === 'off') return { type: 'CHARA_TALK_TOGGLE', lineNumber, toggle: 'off' };
      if (low === 'depthon') return { type: 'CHARA_TALK_TOGGLE', lineNumber, toggle: 'depthOn' };
      if (low === 'depthoff') return { type: 'CHARA_TALK_TOGGLE', lineNumber, toggle: 'depthOff' };
      return { type: 'CHARA_TALK', lineNumber, code: target };
    },
  },
  {
    names: ['charaFace'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FACE',
      lineNumber,
      code: params[1] ?? '',
      face: parseInt(params[2] ?? '0', 10) || 0,
    }),
  },
  {
    names: ['charaFaceFade'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FACE',
      lineNumber,
      code: params[1] ?? '',
      face: parseInt(params[2] ?? '0', 10) || 0,
      durationSec: parseNum(params[3]),
    }),
  },
  {
    names: ['charaFilter'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const rawFilter = (params[2] ?? 'normal').toLowerCase();
      const filter = rawFilter === 'nnormal' ? 'normal' : rawFilter;
      const supported =
        filter === 'normal' ||
        filter === 'silhouette' ||
        filter === 'gray' ||
        filter === 'inversion' ||
        filter === 'invert' ||
        filter === 'sepia';
      return {
        type: 'CHARA_FILTER',
        lineNumber,
        code: params[1] ?? '',
        filter,
        colorHex: params[3],
        gap: !supported
          ? {
              level: 'degraded',
              name: `charaFilter:${filter}`,
              reason: 'Unsupported character filter name',
            }
          : undefined,
      };
    },
  },
  {
    names: ['charaShadow'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FILTER',
      lineNumber,
      code: params[1] ?? '',
      filter: params[2] === 'true' ? 'silhouette' : 'normal',
    }),
  },
  {
    names: [
      'charaFadein',
      'charaFadeinFSL',
      'charaFadeinFSR',
      'charaFadeinFSSideL',
      'charaFadeinFSSideR',
      'charaFadeinFSLNotNotch',
      'charaFadeinFSRNotNotch',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FADE_IN',
      lineNumber,
      code: params[1] ?? '',
      durationSec: parseNum(params[2]),
      position: params[3] !== undefined ? parsePosition(params[3]) : undefined,
      fsOffset: parseFsOffset(cmd),
    }),
  },
  {
    names: ['charaFadeout', 'charaCutout', 'charaCutStop'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FADE_OUT',
      lineNumber,
      code: params[1] ?? '',
      durationSec: parseNum(params[2]),
      cutStyle: cmd !== 'charaFadeout' ? (params[3] ?? 'leftToRight') : undefined,
    }),
  },
  {
    names: ['charaClear'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_CLEAR',
      lineNumber,
      code: params[1] ?? '',
    }),
  },
  {
    names: ['charaFadeTime'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FADE_TIME',
      lineNumber,
      code: params[1] ?? '',
      durationSec: parseNum(params[2]),
      alpha: Math.max(0, Math.min(1, parseNum(params[3], 1))),
    }),
  },
  {
    names: ['charaFadeTimeLoop'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      // [charaFadeTimeLoop <code> <loops> <dur1> <alpha1> <dur2> <alpha2> <endMode>]
      type: 'CHARA_FADE_LOOP',
      lineNumber,
      code: params[1] ?? '',
      loops: parseInt(params[2] ?? '0', 10) || 0,
      dur1Sec: parseNum(params[3]),
      alpha1: parseNum(params[4], 1),
      dur2Sec: parseNum(params[5]),
      alpha2: parseNum(params[6], 1),
    }),
  },
  {
    names: ['charaFadeTimeLoopStop'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_FADE_LOOP',
      lineNumber,
      code: params[1] ?? '',
      loops: 0,
      dur1Sec: 0,
      alpha1: 1,
      dur2Sec: 0,
      alpha2: 1,
      stop: true,
    }),
  },
  {
    names: [
      'charaMove',
      'charaMoveFSL',
      'charaMoveFSR',
      'charaMoveFSSideL',
      'charaMoveFSSideR',
      'charaMoveEase',
      'charaMoveEaseFSL',
      'charaMoveEaseFSR',
      'charaMoveEaseFSSideL',
      'charaMoveEaseFSSideR',
      'charaMoveReturn',
      'charaMoveReturnFSL',
      'charaMoveReturnFSR',
      'charaMoveReturnFSSideL',
      'charaMoveReturnFSSideR',
      'charaMoveReturnEase',
      'charaMoveReturnEaseFSL',
      'charaMoveReturnEaseFSR',
      'charaMoveReturnEaseFSSideL',
      'charaMoveReturnEaseFSSideR',
      'charaReturn',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_MOVE',
      lineNumber,
      code: params[1] ?? '',
      position: parsePosition(params[2]),
      durationSec: parseNum(params[3]),
      easing: cmd.includes('Ease') ? params[4] : undefined,
      fsOffset: parseFsOffset(cmd),
      isReturn: cmd.includes('Return'),
    }),
  },
  {
    names: ['charaAttack'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      // [charaAttack <code> <easing> <x,y> <duration>]
      type: 'CHARA_MOVE',
      lineNumber,
      code: params[1] ?? '',
      easing: params[2],
      position: parsePosition(params[3]),
      durationSec: parseNum(params[4]),
    }),
  },
  {
    names: [
      'charaPut',
      'charaPutFSL',
      'charaPutFSR',
      'charaPutFSSideL',
      'charaPutFSSideR',
      'charaPutFSLNotNotch',
      'charaPutFSRNotNotch',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_PUT',
      lineNumber,
      code: params[1] ?? '',
      position: parsePosition(params[2]),
      fsOffset: parseFsOffset(cmd),
    }),
  },
  {
    names: ['charaScale', 'charaMoveScale', 'charaMoveScaleEase'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_SCALE',
      lineNumber,
      code: params[1] ?? '',
      scale: parseNum(params[2], 1),
      durationSec: cmd === 'charaScale' ? 0 : parseNum(params[3]),
      easing: cmd === 'charaMoveScaleEase' ? params[4] : undefined,
    }),
  },
  {
    names: ['charaDepth'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_DEPTH',
      lineNumber,
      code: params[1] ?? '',
      depth: parseNum(params[2]),
    }),
  },
  {
    names: ['charaFlip'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const dir = (params[2] ?? '').toUpperCase();
      const flipX = dir === 'H' || dir === 'F' || dir === 'HV' || dir === 'VH' || dir === '1' || dir === 'TRUE';
      const flipY = dir === 'V' || dir === 'F' || dir === 'HV' || dir === 'VH';
      return {
        type: 'CHARA_FLIP',
        lineNumber,
        code: params[1] ?? '',
        flipX,
        flipY,
      };
    },
  },
  {
    names: ['charaRollAxis'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const axis = (params[2] ?? '').toLowerCase();
      const angle = parseNum(params[3]);
      if (axis === 'y') {
        return {
          type: 'CHARA_FLIP',
          lineNumber,
          code: params[1] ?? '',
          flipX: Math.abs(angle % 360) >= 90 && Math.abs(angle % 360) <= 270,
        };
      }
      return {
        type: 'CHARA_ROLL',
        lineNumber,
        code: params[1] ?? '',
        angle,
        durationSec: parseNum(params[4]),
        axis: axis === 'x' ? 'x' : 'z',
        pivot: 'center',
        // 4-arg form `[charaRollAxis A z 180 0]` toggles/accumulates rotation (5-arg form specifies absolute angle)
        relative: axis !== 'x' && params.length <= 5 && angle !== 0,
      };
    },
  },
  {
    names: ['charaRoll'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      // [charaRoll <code> <angle>]
      type: 'CHARA_ROLL',
      lineNumber,
      code: params[1] ?? '',
      angle: parseNum(params[2]),
      durationSec: 0,
    }),
  },
  {
    names: ['charaRollMove', 'charaRollMoveEx'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      // [charaRollMove(Ex) <code> <duration> <angle> [pivotX,pivotY]]
      type: 'CHARA_ROLL',
      lineNumber,
      code: params[1] ?? '',
      durationSec: parseNum(params[2]),
      angle: parseNum(params[3]),
    }),
  },
  {
    names: ['charaRollAxisLoopStop'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_ROLL',
      lineNumber,
      code: params[1] ?? '',
      angle: 0,
      durationSec: 0,
      resetAll: true,
    }),
  },
  {
    names: ['charaRelativeLoopMove', 'charaRelativeLoopMoveEase'],
    parse: (cmd, params, _raw, lineNumber) => {
      // Real FGO format: [charaRelativeLoopMove(Ease) <code> <N> <dx1,dy1>..<dxN,dyN> <dur1>..<durN> <loops> [easing]]
      const rawN = params[2];
      const isExplicitCount = rawN !== undefined && /^\d+$/.test(rawN) && parseInt(rawN, 10) >= 1;
      if (isExplicitCount) {
        const n = parseInt(rawN, 10);
        const waypoints: LoopMoveWaypoint[] = [];
        for (let i = 0; i < n; i++) {
          const pt = parsePosition(params[3 + i]);
          const dur = parseNum(params[3 + n + i]);
          waypoints.push({ dx: pt.x, dy: pt.y, durationSec: dur });
        }
        const loopsToken = params[3 + 2 * n];
        const isLoopsNum = loopsToken !== undefined && /^-?\d+$/.test(loopsToken);
        const loops = isLoopsNum ? parseInt(loopsToken, 10) || 0 : 0;
        const easing =
          cmd === 'charaRelativeLoopMoveEase'
            ? isLoopsNum
              ? params[4 + 2 * n]
              : loopsToken
            : undefined;
        const w0 = waypoints[0] ?? { dx: 0, dy: 0, durationSec: 0 };
        const w1 = waypoints[1] ?? { dx: 0, dy: 0, durationSec: 0 };
        return {
          type: 'CHARA_LOOP_MOVE',
          lineNumber,
          code: params[1] ?? '',
          loops,
          dx1: w0.dx,
          dy1: w0.dy,
          dx2: w1.dx,
          dy2: w1.dy,
          dur1Sec: w0.durationSec,
          dur2Sec: w1.durationSec,
          waypoints,
          easing,
        };
      }
      // Fallback for short/malformed forms like [charaRelativeLoopMove A 0,10 0.2]
      const p1 = parsePosition(params[2]);
      const dur1 = parseNum(params[3], 0.2);
      return {
        type: 'CHARA_LOOP_MOVE',
        lineNumber,
        code: params[1] ?? '',
        loops: 0,
        dx1: p1.x,
        dy1: p1.y,
        dx2: 0,
        dy2: 0,
        dur1Sec: dur1,
        dur2Sec: dur1,
        waypoints: [
          { dx: p1.x, dy: p1.y, durationSec: dur1 },
          { dx: 0, dy: 0, durationSec: dur1 },
        ],
      };
    },
  },
  {
    names: ['charaRelativeLoopMoveStop'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_LOOP_MOVE',
      lineNumber,
      code: params[1] ?? '',
      loops: 0,
      dx1: 0,
      dy1: 0,
      dx2: 0,
      dy2: 0,
      dur1Sec: 0,
      dur2Sec: 0,
      stop: true,
    }),
  },
  {
    names: ['charaShake', 'charaShakeStop'],
    parse: (cmd, params, _raw, lineNumber) => ({
      // [charaShake <code> <interval> <powerX> <powerY> <duration>]
      type: 'CHARA_SHAKE',
      lineNumber,
      code: params[1] ?? '',
      intervalSec: parseNum(params[2]),
      powerX: parseNum(params[3]),
      powerY: parseNum(params[4]),
      durationSec: parseNum(params[5]),
      stop: cmd === 'charaShakeStop',
    }),
  },
  {
    names: ['charaLayer'],
    parse: (_cmd, params, _raw, lineNumber) => {
      const arg2Low = (params[2] ?? '').toLowerCase();
      // Check reset keywords BEFORE checking '#' so e.g. [charaLayer M normal #A] resets cleanly
      const isNormalLayer = RESET_LAYER_KEYWORDS.has(arg2Low);
      const isSubCameraLayer =
        !isNormalLayer && (arg2Low === 'sub' || params.some((p) => p.startsWith('#')));
      const isSingleArgReset = !isNormalLayer && !isSubCameraLayer && !params[2];
      const subTarget = isSubCameraLayer
        ? (params.find((p) => p.startsWith('#')) ?? '#A')
        : isNormalLayer || isSingleArgReset
          ? ''
          : undefined;
      return {
        type: 'CHARA_LAYER',
        lineNumber,
        parentCode: !isSubCameraLayer && !isNormalLayer && params[2] ? params[1] : undefined,
        childCode:
          isSubCameraLayer || isNormalLayer || isSingleArgReset
            ? (params[1] ?? '')
            : (params[2] ?? params[1] ?? ''),
        subCameraLayer: subTarget,
      };
    },
  },
  {
    names: ['charaSpecialEffect', 'charaSpecialEffectStop'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_SPECIAL_EFFECT',
      lineNumber,
      code: params[1] ?? '',
      effect: cmd === 'charaSpecialEffectStop' ? '' : (params[2] ?? ''),
      durationSec: parseNum(params[4] ?? params[3]),
      gap: {
        level: 'degraded',
        name: cmd,
        reason: 'Fallback to show/hide (no Unity dissolve/particle shader)',
      },
    }),
  },
  {
    names: ['charaCutin', 'charaCutinPause'],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_CUT_IN',
      lineNumber,
      code: params[1] ?? '',
      effect: params[2] ?? 'leftToRight',
      durationSec: parseNum(params[3]),
      pause: cmd === 'charaCutinPause',
    }),
  },
  {
    names: [
      'charaEffect',
      'charaBackEffect',
      'charaEffectEdgeBlur',
      'charaEffectEdgeBlurPause',
      'charaEffectEdgeBlurStart',
      'charaEffectPause',
      'charaEffectStart',
      'charaMask',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_EFFECT',
      lineNumber,
      code: params[1] ?? '',
      effect: params[2] ?? cmd,
      stop: false,
      gap: {
        level: 'unimplemented',
        name: cmd,
        reason: 'Unity character effect/shader not rendered',
      },
    }),
  },
  {
    names: [
      'charaEffectStop',
      'charaEffectDestroy',
      'charaBackEffectStop',
      'charaBackEffectDestroy',
      'charaEffectEdgeBlurStop',
      'charaEffectEdgeBlurDestroy',
    ],
    parse: (cmd, params, _raw, lineNumber) => ({
      type: 'CHARA_EFFECT',
      lineNumber,
      code: params[1] ?? '',
      effect: params[2] ?? '',
      stop: true,
      gap: {
        level: 'unimplemented',
        name: cmd,
        reason: 'Unity character effect/shader not rendered',
      },
    }),
  },
  {
    names: ['communicationChara', 'communicationCharaLoop'],
    parse: (_cmd, params, _raw, lineNumber, ctx) => {
      const charaGraphId = parseInt(params[1] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'COMM_CHARA',
        lineNumber,
        action: 'show',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[1] ?? '0'),
        position: params[2] !== undefined ? parsePosition(params[2]) : { x: 0, y: 0 },
        face: parseInt((params.length >= 6 ? params[5] : params[3]) ?? '0', 10) || 0,
      };
    },
  },
  {
    names: ['communicationCharaFace'],
    parse: (_cmd, params, _raw, lineNumber) => ({
      type: 'COMM_CHARA',
      lineNumber,
      action: 'face',
      face: parseInt(params[1] ?? '0', 10) || 0,
    }),
  },
  {
    names: ['communicationCharaClear', 'communicationCharaStop'],
    parse: (_cmd, _params, _raw, lineNumber) => ({
      type: 'COMM_CHARA',
      lineNumber,
      action: 'clear',
    }),
  },
];

export function executeCharaCommand(
  cmd: ScriptCommand,
  state: StageState,
  masterGender: 'male' | 'female'
): boolean {
  switch (cmd.type) {
    case 'CHARA_SET': {
      const prev = state.characters[cmd.code];
      const useFemale = masterGender === 'female' && cmd.femaleCharaGraphId !== undefined;
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'chara',
        charaGraphId: useFemale ? cmd.femaleCharaGraphId : cmd.charaGraphId,
        assetUrl: useFemale && cmd.femaleAssetUrl ? cmd.femaleAssetUrl : cmd.assetUrl,
        baseName: cmd.baseName,
        face: 0,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: cmd.basePosition.x,
        y: cmd.basePosition.y,
        scale: 1,
        depth: prev?.depth ?? 0,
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
    }

    case 'IMAGE_CHANGE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.assetType = 'image';
      slot.charaGraphId = undefined;
      slot.assetUrl = cmd.assetUrl;
      slot.baseName = cmd.imageName;
      slot.crossFadeSec = cmd.durationSec;
      return true;
    }

    case 'IMAGE_SET': {
      const resolvedUrl =
        masterGender === 'female' && cmd.femaleAssetUrl ? cmd.femaleAssetUrl : cmd.assetUrl;
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'image',
        imageVariant: cmd.variant,
        assetUrl: resolvedUrl,
        baseName: cmd.imageName,
        face: 0,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: cmd.basePosition.x,
        y: cmd.basePosition.y,
        scale: cmd.fullScreenScale && state.fullScreen ? IMAGE_FULLSCREEN_DEFAULT_SCALE : 1,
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
      return true;
    }

    case 'EQUIP_SET':
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'equip',
        assetUrl: cmd.assetUrl,
        baseName: cmd.baseName,
        face: 0,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: cmd.basePosition.x,
        y: cmd.basePosition.y,
        scale: 1,
        depth: EQUIP_DEFAULT_DEPTH,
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

    case 'CHARA_CHANGE':
    case 'CHARA_CROSS_FADE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.assetType = 'chara';
      slot.charaGraphId = cmd.charaGraphId;
      slot.assetUrl = cmd.assetUrl;
      slot.face = cmd.baseFace;
      slot.crossFadeSec = cmd.durationSec;
      return true;
    }

    case 'CHARA_TALK':
      state.talkingCode = cmd.code ? cmd.code : null;
      return true;

    case 'CHARA_TALK_TOGGLE':
      if (cmd.toggle === 'on') state.charaTalkOn = true;
      else if (cmd.toggle === 'off') {
        state.charaTalkOn = false;
        state.talkingCode = null;
      } else if (cmd.toggle === 'depthOn') state.charaTalkDepthOn = true;
      else if (cmd.toggle === 'depthOff') state.charaTalkDepthOn = false;
      return true;

    case 'CHARA_FACE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.face = cmd.face;
      slot.faceTransitionSec = cmd.durationSec ?? 0;
      return true;
    }

    case 'CHARA_FILTER': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.filter = cmd.filter;
      slot.filterColor = cmd.colorHex;
      return true;
    }

    case 'CHARA_FADE_IN': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.visible = true;
      slot.alpha = 1;
      slot.opacityTransitionSec = cmd.durationSec;
      slot.fadeLoop = undefined;
      slot.isOverlay = Boolean(cmd.overlay);
      if (cmd.position) {
        slot.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
        slot.y = cmd.position.y;
        slot.transitionSec = 0;
      }
      return true;
    }

    case 'CHARA_FADE_OUT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      hideSlot(state, slot, cmd.durationSec, false);
      if (cmd.cutStyle) {
        slot.cutin = {
          direction: 'out',
          style: cmd.cutStyle,
          durationSec: cmd.durationSec,
          nonce: allocEffectNonce(state),
        };
      }
      return true;
    }

    case 'CHARA_FADE_TIME': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      const clampedAlpha = Math.max(0, Math.min(1, cmd.alpha));
      if (clampedAlpha <= 0) {
        hideSlot(state, slot, cmd.durationSec, false);
      } else {
        slot.fadeLoop = undefined;
        slot.visible = true;
        slot.alpha = clampedAlpha;
        slot.opacityTransitionSec = cmd.durationSec;
      }
      return true;
    }

    case 'CHARA_MOVE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      const targetX = applyFsOffset(cmd.position.x, cmd.fsOffset);
      const targetY = cmd.position.y;
      if (cmd.isReturn) {
        slot.moveReturn = {
          dx: targetX - slot.x,
          dy: targetY - slot.y,
          durationSec: cmd.durationSec,
          easing: cmd.easing,
          nonce: allocEffectNonce(state),
        };
      } else {
        slot.moveReturn = undefined;
        slot.x = targetX;
        slot.y = targetY;
        slot.transitionSec = cmd.durationSec;
        slot.moveEasing = cmd.easing;
      }
      return true;
    }

    case 'CHARA_LOOP_MOVE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.stop) {
        slot.loopMove = undefined;
      } else {
        slot.loopMove = {
          dx1: cmd.dx1,
          dy1: cmd.dy1,
          dx2: cmd.dx2,
          dy2: cmd.dy2,
          dur1Sec: cmd.dur1Sec,
          dur2Sec: cmd.dur2Sec,
          waypoints: cmd.waypoints ? cmd.waypoints.map((w) => ({ ...w })) : undefined,
          loops: cmd.loops,
          easing: cmd.easing,
          nonce: allocEffectNonce(state),
        };
      }
      return true;
    }

    case 'CHARA_FADE_LOOP': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.stop) {
        slot.fadeLoop = undefined;
      } else {
        slot.visible = true;
        slot.fadeLoop = {
          alpha1: cmd.alpha1,
          alpha2: cmd.alpha2,
          dur1Sec: cmd.dur1Sec,
          dur2Sec: cmd.dur2Sec,
          loops: cmd.loops,
          nonce: allocEffectNonce(state),
        };
      }
      return true;
    }

    case 'CHARA_PUT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
      slot.y = cmd.position.y;
      slot.transitionSec = 0;
      return true;
    }

    case 'CHARA_SCALE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.scale = cmd.scale;
      slot.scaleTransitionSec = cmd.durationSec ?? 0;
      slot.scaleEasing = cmd.easing;
      return true;
    }

    case 'CHARA_DEPTH': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.depth = cmd.depth;
      return true;
    }

    case 'CHARA_FLIP': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.flipX = cmd.flipX;
      if (cmd.flipY !== undefined) {
        slot.flipY = cmd.flipY;
      }
      return true;
    }

    case 'CHARA_ROLL': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.resetAll) {
        slot.rotation = 0;
        slot.rotationX = 0;
        slot.rotationPivot = undefined;
        slot.rotationTransitionSec = cmd.durationSec;
        slot.rotationXTransitionSec = cmd.durationSec;
      } else if (cmd.axis === 'x') {
        slot.rotationX = cmd.angle;
        slot.rotationXTransitionSec = cmd.durationSec;
      } else {
        slot.rotation = cmd.relative ? (slot.rotation + cmd.angle) % 360 : cmd.angle;
        slot.rotationPivot = cmd.pivot ?? 'slot';
        slot.rotationTransitionSec = cmd.durationSec;
      }
      return true;
    }

    case 'CHARA_SHAKE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.stop) {
        slot.shake = null;
      } else {
        slot.shake = {
          intervalSec: cmd.intervalSec,
          powerX: cmd.powerX,
          powerY: cmd.powerY,
          durationSec: cmd.durationSec,
          nonce: allocEffectNonce(state),
        };
      }
      return true;
    }

    case 'CHARA_CLEAR': {
      const slot = state.characters[cmd.code];
      if (slot) {
        hideSlot(state, slot, 0, true);
      } else {
        state.talkingCode = removeTalkingSlot(state.talkingCode, cmd.code);
      }
      return true;
    }

    case 'COMM_CHARA': {
      const commCode = '_COMM';
      if (cmd.action === 'clear') {
        const slot = state.characters[commCode];
        if (slot) {
          hideSlot(state, slot, 0, true);
        }
      } else if (cmd.action === 'face') {
        const slot = getOrCreateSlot(state.characters, commCode);
        slot.face = cmd.face ?? 0;
      } else if (cmd.action === 'show') {
        state.characters[commCode] = {
          code: commCode,
          assetType: 'chara',
          charaGraphId: cmd.charaGraphId,
          assetUrl: cmd.assetUrl ?? '',
          baseName: 'Communication',
          face: cmd.face ?? 0,
          faceTransitionSec: 0,
          crossFadeSec: 0,
          visible: true,
          alpha: COMM_CHARA_ALPHA,
          x: cmd.position?.x ?? 0,
          y: (cmd.position?.y ?? 0) + COMM_CHARA_VERTICAL_OFFSET,
          scale: 1,
          depth: COMM_CHARA_DEPTH,
          filter: 'normal',
          flipX: false,
          flipY: false,
          rotation: 0,
          rotationX: 0,
          transitionSec: COMM_CHARA_TRANSITION_SEC,
          scaleTransitionSec: 0,
          rotationTransitionSec: 0,
          rotationXTransitionSec: 0,
          opacityTransitionSec: COMM_CHARA_TRANSITION_SEC,
          shake: null,
          activeEffects: ['communication'],
        };
      }
      return true;
    }

    case 'CHARA_LAYER': {
      const slot = getOrCreateSlot(state.characters, cmd.childCode);
      if (cmd.subCameraLayer !== undefined) {
        slot.subCameraLayer = cmd.subCameraLayer || undefined;
        slot.layerParent = undefined;
      } else {
        slot.layerParent = cmd.parentCode;
        slot.subCameraLayer = undefined;
      }
      return true;
    }

    case 'CHARA_SPECIAL_EFFECT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      const effRaw = cmd.effect;
      const eff = effRaw.toLowerCase();
      const isReverse = eff.includes('reverse') || effRaw.endsWith('Re') || eff.endsWith('_re');
      if (eff.includes('disappear') || eff.includes('erasure') || eff.includes('wipe')) {
        if (!isReverse) {
          hideSlot(state, slot, cmd.durationSec, false);
        } else {
          slot.fadeLoop = undefined;
          slot.visible = true;
          slot.alpha = 1;
          slot.opacityTransitionSec = cmd.durationSec;
        }
      } else if (eff.includes('appear')) {
        slot.fadeLoop = undefined;
        slot.visible = true;
        slot.alpha = 1;
        slot.opacityTransitionSec = cmd.durationSec;
      }
      slot.specialEffect = {
        name: cmd.effect,
        durationSec: cmd.durationSec,
        nonce: allocEffectNonce(state),
      };
      return true;
    }

    case 'CHARA_CUT_IN': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.fadeLoop = undefined;
      slot.visible = true;
      slot.alpha = 1;
      slot.opacityTransitionSec = 0;
      slot.cutin = {
        direction: 'in',
        style: cmd.effect,
        durationSec: cmd.durationSec,
        nonce: allocEffectNonce(state),
      };
      return true;
    }

    case 'CHARA_EFFECT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.stop) {
        slot.activeEffects = slot.activeEffects.filter((e) => e !== cmd.effect);
      } else if (cmd.effect && !slot.activeEffects.includes(cmd.effect)) {
        slot.activeEffects.push(cmd.effect);
      }
      return true;
    }

    default:
      return false;
  }
}
