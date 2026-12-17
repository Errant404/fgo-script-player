import type { Region } from '../types/atlas';

export type DialogueTextSize = 'small' | 'medium' | 'large' | 'x-large';
export type DialogueTextAlign = 'left' | 'center' | 'right';

export interface DialogueFormat {
  colorHex?: string;
  size?: DialogueTextSize;
  align?: DialogueTextAlign;
}

export type DialogueNode =
  | (DialogueFormat & { type: 'text'; text: string })
  | (DialogueFormat & { type: 'newline' })
  | (DialogueFormat & { type: 'ruby'; text: string; ruby: string })
  | (DialogueFormat & { type: 'playerName' })
  | (DialogueFormat & { type: 'line'; length: number })
  | (DialogueFormat & { type: 'hiddenName'; svtId: number; hiddenName: string; trueName: string })
  | (DialogueFormat & { type: 'image'; imageUrl: string; ruby?: string })
  | (DialogueFormat & { type: 'speed'; speed: number })
  | (DialogueFormat & { type: 'pause'; durationSec: number })
  | (DialogueFormat & { type: 'gender'; male: DialogueNode[]; female: DialogueNode[] });

export interface LoopMoveWaypoint {
  dx: number;
  dy: number;
  durationSec: number;
}

export interface InlineCommandTrigger {
  charOffset: number;
  command: ScriptCommand;
}

export interface ScriptPosition {
  x: number;
  y: number;
}

export interface ParsedChoiceOption {
  id: number;
  optionNodes: DialogueNode[];
  targetPc: number;
  routeType?: 'none' | 'true' | 'bad';
}

export interface ParsedSpeaker {
  rawName: string;
  speakerCode?: string;
  spot?: string[];
  nodes: DialogueNode[];
}

export type CommandGapLevel = 'unparsed' | 'unimplemented' | 'degraded';

export interface CommandGap {
  level: CommandGapLevel;
  name: string;
  reason: string;
}

