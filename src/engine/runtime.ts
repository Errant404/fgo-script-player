import { getCharaFigureBaseUrl } from '../services/atlasApi';
import {
  COMM_CHARA_ALPHA,
  COMM_CHARA_DEPTH,
  COMM_CHARA_TRANSITION_SEC,
  COMM_CHARA_VERTICAL_OFFSET,
  COMMIT_FRAME_WAIT_MS,
  EQUIP_DEFAULT_DEPTH,
  FS_SIDE_OFFSET_X,
  MAX_EXECUTION_STEPS,
  SCENE_SET_DEFAULT_DEPTH,
} from './constants';
import type {
  CharacterSlotState,
  DialogueNode,
  HistoryEntry,
  ParsedScript,
  ScriptCommand,
  StageState,
} from './types';

export interface ExecutionContext {
  masterGender: 'male' | 'female';
  masterName: string;
}

export interface AudioSideEffect {
  type:
    | 'bgm'
    | 'bgmStop'
    | 'bgmVolume'
    | 'se'
    | 'seStop'
    | 'seVolume'
    | 'voice'
    | 'voiceStop'
    | 'soundStopAll';
  fileName?: string;
  assetUrl?: string;
  volume?: number;
  fadeSec?: number;
  loop?: boolean;
}

export interface StepResult {
  state: StageState;
  audioEffects: AudioSideEffect[];
  /** Non-zero if engine paused at a timed wait (wt / fade) before next step */
  waitMs: number;
  /** True if engine stopped at an interactive point (dialogue, choices, touch wait, movie, end) */
  interactiveStop: boolean;
}

export function createInitialStageState(): StageState {
  return {
    pc: 0,
    lastStepStartPc: 0,
    stepIndex: 0,
    ended: false,
    fullScreen: false,
    backgroundUrl: null,
    backgroundCrossFadeSec: 0,
    characters: {},
    talkingCode: null,
    charaTalkOn: true,
    charaTalkDepthOn: true,
    bgm: null,
    fadeOverlay: { color: '#000000', alpha: 0, durationSec: 0 },
    wipeOverlay: null,
    tintOverlay: { color: '#000000', alpha: 0, durationSec: 0 },
    flash: null,
    stageShake: null,
    messageShake: null,
    camera: { x: 0, y: 0, scale: 1, durationSec: 0 },
    cameraFilter: 'normal',
    blurAmount: 0,
    blurTransitionSec: 0,
    pictureFrameUrl: null,
    activeEffects: [],
    messageVisible: true,
    flags: {},
    choiceSelections: {},
    dialogue: null,
    choices: null,
    movie: null,
    waitingTouch: false,
  };
}

export function cloneStageState(state: StageState): StageState {
  return structuredClone(state);
}

function getOrCreateSlot(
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
      rotation: 0,
      rotationX: 0,
      transitionSec: 0,
      opacityTransitionSec: 0,
      shake: null,
      activeEffects: [],
    };
  }
  return characters[code];
}

function applyFsOffset(x: number, fsOffset?: 'left' | 'right'): number {
  if (fsOffset === 'left') return x - FS_SIDE_OFFSET_X;
  if (fsOffset === 'right') return x + FS_SIDE_OFFSET_X;
  return x;
}

