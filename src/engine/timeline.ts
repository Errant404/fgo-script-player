import {
  DIMMED_CHARACTER_BRIGHTNESS,
  FILTER_TRANSITION_SEC,
  evaluateEasing,
  isTalkingSlot,
} from './constants';
import type { CharacterSlotState, ShakeState, StageState, SubCameraState } from './types';

interface NumericTween {
  value: number;
  start: number;
  target: number;
  elapsedMs: number;
  durationMs: number;
  easing?: string;
}

function createTween(initial: number): NumericTween {
  return { value: initial, start: initial, target: initial, elapsedMs: 0, durationMs: 0 };
}

function setTweenTarget(
  tween: NumericTween,
  target: number,
  durationSec: number,
  easing?: string,
  instant = false,
  overrideStart?: number
): void {
  if (overrideStart !== undefined) {
    tween.value = overrideStart;
  }
  if (instant || durationSec <= 0) {
    tween.value = target;
    tween.start = target;
    tween.target = target;
    tween.elapsedMs = 0;
    tween.durationMs = 0;
    tween.easing = undefined;
    return;
  }
  if (Math.abs(tween.target - target) < 1e-6 && tween.durationMs > 0 && overrideStart === undefined) {
    return;
  }
  if (Math.abs(tween.value - target) < 1e-6 && overrideStart === undefined) {
    tween.value = target;
    tween.start = target;
    tween.target = target;
    tween.elapsedMs = 0;
    tween.durationMs = 0;
    tween.easing = undefined;
    return;
  }
  tween.start = tween.value;
  tween.target = target;
  tween.elapsedMs = 0;
  tween.durationMs = Math.max(1, durationSec * 1000);
  tween.easing = easing;
}

function tickTween(tween: NumericTween, dtMs: number): void {
  if (tween.durationMs <= 0) return;
  tween.elapsedMs += dtMs;
  if (tween.elapsedMs >= tween.durationMs) {
    tween.value = tween.target;
    tween.start = tween.target;
    tween.elapsedMs = 0;
    tween.durationMs = 0;
    return;
  }
  const t = tween.elapsedMs / tween.durationMs;
  const eased = evaluateEasing(tween.easing, t);
  tween.value = tween.start + (tween.target - tween.start) * eased;
}

function snapTween(tween: NumericTween): void {
  tween.value = tween.target;
  tween.start = tween.target;
  tween.elapsedMs = 0;
  tween.durationMs = 0;
}

function tweenRemainingMs(tween: NumericTween): number {
  if (tween.durationMs <= 0) return 0;
  return Math.max(0, tween.durationMs - tween.elapsedMs);
}

interface ActiveShake {
  nonce: number;
  intervalMs: number;
  powerX: number;
  powerY: number;
  durationMs: number; // 0 = infinite
  elapsedMs: number;
  offsetX: number;
  offsetY: number;
}

const SHAKE_PATTERN: ReadonlyArray<[number, number]> = [
  [1, -1],
  [-1, 1],
  [0.6, 0.6],
  [-0.7, -0.5],
  [0.8, 0.4],
  [-0.5, 0.8],
];

function startShake(spec: ShakeState): ActiveShake {
  return {
    nonce: spec.nonce,
    intervalMs: Math.max(16, Math.round((spec.intervalSec || 0.05) * 1000)),
    powerX: spec.powerX,
    powerY: spec.powerY,
    durationMs: spec.durationSec > 0 ? Math.round(spec.durationSec * 1000) : 0,
    elapsedMs: 0,
    offsetX: spec.powerX,
    offsetY: -spec.powerY,
  };
}

function tickShake(shake: ActiveShake | null, dtMs: number): ActiveShake | null {
  if (!shake) return null;
  shake.elapsedMs += dtMs;
  if (shake.durationMs > 0 && shake.elapsedMs >= shake.durationMs) {
    return null;
  }
  const step = Math.floor(shake.elapsedMs / shake.intervalMs);
  const [sx, sy] = SHAKE_PATTERN[step % SHAKE_PATTERN.length];
  // Slight linear decay near end for finite shakes
  const decay =
    shake.durationMs > 0
      ? Math.max(0.25, 1 - (shake.elapsedMs / shake.durationMs) * 0.5)
      : 1;
  shake.offsetX = shake.powerX * sx * decay;
  shake.offsetY = shake.powerY * sy * decay;
  return shake;
}

interface ActiveMoveReturn {
  nonce: number;
  dx: number;
  dy: number;
  durationMs: number;
  elapsedMs: number;
  easing?: string;
  offsetX: number;
  offsetY: number;
}

interface ActiveLoopMove {
  nonce: number;
  waypoints: Array<{ dx: number; dy: number; durMs: number }>;
  totalCycleMs: number;
  loops: number; // 0 = infinite
  elapsedMs: number;
  easing?: string;
  offsetX: number;
  offsetY: number;
}

interface ActiveSpecialEffect {
  nonce: number;
  durationMs: number;
  elapsedMs: number;
}

interface ActiveFadeLoop {
  nonce: number;
  alpha1: number;
  alpha2: number;
  dur1Ms: number;
  dur2Ms: number;
  loops: number; // 0 = infinite
  elapsedMs: number;
  currentAlpha: number;
}

interface ActiveCutin {
  nonce: number;
  direction: 'in' | 'out';
  style: string;
  durationMs: number;
  elapsedMs: number;
  progress: number;
}

interface ActiveWipe {
  nonce: number;
  direction: 'in' | 'out';
  style: string;
  color: string;
  durationMs: number;
  elapsedMs: number;
  progress: number;
  feather: number;
}

interface ActiveFlash {
  nonce: number;
  mode: 'once' | 'loop' | 'out';
  color: string;
  peakAlpha: number;
  endAlpha: number;
  startAlpha: number;
  inMs: number;
  outMs: number;
  elapsedMs: number;
  alpha: number;
}

interface SlotTrack {
  code: string;
  assetType: CharacterSlotState['assetType'];
  imageVariant?: CharacterSlotState['imageVariant'];
  charaGraphId?: number;
  assetUrl: string;
  baseName: string;
  face: number;
  depth: number;
  filter: string;
  filterColor?: string;
  flipX: boolean;
  flipY: boolean;
  rotationPivot?: 'slot' | 'center';
  layerParent?: string;
  subCameraLayer?: string;
  isOverlay?: boolean;
  activeEffects: string[];
  /** Previous asset for charaCrossFade / charaChange */
  prevAssetUrl?: string;
  prevCharaGraphId?: number;
  prevFace?: number;
  crossFade: NumericTween;
  /** Previous face for charaFaceFade */
  prevFaceOnly?: number;
  faceFade: NumericTween;

  x: NumericTween;
  y: NumericTween;
  scale: NumericTween;
  rotation: NumericTween;
  rotationX: NumericTween;
  alpha: NumericTween;
  brightness: NumericTween;

  lastMoveFromNonce: number;
  moveReturn: ActiveMoveReturn | null;
  lastMoveReturnNonce: number;
  loopMove: ActiveLoopMove | null;
  lastLoopMoveNonce: number;
  fadeLoop: ActiveFadeLoop | null;
  lastFadeLoopNonce: number;
  shake: ActiveShake | null;
  lastShakeNonce: number;
  cutin: ActiveCutin | null;
  lastCutinNonce: number;
  specialEffect: ActiveSpecialEffect | null;
  lastSpecialEffectNonce: number;
}

