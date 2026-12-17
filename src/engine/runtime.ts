import { getCharaFigureBaseUrl } from '../services/atlasApi';
import { executeRegisteredCommand } from './commands';
import { allocEffectNonce } from './commands/helpers';
import { MAX_EXECUTION_STEPS } from './constants';
import type {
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
  /** Present when paused on a named animation/fade wait channel so callers can query live StageTimeline remaining time */
  waitChannel?: { channel: string; targetCode?: string };
  /** True if engine paused at [wait voice] / [wait tVoice] until active voice ends */
  waitVoice?: boolean;
  /** Defined ('' for any SE, or specific key) if engine paused at [wait se] */
  waitSe?: string;
  /** True if engine stopped at an interactive point (dialogue, choices, touch wait, movie, end) */
  interactiveStop: boolean;
}

export function createInitialStageState(): StageState {
  return {
    pc: 0,
    lastStepStartPc: 0,
    executedPcs: [],
    stepIndex: 0,
    nextEffectNonce: 1,
    ended: false,
    fullScreen: false,
    backgroundUrl: null,
    backgroundCrossFadeSec: 0,
    characters: {},
    talkingCode: null,
    charaTalkOn: true,
    charaTalkDepthOn: true,
    bgm: null,
    activeLoopSe: {},
    fadeOverlay: { color: '#000000', alpha: 0, durationSec: 0 },
    maskOverlay: { color: '#000000', alpha: 0, durationSec: 0 },
    wipeOverlay: null,
    tintOverlay: { color: '#000000', alpha: 0, durationSec: 0 },
    flash: null,
    stageShake: null,
    messageShake: null,
    camera: { x: 0, y: 0, scale: 1, rotation: 0, durationSec: 0, rollDurationSec: 0 },
    cameraFilter: 'normal',
    backCameraColor: '#000000',
    blurAmount: 0,
    blurTransitionSec: 0,
    subCameras: {},
    pictureFrameUrl: null,
    activeEffects: [],
    messageVisible: true,
    textSpeed: null,
    messageSpeedForcedNormal: false,
    uiStyle: {
      messageStyle: 'normal',
      messageAlign: null,
      selectionCentering: false,
      talkNameBackUrl: null,
      turnPage: 'on',
    },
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

function applySingleCommand(
  cmd: ScriptCommand,
  state: StageState,
  script: ParsedScript,
  ctx: ExecutionContext,
  audioEffects: AudioSideEffect[]
): {
  jumpPc?: number;
  waitMs?: number;
  waitChannel?: { channel: string; targetCode?: string };
  waitVoice?: boolean;
  waitSe?: string;
  stop?: boolean;
} {
  if (cmd.type === 'DIALOGUE') {
    state.messageVisible = true;
    state.waitingTouch = false;
    state.movie = null;
    state.choices = null;

    if (cmd.speaker?.spot?.length) {
      state.talkingCode = cmd.speaker.spot.join(',');
    } else if (cmd.speaker?.speakerCode) {
      state.talkingCode = cmd.speaker.speakerCode;
    } else if (cmd.speaker?.rawName) {
      const matched = Object.values(state.characters).find(
        (c) => c.visible && !c.subCameraLayer && c.baseName && c.baseName === cmd.speaker!.rawName
      );
      if (matched) {
        state.talkingCode = matched.code;
      }
    }

    const voiceUrl =
      cmd.voiceUrl ??
      (ctx.masterGender === 'male' ? cmd.maleVoiceUrl : cmd.femaleVoiceUrl);

    let inlineWaitMs = 0;
    let inlineWaitChannel: { channel: string; targetCode?: string } | undefined;
    let inlineWaitVoice = false;
    let inlineWaitSe: string | undefined;
    let voiceAlreadyPushed = false;

    for (const inlineCmd of cmd.inlineCommands) {
      if (inlineCmd.type === 'VOICE') {
        const inlineUrl =
          ctx.masterGender === 'female' && inlineCmd.femaleAssetUrl
            ? inlineCmd.femaleAssetUrl
            : inlineCmd.assetUrl;
        if (voiceUrl && inlineUrl === voiceUrl) {
          if (!voiceAlreadyPushed) {
            audioEffects.push({ type: 'voice', fileName: inlineCmd.fileName, assetUrl: voiceUrl });
            voiceAlreadyPushed = true;
          }
          continue;
        }
      }
      const inlineOutcome = applySingleCommand(inlineCmd, state, script, ctx, audioEffects);
      if (inlineOutcome.waitMs && inlineOutcome.waitMs > inlineWaitMs) {
        inlineWaitMs = inlineOutcome.waitMs;
      }
      if (inlineOutcome.waitChannel) {
        inlineWaitChannel = inlineOutcome.waitChannel;
      }
      if (inlineOutcome.waitVoice) {
        inlineWaitVoice = true;
      }
      if (inlineOutcome.waitSe !== undefined) {
        inlineWaitSe = inlineOutcome.waitSe;
      }
    }

    if (voiceUrl && !voiceAlreadyPushed) {
      audioEffects.push({ type: 'voice', assetUrl: voiceUrl });
    }

    state.dialogue = {
      speaker: cmd.speaker,
      nodes: cmd.nodes,
      inlineTriggers: cmd.inlineTriggers,
      voiceUrl,
      lineNumber: cmd.lineNumber,
      textSpeed: state.textSpeed,
      forcedNormal: state.messageSpeedForcedNormal,
    };
    return {
      stop: true,
      waitMs: inlineWaitMs > 0 ? inlineWaitMs : undefined,
      waitChannel: inlineWaitChannel,
      waitVoice: inlineWaitVoice || undefined,
      waitSe: inlineWaitSe,
    };
  }

  const outcome = executeRegisteredCommand(cmd, state, script, ctx.masterGender, audioEffects);
  return {
    jumpPc: outcome.jumpPc,
    waitMs: outcome.waitMs,
    waitChannel: outcome.waitChannel,
    waitVoice: outcome.waitVoice,
    waitSe: outcome.waitSe,
    stop: outcome.stop,
  };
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
  const isNewStep = Boolean(
    prevState.dialogue ||
      prevState.choices ||
      prevState.waitingTouch ||
      prevState.movie ||
      prevState.pc === 0
  );
  if (isNewStep) {
    state.lastStepStartPc = prevState.pc;
    state.executedPcs = [];
  } else {
    state.executedPcs = prevState.executedPcs ? [...prevState.executedPcs] : [];
  }
  state.waitingTouch = false;
  state.movie = null;
  const audioEffects: AudioSideEffect[] = [];

  let guard = 0;
  const positionedInBatch = new Set<string>();
  const subPositionedInBatch = new Set<string>();

  while (state.pc < script.commands.length && guard < MAX_EXECUTION_STEPS) {
    guard++;
    const currentPc = state.pc;
    state.executedPcs.push(currentPc);
    const cmd = script.commands[currentPc];

    if (
      cmd.type === 'CHARA_MOVE' &&
      !cmd.isReturn &&
      positionedInBatch.has(cmd.code)
    ) {
      const existing = state.characters[cmd.code];
      if (existing) {
        existing.moveFrom = {
          x: existing.x,
          y: existing.y,
          nonce: allocEffectNonce(state),
        };
      }
    }

    if (
      cmd.type === 'SUB_CAMERA' &&
      cmd.action.startsWith('subRenderMove') &&
      !cmd.action.includes('Scale')
    ) {
      const subId = cmd.target ?? '#A';
      if (subPositionedInBatch.has(subId)) {
        const existingSub = state.subCameras[subId];
        if (existingSub) {
          existingSub.moveFrom = {
            x: existingSub.x,
            y: existingSub.y,
            nonce: allocEffectNonce(state),
          };
        }
      }
    }

    const outcome = applySingleCommand(cmd, state, script, ctx, audioEffects);

    if (
      cmd.type === 'CHARA_SET' ||
      cmd.type === 'IMAGE_SET' ||
      cmd.type === 'EQUIP_SET' ||
      cmd.type === 'SCENE_SET' ||
      (cmd.type === 'CHARA_FADE_IN' && cmd.position) ||
      cmd.type === 'CHARA_PUT'
    ) {
      positionedInBatch.add(cmd.code);
    }

    if (cmd.type === 'SUB_CAMERA') {
      if (cmd.action === 'subCameraOff') {
        subPositionedInBatch.clear();
      } else if (cmd.action.startsWith('subRenderFadein')) {
        subPositionedInBatch.add(cmd.target ?? '#A');
      }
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
        waitMs: options?.skipWaits ? 0 : (outcome.waitMs ?? 0),
        waitChannel: options?.skipWaits ? undefined : outcome.waitChannel,
        waitVoice: options?.skipWaits ? undefined : outcome.waitVoice,
        waitSe: options?.skipWaits ? undefined : outcome.waitSe,
        interactiveStop: true,
      };
    }

    if (outcome.waitMs && outcome.waitMs > 0 && !options?.skipWaits) {
      return {
        state,
        audioEffects,
        waitMs: outcome.waitMs,
        waitChannel: outcome.waitChannel,
        interactiveStop: false,
      };
    }

    if ((outcome.waitVoice || outcome.waitSe !== undefined) && !options?.skipWaits) {
      return {
        state,
        audioEffects,
        waitMs: 0,
        waitVoice: outcome.waitVoice,
        waitSe: outcome.waitSe,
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

function collectDialogueNodeImages(
  nodes: DialogueNode[],
  add: (url: string | null | undefined, kind: 'image' | 'audio') => void
): void {
  for (const n of nodes) {
    if (n.type === 'image') {
      add(n.imageUrl, 'image');
    } else if (n.type === 'gender') {
      collectDialogueNodeImages(n.male, add);
      collectDialogueNodeImages(n.female, add);
    }
  }
}

export function collectActiveStateAssets(
  script: ParsedScript,
  state: StageState,
  audioEffects?: AudioSideEffect[]
): Array<{ url: string; kind: 'image' | 'audio' }> {
  const items: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  const seen = new Set<string>();
  const add = (url: string | null | undefined, kind: 'image' | 'audio') => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    items.push({ url, kind });
  };

  add(state.backgroundUrl, 'image');
  add(state.pictureFrameUrl, 'image');
  add(state.uiStyle.talkNameBackUrl, 'image');
  for (const sub of Object.values(state.subCameras)) {
    add(sub.maskUrl, 'image');
  }
  for (const c of Object.values(state.characters)) {
    if ((!c.visible && !c.subCameraLayer) || !c.assetUrl) continue;
    add(c.assetUrl, 'image');
    if (c.assetType === 'chara' && c.charaGraphId && c.charaGraphId > 0) {
      add(getCharaFigureBaseUrl(script.region, c.charaGraphId), 'image');
    }
  }
  if (state.dialogue) {
    add(state.dialogue.voiceUrl, 'audio');
    collectDialogueNodeImages(state.dialogue.nodes, add);
    if (state.dialogue.speaker) {
      collectDialogueNodeImages(state.dialogue.speaker.nodes, add);
    }
  }
  if (state.activeLoopSe) {
    for (const se of Object.values(state.activeLoopSe)) {
      add(se.url, 'audio');
    }
  }
  if (audioEffects) {
    for (const eff of audioEffects) {
      if ((eff.type === 'se' || eff.type === 'voice') && eff.assetUrl) {
        add(eff.assetUrl, 'audio');
      }
    }
  }
  // BGM is streamed progressively via HTMLAudioElement (awaited separately via prepareBgmStream)
  return items;
}

export function collectLookaheadAssets(
  script: ParsedScript,
  fromPc: number,
  windowSize = 35,
  currentStateOrGender?: StageState | 'male' | 'female',
  masterGenderArg?: 'male' | 'female'
): Array<{ url: string; kind: 'image' | 'audio' }> {
  const currentState =
    currentStateOrGender && typeof currentStateOrGender === 'object'
      ? currentStateOrGender
      : undefined;
  const masterGender =
    typeof currentStateOrGender === 'string' ? currentStateOrGender : masterGenderArg;

  const items: Array<{ url: string; kind: 'image' | 'audio' }> = [];
  const seen = new Set<string>();
  const add = (url: string | null | undefined, kind: 'image' | 'audio') => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    items.push({ url, kind });
  };

  const collectCmd = (cmd: ScriptCommand) => {
    switch (cmd.type) {
      case 'SCENE':
        if (masterGender === 'female' && cmd.femaleAssetUrl) {
          add(cmd.femaleAssetUrl, 'image');
        } else {
          add(cmd.assetUrl, 'image');
          if (!masterGender && cmd.femaleAssetUrl) add(cmd.femaleAssetUrl, 'image');
        }
        break;
      case 'SCENE_SET':
      case 'EQUIP_SET':
      case 'IMAGE_CHANGE':
        add(cmd.assetUrl, 'image');
        break;
      case 'IMAGE_SET':
        if (masterGender === 'female' && cmd.femaleAssetUrl) {
          add(cmd.femaleAssetUrl, 'image');
        } else {
          add(cmd.assetUrl, 'image');
          if (!masterGender && cmd.femaleAssetUrl) add(cmd.femaleAssetUrl, 'image');
        }
        break;
      case 'CHARA_SET': {
        const useFemale = masterGender === 'female' && cmd.femaleCharaGraphId !== undefined;
        if (useFemale) {
          add(cmd.femaleAssetUrl ?? cmd.assetUrl, 'image');
          if (cmd.femaleCharaGraphId && cmd.femaleCharaGraphId > 0) {
            add(getCharaFigureBaseUrl(script.region, cmd.femaleCharaGraphId), 'image');
          }
        } else {
          add(cmd.assetUrl, 'image');
          if (cmd.charaGraphId > 0) {
            add(getCharaFigureBaseUrl(script.region, cmd.charaGraphId), 'image');
          }
          if (!masterGender && cmd.femaleAssetUrl) {
            add(cmd.femaleAssetUrl, 'image');
            if (cmd.femaleCharaGraphId && cmd.femaleCharaGraphId > 0) {
              add(getCharaFigureBaseUrl(script.region, cmd.femaleCharaGraphId), 'image');
            }
          }
        }
        break;
      }
      case 'CHARA_CHANGE':
      case 'CHARA_CROSS_FADE':
        add(cmd.assetUrl, 'image');
        if (cmd.charaGraphId > 0) {
          add(getCharaFigureBaseUrl(script.region, cmd.charaGraphId), 'image');
        }
        break;
      case 'CHARA_FADE_IN':
      case 'CHARA_PUT':
      case 'CHARA_FADE_TIME': {
        const slot = currentState?.characters[cmd.code];
        if (slot?.assetUrl) {
          add(slot.assetUrl, 'image');
          if (slot.assetType === 'chara' && slot.charaGraphId && slot.charaGraphId > 0) {
            add(getCharaFigureBaseUrl(script.region, slot.charaGraphId), 'image');
          }
        }
        break;
      }
      case 'COMM_CHARA':
        add(cmd.assetUrl, 'image');
        if (cmd.charaGraphId && cmd.charaGraphId > 0) {
          add(getCharaFigureBaseUrl(script.region, cmd.charaGraphId), 'image');
        }
        break;
      case 'SUB_CAMERA':
        add(cmd.maskUrl, 'image');
        break;
      case 'PICTURE_FRAME':
        add(cmd.assetUrl, 'image');
        break;
      case 'UI_STYLE':
        add(cmd.talkNameBackUrl, 'image');
        break;
      case 'SE':
        add(cmd.assetUrl, 'audio');
        break;
      case 'VOICE':
        if (masterGender === 'female' && cmd.femaleAssetUrl) {
          add(cmd.femaleAssetUrl, 'audio');
        } else {
          add(cmd.assetUrl, 'audio');
          if (!masterGender && cmd.femaleAssetUrl) add(cmd.femaleAssetUrl, 'audio');
        }
        break;
      case 'DIALOGUE':
        add(cmd.voiceUrl, 'audio');
        if (masterGender === 'female') {
          add(cmd.femaleVoiceUrl ?? cmd.maleVoiceUrl, 'audio');
        } else if (masterGender === 'male') {
          add(cmd.maleVoiceUrl ?? cmd.femaleVoiceUrl, 'audio');
        } else {
          add(cmd.maleVoiceUrl, 'audio');
          add(cmd.femaleVoiceUrl, 'audio');
        }
        collectDialogueNodeImages(cmd.nodes, add);
        if (cmd.speaker) {
          collectDialogueNodeImages(cmd.speaker.nodes, add);
        }
        for (const ic of cmd.inlineCommands) {
          collectCmd(ic);
        }
        break;
    }
  };

  const end = Math.min(script.commands.length, fromPc + windowSize);
  for (let i = fromPc; i < end; i++) {
    collectCmd(script.commands[i]);
  }

  return items;
}

export function findLookaheadBgmUrl(
  script: ParsedScript,
  fromPc: number,
  windowSize = 35
): string | null {
  const end = Math.min(script.commands.length, fromPc + windowSize);
  for (let i = fromPc; i < end; i++) {
    const cmd = script.commands[i];
    if (cmd.type === 'BGM' && cmd.assetUrl) {
      return cmd.assetUrl;
    }
    if (cmd.type === 'DIALOGUE') {
      for (const ic of cmd.inlineCommands) {
        if (ic.type === 'BGM' && ic.assetUrl) {
          return ic.assetUrl;
        }
      }
    }
  }
  return null;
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