function applySingleCommand(
  cmd: ScriptCommand,
  state: StageState,
  script: ParsedScript,
  ctx: ExecutionContext,
  audioEffects: AudioSideEffect[]
): { jumpPc?: number; waitMs?: number; stop?: boolean } {
  switch (cmd.type) {
    case 'ENABLE_FULL_SCREEN':
      state.fullScreen = true;
      return {};

    case 'SCENE':
      state.backgroundUrl =
        ctx.masterGender === 'female' && cmd.femaleAssetUrl
          ? cmd.femaleAssetUrl
          : cmd.assetUrl;
      state.backgroundCrossFadeSec = cmd.crossFadeSec ?? 0;
      return {};

    case 'CHARA_SET': {
      const prev = state.characters[cmd.code];
      const useFemale = ctx.masterGender === 'female' && cmd.femaleCharaGraphId !== undefined;
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'chara',
        charaGraphId: useFemale ? cmd.femaleCharaGraphId : cmd.charaGraphId,
        assetUrl: useFemale && cmd.femaleAssetUrl ? cmd.femaleAssetUrl : cmd.assetUrl,
        baseName: cmd.baseName,
        face: cmd.baseFace,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: prev?.x ?? 0,
        y: prev?.y ?? 0,
        scale: 1,
        depth: prev?.depth ?? 0,
        filter: 'normal',
        flipX: false,
        rotation: 0,
        rotationX: 0,
        transitionSec: 0,
        opacityTransitionSec: 0,
        shake: null,
        activeEffects: [],
      };
      return {};
    }

    case 'IMAGE_CHANGE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.assetType = 'image';
      slot.assetUrl = cmd.assetUrl;
      slot.baseName = cmd.imageName;
      slot.transitionSec = cmd.durationSec;
      return {};
    }

    case 'IMAGE_SET': {
      const resolvedUrl =
        ctx.masterGender === 'female' && cmd.femaleAssetUrl
          ? cmd.femaleAssetUrl
          : cmd.assetUrl;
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
        x: 0,
        y: 0,
        scale: 1,
        depth: 0,
        filter: 'normal',
        flipX: false,
        rotation: 0,
        rotationX: 0,
        transitionSec: 0,
        opacityTransitionSec: 0,
        shake: null,
        activeEffects: [],
      };
      return {};
    }

    case 'EQUIP_SET':
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'equip',
        assetUrl: cmd.assetUrl,
        baseName: cmd.baseName,
        face: cmd.baseFace,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: 0,
        y: 0,
        scale: 1,
        depth: EQUIP_DEFAULT_DEPTH,
        filter: 'normal',
        flipX: false,
        rotation: 0,
        rotationX: 0,
        transitionSec: 0,
        opacityTransitionSec: 0,
        shake: null,
        activeEffects: [],
      };
      return {};

    case 'SCENE_SET':
      state.characters[cmd.code] = {
        code: cmd.code,
        assetType: 'scene',
        assetUrl: cmd.assetUrl,
        baseName: cmd.bgId,
        face: cmd.baseFace,
        faceTransitionSec: 0,
        crossFadeSec: 0,
        visible: false,
        alpha: 1,
        x: 0,
        y: 0,
        scale: 1,
        depth: SCENE_SET_DEFAULT_DEPTH,
        filter: 'normal',
        flipX: false,
        rotation: 0,
        rotationX: 0,
        transitionSec: 0,
        opacityTransitionSec: 0,
        shake: null,
        activeEffects: [],
      };
      return {};

    case 'CHARA_CHANGE':
    case 'CHARA_CROSS_FADE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.assetType = 'chara';
      slot.charaGraphId = cmd.charaGraphId;
      slot.assetUrl = cmd.assetUrl;
      slot.face = cmd.baseFace;
      slot.crossFadeSec = cmd.durationSec;
      return {};
    }

    case 'CHARA_TALK':
      state.talkingCode = cmd.code;
      return {};

    case 'CHARA_TALK_TOGGLE':
      if (cmd.toggle === 'on') state.charaTalkOn = true;
      else if (cmd.toggle === 'off') {
        state.charaTalkOn = false;
        state.talkingCode = null;
      } else if (cmd.toggle === 'depthOn') state.charaTalkDepthOn = true;
      else if (cmd.toggle === 'depthOff') state.charaTalkDepthOn = false;
      return {};

    case 'CHARA_FACE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.face = cmd.face;
      slot.faceTransitionSec = cmd.durationSec ?? 0;
      return {};
    }

    case 'CHARA_FILTER': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.filter = cmd.filter;
      slot.filterColor = cmd.colorHex;
      return {};
    }

    case 'CHARA_FADE_IN': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.visible = true;
      slot.alpha = 1;
      slot.opacityTransitionSec = cmd.durationSec;
      if (cmd.position) {
        slot.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
        slot.y = cmd.position.y;
        slot.transitionSec = 0;
      }
      return {};
    }

    case 'CHARA_FADE_OUT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.visible = false;
      slot.alpha = 0;
      slot.opacityTransitionSec = cmd.durationSec;
      if (cmd.cutStyle) {
        slot.cutin = {
          direction: 'out',
          style: cmd.cutStyle,
          durationSec: cmd.durationSec,
          nonce: (slot.cutin?.nonce ?? 0) + 1,
        };
      }
      if (state.talkingCode === cmd.code) {
        state.talkingCode = null;
      }
      return {};
    }

    case 'CHARA_FADE_TIME': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.alpha = cmd.alpha;
      if (cmd.alpha > 0) slot.visible = true;
      slot.opacityTransitionSec = cmd.durationSec;
      return {};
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
          nonce: (slot.moveReturn?.nonce ?? 0) + 1,
        };
      } else {
        slot.x = targetX;
        slot.y = targetY;
        slot.transitionSec = cmd.durationSec;
        slot.moveEasing = cmd.easing;
      }
      return {};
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
          loops: cmd.loops,
          easing: cmd.easing,
          nonce: (slot.loopMove?.nonce ?? 0) + 1,
        };
      }
      return {};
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
          nonce: (slot.fadeLoop?.nonce ?? 0) + 1,
        };
      }
      return {};
    }

    case 'CHARA_PUT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.x = applyFsOffset(cmd.position.x, cmd.fsOffset);
      slot.y = cmd.position.y;
      slot.transitionSec = 0;
      return {};
    }

    case 'CHARA_SCALE': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.scale = cmd.scale;
      if (cmd.durationSec !== undefined) slot.transitionSec = cmd.durationSec;
      slot.moveEasing = cmd.easing;
      return {};
    }

    case 'CHARA_DEPTH': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.depth = cmd.depth;
      return {};
    }

    case 'CHARA_FLIP': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.flipX = cmd.flipX;
      return {};
    }

    case 'CHARA_ROLL': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.resetAll) {
        slot.rotation = 0;
        slot.rotationX = 0;
      } else if (cmd.axis === 'x') {
        slot.rotationX = cmd.angle;
      } else {
        slot.rotation = cmd.angle;
      }
      slot.transitionSec = cmd.durationSec;
      return {};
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
          nonce: (slot.shake?.nonce ?? 0) + 1,
        };
      }
      return {};
    }

    case 'CHARA_CLEAR': {
      const slot = state.characters[cmd.code];
      if (slot) {
        slot.visible = false;
        slot.alpha = 0;
      }
      if (state.talkingCode === cmd.code) {
        state.talkingCode = null;
      }
      return {};
    }

    case 'COMM_CHARA': {
      const commCode = '_COMM';
      if (cmd.action === 'clear') {
        const slot = state.characters[commCode];
        if (slot) {
          slot.visible = false;
          slot.alpha = 0;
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
          rotation: 0,
          rotationX: 0,
          transitionSec: COMM_CHARA_TRANSITION_SEC,
          opacityTransitionSec: COMM_CHARA_TRANSITION_SEC,
          shake: null,
          activeEffects: ['communication'],
        };
      }
      return {};
    }

    case 'CHARA_LAYER': {
      const slot = getOrCreateSlot(state.characters, cmd.childCode);
      if (cmd.subCameraLayer !== undefined) {
        slot.subCameraLayer = cmd.subCameraLayer || undefined;
      } else {
        slot.layerParent = cmd.parentCode;
      }
      return {};
    }

    case 'CHARA_SPECIAL_EFFECT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      const eff = cmd.effect.toLowerCase();
      if (eff.includes('disappear') || eff.includes('erasure')) {
        if (!eff.includes('reverse')) {
          slot.visible = false;
          slot.alpha = 0;
        } else {
          slot.visible = true;
          slot.alpha = 1;
        }
      } else if (eff.includes('appear')) {
        slot.visible = true;
        slot.alpha = 1;
      }
      slot.specialEffect = {
        name: cmd.effect,
        durationSec: cmd.durationSec,
        nonce: (slot.specialEffect?.nonce ?? 0) + 1,
      };
      return {};
    }

    case 'CHARA_CUT_IN': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      slot.visible = true;
      slot.alpha = 1;
      slot.opacityTransitionSec = 0;
      slot.cutin = {
        direction: 'in',
        style: cmd.effect,
        durationSec: cmd.durationSec,
        nonce: (slot.cutin?.nonce ?? 0) + 1,
      };
      return {};
    }

    case 'CHARA_EFFECT': {
      const slot = getOrCreateSlot(state.characters, cmd.code);
      if (cmd.stop) {
        slot.activeEffects = slot.activeEffects.filter((e) => e !== cmd.effect);
      } else if (cmd.effect && !slot.activeEffects.includes(cmd.effect)) {
        slot.activeEffects.push(cmd.effect);
      }
      return {};
    }

    case 'FADE':
      state.wipeOverlay = null;
      state.fadeOverlay = {
        color: cmd.color,
        alpha: cmd.direction === 'out' ? 1 : 0,
        durationSec: cmd.durationSec,
      };
      return {};

    case 'WIPE':
      state.fadeOverlay = {
        color: cmd.color ?? '#000000',
        alpha: 0,
        durationSec: cmd.durationSec,
      };
      state.wipeOverlay = {
        direction: cmd.direction,
        style: cmd.style,
        color: cmd.color ?? '#000000',
        durationSec: cmd.durationSec,
        nonce: (state.wipeOverlay?.nonce ?? 0) + 1,
      };
      return {};

    case 'FLASH':
      if (cmd.mode === 'off') {
        state.flash = null;
      } else {
        state.flash = {
          mode: cmd.mode,
          color: cmd.color,
          inSec: cmd.inSec,
          outSec: cmd.outSec,
          nonce: (state.flash?.nonce ?? 0) + 1,
        };
      }
      return {};

    case 'OVERLAY':
      state.tintOverlay = {
        color: cmd.color,
        alpha: cmd.alpha,
        durationSec: cmd.durationSec,
      };
      return {};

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
      return {};

    case 'CAMERA_MOVE':
      state.camera = {
        x: cmd.x,
        y: cmd.y,
        scale: cmd.scale || 1,
        durationSec: cmd.durationSec,
        easing: cmd.easing,
      };
      return {};

    case 'CAMERA_HOME':
      state.camera = { x: 0, y: 0, scale: 1, durationSec: cmd.durationSec, easing: undefined };
      return {};

    case 'CAMERA_FILTER':
      state.cameraFilter = cmd.filter;
      return {};

    case 'BLUR':
      state.blurAmount = cmd.amount;
      state.blurTransitionSec = cmd.durationSec;
      return {};

    case 'SUB_CAMERA':
      return {};

    case 'PICTURE_FRAME':
      state.pictureFrameUrl = cmd.assetUrl ?? null;
      return {};

    case 'EFFECT':
      if (cmd.stop || cmd.destroy) {
        if (!cmd.effect) state.activeEffects = [];
        else state.activeEffects = state.activeEffects.filter((e) => e !== cmd.effect);
      } else if (cmd.effect && !state.activeEffects.includes(cmd.effect)) {
        state.activeEffects.push(cmd.effect);
      }
      return {};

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
      return {};

    case 'BGM_STOP':
      state.bgm = null;
      audioEffects.push({ type: 'bgmStop', fadeSec: cmd.fadeoutSec });
      return {};

    case 'BGM_VOLUME':
      if (state.bgm) state.bgm.volume = cmd.volume;
      audioEffects.push({ type: 'bgmVolume', volume: cmd.volume, fadeSec: cmd.durationSec });
      return {};

    case 'SE':
      audioEffects.push({
        type: 'se',
        fileName: cmd.fileName,
        assetUrl: cmd.assetUrl,
        loop: cmd.loop,
      });
      return {};

    case 'SE_STOP':
      audioEffects.push({ type: 'seStop', fileName: cmd.fileName, fadeSec: cmd.fadeoutSec });
      return {};

    case 'SE_VOLUME':
      audioEffects.push({
        type: 'seVolume',
        fileName: cmd.fileName,
        volume: cmd.volume,
        fadeSec: cmd.durationSec,
      });
      return {};

    case 'VOICE':
      audioEffects.push({ type: 'voice', fileName: cmd.fileName, assetUrl: cmd.assetUrl });
      return {};

    case 'VOICE_STOP':
      audioEffects.push({ type: 'voiceStop', fileName: cmd.fileName });
      return {};

    case 'SOUND_STOP_ALL':
      state.bgm = null;
      audioEffects.push({ type: 'soundStopAll' });
      return {};

    case 'MESSAGE_VISIBLE':
      state.messageVisible = cmd.visible;
      if (!cmd.visible) {
        state.dialogue = null;
      }
      return {};

    case 'WAIT':
      if (cmd.kind === 'touch') {
        state.waitingTouch = true;
        return { stop: true };
      }
      if (cmd.kind === 'fade') {
        const sec =
          state.fadeOverlay.durationSec > 0 ? state.fadeOverlay.durationSec : cmd.durationSec;
        const ms = Math.max(0, Math.round(sec * 1000));
        if (ms > 0) return { waitMs: ms };
      }
      if (cmd.kind === 'time') {
        const ms = Math.max(0, Math.round(cmd.durationSec * 1000));
        if (ms > 0) return { waitMs: ms };
      }
      return {};

    case 'CRI_MOVIE':
      state.movie = { movieName: cmd.movieName, movieUrl: cmd.movieUrl };
      state.dialogue = null;
      return { stop: true };

    case 'LABEL':
      return {};

    case 'FLAG':
      state.flags[cmd.name] = cmd.value;
      return {};

    case 'BRANCH': {
      const target = script.labels[cmd.labelName];
      if (target === undefined) return {};
      if (cmd.flagName === undefined) {
        return { jumpPc: target };
      }
      const actual = state.flags[cmd.flagName];
      if (actual === cmd.flagValue) {
        return { jumpPc: target };
      }
      return {};
    }

    case 'BRANCH_MASTER_GENDER': {
      const label = ctx.masterGender === 'male' ? cmd.maleLabel : cmd.femaleLabel;
      const target = script.labels[label];
      if (target !== undefined) return { jumpPc: target };
      return {};
    }

    case 'BRANCH_QUEST_NOT_CLEAR':
      // Assume player has cleared prerequisites when reading story archive
      return {};

    case 'BRANCH_CONDITIONAL': {
      // For revivalBranch or masterNameWidth, jump to primary label if defined
      if (
        (cmd.kind === 'revivalBranch' || cmd.kind === 'masterNameWidth') &&
        cmd.labelName &&
        script.labels[cmd.labelName] !== undefined
      ) {
        return { jumpPc: script.labels[cmd.labelName] };
      }
      return {};
    }

    case 'IF_CLEAR':
    case 'END_IF':
      return {};

    case 'ELSE':
      if (cmd.endIfPc !== undefined) {
        return { jumpPc: cmd.endIfPc };
      }
      return {};

    case 'JUMP':
      return { jumpPc: cmd.targetPc };

    case 'DIALOGUE': {
      state.messageVisible = true;
      state.waitingTouch = false;
      state.movie = null;
      state.choices = null;

      if (cmd.speaker?.speakerCode) {
        state.talkingCode = cmd.speaker.speakerCode;
      } else if (cmd.speaker?.rawName) {
        const matched = Object.values(state.characters).find(
          (c) => c.visible && !c.subCameraLayer && c.baseName && c.baseName === cmd.speaker!.rawName
        );
        if (matched) {
          state.talkingCode = matched.code;
        }
      }

      // Execute inline side-effect commands embedded in the dialogue line
      for (const inlineCmd of cmd.inlineCommands) {
        applySingleCommand(inlineCmd, state, script, ctx, audioEffects);
      }

      const voiceUrl =
        cmd.voiceUrl ??
        (ctx.masterGender === 'male' ? cmd.maleVoiceUrl : cmd.femaleVoiceUrl);

      if (voiceUrl) {
        audioEffects.push({ type: 'voice', assetUrl: voiceUrl });
      }

      state.dialogue = {
        speaker: cmd.speaker,
        nodes: cmd.nodes,
        voiceUrl,
        lineNumber: cmd.lineNumber,
      };
      return { stop: true };
    }

    case 'CHOICES':
      state.choices = cmd.options;
      state.waitingTouch = false;
      state.movie = null;
      return { stop: true };

    case 'END':
      state.ended = true;
      state.dialogue = null;
      state.choices = null;
      state.movie = null;
      return { stop: true };

    case 'NOOP':
    case 'UNPARSED':
    default:
      return {};
  }
}