interface SubCameraTrack {
  id: string;
  depth: number;
  maskUrl?: string;
  edgeWidth: number;
  edgeColor: string;
  filter: string;
  alpha: NumericTween;
  x: NumericTween;
  y: NumericTween;
  scale: NumericTween;
  stretchX: NumericTween;
  stretchY: NumericTween;
  cameraX: NumericTween;
  cameraY: NumericTween;
  cameraScale: NumericTween;
  cameraRotation: NumericTween;
  blurAmount: NumericTween;
  lastMoveFromNonce: number;
  shake: ActiveShake | null;
  lastShakeNonce: number;
}

export interface AnimatedSlotFrame {
  code: string;
  assetType: CharacterSlotState['assetType'];
  imageVariant?: CharacterSlotState['imageVariant'];
  imageName?: string;
  charaGraphId?: number;
  assetUrl: string;
  prevAssetUrl?: string;
  prevCharaGraphId?: number;
  prevFace?: number;
  crossFadeProgress: number;
  face: number;
  prevFaceOnly?: number;
  faceFadeProgress: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  rotationX: number;
  rotationPivot?: 'slot' | 'center';
  flipX: boolean;
  flipY: boolean;
  alpha: number;
  brightness: number;
  depth: number;
  filter: string;
  filterColor?: string;
  layerParent?: string;
  subCameraLayer?: string;
  isOverlay?: boolean;
  activeEffects: string[];
  cutin: {
    direction: 'in' | 'out';
    style: string;
    progress: number;
  } | null;
}

export interface AnimatedSubCameraFrame {
  id: string;
  alpha: number;
  x: number;
  y: number;
  scale: number;
  stretchX: number;
  stretchY: number;
  depth: number;
  cameraX: number;
  cameraY: number;
  cameraScale: number;
  cameraRotation: number;
  blurAmount: number;
  maskUrl?: string;
  edgeWidth: number;
  edgeColor: string;
  filter: string;
}

export interface AnimatedStageFrame {
  fullScreen: boolean;
  backgroundUrl: string | null;
  prevBackgroundUrl: string | null;
  backgroundCrossFadeProgress: number;
  camera: {
    x: number;
    y: number;
    scale: number;
    rotation: number;
  };
  cameraFilter: string;
  backCameraColor: string;
  blurAmount: number;
  activeEffects: string[];
  pictureFrameUrl: string | null;
  stageShakeOffset: { x: number; y: number };
  messageShakeOffset: { x: number; y: number };
  fadeOverlay: { color: string; alpha: number };
  maskOverlay: { color: string; alpha: number };
  tintOverlay: { color: string; alpha: number };
  wipeOverlay: {
    direction: 'in' | 'out';
    style: string;
    color: string;
    progress: number;
    feather: number;
  } | null;
  flash: { color: string; alpha: number } | null;
  talkingCode: string | null;
  charaTalkOn: boolean;
  charaTalkDepthOn: boolean;
  slots: Record<string, AnimatedSlotFrame>;
  subCameras: Record<string, AnimatedSubCameraFrame>;
}

/**
 * Pure-TS concurrent Tween timeline engine driving both live playback and instant seek/rollback.
 * Zero React/DOM dependency.
 */
export class StageTimeline {
  private fullScreen = false;
  private backgroundUrl: string | null = null;
  private prevBackgroundUrl: string | null = null;
  private backgroundCrossFade = createTween(1);

  private camX = createTween(0);
  private camY = createTween(0);
  private camScale = createTween(1);
  private camRotation = createTween(0);
  private blurAmount = createTween(0);
  private cameraFilter = 'normal';
  private backCameraColor = '#000000';
  private activeEffects: string[] = [];
  private pictureFrameUrl: string | null = null;

  private talkingCode: string | null = null;
  private charaTalkOn = true;
  private charaTalkDepthOn = true;

  private fadeColor = '#000000';
  private fadeAlpha = createTween(0);
  private maskColor = '#000000';
  private maskAlpha = createTween(0);
  private tintColor = '#000000';
  private tintAlpha = createTween(0);

  private wipe: ActiveWipe | null = null;
  private lastWipeNonce = 0;

  private flash: ActiveFlash | null = null;
  private lastFlashNonce = 0;

  private stageShake: ActiveShake | null = null;
  private lastStageShakeNonce = 0;
  private messageShake: ActiveShake | null = null;
  private lastMessageShakeNonce = 0;

  private slots = new Map<string, SlotTrack>();
  private subCameras = new Map<string, SubCameraTrack>();

  reset(): void {
    this.fullScreen = false;
    this.backgroundUrl = null;
    this.prevBackgroundUrl = null;
    this.backgroundCrossFade = createTween(1);
    this.camX = createTween(0);
    this.camY = createTween(0);
    this.camScale = createTween(1);
    this.camRotation = createTween(0);
    this.blurAmount = createTween(0);
    this.cameraFilter = 'normal';
    this.backCameraColor = '#000000';
    this.activeEffects = [];
    this.pictureFrameUrl = null;
    this.talkingCode = null;
    this.charaTalkOn = true;
    this.charaTalkDepthOn = true;
    this.fadeColor = '#000000';
    this.fadeAlpha = createTween(0);
    this.maskColor = '#000000';
    this.maskAlpha = createTween(0);
    this.tintColor = '#000000';
    this.tintAlpha = createTween(0);
    this.wipe = null;
    this.lastWipeNonce = 0;
    this.flash = null;
    this.lastFlashNonce = 0;
    this.stageShake = null;
    this.lastStageShakeNonce = 0;
    this.messageShake = null;
    this.lastMessageShakeNonce = 0;
    this.slots.clear();
    this.subCameras.clear();
  }