export type ScriptCommandPayload =
  | { type: 'ENABLE_FULL_SCREEN'; lineNumber: number }
  | {
      type: 'SCENE';
      lineNumber: number;
      bgId: string;
      assetUrl: string;
      femaleAssetUrl?: string;
      crossFadeSec?: number;
    }
  | {
      type: 'CHARA_SET';
      lineNumber: number;
      code: string;
      charaGraphId: number;
      assetUrl: string;
      femaleCharaGraphId?: number;
      femaleAssetUrl?: string;
      basePosition: { x: number; y: number };
      baseName: string;
    }
  | {
      type: 'IMAGE_SET';
      lineNumber: number;
      code: string;
      imageName: string;
      assetUrl: string;
      femaleAssetUrl?: string;
      variant: 'normal' | 'vertical' | 'horizontal';
      basePosition: { x: number; y: number };
      fullScreenScale: boolean;
    }
  | {
      type: 'EQUIP_SET';
      lineNumber: number;
      code: string;
      equipId: string;
      assetUrl: string;
      basePosition: { x: number; y: number };
      baseName: string;
    }
  | {
      type: 'SCENE_SET';
      lineNumber: number;
      code: string;
      bgId: string;
      assetUrl: string;
      basePosition: { x: number; y: number };
    }
  | {
      type: 'CHARA_CHANGE';
      lineNumber: number;
      code: string;
      charaGraphId: number;
      assetUrl: string;
      baseFace: number;
      durationSec: number;
    }
  | {
      type: 'CHARA_CROSS_FADE';
      lineNumber: number;
      code: string;
      charaGraphId: number;
      assetUrl: string;
      baseFace: number;
      durationSec: number;
    }
  | { type: 'CHARA_TALK'; lineNumber: number; code: string }
  | { type: 'CHARA_TALK_TOGGLE'; lineNumber: number; toggle: 'on' | 'off' | 'depthOn' | 'depthOff' }
  | { type: 'CHARA_FACE'; lineNumber: number; code: string; face: number; durationSec?: number }
  | {
      type: 'CHARA_FILTER';
      lineNumber: number;
      code: string;
      filter: 'silhouette' | 'normal' | string;
      colorHex?: string;
    }
  | {
      type: 'CHARA_FADE_IN';
      lineNumber: number;
      code: string;
      durationSec: number;
      position?: ScriptPosition;
      fsOffset?: 'left' | 'right';
      overlay?: boolean;
    }
  | { type: 'CHARA_FADE_OUT'; lineNumber: number; code: string; durationSec: number; cutStyle?: string }
  | { type: 'CHARA_FADE_TIME'; lineNumber: number; code: string; durationSec: number; alpha: number }
  | {
      type: 'CHARA_MOVE';
      lineNumber: number;
      code: string;
      position: ScriptPosition;
      durationSec: number;
      fsOffset?: 'left' | 'right';
      isReturn?: boolean;
      easing?: string;
    }
  | {
      type: 'CHARA_LOOP_MOVE';
      lineNumber: number;
      code: string;
      loops: number;
      dx1: number;
      dy1: number;
      dx2: number;
      dy2: number;
      dur1Sec: number;
      dur2Sec: number;
      waypoints?: LoopMoveWaypoint[];
      easing?: string;
      stop?: boolean;
    }
  | {
      type: 'CHARA_FADE_LOOP';
      lineNumber: number;
      code: string;
      loops: number;
      dur1Sec: number;
      alpha1: number;
      dur2Sec: number;
      alpha2: number;
      stop?: boolean;
    }
  | {
      type: 'CHARA_PUT';
      lineNumber: number;
      code: string;
      position: ScriptPosition;
      fsOffset?: 'left' | 'right';
    }
  | {
      type: 'IMAGE_CHANGE';
      lineNumber: number;
      code: string;
      imageName: string;
      assetUrl: string;
      durationSec: number;
    }
  | { type: 'CHARA_SCALE'; lineNumber: number; code: string; scale: number; durationSec?: number; easing?: string }
  | { type: 'CHARA_DEPTH'; lineNumber: number; code: string; depth: number }
  | { type: 'CHARA_FLIP'; lineNumber: number; code: string; flipX: boolean; flipY?: boolean }
  | {
      type: 'CHARA_ROLL';
      lineNumber: number;
      code: string;
      angle: number;
      durationSec: number;
      axis?: 'x' | 'z';
      pivot?: 'slot' | 'center';
      relative?: boolean;
      resetAll?: boolean;
    }
  | {
      type: 'CHARA_SHAKE';
      lineNumber: number;
      code: string;
      intervalSec: number;
      powerX: number;
      powerY: number;
      durationSec: number;
      stop?: boolean;
    }
  | { type: 'CHARA_CLEAR'; lineNumber: number; code: string }
  | {
      type: 'COMM_CHARA';
      lineNumber: number;
      action: 'show' | 'face' | 'clear';
      charaGraphId?: number;
      assetUrl?: string;
      position?: ScriptPosition;
      face?: number;
    }
  | {
      type: 'CHARA_LAYER';
      lineNumber: number;
      childCode: string;
      parentCode?: string;
      subCameraLayer?: string;
    }
  | { type: 'CHARA_SPECIAL_EFFECT'; lineNumber: number; code: string; effect: string; durationSec: number }
  | { type: 'CHARA_CUT_IN'; lineNumber: number; code: string; effect: string; durationSec: number; pause: boolean }
  | { type: 'CHARA_EFFECT'; lineNumber: number; code: string; effect: string; stop?: boolean }
  | {
      type: 'FADE';
      lineNumber: number;
      direction: 'in' | 'out';
      color: string;
      durationSec: number;
      alpha?: number;
    }
  | {
      type: 'MASK';
      lineNumber: number;
      direction: 'in' | 'out';
      color: string;
      durationSec: number;
    }
  | {
      type: 'WIPE';
      lineNumber: number;
      direction: 'in' | 'out' | 'off';
      style: string;
      color?: string;
      durationSec: number;
      staticProgress?: number;
      feather?: number;
    }
  | {
      type: 'FLASH';
      lineNumber: number;
      mode: 'once' | 'loop' | 'out' | 'off';
      color: string;
      alpha?: number;
      color2?: string;
      alpha2?: number;
      inSec: number;
      outSec: number;
    }
  | { type: 'OVERLAY'; lineNumber: number; color: string; alpha: number; durationSec: number }
  | {
      type: 'SHAKE';
      lineNumber: number;
      target: 'stage' | 'message';
      intervalSec: number;
      powerX: number;
      powerY: number;
      durationSec: number;
      stop?: boolean;
    }
  | { type: 'CAMERA_MOVE'; lineNumber: number; scale: number; x: number; y: number; durationSec: number; easing?: string }
  | { type: 'CAMERA_HOME'; lineNumber: number; durationSec: number }
  | { type: 'CAMERA_ROLL'; lineNumber: number; angle: number; durationSec: number }
  | { type: 'CAMERA_FILTER'; lineNumber: number; filter: 'normal' | 'gray' | 'summon' | string }
  | { type: 'BLUR'; lineNumber: number; amount: number; durationSec: number }
  | {
      type: 'SUB_CAMERA';
      lineNumber: number;
      action: string;
      target?: string;
      args: string[];
      maskUrl?: string;
      edgeWidth?: number;
      edgeColor?: string;
      filter?: string;
      position?: ScriptPosition;
      fsOffset?: 'left' | 'right';
      durationSec?: number;
      scale?: number;
      stretchX?: number;
      stretchY?: number;
      stretchEnabled?: boolean;
      depth?: number;
      blurAmount?: number;
      easing?: string;
      shakeIntervalSec?: number;
      shakePowerX?: number;
      shakePowerY?: number;
      shakeDurationSec?: number;
    }
  | { type: 'BACK_CAMERA_COLOR'; lineNumber: number; color: string }
  | { type: 'PICTURE_FRAME'; lineNumber: number; assetUrl?: string }
  | { type: 'EFFECT'; lineNumber: number; effect: string; stop?: boolean; destroy?: boolean }
  | { type: 'BGM'; lineNumber: number; fileName: string; assetUrl: string; volume?: number; fadeinSec?: number }
  | { type: 'BGM_STOP'; lineNumber: number; fileName?: string; fadeoutSec: number }
  | { type: 'BGM_VOLUME'; lineNumber: number; volume: number; durationSec: number }
  | { type: 'SE'; lineNumber: number; fileName: string; assetUrl: string; loop?: boolean }
  | { type: 'SE_STOP'; lineNumber: number; fileName?: string; fadeoutSec?: number }
  | { type: 'SE_VOLUME'; lineNumber: number; fileName: string; volume: number; durationSec: number }
  | { type: 'VOICE'; lineNumber: number; fileName: string; assetUrl: string; femaleAssetUrl?: string }
  | { type: 'VOICE_STOP'; lineNumber: number; fileName?: string }
  | { type: 'SOUND_STOP_ALL'; lineNumber: number; fadeoutSec?: number }
  | { type: 'MESSAGE_VISIBLE'; lineNumber: number; visible: boolean }
  | { type: 'TEXT_SPEED'; lineNumber: number; speed?: number | null; forcedNormal?: boolean }
  | {
      type: 'UI_STYLE';
      lineNumber: number;
      messageStyle?: string;
      messageAlign?: string | null;
      selectionCentering?: boolean;
      talkNameBackUrl?: string | null;
      turnPage?: 'on' | 'off' | 'forced';
    }
  | {
      type: 'WAIT';
      lineNumber: number;
      kind: 'time' | 'touch' | 'fade' | 'channel' | 'voice' | 'se' | 'other';
      durationSec: number;
      channel?: string;
      targetCode?: string;
    }
  | { type: 'CRI_MOVIE'; lineNumber: number; movieName: string; movieUrl: string }
  | { type: 'LABEL'; lineNumber: number; name: string }
  | { type: 'FLAG'; lineNumber: number; name: string; value: string }
  | { type: 'BRANCH'; lineNumber: number; labelName: string; flagName?: string; flagValue?: string }
  | { type: 'BRANCH_MASTER_GENDER'; lineNumber: number; maleLabel: string; femaleLabel: string }
  | { type: 'BRANCH_QUEST_NOT_CLEAR'; lineNumber: number; labelName: string; questId: number }
  | { type: 'BRANCH_CONDITIONAL'; lineNumber: number; kind: string; labelName?: string; args: string[] }
  | { type: 'IF_CLEAR'; lineNumber: number; questId: string }
  | { type: 'ELSE'; lineNumber: number; endIfPc?: number }
  | { type: 'END_IF'; lineNumber: number }
  | { type: 'JUMP'; lineNumber: number; targetPc: number }
  | {
      type: 'DIALOGUE';
      lineNumber: number;
      endLineNumber?: number;
      speaker?: ParsedSpeaker;
      nodes: DialogueNode[];
      inlineCommands: ScriptCommand[];
      inlineTriggers?: InlineCommandTrigger[];
      voiceUrl?: string;
      maleVoiceUrl?: string;
      femaleVoiceUrl?: string;
    }
  | { type: 'CHOICES'; lineNumber: number; optionLineNumbers?: number[]; options: ParsedChoiceOption[] }
  | { type: 'END'; lineNumber: number }
  | { type: 'NOOP'; lineNumber: number; name: string; args: string[] }
  | { type: 'UNPARSED'; lineNumber: number; raw: string; parameters: string[] };