/**
 * Execute commands from current `state.pc` until an interactive stop (dialogue, choices, touch wait, movie, end)
 * or a timed wait (when `skipWaits` is false).
 */
export function advanceExecution(
  script: ParsedScript,
  prevState: StageState,
  ctx: ExecutionContext,
  options?: { skipWaits?: boolean }
): StepResult {
  const state = cloneStageState(prevState);
  if (prevState.dialogue || prevState.choices || prevState.waitingTouch || prevState.movie || prevState.pc === 0) {
    state.lastStepStartPc = prevState.pc;
  }
  state.waitingTouch = false;
  state.movie = null;
  const audioEffects: AudioSideEffect[] = [];

  let guard = 0;
  const positionedInBatch = new Set<string>();

  while (state.pc < script.commands.length && guard < MAX_EXECUTION_STEPS) {
    guard++;
    const cmd = script.commands[state.pc];

    // If a slot was just placed at a starting position in this same tick, pause 1 frame
    // before executing CHARA_MOVE so CSS transitions animate from the starting position.
    if (
      !options?.skipWaits &&
      cmd.type === 'CHARA_MOVE' &&
      !cmd.isReturn &&
      positionedInBatch.has(cmd.code)
    ) {
      return {
        state,
        audioEffects,
        waitMs: COMMIT_FRAME_WAIT_MS,
        interactiveStop: false,
      };
    }

    const outcome = applySingleCommand(cmd, state, script, ctx, audioEffects);

    if (
      (cmd.type === 'CHARA_FADE_IN' && cmd.position) ||
      cmd.type === 'CHARA_PUT'
    ) {
      positionedInBatch.add(cmd.code);
    }

    if (outcome.jumpPc !== undefined) {
      state.pc = outcome.jumpPc;
    } else {
      state.pc++;
    }

    if (outcome.stop) {
      state.stepIndex++;
      return {
        state,
        audioEffects,
        waitMs: 0,
        interactiveStop: true,
      };
    }

    if (outcome.waitMs && outcome.waitMs > 0 && !options?.skipWaits) {
      return {
        state,
        audioEffects,
        waitMs: outcome.waitMs,
        interactiveStop: false,
      };
    }
  }

  state.ended = true;
  state.dialogue = null;
  state.choices = null;
  return {
    state,
    audioEffects,
    waitMs: 0,
    interactiveStop: true,
  };
}