  /**
   * Synchronize timeline targets with a new logical StageState.
   * When `instant` is true (fast-forward, seek, rollback), all finite tweens snap immediately.
   */
  syncState(state: StageState, instant = false): void {
    this.fullScreen = state.fullScreen;
    this.cameraFilter = state.cameraFilter;
    this.backCameraColor = state.backCameraColor;
    this.activeEffects = [...state.activeEffects];
    this.pictureFrameUrl = state.pictureFrameUrl;
    this.talkingCode = state.talkingCode;
    this.charaTalkOn = state.charaTalkOn;
    this.charaTalkDepthOn = state.charaTalkDepthOn;

    // Background + cross-fade
    if (instant) {
      this.prevBackgroundUrl = null;
      this.backgroundUrl = state.backgroundUrl;
      this.backgroundCrossFade = createTween(1);
    } else if (state.backgroundUrl !== this.backgroundUrl) {
      if (this.backgroundUrl && state.backgroundUrl && state.backgroundCrossFadeSec > 0) {
        this.prevBackgroundUrl = this.backgroundUrl;
        this.backgroundUrl = state.backgroundUrl;
        this.backgroundCrossFade = createTween(0);
        setTweenTarget(this.backgroundCrossFade, 1, state.backgroundCrossFadeSec, 'linear', false, 0);
      } else {
        this.prevBackgroundUrl = null;
        this.backgroundUrl = state.backgroundUrl;
        this.backgroundCrossFade = createTween(1);
      }
    }

    // Main camera (move/zoom duration & easing decoupled from roll duration)
    const camDur = state.camera.durationSec;
    const camEase = state.camera.easing;
    const camRollDur = state.camera.rollDurationSec;
    setTweenTarget(this.camX, state.camera.x, camDur, camEase, instant);
    setTweenTarget(this.camY, state.camera.y, camDur, camEase, instant);
    setTweenTarget(this.camScale, state.camera.scale || 1, camDur, camEase, instant);
    setTweenTarget(this.camRotation, state.camera.rotation || 0, camRollDur, undefined, instant);

    // Blur
    setTweenTarget(this.blurAmount, state.blurAmount, state.blurTransitionSec, 'linear', instant);

    // Fade overlay
    this.fadeColor = state.fadeOverlay.color;
    setTweenTarget(this.fadeAlpha, state.fadeOverlay.alpha, state.fadeOverlay.durationSec, 'linear', instant);

    // Mask overlay (independent solid curtain above fade & wipe)
    this.maskColor = state.maskOverlay.color;
    setTweenTarget(this.maskAlpha, state.maskOverlay.alpha, state.maskOverlay.durationSec, 'linear', instant);

    // Tint overlay
    this.tintColor = state.tintOverlay.color;
    setTweenTarget(this.tintAlpha, state.tintOverlay.alpha, state.tintOverlay.durationSec, 'linear', instant);

    // Wipe overlay
    if (!state.wipeOverlay) {
      this.wipe = null;
      this.lastWipeNonce = 0;
    } else if (instant || state.wipeOverlay.nonce !== this.lastWipeNonce) {
      this.lastWipeNonce = state.wipeOverlay.nonce;
      const feather = state.wipeOverlay.feather ?? 0;
      if (state.wipeOverlay.staticProgress !== undefined) {
        this.wipe = {
          nonce: state.wipeOverlay.nonce,
          direction: 'out',
          style: state.wipeOverlay.style,
          color: state.wipeOverlay.color,
          durationMs: 0,
          elapsedMs: 0,
          progress: state.wipeOverlay.staticProgress,
          feather,
        };
      } else {
        const durMs = Math.max(0, Math.round(state.wipeOverlay.durationSec * 1000));
        if (instant || durMs === 0) {
          this.wipe =
            state.wipeOverlay.direction === 'out'
              ? {
                  nonce: state.wipeOverlay.nonce,
                  direction: 'out',
                  style: state.wipeOverlay.style,
                  color: state.wipeOverlay.color,
                  durationMs: 0,
                  elapsedMs: 0,
                  progress: 1,
                  feather,
                }
              : null;
        } else {
          this.wipe = {
            nonce: state.wipeOverlay.nonce,
            direction: state.wipeOverlay.direction,
            style: state.wipeOverlay.style,
            color: state.wipeOverlay.color,
            durationMs: durMs,
            elapsedMs: 0,
            progress: 0,
            feather,
          };
        }
      }
    }

    // Flash
    if (!state.flash) {
      this.flash = null;
      this.lastFlashNonce = 0;
    } else if (instant || state.flash.nonce !== this.lastFlashNonce) {
      this.lastFlashNonce = state.flash.nonce;
      if (state.flash.mode === 'out') {
        const outMs = Math.max(0, Math.round(state.flash.outSec * 1000));
        if (instant || outMs === 0 || !this.flash || this.flash.alpha <= 0.001) {
          this.flash = null;
        } else {
          this.flash = {
            nonce: state.flash.nonce,
            mode: 'out',
            color: this.flash.color,
            peakAlpha: this.flash.alpha,
            endAlpha: 0,
            startAlpha: this.flash.alpha,
            inMs: 0,
            outMs,
            elapsedMs: 0,
            alpha: this.flash.alpha,
          };
        }
      } else if (instant && state.flash.mode === 'once') {
        this.flash = null;
      } else {
        const startA = this.flash ? this.flash.alpha : 0;
        this.flash = {
          nonce: state.flash.nonce,
          mode: state.flash.mode,
          color: state.flash.color,
          peakAlpha: state.flash.alpha,
          endAlpha: state.flash.alpha2 ?? 0,
          startAlpha: startA,
          inMs: Math.max(16, Math.round((state.flash.inSec || 0.08) * 1000)),
          outMs: Math.max(16, Math.round((state.flash.outSec || 0.15) * 1000)),
          elapsedMs: 0,
          alpha: startA,
        };
      }
    }

    // Stage & message shake
    if (!state.stageShake) {
      this.stageShake = null;
      this.lastStageShakeNonce = 0;
    } else if (instant || state.stageShake.nonce !== this.lastStageShakeNonce) {
      this.lastStageShakeNonce = state.stageShake.nonce;
      this.stageShake = instant && state.stageShake.durationSec > 0 ? null : startShake(state.stageShake);
    }

    if (!state.messageShake) {
      this.messageShake = null;
      this.lastMessageShakeNonce = 0;
    } else if (instant || state.messageShake.nonce !== this.lastMessageShakeNonce) {
      this.lastMessageShakeNonce = state.messageShake.nonce;
      this.messageShake =
        instant && state.messageShake.durationSec > 0 ? null : startShake(state.messageShake);
    }

    // Sync character / image / equip / scene slots
    const activeCodes = new Set(Object.keys(state.characters));
    for (const code of this.slots.keys()) {
      if (!activeCodes.has(code)) {
        this.slots.delete(code);
      }
    }

    for (const [code, slot] of Object.entries(state.characters)) {
      this.syncSlot(code, slot, state, instant);
    }

    // Sync sub-cameras
    const activeSubs = new Set(Object.keys(state.subCameras));
    for (const id of this.subCameras.keys()) {
      if (!activeSubs.has(id)) {
        this.subCameras.delete(id);
      }
    }

    for (const [id, sub] of Object.entries(state.subCameras)) {
      this.syncSubCamera(id, sub, instant);
    }
  }