export type ScriptCommand = ScriptCommandPayload & {
  /** Present when a command is unparsed, unimplemented (no-op), or degraded (fallback). */
  gap?: CommandGap;
};

export interface ParsedScript {
  region: Region;
  scriptId: string;
  rawLines: string[];
  commands: ScriptCommand[];
  labels: Record<string, number>;
  charaGraphIds: number[];
  unparsedCount: number;
}

export interface ShakeState {
  intervalSec: number;
  powerX: number;
  powerY: number;
  durationSec: number;
  nonce: number;
}

export interface FlashState {
  mode: 'once' | 'loop' | 'out';
  color: string;
  alpha: number;
  color2?: string;
  alpha2?: number;
  inSec: number;
  outSec: number;
  nonce: number;
}

export interface WipeState {
  direction: 'in' | 'out';
  style: string;
  color: string;
  durationSec: number;
  staticProgress?: number;
  feather?: number;
  nonce: number;
}

export interface CharacterSlotState {
  code: string;
  assetType: 'chara' | 'image' | 'equip' | 'scene';
  imageVariant?: 'normal' | 'vertical' | 'horizontal';
  charaGraphId?: number;
  assetUrl: string;
  baseName: string;
  face: number;
  faceTransitionSec: number;
  crossFadeSec: number;
  visible: boolean;
  alpha: number;
  x: number;
  y: number;
  scale: number;
  depth: number;
  filter: 'normal' | 'silhouette' | string;
  filterColor?: string;
  flipX: boolean;
  flipY: boolean;
  rotation: number;
  rotationX: number;
  rotationPivot?: 'slot' | 'center';
  transitionSec: number;
  moveEasing?: string;
  scaleTransitionSec: number;
  scaleEasing?: string;
  rotationTransitionSec: number;
  rotationXTransitionSec: number;
  opacityTransitionSec: number;
  isOverlay?: boolean;
  shake: ShakeState | null;
  moveReturn?: { dx: number; dy: number; durationSec: number; easing?: string; nonce: number };
  loopMove?: {
    dx1: number;
    dy1: number;
    dx2: number;
    dy2: number;
    dur1Sec: number;
    dur2Sec: number;
    waypoints?: LoopMoveWaypoint[];
    loops: number;
    easing?: string;
    nonce: number;
  };
  fadeLoop?: {
    alpha1: number;
    alpha2: number;
    dur1Sec: number;
    dur2Sec: number;
    loops: number;
    nonce: number;
  };
  specialEffect?: { name: string; durationSec: number; nonce: number };
  cutin?: { direction: 'in' | 'out'; style: string; durationSec: number; nonce: number };
  /** Exact starting coordinates when placed and moved in the same execution tick. */
  moveFrom?: { x: number; y: number; nonce: number };
  layerParent?: string;
  subCameraLayer?: string;
  activeEffects: string[];
}