export interface FastForwardResult {
  state: StageState;
  history: HistoryEntry[];
}

function recordHistoryEntry(
  history: HistoryEntry[],
  state: StageState,
  ctx: ExecutionContext
) {
  if (state.choices && state.choices.length > 0) return;
  if (state.dialogue) {
    const speakerName = state.dialogue.speaker
      ? dialogueNodesToPlainText(state.dialogue.speaker.nodes, ctx)
      : undefined;
    history.push({
      id: history.length + 1,
      stepIndex: state.stepIndex,
      pc: state.pc,
      kind: 'dialogue',
      speakerName,
      nodes: state.dialogue.nodes,
      voiceUrl: state.dialogue.voiceUrl,
      snapshot: cloneStageState(state),
    });
  } else if (state.movie) {
    history.push({
      id: history.length + 1,
      stepIndex: state.stepIndex,
      pc: state.pc,
      kind: 'movie',
      chosenText: state.movie.movieName,
      snapshot: cloneStageState(state),
    });
  }
}

/**
 * Fast-forward from start of script up to a saved target `stepIndex` without playing audio or waits,
 * collecting full history snapshots along the way so rollback remains available.
 */
export function fastForwardToStep(
  script: ParsedScript,
  targetStepIndex: number,
  savedFlags: Record<string, string>,
  ctx: ExecutionContext,
  savedChoices?: Record<number, number>
): FastForwardResult {
  let state = createInitialStageState();
  state.flags = { ...savedFlags };
  const history: HistoryEntry[] = [];
  let safety = 0;

  while (state.stepIndex < targetStepIndex && !state.ended && safety < 5000) {
    safety++;
    if (state.choices && state.choices.length > 0) {
      const savedTarget = savedChoices?.[state.pc];
      const opt =
        (savedTarget !== undefined
          ? state.choices.find((c) => c.targetPc === savedTarget)
          : undefined) ?? state.choices[0];
      history.push({
        id: history.length + 1,
        stepIndex: state.stepIndex,
        pc: state.pc,
        kind: 'choice',
        chosenText: dialogueNodesToPlainText(opt.optionNodes, ctx),
        snapshot: cloneStageState(state),
      });
      state.choiceSelections[state.pc] = opt.targetPc;
      state.pc = opt.targetPc;
      state.choices = null;
    }
    const res = advanceExecution(script, state, ctx, { skipWaits: true });
    state = res.state;
    recordHistoryEntry(history, state, ctx);
  }

  return { state, history };
}