  private syncSlot(code: string, slot: CharacterSlotState, state: StageState, instant: boolean): void {
    const isDimmed =
      code !== '_COMM' &&
      slot.assetType === 'chara' &&
      !slot.subCameraLayer &&
      state.charaTalkOn &&
      state.talkingCode !== null &&
      !isTalkingSlot(state.talkingCode, code);
    const targetBrightness = isDimmed ? DIMMED_CHARACTER_BRIGHTNESS : 1;
    const targetAlpha = slot.visible ? slot.alpha : 0;

    let track = this.slots.get(code);
    if (!track) {
      const startAlpha = instant ? targetAlpha : slot.visible && slot.opacityTransitionSec > 0 ? 0 : targetAlpha;
      const startX = !instant && slot.moveFrom ? slot.moveFrom.x : slot.x;
      const startY = !instant && slot.moveFrom ? slot.moveFrom.y : slot.y;
      const startScale = !instant && slot.scaleTransitionSec > 0 ? 1 : slot.scale;
      const startRotation = !instant && slot.rotationTransitionSec > 0 ? 0 : slot.rotation;
      const startRotationX = !instant && slot.rotationXTransitionSec > 0 ? 0 : slot.rotationX;
      track = {
        code,
        assetType: slot.assetType,
        imageVariant: slot.imageVariant,
        charaGraphId: slot.charaGraphId,
        assetUrl: slot.assetUrl,
        baseName: slot.baseName,
        face: slot.face,
        depth: slot.depth,
        filter: slot.filter,
        filterColor: slot.filterColor,
        flipX: slot.flipX,
        flipY: slot.flipY,
        rotationPivot: slot.rotationPivot,
        layerParent: slot.layerParent,
        subCameraLayer: slot.subCameraLayer,
        isOverlay: slot.isOverlay,
        activeEffects: [...slot.activeEffects],
        crossFade: createTween(1),
        faceFade: createTween(1),
        x: createTween(startX),
        y: createTween(startY),
        scale: createTween(startScale),
        rotation: createTween(startRotation),
        rotationX: createTween(startRotationX),
        alpha: createTween(startAlpha),
        brightness: createTween(targetBrightness),
        lastMoveFromNonce: slot.moveFrom?.nonce ?? 0,
        moveReturn: null,
        lastMoveReturnNonce: 0,
        loopMove: null,
        lastLoopMoveNonce: 0,
        fadeLoop: null,
        lastFadeLoopNonce: 0,
        shake: null,
        lastShakeNonce: 0,
        cutin: null,
        lastCutinNonce: 0,
        specialEffect: null,
        lastSpecialEffectNonce: 0,
      };
      this.slots.set(code, track);
      if (!instant && slot.visible && slot.opacityTransitionSec > 0) {
        setTweenTarget(track.alpha, targetAlpha, slot.opacityTransitionSec, 'linear', false);
      }
      if (!instant && slot.moveFrom && slot.transitionSec > 0) {
        setTweenTarget(track.x, slot.x, slot.transitionSec, slot.moveEasing, false, slot.moveFrom.x);
        setTweenTarget(track.y, slot.y, slot.transitionSec, slot.moveEasing, false, slot.moveFrom.y);
      }
      if (!instant && slot.scaleTransitionSec > 0) {
        setTweenTarget(track.scale, slot.scale, slot.scaleTransitionSec, slot.scaleEasing, false);
      }
      if (!instant && slot.rotationTransitionSec > 0) {
        setTweenTarget(track.rotation, slot.rotation, slot.rotationTransitionSec, 'linear', false);
      }
      if (!instant && slot.rotationXTransitionSec > 0) {
        setTweenTarget(track.rotationX, slot.rotationX, slot.rotationXTransitionSec, 'linear', false);
      }
    } else {
      // Asset cross-fade & face-fade detection (instant=true unconditionally clears ghost layers)
      if (instant) {
        track.prevAssetUrl = undefined;
        track.prevCharaGraphId = undefined;
        track.prevFace = undefined;
        track.crossFade = createTween(1);
        track.prevFaceOnly = undefined;
        track.faceFade = createTween(1);
        if (slot.assetUrl !== track.assetUrl) {
          track.lastMoveFromNonce = 0;
          track.lastMoveReturnNonce = 0;
          track.lastLoopMoveNonce = 0;
          track.lastFadeLoopNonce = 0;
          track.lastShakeNonce = 0;
          track.lastCutinNonce = 0;
          track.lastSpecialEffectNonce = 0;
        }
        track.assetUrl = slot.assetUrl;
        track.charaGraphId = slot.charaGraphId;
        track.assetType = slot.assetType;
        track.imageVariant = slot.imageVariant;
        track.face = slot.face;
      } else if (slot.assetUrl !== track.assetUrl) {
        if (track.assetUrl && slot.assetUrl && slot.crossFadeSec > 0) {
          track.prevAssetUrl = track.assetUrl;
          track.prevCharaGraphId = track.charaGraphId;
          track.prevFace = track.face;
          track.crossFade = createTween(0);
          setTweenTarget(track.crossFade, 1, slot.crossFadeSec, 'linear', false, 0);
        } else {
          track.prevAssetUrl = undefined;
          track.prevCharaGraphId = undefined;
          track.prevFace = undefined;
          track.crossFade = createTween(1);
        }
        track.assetUrl = slot.assetUrl;
        track.charaGraphId = slot.charaGraphId;
        track.assetType = slot.assetType;
        track.imageVariant = slot.imageVariant;
        track.prevFaceOnly = undefined;
        track.faceFade = createTween(1);
        track.face = slot.face;
        // Slot code was reassigned (e.g. charaSet -> sceneSet): clear stale effect nonces
        track.lastMoveFromNonce = 0;
        track.lastMoveReturnNonce = 0;
        track.lastLoopMoveNonce = 0;
        track.lastFadeLoopNonce = 0;
        track.lastShakeNonce = 0;
        track.lastCutinNonce = 0;
        track.lastSpecialEffectNonce = 0;
      } else if (slot.face !== track.face) {
        if (slot.faceTransitionSec > 0) {
          track.prevFaceOnly = track.face;
          track.faceFade = createTween(0);
          setTweenTarget(track.faceFade, 1, slot.faceTransitionSec, 'linear', false, 0);
        } else {
          track.prevFaceOnly = undefined;
          track.faceFade = createTween(1);
        }
        track.face = slot.face;
      }

      track.baseName = slot.baseName;
      track.depth = slot.depth;
      track.filter = slot.filter;
      track.filterColor = slot.filterColor;
      track.flipX = slot.flipX;
      track.flipY = slot.flipY;
      track.rotationPivot = slot.rotationPivot;
      track.layerParent = slot.layerParent;
      track.subCameraLayer = slot.subCameraLayer;
      track.isOverlay = slot.isOverlay;
      track.activeEffects = [...slot.activeEffects];

      // Position tweens (honor moveFrom if placed + moved in same tick)
      if (!slot.moveFrom) {
        track.lastMoveFromNonce = 0;
      }
      const hasNewMoveFrom =
        !instant && slot.moveFrom && slot.moveFrom.nonce !== track.lastMoveFromNonce;
      if (hasNewMoveFrom && slot.moveFrom) {
        track.lastMoveFromNonce = slot.moveFrom.nonce;
        setTweenTarget(track.x, slot.x, slot.transitionSec, slot.moveEasing, false, slot.moveFrom.x);
        setTweenTarget(track.y, slot.y, slot.transitionSec, slot.moveEasing, false, slot.moveFrom.y);
      } else {
        if (instant) {
          track.lastMoveFromNonce = slot.moveFrom?.nonce ?? 0;
        }
        setTweenTarget(track.x, slot.x, slot.transitionSec, slot.moveEasing, instant);
        setTweenTarget(track.y, slot.y, slot.transitionSec, slot.moveEasing, instant);
      }

      setTweenTarget(track.scale, slot.scale, slot.scaleTransitionSec, slot.scaleEasing, instant);
      setTweenTarget(track.rotation, slot.rotation, slot.rotationTransitionSec, 'linear', instant);
      setTweenTarget(track.rotationX, slot.rotationX, slot.rotationXTransitionSec, 'linear', instant);
      setTweenTarget(track.alpha, targetAlpha, slot.opacityTransitionSec, 'linear', instant);
      setTweenTarget(track.brightness, targetBrightness, FILTER_TRANSITION_SEC, 'linear', instant);
    }

    // moveReturn
    if (!slot.moveReturn) {
      track.moveReturn = null;
      track.lastMoveReturnNonce = 0;
    } else if (instant || slot.moveReturn.nonce !== track.lastMoveReturnNonce) {
      track.lastMoveReturnNonce = slot.moveReturn.nonce;
      track.moveReturn =
        instant || slot.moveReturn.durationSec <= 0
          ? null
          : {
              nonce: slot.moveReturn.nonce,
              dx: slot.moveReturn.dx,
              dy: slot.moveReturn.dy,
              durationMs: Math.max(16, Math.round(slot.moveReturn.durationSec * 1000)),
              elapsedMs: 0,
              easing: slot.moveReturn.easing,
              offsetX: 0,
              offsetY: 0,
            };
    }

    // loopMove (supports arbitrary N >= 1 waypoints)
    if (!slot.loopMove) {
      track.loopMove = null;
      track.lastLoopMoveNonce = 0;
    } else if (instant || slot.loopMove.nonce !== track.lastLoopMoveNonce) {
      track.lastLoopMoveNonce = slot.loopMove.nonce;
      if (instant && slot.loopMove.loops > 0) {
        track.loopMove = null;
      } else {
        const rawWaypoints =
          slot.loopMove.waypoints && slot.loopMove.waypoints.length > 0
            ? slot.loopMove.waypoints
            : [
                { dx: slot.loopMove.dx1, dy: slot.loopMove.dy1, durationSec: slot.loopMove.dur1Sec },
                { dx: slot.loopMove.dx2, dy: slot.loopMove.dy2, durationSec: slot.loopMove.dur2Sec },
              ];
        const waypoints = rawWaypoints.map((w) => ({
          dx: w.dx,
          dy: w.dy,
          durMs: Math.max(16, Math.round((w.durationSec || 0.2) * 1000)),
        }));
        const totalCycleMs = waypoints.reduce((sum, w) => sum + w.durMs, 0);
        track.loopMove = {
          nonce: slot.loopMove.nonce,
          waypoints,
          totalCycleMs: Math.max(16, totalCycleMs),
          loops: slot.loopMove.loops,
          elapsedMs: 0,
          easing: slot.loopMove.easing,
          offsetX: 0,
          offsetY: 0,
        };
      }
    }

    // fadeLoop
    if (!slot.fadeLoop) {
      track.fadeLoop = null;
      track.lastFadeLoopNonce = 0;
    } else if (instant || slot.fadeLoop.nonce !== track.lastFadeLoopNonce) {
      track.lastFadeLoopNonce = slot.fadeLoop.nonce;
      track.fadeLoop =
        instant && slot.fadeLoop.loops > 0
          ? null
          : {
              nonce: slot.fadeLoop.nonce,
              alpha1: slot.fadeLoop.alpha1,
              alpha2: slot.fadeLoop.alpha2,
              dur1Ms: Math.max(16, Math.round((slot.fadeLoop.dur1Sec || 0.2) * 1000)),
              dur2Ms: Math.max(16, Math.round((slot.fadeLoop.dur2Sec || 0.2) * 1000)),
              loops: slot.fadeLoop.loops,
              elapsedMs: 0,
              currentAlpha: slot.fadeLoop.alpha1,
            };
    }

    // shake
    if (!slot.shake) {
      track.shake = null;
      track.lastShakeNonce = 0;
    } else if (instant || slot.shake.nonce !== track.lastShakeNonce) {
      track.lastShakeNonce = slot.shake.nonce;
      track.shake = instant && slot.shake.durationSec > 0 ? null : startShake(slot.shake);
    }

    // cutin / cutout
    if (!slot.cutin) {
      track.cutin = null;
      track.lastCutinNonce = 0;
    } else if (instant || slot.cutin.nonce !== track.lastCutinNonce) {
      track.lastCutinNonce = slot.cutin.nonce;
      const durMs = Math.max(0, Math.round(slot.cutin.durationSec * 1000));
      if (instant || durMs === 0) {
        track.cutin = null;
      } else {
        track.cutin = {
          nonce: slot.cutin.nonce,
          direction: slot.cutin.direction,
          style: slot.cutin.style,
          durationMs: durMs,
          elapsedMs: 0,
          progress: 0,
        };
      }
    }

    // specialEffect timer (for live [wait charaSpecialEffect] tracking)
    if (!slot.specialEffect || !slot.specialEffect.name) {
      track.specialEffect = null;
      track.lastSpecialEffectNonce = 0;
    } else if (instant || slot.specialEffect.nonce !== track.lastSpecialEffectNonce) {
      track.lastSpecialEffectNonce = slot.specialEffect.nonce;
      const durMs = Math.max(0, Math.round(slot.specialEffect.durationSec * 1000));
      track.specialEffect =
        instant || durMs === 0
          ? null
          : {
              nonce: slot.specialEffect.nonce,
              durationMs: durMs,
              elapsedMs: 0,
            };
    }
  }