export interface DialogueUiStyle {
  messageStyle: string;
  messageAlign: string | null;
  selectionCentering: boolean;
  talkNameBackUrl: string | null;
  turnPage: 'on' | 'off' | 'forced';
}

export interface ActiveDialogue {
  speaker?: ParsedSpeaker;
  nodes: DialogueNode[];
  inlineTriggers?: InlineCommandTrigger[];
  voiceUrl?: string;
  lineNumber: number;
  textSpeed?: number | null;
  forcedNormal?: boolean;
}

export interface SubCameraState {
  id: string;
  visible: boolean;
  alpha: number;
  opacityTransitionSec: number;
  x: number;
  y: number;
  scale: number;
  stretchX: number;
  stretchY: number;
  depth: number;
  transitionSec: number;
  moveEasing?: string;
  scaleTransitionSec: number;
  scaleEasing?: string;
  stretchTransitionSec: number;
  cameraX: number;
  cameraY: number;
  cameraScale: number;
  cameraDurationSec: number;
  cameraEasing?: string;
  cameraRotation: number;
  cameraRollDurationSec: number;
  blurAmount: number;
  blurTransitionSec: number;
  maskUrl?: string;
  edgeWidth: number;
  edgeColor: string;
  filter: string;
  shake: ShakeState | null;
  /** Exact starting coordinates when placed and moved in the same execution tick. */
  moveFrom?: { x: number; y: number; nonce: number };
}