/**
 * Fast-forward from start of script until `state.pc` reaches or passes `targetPc`,
 * collecting full history snapshots along the way.
 */
export function fastForwardToPc(
  script: ParsedScript,
  targetPc: number,
  ctx: ExecutionContext
): FastForwardResult {
  let state = createInitialStageState();
  const history: HistoryEntry[] = [];
  const clamped = Math.max(0, Math.min(targetPc, script.commands.length - 1));
  let safety = 0;

  while (state.pc <= clamped && !state.ended && safety < 5000) {
    safety++;
    if (state.choices && state.choices.length > 0) {
      const matchingOpt = state.choices.reduce(
        (best, opt) =>
          opt.targetPc <= clamped && opt.targetPc >= best.targetPc ? opt : best,
        state.choices[0]
      );
      history.push({
        id: history.length + 1,
        stepIndex: state.stepIndex,
        pc: state.pc,
        kind: 'choice',
        chosenText: dialogueNodesToPlainText(matchingOpt.optionNodes, ctx),
        snapshot: cloneStageState(state),
      });
      state.choiceSelections[state.pc] = matchingOpt.targetPc;
      state.pc = matchingOpt.targetPc;
      state.choices = null;
    }
    const res = advanceExecution(script, state, ctx, { skipWaits: true });
    state = res.state;
    recordHistoryEntry(history, state, ctx);
  }

  return { state, history };
}