  private syncSubCamera(id: string, sub: SubCameraState, instant: boolean): void {
    const targetAlpha = sub.visible ? sub.alpha : 0;
    let track = this.subCameras.get(id);
    if (!track) {
      const startAlpha = instant ? targetAlpha : sub.visible && sub.opacityTransitionSec > 0 ? 0 : targetAlpha;
      const startX = !instant && sub.moveFrom ? sub.moveFrom.x : !instant && sub.transitionSec > 0 ? 0 : sub.x;
      const startY = !instant && sub.moveFrom ? sub.moveFrom.y : !instant && sub.transitionSec > 0 ? 0 : sub.y;
      const startScale = !instant && sub.scaleTransitionSec > 0 ? 1 : sub.scale;
      const startStretchX = !instant && sub.stretchTransitionSec > 0 ? 1 : sub.stretchX;
      const startStretchY = !instant && sub.stretchTransitionSec > 0 ? 1 : sub.stretchY;
      const startCamX = !instant && sub.cameraDurationSec > 0 ? 0 : sub.cameraX;
      const startCamY = !instant && sub.cameraDurationSec > 0 ? 0 : sub.cameraY;
      const startCamScale = !instant && sub.cameraDurationSec > 0 ? 1 : sub.cameraScale;
      const startCamRot = !instant && sub.cameraRollDurationSec > 0 ? 0 : sub.cameraRotation;
      const startBlur = !instant && sub.blurTransitionSec > 0 ? 0 : sub.blurAmount;
      track = {
        id,
        depth: sub.depth,
        maskUrl: sub.maskUrl,
        edgeWidth: sub.edgeWidth,
        edgeColor: sub.edgeColor,
        filter: sub.filter,
        alpha: createTween(startAlpha),
        x: createTween(startX),
        y: createTween(startY),
        scale: createTween(startScale),
        stretchX: createTween(startStretchX),
        stretchY: createTween(startStretchY),
        cameraX: createTween(startCamX),
        cameraY: createTween(startCamY),
        cameraScale: createTween(startCamScale),
        cameraRotation: createTween(startCamRot),
        blurAmount: createTween(startBlur),
        lastMoveFromNonce: sub.moveFrom?.nonce ?? 0,
        shake: null,
        lastShakeNonce: 0,
      };
      this.subCameras.set(id, track);
      if (!instant) {
        if (sub.visible && sub.opacityTransitionSec > 0) {
          setTweenTarget(track.alpha, targetAlpha, sub.opacityTransitionSec, 'linear', false);
        }
        if (sub.transitionSec > 0) {
          setTweenTarget(track.x, sub.x, sub.transitionSec, sub.moveEasing, false, startX);
          setTweenTarget(track.y, sub.y, sub.transitionSec, sub.moveEasing, false, startY);
        }
        if (sub.scaleTransitionSec > 0) {
          setTweenTarget(track.scale, sub.scale, sub.scaleTransitionSec, sub.scaleEasing, false);
        }
        if (sub.stretchTransitionSec > 0) {
          setTweenTarget(track.stretchX, sub.stretchX, sub.stretchTransitionSec, undefined, false);
          setTweenTarget(track.stretchY, sub.stretchY, sub.stretchTransitionSec, undefined, false);
        }
        if (sub.cameraDurationSec > 0) {
          setTweenTarget(track.cameraX, sub.cameraX, sub.cameraDurationSec, sub.cameraEasing, false);
          setTweenTarget(track.cameraY, sub.cameraY, sub.cameraDurationSec, sub.cameraEasing, false);
          setTweenTarget(track.cameraScale, sub.cameraScale, sub.cameraDurationSec, sub.cameraEasing, false);
        }
        if (sub.cameraRollDurationSec > 0) {
          setTweenTarget(track.cameraRotation, sub.cameraRotation, sub.cameraRollDurationSec, undefined, false);
        }
        if (sub.blurTransitionSec > 0) {
          setTweenTarget(track.blurAmount, sub.blurAmount, sub.blurTransitionSec, 'linear', false);
        }
      }
    } else {
      track.depth = sub.depth;
      track.maskUrl = sub.maskUrl;
      track.edgeWidth = sub.edgeWidth;
      track.edgeColor = sub.edgeColor;
      track.filter = sub.filter;
      setTweenTarget(track.alpha, targetAlpha, sub.opacityTransitionSec, 'linear', instant);
      if (!sub.moveFrom) {
        track.lastMoveFromNonce = 0;
      }
      const hasNewMoveFrom =
        !instant && sub.moveFrom && sub.moveFrom.nonce !== track.lastMoveFromNonce;
      if (hasNewMoveFrom && sub.moveFrom) {
        track.lastMoveFromNonce = sub.moveFrom.nonce;
        setTweenTarget(track.x, sub.x, sub.transitionSec, sub.moveEasing, false, sub.moveFrom.x);
        setTweenTarget(track.y, sub.y, sub.transitionSec, sub.moveEasing, false, sub.moveFrom.y);
      } else {
        if (instant) {
          track.lastMoveFromNonce = sub.moveFrom?.nonce ?? 0;
        }
        setTweenTarget(track.x, sub.x, sub.transitionSec, sub.moveEasing, instant);
        setTweenTarget(track.y, sub.y, sub.transitionSec, sub.moveEasing, instant);
      }
      setTweenTarget(track.scale, sub.scale, sub.scaleTransitionSec, sub.scaleEasing, instant);
      setTweenTarget(track.stretchX, sub.stretchX, sub.stretchTransitionSec, undefined, instant);
      setTweenTarget(track.stretchY, sub.stretchY, sub.stretchTransitionSec, undefined, instant);
      setTweenTarget(track.cameraX, sub.cameraX, sub.cameraDurationSec, sub.cameraEasing, instant);
      setTweenTarget(track.cameraY, sub.cameraY, sub.cameraDurationSec, sub.cameraEasing, instant);
      setTweenTarget(track.cameraScale, sub.cameraScale, sub.cameraDurationSec, sub.cameraEasing, instant);
      setTweenTarget(track.cameraRotation, sub.cameraRotation, sub.cameraRollDurationSec, undefined, instant);
      setTweenTarget(track.blurAmount, sub.blurAmount, sub.blurTransitionSec, 'linear', instant);
    }

    if (!sub.shake) {
      track.shake = null;
      track.lastShakeNonce = 0;
    } else if (instant || sub.shake.nonce !== track.lastShakeNonce) {
      track.lastShakeNonce = sub.shake.nonce;
      track.shake = instant && sub.shake.durationSec > 0 ? null : startShake(sub.shake);
    }
  }