export interface StageState {
  pc: number;
  lastStepStartPc: number;
  executedPcs?: number[];
  stepIndex: number;
  nextEffectNonce: number;
  ended: boolean;
  fullScreen: boolean;
  backgroundUrl: string | null;
  backgroundCrossFadeSec: number;
  characters: Record<string, CharacterSlotState>;
  talkingCode: string | null;
  charaTalkOn: boolean;
  charaTalkDepthOn: boolean;
  bgm: { fileName: string; assetUrl: string; volume: number } | null;
  activeLoopSe?: Record<string, { url: string; volume: number }>;
  fadeOverlay: { color: string; alpha: number; durationSec: number };
  maskOverlay: { color: string; alpha: number; durationSec: number };
  wipeOverlay: WipeState | null;
  tintOverlay: { color: string; alpha: number; durationSec: number };
  flash: FlashState | null;
  stageShake: ShakeState | null;
  messageShake: ShakeState | null;
  camera: {
    x: number;
    y: number;
    scale: number;
    rotation: number;
    durationSec: number;
    rollDurationSec: number;
    easing?: string;
  };
  subCameras: Record<string, SubCameraState>;
  cameraFilter: string;
  backCameraColor: string;
  blurAmount: number;
  blurTransitionSec: number;
  pictureFrameUrl: string | null;
  activeEffects: string[];
  messageVisible: boolean;
  textSpeed: number | null;
  messageSpeedForcedNormal: boolean;
  uiStyle: DialogueUiStyle;
  flags: Record<string, string>;
  choiceSelections: Record<number, number>;
  dialogue: ActiveDialogue | null;
  choices: ParsedChoiceOption[] | null;
  movie: { movieName: string; movieUrl: string } | null;
  waitingTouch: boolean;
}

export interface HistoryEntry {
  id: number;
  stepIndex: number;
  pc: number;
  kind: 'dialogue' | 'choice' | 'movie';
  speakerName?: string;
  nodes?: DialogueNode[];
  chosenText?: string;
  voiceUrl?: string;
  snapshot: StageState;
}