/**
 * Collect immediate assets needed to render the current StageState frame cleanly.
 */
export function collectActiveStateAssets(
  script: ParsedScript,
  state: StageState
): Array<{ url: string; kind: 'image' | 'audio' }> {
  const items: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  if (state.backgroundUrl) {
    items.push({ url: state.backgroundUrl, kind: 'image' });
  }
  if (state.pictureFrameUrl) {
    items.push({ url: state.pictureFrameUrl, kind: 'image' });
  }
  for (const c of Object.values(state.characters)) {
    if (!c.visible || !c.assetUrl) continue;
    items.push({ url: c.assetUrl, kind: 'image' });
    if (c.assetType === 'chara' && c.charaGraphId && c.charaGraphId > 0) {
      items.push({
        url: getCharaFigureBaseUrl(script.region, c.charaGraphId),
        kind: 'image',
      });
    }
  }
  if (state.bgm?.assetUrl) {
    items.push({ url: state.bgm.assetUrl, kind: 'audio' });
  }
  return items;
}

/**
 * Collect upcoming asset URLs (lookahead window) for background preloading/buffering.
 */
export function collectLookaheadAssets(
  script: ParsedScript,
  fromPc: number,
  windowSize = 35
): Array<{ url: string; kind: 'image' | 'audio' }> {
  const items: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  const end = Math.min(script.commands.length, fromPc + windowSize);

  for (let i = fromPc; i < end; i++) {
    const cmd = script.commands[i];
    switch (cmd.type) {
      case 'SCENE':
      case 'SCENE_SET':
      case 'IMAGE_SET':
      case 'EQUIP_SET':
        items.push({ url: cmd.assetUrl, kind: 'image' });
        break;
      case 'CHARA_SET':
      case 'CHARA_CHANGE':
      case 'CHARA_CROSS_FADE':
        items.push({ url: cmd.assetUrl, kind: 'image' });
        if (cmd.charaGraphId > 0) {
          items.push({
            url: getCharaFigureBaseUrl(script.region, cmd.charaGraphId),
            kind: 'image',
          });
        }
        break;
      case 'PICTURE_FRAME':
        if (cmd.assetUrl) items.push({ url: cmd.assetUrl, kind: 'image' });
        break;
      case 'BGM':
      case 'SE':
      case 'VOICE':
        items.push({ url: cmd.assetUrl, kind: 'audio' });
        break;
      case 'DIALOGUE':
        if (cmd.voiceUrl) items.push({ url: cmd.voiceUrl, kind: 'audio' });
        if (cmd.maleVoiceUrl) items.push({ url: cmd.maleVoiceUrl, kind: 'audio' });
        if (cmd.femaleVoiceUrl) items.push({ url: cmd.femaleVoiceUrl, kind: 'audio' });
        for (const n of cmd.nodes) {
          if (n.type === 'image') items.push({ url: n.imageUrl, kind: 'image' });
        }
        break;
    }
  }

  return items;
}

export function dialogueNodesToPlainText(
  nodes: DialogueNode[],
  ctx: ExecutionContext
): string {
  let out = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        out += n.text;
        break;
      case 'newline':
        out += '\n';
        break;
      case 'ruby':
        out += n.text;
        break;
      case 'playerName':
        out += ctx.masterName;
        break;
      case 'line':
        out += '—'.repeat(Math.max(1, n.length));
        break;
      case 'hiddenName':
        out += n.trueName || n.hiddenName;
        break;
      case 'gender':
        out += dialogueNodesToPlainText(
          ctx.masterGender === 'male' ? n.male : n.female,
          ctx
        );
        break;
      case 'image':
        out += n.ruby ?? '[img]';
        break;
    }
  }
  return out;
}