  /**
   * Advance all live tweens and procedural animations by `dtMs` milliseconds.
   */
  tick(dtMs: number): AnimatedStageFrame {
    const dt = Math.max(0, dtMs);

    // Background cross-fade
    if (this.backgroundCrossFade.durationMs > 0) {
      tickTween(this.backgroundCrossFade, dt);
      if (this.backgroundCrossFade.durationMs === 0) {
        this.prevBackgroundUrl = null;
      }
    }

    // Main camera & overlays
    tickTween(this.camX, dt);
    tickTween(this.camY, dt);
    tickTween(this.camScale, dt);
    tickTween(this.camRotation, dt);
    tickTween(this.blurAmount, dt);
    tickTween(this.fadeAlpha, dt);
    tickTween(this.maskAlpha, dt);
    tickTween(this.tintAlpha, dt);

    // Wipe
    if (this.wipe && this.wipe.durationMs > 0) {
      this.wipe.elapsedMs += dt;
      if (this.wipe.elapsedMs >= this.wipe.durationMs) {
        if (this.wipe.direction === 'in') {
          this.wipe = null;
        } else {
          this.wipe.progress = 1;
          this.wipe.durationMs = 0;
        }
      } else {
        this.wipe.progress = this.wipe.elapsedMs / this.wipe.durationMs;
      }
    }

    // Flash
    if (this.flash) {
      this.flash.elapsedMs += dt;
      if (this.flash.mode === 'out') {
        if (this.flash.elapsedMs >= this.flash.outMs) {
          this.flash = null;
        } else {
          const t = this.flash.elapsedMs / Math.max(1, this.flash.outMs);
          this.flash.alpha = this.flash.startAlpha * (1 - t);
        }
      } else {
        const cycle = this.flash.inMs + this.flash.outMs;
        if (cycle <= 0) {
          this.flash = this.flash.mode === 'once' ? null : { ...this.flash, alpha: this.flash.endAlpha };
        } else if (this.flash.mode === 'once' && this.flash.elapsedMs >= cycle) {
          this.flash = null;
        } else {
          const isFirstCycle = this.flash.elapsedMs < cycle;
          const local = this.flash.mode === 'loop' ? this.flash.elapsedMs % cycle : this.flash.elapsedMs;
          const lowAlpha = isFirstCycle ? this.flash.startAlpha : this.flash.endAlpha;
          const outTargetAlpha = this.flash.mode === 'once' ? 0 : this.flash.endAlpha;
          if (local <= this.flash.inMs) {
            const t = local / this.flash.inMs;
            this.flash.alpha = lowAlpha + (this.flash.peakAlpha - lowAlpha) * t;
          } else {
            const t = (local - this.flash.inMs) / this.flash.outMs;
            this.flash.alpha = this.flash.peakAlpha + (outTargetAlpha - this.flash.peakAlpha) * t;
          }
        }
      }
    }

    // Shakes
    this.stageShake = tickShake(this.stageShake, dt);
    this.messageShake = tickShake(this.messageShake, dt);

    // Slots
    for (const track of this.slots.values()) {
      tickTween(track.x, dt);
      tickTween(track.y, dt);
      tickTween(track.scale, dt);
      tickTween(track.rotation, dt);
      tickTween(track.rotationX, dt);
      tickTween(track.alpha, dt);
      tickTween(track.brightness, dt);

      if (track.crossFade.durationMs > 0) {
        tickTween(track.crossFade, dt);
        if (track.crossFade.durationMs === 0) {
          track.prevAssetUrl = undefined;
          track.prevCharaGraphId = undefined;
          track.prevFace = undefined;
        }
      }

      if (track.faceFade.durationMs > 0) {
        tickTween(track.faceFade, dt);
        if (track.faceFade.durationMs === 0) {
          track.prevFaceOnly = undefined;
        }
      }

      // moveReturn: 0 -> (dx, dy) -> 0
      if (track.moveReturn) {
        const mr = track.moveReturn;
        mr.elapsedMs += dt;
        if (mr.elapsedMs >= mr.durationMs) {
          track.moveReturn = null;
        } else {
          const half = mr.durationMs / 2;
          const phase =
            mr.elapsedMs <= half
              ? evaluateEasing(mr.easing, mr.elapsedMs / half)
              : 1 - evaluateEasing(mr.easing, (mr.elapsedMs - half) / half);
          mr.offsetX = mr.dx * phase;
          mr.offsetY = mr.dy * phase;
        }
      }

      // loopMove: (0,0) -> w[0] -> w[1] -> ... -> w[N-1]
      if (track.loopMove) {
        const lm = track.loopMove;
        lm.elapsedMs += dt;
        const cycle = lm.totalCycleMs;
        if (lm.loops > 0 && lm.elapsedMs >= cycle * lm.loops) {
          track.loopMove = null;
        } else {
          let local = lm.elapsedMs % cycle;
          let prevX = 0;
          let prevY = 0;
          for (let wi = 0; wi < lm.waypoints.length; wi++) {
            const w = lm.waypoints[wi];
            if (local <= w.durMs || wi === lm.waypoints.length - 1) {
              const p = evaluateEasing(lm.easing, local / w.durMs);
              lm.offsetX = prevX + (w.dx - prevX) * p;
              lm.offsetY = prevY + (w.dy - prevY) * p;
              break;
            }
            local -= w.durMs;
            prevX = w.dx;
            prevY = w.dy;
          }
        }
      }

      // fadeLoop: alpha1 <-> alpha2
      if (track.fadeLoop) {
        const fl = track.fadeLoop;
        fl.elapsedMs += dt;
        const cycle = fl.dur1Ms + fl.dur2Ms;
        if (fl.loops > 0 && fl.elapsedMs >= cycle * fl.loops) {
          track.fadeLoop = null;
        } else {
          const local = fl.elapsedMs % cycle;
          if (local <= fl.dur1Ms) {
            const p = local / fl.dur1Ms;
            fl.currentAlpha = fl.alpha1 + (fl.alpha2 - fl.alpha1) * p;
          } else {
            const p = (local - fl.dur1Ms) / fl.dur2Ms;
            fl.currentAlpha = fl.alpha2 + (fl.alpha1 - fl.alpha2) * p;
          }
        }
      }

      track.shake = tickShake(track.shake, dt);

      if (track.cutin) {
        track.cutin.elapsedMs += dt;
        if (track.cutin.elapsedMs >= track.cutin.durationMs) {
          track.cutin = null;
        } else {
          track.cutin.progress = track.cutin.elapsedMs / track.cutin.durationMs;
        }
      }

      if (track.specialEffect) {
        track.specialEffect.elapsedMs += dt;
        if (track.specialEffect.elapsedMs >= track.specialEffect.durationMs) {
          track.specialEffect = null;
        }
      }
    }

    // Sub-cameras
    for (const sub of this.subCameras.values()) {
      tickTween(sub.alpha, dt);
      tickTween(sub.x, dt);
      tickTween(sub.y, dt);
      tickTween(sub.scale, dt);
      tickTween(sub.stretchX, dt);
      tickTween(sub.stretchY, dt);
      tickTween(sub.cameraX, dt);
      tickTween(sub.cameraY, dt);
      tickTween(sub.cameraScale, dt);
      tickTween(sub.cameraRotation, dt);
      tickTween(sub.blurAmount, dt);
      sub.shake = tickShake(sub.shake, dt);
    }

    return this.getFrame();
  }

  /**
   * Immediately complete all finite tweens and one-shot effects (e.g. on user skip or seek).
   */
  snapFinite(): AnimatedStageFrame {
    snapTween(this.backgroundCrossFade);
    this.prevBackgroundUrl = null;
    snapTween(this.camX);
    snapTween(this.camY);
    snapTween(this.camScale);
    snapTween(this.camRotation);
    snapTween(this.blurAmount);
    snapTween(this.fadeAlpha);
    snapTween(this.maskAlpha);
    snapTween(this.tintAlpha);

    if (this.wipe && this.wipe.durationMs > 0) {
      if (this.wipe.direction === 'in') {
        this.wipe = null;
      } else {
        this.wipe.progress = 1;
        this.wipe.durationMs = 0;
      }
    }
    if (this.flash && (this.flash.mode === 'once' || this.flash.mode === 'out')) {
      this.flash = null;
    }
    if (this.stageShake && this.stageShake.durationMs > 0) {
      this.stageShake = null;
    }
    if (this.messageShake && this.messageShake.durationMs > 0) {
      this.messageShake = null;
    }

    for (const track of this.slots.values()) {
      snapTween(track.x);
      snapTween(track.y);
      snapTween(track.scale);
      snapTween(track.rotation);
      snapTween(track.rotationX);
      snapTween(track.alpha);
      snapTween(track.brightness);
      snapTween(track.crossFade);
      track.prevAssetUrl = undefined;
      track.prevCharaGraphId = undefined;
      track.prevFace = undefined;
      snapTween(track.faceFade);
      track.prevFaceOnly = undefined;
      track.moveReturn = null;
      if (track.loopMove && track.loopMove.loops > 0) track.loopMove = null;
      if (track.fadeLoop && track.fadeLoop.loops > 0) track.fadeLoop = null;
      if (track.shake && track.shake.durationMs > 0) track.shake = null;
      track.cutin = null;
      track.specialEffect = null;
    }

    for (const sub of this.subCameras.values()) {
      snapTween(sub.alpha);
      snapTween(sub.x);
      snapTween(sub.y);
      snapTween(sub.scale);
      snapTween(sub.stretchX);
      snapTween(sub.stretchY);
      snapTween(sub.cameraX);
      snapTween(sub.cameraY);
      snapTween(sub.cameraScale);
      snapTween(sub.cameraRotation);
      snapTween(sub.blurAmount);
      if (sub.shake && sub.shake.durationMs > 0) sub.shake = null;
    }

    return this.getFrame();
  }

  /**
   * Returns the remaining duration (ms) of active finite animations on a named FGO wait channel.
   */
  getChannelRemainingMs(channel: string, targetCode?: string): number {
    const slotList = targetCode
      ? this.slots.has(targetCode)
        ? [this.slots.get(targetCode)!]
        : []
      : Array.from(this.slots.values());
    const subList = targetCode
      ? this.subCameras.has(targetCode)
        ? [this.subCameras.get(targetCode)!]
        : []
      : Array.from(this.subCameras.values());

    switch (channel) {
      case 'fade':
        return tweenRemainingMs(this.fadeAlpha);
      case 'mask':
        return tweenRemainingMs(this.maskAlpha);
      case 'wipe':
        return this.wipe && this.wipe.durationMs > 0
          ? Math.max(0, this.wipe.durationMs - this.wipe.elapsedMs)
          : 0;
      case 'camera':
        return Math.max(
          tweenRemainingMs(this.camX),
          tweenRemainingMs(this.camY),
          tweenRemainingMs(this.camScale),
          tweenRemainingMs(this.camRotation)
        );
      case 'cameraMove':
      case 'cameraHome':
        return Math.max(
          tweenRemainingMs(this.camX),
          tweenRemainingMs(this.camY),
          tweenRemainingMs(this.camScale)
        );
      case 'cameraRoll':
        return tweenRemainingMs(this.camRotation);
      case 'blur':
        return tweenRemainingMs(this.blurAmount);
      case 'subCamera':
        return subList.reduce(
          (max, s) =>
            Math.max(
              max,
              tweenRemainingMs(s.cameraX),
              tweenRemainingMs(s.cameraY),
              tweenRemainingMs(s.cameraScale),
              tweenRemainingMs(s.cameraRotation)
            ),
          0
        );
      case 'subCameraMove':
      case 'subCameraHome':
        return subList.reduce(
          (max, s) =>
            Math.max(
              max,
              tweenRemainingMs(s.cameraX),
              tweenRemainingMs(s.cameraY),
              tweenRemainingMs(s.cameraScale)
            ),
          0
        );
      case 'subCameraRoll':
      case 'subCameraRollMove':
        return subList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.cameraRotation)), 0);
      case 'subRender':
        return subList.reduce(
          (max, s) =>
            Math.max(
              max,
              tweenRemainingMs(s.x),
              tweenRemainingMs(s.y),
              tweenRemainingMs(s.scale),
              tweenRemainingMs(s.stretchX),
              tweenRemainingMs(s.stretchY)
            ),
          0
        );
      case 'subRenderMove':
        return subList.reduce(
          (max, s) => Math.max(max, tweenRemainingMs(s.x), tweenRemainingMs(s.y)),
          0
        );
      case 'subStretch':
      case 'subStretchout':
        return subList.reduce(
          (max, s) => Math.max(max, tweenRemainingMs(s.stretchX), tweenRemainingMs(s.stretchY)),
          0
        );
      case 'subRenderFade':
        return subList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.alpha)), 0);
      case 'subBlur':
        return subList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.blurAmount)), 0);
      case 'scene':
        return tweenRemainingMs(this.backgroundCrossFade);
      case 'flash':
        if (!this.flash) return 0;
        if (this.flash.mode === 'once') {
          return Math.max(0, this.flash.inMs + this.flash.outMs - this.flash.elapsedMs);
        }
        if (this.flash.mode === 'out') {
          return Math.max(0, this.flash.outMs - this.flash.elapsedMs);
        }
        return 0;
      case 'shake':
        return this.stageShake && this.stageShake.durationMs > 0
          ? Math.max(0, this.stageShake.durationMs - this.stageShake.elapsedMs)
          : 0;
      case 'charaMove':
      case 'charaMoveReturn':
        return slotList.reduce((max, s) => {
          const mr = s.moveReturn ? Math.max(0, s.moveReturn.durationMs - s.moveReturn.elapsedMs) : 0;
          return Math.max(max, tweenRemainingMs(s.x), tweenRemainingMs(s.y), mr);
        }, 0);
      case 'charaScale':
        return slotList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.scale)), 0);
      case 'charaRoll':
      case 'charaRollMove':
        return slotList.reduce(
          (max, s) => Math.max(max, tweenRemainingMs(s.rotation), tweenRemainingMs(s.rotationX)),
          0
        );
      case 'charaShake':
        return slotList.reduce(
          (max, s) =>
            Math.max(
              max,
              s.shake && s.shake.durationMs > 0
                ? Math.max(0, s.shake.durationMs - s.shake.elapsedMs)
                : 0
            ),
          0
        );
      case 'charaCrossFade':
      case 'charaChange':
        return slotList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.crossFade)), 0);
      case 'charaFade':
        return slotList.reduce((max, s) => Math.max(max, tweenRemainingMs(s.alpha)), 0);
      case 'charaCut':
        return slotList.reduce(
          (max, s) =>
            Math.max(max, s.cutin ? Math.max(0, s.cutin.durationMs - s.cutin.elapsedMs) : 0),
          0
        );
      case 'charaSpecialEffect':
        return slotList.reduce(
          (max, s) =>
            Math.max(
              max,
              s.specialEffect ? Math.max(0, s.specialEffect.durationMs - s.specialEffect.elapsedMs) : 0
            ),
          0
        );
      case 'communicationChara': {
        const comm = this.slots.get('_COMM');
        if (!comm) return 0;
        return Math.max(
          tweenRemainingMs(comm.alpha),
          tweenRemainingMs(comm.x),
          tweenRemainingMs(comm.y)
        );
      }
      default:
        return 0;
    }
  }

  getFrame(): AnimatedStageFrame {
    const slots: Record<string, AnimatedSlotFrame> = {};
    for (const [code, t] of this.slots.entries()) {
      const effectiveAlpha = t.fadeLoop ? t.fadeLoop.currentAlpha : t.alpha.value;
      const offsetX =
        (t.moveReturn?.offsetX ?? 0) + (t.loopMove?.offsetX ?? 0) + (t.shake?.offsetX ?? 0);
      const offsetY =
        (t.moveReturn?.offsetY ?? 0) + (t.loopMove?.offsetY ?? 0) + (t.shake?.offsetY ?? 0);
      slots[code] = {
        code,
        assetType: t.assetType,
        imageVariant: t.imageVariant,
        imageName: t.assetType === 'image' ? t.baseName : undefined,
        charaGraphId: t.charaGraphId,
        assetUrl: t.assetUrl,
        prevAssetUrl: t.prevAssetUrl,
        prevCharaGraphId: t.prevCharaGraphId,
        prevFace: t.prevFace,
        crossFadeProgress: t.crossFade.value,
        face: t.face,
        prevFaceOnly: t.prevFaceOnly,
        faceFadeProgress: t.faceFade.value,
        x: t.x.value + offsetX,
        y: t.y.value + offsetY,
        scale: t.scale.value,
        rotation: t.rotation.value,
        rotationX: t.rotationX.value,
        rotationPivot: t.rotationPivot,
        flipX: t.flipX,
        flipY: t.flipY,
        alpha: effectiveAlpha,
        brightness: t.brightness.value,
        depth: t.depth,
        filter: t.filter,
        filterColor: t.filterColor,
        layerParent: t.layerParent,
        subCameraLayer: t.subCameraLayer,
        isOverlay: t.isOverlay,
        activeEffects: t.activeEffects,
        cutin: t.cutin
          ? {
              direction: t.cutin.direction,
              style: t.cutin.style,
              progress: t.cutin.progress,
            }
          : null,
      };
    }

    const subCameras: Record<string, AnimatedSubCameraFrame> = {};
    for (const [id, s] of this.subCameras.entries()) {
      subCameras[id] = {
        id,
        alpha: s.alpha.value,
        x: s.x.value + (s.shake?.offsetX ?? 0),
        y: s.y.value + (s.shake?.offsetY ?? 0),
        scale: s.scale.value,
        stretchX: s.stretchX.value,
        stretchY: s.stretchY.value,
        depth: s.depth,
        cameraX: s.cameraX.value,
        cameraY: s.cameraY.value,
        cameraScale: s.cameraScale.value,
        cameraRotation: s.cameraRotation.value,
        blurAmount: s.blurAmount.value,
        maskUrl: s.maskUrl,
        edgeWidth: s.edgeWidth,
        edgeColor: s.edgeColor,
        filter: s.filter,
      };
    }

    return {
      fullScreen: this.fullScreen,
      backgroundUrl: this.backgroundUrl,
      prevBackgroundUrl: this.prevBackgroundUrl,
      backgroundCrossFadeProgress: this.backgroundCrossFade.value,
      camera: {
        x: this.camX.value,
        y: this.camY.value,
        scale: this.camScale.value,
        rotation: this.camRotation.value,
      },
      cameraFilter: this.cameraFilter,
      backCameraColor: this.backCameraColor,
      blurAmount: this.blurAmount.value,
      activeEffects: this.activeEffects,
      pictureFrameUrl: this.pictureFrameUrl,
      stageShakeOffset: {
        x: this.stageShake?.offsetX ?? 0,
        y: this.stageShake?.offsetY ?? 0,
      },
      messageShakeOffset: {
        x: this.messageShake?.offsetX ?? 0,
        y: this.messageShake?.offsetY ?? 0,
      },
      fadeOverlay: { color: this.fadeColor, alpha: this.fadeAlpha.value },
      maskOverlay: { color: this.maskColor, alpha: this.maskAlpha.value },
      tintOverlay: { color: this.tintColor, alpha: this.tintAlpha.value },
      wipeOverlay: this.wipe
        ? {
            direction: this.wipe.direction,
            style: this.wipe.style,
            color: this.wipe.color,
            progress: this.wipe.progress,
            feather: this.wipe.feather,
          }
        : null,
      flash: this.flash ? { color: this.flash.color, alpha: this.flash.alpha } : null,
      talkingCode: this.talkingCode,
      charaTalkOn: this.charaTalkOn,
      charaTalkDepthOn: this.charaTalkDepthOn,
      slots,
      subCameras,
    };
  }
}
