import { describe, expect, it } from 'vitest';
import { parseScript } from '../parser';
import {
  advanceExecution,
  collectActiveStateAssets,
  collectLookaheadAssets,
  createInitialStageState,
  dialogueNodesToPlainText,
  type ExecutionContext,
} from '../runtime';
import { StageTimeline } from '../timeline';

const maleCtx: ExecutionContext = { masterGender: 'male', masterName: 'Gudao' };
const femaleCtx: ExecutionContext = { masterGender: 'female', masterName: 'Gudako' };

describe('Engine & Timeline Audit Fix Regression Suite', () => {
  // ---------------------------------------------------------------------------
  // P0 #1: [scene <bgId> <crossFadeSec>]
  // ---------------------------------------------------------------------------
  describe('P0 #1: [scene] crossfade duration parsing', () => {
    it('parses crossFadeSec from params[2] for 2-arg and 3-arg non-numeric [scene] calls and waits on [wait scene]', () => {
      const script = `
[scene 10100]
[scene 10216 2]
[wait scene]
[scene 67901 0.5 FULLSCREEN_IMAGE_DEVICE_WIDTH]
[wait scene]
[masterScene 10300 10400 1.5]
[wait scene]
[end]
`;
      const parsed = parseScript('JP', 'p0_1_scene', script);
      const scenes = parsed.commands.filter((c) => c.type === 'SCENE');
      expect(scenes).toHaveLength(4);
      expect(scenes[1].crossFadeSec).toBe(2);
      expect(scenes[2].crossFadeSec).toBe(0.5);
      expect(scenes[3].crossFadeSec).toBe(1.5);

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.waitMs).toBe(2000);
      expect(s1.state.backgroundCrossFadeSec).toBe(2);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      expect(s2.waitMs).toBe(500);
      expect(s2.state.backgroundCrossFadeSec).toBe(0.5);

      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      expect(s3.waitMs).toBe(1500);
    });
  });

  // ---------------------------------------------------------------------------
  // P0 #3: [charaLayer] reset variants, mutual exclusion, and [subCameraOff]
  // ---------------------------------------------------------------------------
  describe('P0 #3: [charaLayer] reset keywords, mutual exclusion, and [subCameraOff]', () => {
    it('resets subCameraLayer for case-insensitive normal/main/typo keywords and prioritizes reset before # check', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaSet B 98001000 1 B]
[charaSet C 98001000 1 C]
[charaSet D 98001000 1 D]
[charaSet E 98001000 1 E]
[charaSet F 98001000 1 F]
[charaLayer A sub #A]
[charaLayer B sub #A]
[charaLayer C sub #A]
[charaLayer D sub #A]
[charaLayer E sub #A]
[charaLayer F sub #A]
[charaLayer A NORMAL]
[charaLayer B main]
[charaLayer C nomal]
[charaLayer D nnormal]
[charaLayer E noraml]
[charaLayer F normal #A]
[end]
`;
      const parsed = parseScript('JP', 'p0_3_layer_resets', script);
      const res = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });

      for (const code of ['A', 'B', 'C', 'D', 'E', 'F']) {
        expect(res.state.characters[code].subCameraLayer).toBeUndefined();
      }
      // Must NOT create phantom slots named NORMAL/main/nomal/etc.
      expect(res.state.characters['NORMAL']).toBeUndefined();
      expect(res.state.characters['main']).toBeUndefined();
      expect(res.state.characters['nomal']).toBeUndefined();
      expect(res.state.characters['nnormal']).toBeUndefined();
      expect(res.state.characters['noraml']).toBeUndefined();
    });

    it('clears mutually exclusive subCameraLayer vs layerParent bindings', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaSet B 98001000 1 B]
[charaLayer A B]
[charaLayer B sub #A]
＠A
step1
[k]
[charaLayer B normal]
[charaLayer A B]
[charaLayer B]
＠A
step2
[k]
[end]
`;
      const parsed = parseScript('JP', 'p0_3_layer_mutex', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      // Setting subCameraLayer must clear layerParent
      expect(s1.state.characters.B.subCameraLayer).toBe('#A');
      expect(s1.state.characters.B.layerParent).toBeUndefined();

      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      // 1-arg [charaLayer B] must clear both layerParent and subCameraLayer
      expect(s2.state.characters.B.layerParent).toBeUndefined();
      expect(s2.state.characters.B.subCameraLayer).toBeUndefined();
    });

    it('preserves slot.subCameraLayer across [subCameraOff] -> [subCameraOn] and initializes sub-cameras on [subCameraOn]', () => {
      const script = `
[subCameraOn 1]
[charaSet A 98001000 1 A]
[charaLayer A sub #A]
[charaFadein A 0 0,0]
[subCameraOff]
[wt 0.1]
[subCameraOn 1]
[charaFadein A 0.1 1]
[end]
`;
      const parsed = parseScript('JP', 'p0_3_subcam_off', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.state.subCameras).toEqual({});
      expect(s1.state.characters.A.subCameraLayer).toBe('#A');

      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      expect(s2.state.subCameras['#A']).toBeDefined();
      expect(s2.state.characters.A.subCameraLayer).toBe('#A');
      expect(s2.state.characters.A.visible).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // P0 #4: Monotonic nextEffectNonce preventing stop+restart / reuse collisions
  // ---------------------------------------------------------------------------
  describe('P0 #4: Monotonic effect nonces prevent same-batch stop+restart collisions', () => {
    it('restarts wipeout after same-batch wipeOff + wipeout in StageTimeline', () => {
      const script = `
[wipeout leftToRight 0.5 1]
[wait wipe]
[wipeOff]
[wipeout circleIn 0.8 1]
[wait wipe]
[end]
`;
      const parsed = parseScript('JP', 'p0_4_wipe_nonce', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(500);
      expect(tl.getFrame().wipeOverlay?.progress).toBe(1);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      expect(s2.state.wipeOverlay?.nonce).toBeGreaterThan(s1.state.wipeOverlay!.nonce);
      tl.syncState(s2.state, false);
      // Must start fresh wipe at progress 0 with style circleIn (not stay stuck at progress 1 leftToRight!)
      expect(tl.getFrame().wipeOverlay?.style).toBe('circleIn');
      expect(tl.getFrame().wipeOverlay?.progress).toBe(0);
    });

    it('restarts flash, stageShake, charaShake, loopMove, fadeLoop, subRenderShake, and reused-asset slot effects without nonce collision', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[subCameraOn 1]
[subRenderFadein #A 0 0,0]
[flashin once 0.1 0.1 FFFFFFFF 00000000]
[shake 0.05 10 10 0.2]
[charaShake A 0.05 8 8 0.2]
[subRenderShake #A 0.05 6 6 0.2]
[wt 0.3]
[flashOff]
[flashin once 0.2 0.2 FF0000FF 00000000]
[shakeStop]
[shake 0.05 12 12 0.5]
[charaShakeStop A]
[charaShake A 0.05 9 9 0.5]
[subRenderShakeStop #A]
[subRenderShake #A 0.05 7 7 0.5]
[wt 0.5]
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[charaShake A 0.05 5 5 0.5]
[wt 0.5]
[end]
`;
      const parsed = parseScript('JP', 'p0_4_all_nonces', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(300);
      expect(tl.getFrame().flash).toBeNull();
      expect(tl.getFrame().stageShakeOffset).toEqual({ x: 0, y: 0 });
      expect(tl.getFrame().slots.A.x).toBe(0);

      // Same-batch stop + restart: every effect MUST have a strictly higher nonce and trigger!
      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);
      const f2 = tl.tick(50);
      expect(f2.flash).not.toBeNull();
      expect(f2.flash!.color).toBe('#ff0000');
      expect(f2.stageShakeOffset.x).not.toBe(0);
      expect(f2.slots.A.x).not.toBe(0);
      expect(f2.subCameras['#A'].x).not.toBe(0);

      // Re-run charaSet A with identical assetUrl + new charaShake: must still trigger!
      tl.tick(500);
      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      tl.syncState(s3.state, false);
      const f3 = tl.tick(50);
      expect(f3.slots.A.x).not.toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #8: SubCamera & Slot initial track tweening + moveFrom batch tracking
  // ---------------------------------------------------------------------------
  describe('P1 #8: moveFrom batch tracking for subCameras & CHARA_SET and initial track tweens', () => {
    it('tweens newly created SubCameraTrack from subRenderFadein origin instead of snapping to subRenderMove target', () => {
      const script = `
[subCameraOn 1]
[subRenderFadein #A 0.4 -1500,-350]
[subRenderMove #A 0,-350 0.4]
[subRenderMoveScale #A 1.5 0.4]
[wt 0.4]
[end]
`;
      const parsed = parseScript('JP', 'p1_8_subcam_new', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);

      const tl = new StageTimeline();
      tl.syncState(s1.state, false);

      const f0 = tl.getFrame();
      expect(f0.subCameras['#A'].x).toBeCloseTo(-1500, 1);
      expect(f0.subCameras['#A'].y).toBeCloseTo(-350, 1);
      expect(f0.subCameras['#A'].scale).toBeCloseTo(1, 3);

      const fMid = tl.tick(200);
      expect(fMid.subCameras['#A'].x).toBeGreaterThan(-1500);
      expect(fMid.subCameras['#A'].x).toBeLessThan(0);
      expect(fMid.subCameras['#A'].scale).toBeGreaterThan(1);
      expect(fMid.subCameras['#A'].scale).toBeLessThan(1.5);

      const fEnd = tl.tick(200);
      expect(fEnd.subCameras['#A'].x).toBeCloseTo(0, 1);
      expect(fEnd.subCameras['#A'].scale).toBeCloseTo(1.5, 3);
    });

    it('records moveFrom for existing SubCameraTrack when subRenderFadein + subRenderMove happen in same batch', () => {
      const script = `
[subCameraOn 1]
[subRenderFadein #A 0 100,100]
[wt 0.1]
[subRenderFadein #A 0.4 -800,0]
[subRenderMove #A 0,0 0.4]
[wt 0.4]
[end]
`;
      const parsed = parseScript('JP', 'p1_8_subcam_existing', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(100);
      expect(tl.getFrame().subCameras['#A'].x).toBe(100);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);
      expect(tl.getFrame().subCameras['#A'].x).toBeCloseTo(-800, 1);
      const fMid = tl.tick(200);
      expect(fMid.subCameras['#A'].x).toBeGreaterThan(-800);
      expect(fMid.subCameras['#A'].x).toBeLessThan(0);
    });

    it('tweens newly created SlotTrack on CHARA_SET + CHARA_FADE_IN (no pos) + CHARA_MOVE, scale, and roll', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 0.2]
[charaMove A 200,0 1.0]
[charaMoveScale A 1.5 1.0]
[charaRollMove A 1.0 45]
[wt 1.0]
[end]
`;
      const parsed = parseScript('JP', 'p1_8_slot_new', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);

      const tl = new StageTimeline();
      tl.syncState(s1.state, false);

      const f0 = tl.getFrame();
      expect(f0.slots.A.x).toBeCloseTo(0, 2);
      expect(f0.slots.A.scale).toBeCloseTo(1, 3);
      expect(f0.slots.A.rotation).toBeCloseTo(0, 2);

      const fMid = tl.tick(500);
      expect(fMid.slots.A.x).toBeGreaterThan(0);
      expect(fMid.slots.A.x).toBeLessThan(200);
      expect(fMid.slots.A.scale).toBeGreaterThan(1);
      expect(fMid.slots.A.scale).toBeLessThan(1.5);
      expect(fMid.slots.A.rotation).toBeGreaterThan(0);
      expect(fMid.slots.A.rotation).toBeLessThan(45);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #9: [blur] params[4] & [blurOff] params[1]
  // ---------------------------------------------------------------------------
  describe('P1 #9: [blur] intensity and [blurOff] duration parsing', () => {
    it('reads target blur amount from params[4] and blurOff duration from params[1]', () => {
      const script = `
[blur lens 1 3 20]
[wt 1.0]
[blur motion 0.3 4 10 0.5 0.6 0.05 100]
[wt 0.3]
[blurOff 1.0]
[end]
`;
      const parsed = parseScript('JP', 'p1_9_blur', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.state.blurAmount).toBe(20);
      expect(s1.state.blurTransitionSec).toBe(1);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      expect(s2.state.blurAmount).toBe(10);
      expect(s2.state.blurTransitionSec).toBe(0.3);

      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      expect(s3.state.blurAmount).toBe(0);
      expect(s3.state.blurTransitionSec).toBe(1.0);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #10: communicationChara face parsing & _COMM brightness
  // ---------------------------------------------------------------------------
  describe('P1 #10: communicationChara face parsing and _COMM non-dimming', () => {
    it('parses face from params[5] on 6-token communicationChara/Loop and never dims _COMM for unrelated talkingCode', () => {
      const script = `
[charaTalk B]
[communicationChara 98003003 1 5 0 2]
＠ロマニ
聞こえるかい？
[k]
[communicationCharaLoop 98003003 1 5 0 3]
＠ロマニ
もう一度だ。
[k]
[end]
`;
      const parsed = parseScript('JP', 'p1_10_comm', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(s1.state.characters._COMM.face).toBe(2);
      tl.syncState(s1.state, true);
      expect(tl.getFrame().slots._COMM.brightness).toBe(1);

      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      expect(s2.state.characters._COMM.face).toBe(3);
      tl.syncState(s2.state, true);
      expect(tl.getFrame().slots._COMM.brightness).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #11: Decoupled duration/easing fields on camera, subCamera, and slot
  // ---------------------------------------------------------------------------
  describe('P1 #11: Independent duration/easing fields for concurrent transforms', () => {
    it('decouples camera move/zoom duration & easing from cameraRoll/cameraRollMove', () => {
      const script = `
[cameraMoveEase -100,-30 1.5 easeOutQuad 1.4]
[cameraRollMove 0.5 15]
[wt 1.5]
[cameraMove 2.0 0,0 1.0]
[cameraRoll 0]
[wt 2.0]
[end]
`;
      const parsed = parseScript('JP', 'p1_11_camera', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);

      // After 500ms, roll (0.5s) is complete at 15deg, while move/zoom (1.5s) is still in flight!
      const f500 = tl.tick(500);
      expect(f500.camera.rotation).toBeCloseTo(15, 2);
      expect(f500.camera.x).toBeGreaterThan(-100);
      expect(f500.camera.x).toBeLessThan(0);
      expect(tl.getChannelRemainingMs('cameraMove')).toBe(1000);
      expect(tl.getChannelRemainingMs('cameraRoll')).toBe(0);

      // Pair cameraMove (2.0s) with instant cameraRoll (0s): move must NOT snap!
      tl.tick(1000);
      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);
      const fAfterRoll = tl.tick(500);
      expect(fAfterRoll.camera.rotation).toBeCloseTo(0, 2);
      expect(fAfterRoll.camera.x).toBeLessThan(0);
      expect(fAfterRoll.camera.x).toBeGreaterThan(-100);
    });

    it('decouples subCamera move/scale/stretch, cameraMove/cameraRoll, and clears cameraEasing on subCameraHome', () => {
      const script = `
[subCameraOn 1]
[subRenderFadein #A 0 0,0]
[wt 0.1]
[subRenderScale #A 1.2]
[subRenderMove #A 0,-320 0.4]
[subCameraMoveEase #A 100,0 1.0 easeInQuad 1.3]
[subCameraRoll #A 10]
[wt 1.0]
[subCameraHome #A 0.5]
[end]
`;
      const parsed = parseScript('JP', 'p1_11_subcam', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(100);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);

      // Frame 0: instant subRenderScale (0s) snapped to 1.2; subCameraRoll (0s) snapped to 10;
      // subRenderMove (0.4s) starts at 0; subCameraMove (1.0s) starts at 0!
      const f0 = tl.getFrame();
      expect(f0.subCameras['#A'].scale).toBeCloseTo(1.2, 3);
      expect(f0.subCameras['#A'].y).toBeCloseTo(0, 1);
      expect(f0.subCameras['#A'].cameraRotation).toBeCloseTo(10, 2);
      expect(f0.subCameras['#A'].cameraX).toBeCloseTo(0, 1);

      const fMid = tl.tick(200);
      expect(fMid.subCameras['#A'].y).toBeLessThan(0);
      expect(fMid.subCameras['#A'].y).toBeGreaterThan(-320);
      expect(fMid.subCameras['#A'].cameraX).toBeGreaterThan(0);
      expect(fMid.subCameras['#A'].cameraX).toBeLessThan(100);

      // subCameraHome must clear stale cameraEasing ('easeInQuad')
      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      expect(s3.state.subCameras['#A'].cameraEasing).toBeUndefined();
    });

    it('decouples slot rotationTransitionSec (Z) from rotationXTransitionSec (X)', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[wt 0.1]
[charaRollMove A 1.0 90]
[charaRollAxis A x 45 0.2]
[wt 1.0]
[end]
`;
      const parsed = parseScript('JP', 'p1_11_slot_rot', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(100);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);
      const f200 = tl.tick(200);
      expect(f200.slots.A.rotationX).toBeCloseTo(45, 2);
      expect(f200.slots.A.rotation).toBeGreaterThan(0);
      expect(f200.slots.A.rotation).toBeLessThan(90);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #12: waitChannel on StepResult, StageTimeline channel tracking, moveReturn clear
  // ---------------------------------------------------------------------------
  describe('P1 #12: Live waitChannel reporting, specialEffect/comm timeline tracking, and moveReturn clear', () => {
    it('returns waitChannel on StepResult and tracks charaSpecialEffect and communicationChara in StageTimeline', () => {
      const script = `
[fadeout black 2.0]
[wt 1.0]
[wait fade]
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[charaSpecialEffect A erasure 1 1.2]
[wait charaSpecialEffect A]
[communicationChara 98003003 1 5 0 0]
[wait communicationChara]
[end]
`;
      const parsed = parseScript('JP', 'p1_12_wait_channels', script);
      const tl = new StageTimeline();

      const w1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(w1.waitMs).toBe(1000);
      tl.syncState(w1.state, false);
      tl.tick(1000);

      // [wait fade] returns waitChannel + live remaining time is 1000ms (not 2000ms!)
      const w2 = advanceExecution(parsed, w1.state, maleCtx);
      expect((w2 as { waitChannel?: { channel: string; targetCode?: string } }).waitChannel).toEqual({
        channel: 'fade',
        targetCode: undefined,
      });
      tl.syncState(w2.state, false);
      expect(tl.getChannelRemainingMs('fade')).toBe(1000);

      // [wait charaSpecialEffect A] returns waitChannel and timeline reports 1200ms remaining
      const w3 = advanceExecution(parsed, w2.state, maleCtx);
      expect((w3 as { waitChannel?: { channel: string; targetCode?: string } }).waitChannel).toEqual({
        channel: 'charaSpecialEffect',
        targetCode: 'A',
      });
      tl.syncState(w3.state, false);
      expect(tl.getChannelRemainingMs('charaSpecialEffect', 'A')).toBe(1200);
      tl.tick(400);
      expect(tl.getChannelRemainingMs('charaSpecialEffect', 'A')).toBe(800);

      // [wait communicationChara] returns waitChannel and timeline reports remaining ms > 0
      const w4 = advanceExecution(parsed, w3.state, maleCtx);
      expect((w4 as { waitChannel?: { channel: string; targetCode?: string } }).waitChannel).toEqual({
        channel: 'communicationChara',
        targetCode: undefined,
      });
      tl.syncState(w4.state, false);
      expect(tl.getChannelRemainingMs('communicationChara')).toBeGreaterThan(0);
    });

    it('clears slot.moveReturn on subsequent CHARA_MOVE so [wait charaMove] uses the new duration', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[charaMoveReturn A 0,50 2.0]
[wait charaMove A]
[charaMove A 100,0 0.3]
[wait charaMove A]
[end]
`;
      const parsed = parseScript('JP', 'p1_12_movereturn_clear', script);
      const w1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(w1.waitMs).toBe(2000);

      const w2 = advanceExecution(parsed, w1.state, maleCtx);
      expect(w2.state.characters.A.moveReturn).toBeUndefined();
      expect(w2.waitMs).toBe(300);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #13: Instant rollback clears stale prevBackgroundUrl/prevAssetUrl/prevFaceOnly
  // ---------------------------------------------------------------------------
  describe('P1 #13: StageTimeline instant=true rollback unconditionally clears crossfade/facefade ghosts', () => {
    it('clears prevBackgroundUrl, prevAssetUrl, and prevFaceOnly when syncing instant=true onto same URL/face', () => {
      const script = `
[scene 10100]
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
＠A
step1
[k]
[scene 10200 2.0]
[charaCrossFade A 98002000 2 2.0]
[wt 0.5]
[charaFaceFade A 5 2.0]
[wt 0.5]
[end]
`;
      const parsed = parseScript('JP', 'p1_13_rollback_ghosts', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      tl.syncState(s1.state, true);

      // Start bg crossfade + asset crossfade and advance partway (still in flight)
      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      tl.syncState(s2.state, false);
      tl.tick(500);
      expect(tl.getFrame().prevBackgroundUrl).toBeTruthy();
      expect(tl.getFrame().slots.A.prevAssetUrl).toBeTruthy();

      // Sync instant=true onto s2 (same backgroundUrl & same assetUrl): MUST clear ghosts!
      tl.syncState(s2.state, true);
      expect(tl.getFrame().prevBackgroundUrl).toBeNull();
      expect(tl.getFrame().backgroundCrossFadeProgress).toBe(1);
      expect(tl.getFrame().slots.A.prevAssetUrl).toBeUndefined();
      expect(tl.getFrame().slots.A.crossFadeProgress).toBe(1);

      // Start faceFade and advance partway, then sync instant=true onto same face: MUST clear prevFaceOnly!
      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      tl.syncState(s3.state, false);
      tl.tick(200);
      expect(tl.getFrame().slots.A.prevFaceOnly).toBe(2);

      tl.syncState(s3.state, true);
      expect(tl.getFrame().slots.A.prevFaceOnly).toBeUndefined();
      expect(tl.getFrame().slots.A.faceFadeProgress).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #14: [charaRelativeLoopMove] / [charaRelativeLoopMoveEase] variable N waypoints
  // ---------------------------------------------------------------------------
  describe('P1 #14: Variable-N waypoint parsing and evaluation for charaRelativeLoopMove', () => {
    it('parses N=2 with loops=0 as infinite loop and evaluates N=3 waypoints + easing accurately', () => {
      const script = `
[charaSet D 98001000 1 D]
[charaFadein D 0 0,0]
[charaRelativeLoopMove D 2 0,-4 0,0 0.6 0.6 0]
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[charaRelativeLoopMoveEase A 3 0,4 0,-4 0,0 0.2 0.4 0.2 2 linear]
[wt 5.0]
[end]
`;
      const parsed = parseScript('JP', 'p1_14_loop_move', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);

      // D has loops=0 (infinite), NOT loops=2
      expect(s1.state.characters.D.loopMove?.loops).toBe(0);
      // A has loops=2 and easing='linear'
      expect(s1.state.characters.A.loopMove?.loops).toBe(2);
      expect(s1.state.characters.A.loopMove?.easing).toBe('linear');

      const tl = new StageTimeline();
      tl.syncState(s1.state, false);

      // At 200ms: A reaches waypoint 1 (0, 4)
      const f200 = tl.tick(200);
      expect(f200.slots.A.y).toBeCloseTo(4, 2);

      // At 600ms (+400ms): A reaches waypoint 2 (0, -4)
      const f600 = tl.tick(400);
      expect(f600.slots.A.y).toBeCloseTo(-4, 2);

      // At 800ms (+200ms): A completes cycle 1 at (0, 0)
      const f800 = tl.tick(200);
      expect(f800.slots.A.y).toBeCloseTo(0, 2);

      // At 1800ms (+1000ms): A finished 2 cycles (1600ms), settled at 0
      const f1800 = tl.tick(1000);
      expect(f1800.slots.A.y).toBeCloseTo(0, 2);

      // At 3000ms (2.5 cycles of D's 1.2s period): D MUST still be looping (y = -4 at 0.6s into cycle 3)
      const f3000 = tl.tick(1200);
      expect(f3000.slots.D.y).toBeCloseTo(-4, 1);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #15: Slot hide/clear lifecycle & IMAGE_CHANGE crossFadeSec
  // ---------------------------------------------------------------------------
  describe('P1 #15: Unified slot hide/clear lifecycle and IMAGE_CHANGE crossFadeSec', () => {
    it('CHARA_CLEAR hides immediately (opacityTransitionSec=0) and clears procedural animations including fadeLoop', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 1.5 0,0]
[charaFadeTimeLoop A 0 0.2 0.2 0.2 1.0 0]
[charaShake A 0.05 10 10 0]
[charaRelativeLoopMove A 2 0,10 0,0 0.2 0.2 0]
[wt 0.5]
[charaClear A]
[wt 0.5]
[end]
`;
      const parsed = parseScript('JP', 'p1_15_clear', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      tl.syncState(s1.state, false);
      tl.tick(200);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      expect(s2.state.characters.A.opacityTransitionSec).toBe(0);
      expect(s2.state.characters.A.fadeLoop).toBeUndefined();
      expect(s2.state.characters.A.shake).toBeNull();
      expect(s2.state.characters.A.loopMove).toBeUndefined();

      tl.syncState(s2.state, false);
      // Must disappear immediately on frame 0 (alpha === 0, not pulsing or fading over 1.5s!)
      expect(tl.getFrame().slots.A.alpha).toBe(0);
    });

    it('clears fadeLoop on fadeout, resets isOverlay on normal charaFadein, handles CHARA_FADE_TIME(0), specialEffect talkingCode, and IMAGE_CHANGE crossFadeSec', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaSet B 98002000 1 B]
[charaTalk A]
[overlayFadein B 0.1 0,0]
[charaFadeTimeLoop A 0 0.2 0.3 0.2 0.9 0]
[wt 0.1]
[charaFadeout A 0.1]
[overlayFadeout B 0.1]
[charaFadein B 0.1 0,0]
[charaTalk B]
[charaFadeTime B 0.2 0]
[wt 0.2]
[charaFadein A 0.1 0,0]
[charaTalk A]
[charaSpecialEffect A erasure 1 0.5]
[charaMove B 200,0 2.0]
[imageChange B img_new 1 0.6]
[charaFadeTime B 0 10]
[end]
`;
      const parsed = parseScript('JP', 'p1_15_lifecycle', script);
      const tl = new StageTimeline();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.state.characters.B.isOverlay).toBe(true);
      tl.syncState(s1.state, false);

      const s2 = advanceExecution(parsed, s1.state, maleCtx);
      // fadeLoop cleared on CHARA_FADE_OUT
      expect(s2.state.characters.A.fadeLoop).toBeUndefined();
      // normal charaFadein resets isOverlay to false
      expect(s2.state.characters.B.isOverlay).toBe(false);
      // CHARA_FADE_TIME(alpha <= 0) sets visible=false and clears talkingCode
      expect(s2.state.characters.B.visible).toBe(false);
      expect(s2.state.talkingCode).toBeNull();

      const s3 = advanceExecution(parsed, s2.state, maleCtx);
      // Disappearing specialEffect removes A from talkingCode
      expect(s3.state.talkingCode).toBeNull();
      // IMAGE_CHANGE sets crossFadeSec=0.6, does NOT overwrite transitionSec=2.0, clears charaGraphId
      expect(s3.state.characters.B.crossFadeSec).toBe(0.6);
      expect(s3.state.characters.B.transitionSec).toBe(2.0);
      expect(s3.state.characters.B.charaGraphId).toBeUndefined();
      // Out-of-bounds alpha (e.g. JP/9414470630 typo [charaFadeTime L 0 10]) clamps to [0, 1]
      expect(s3.state.characters.B.alpha).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 #16: Inline tVoice/tVoiceUser, inlineTriggers, inline waits, voiceCancel, subStretch
  // ---------------------------------------------------------------------------
  describe('P1 #16: Inline tVoice, offset inlineTriggers, inline wait preservation, voiceCancel reset, subStretch', () => {
    it('parses inline [tVoice] and [tVoiceUser] without UNPARSED and records offset-indexed inlineTriggers', () => {
      const script = `
＠ジャンヌ・オルタ
[line 6][tVoice ChrVoice_1100300 0_T010]負けんじゃないわよ。[charaFace A 7]じゃあね。[wait tVoice]
[k]
＠マシュ
前[tVoiceUser ChrVoice_1 0_M1 ChrVoice_2 0_F1]後
[k]
[end]
`;
      const parsed = parseScript('JP', 'p1_16_inline', script);
      expect(parsed.unparsedCount).toBe(0);

      const dialogues = parsed.commands.filter((c) => c.type === 'DIALOGUE');
      expect(dialogues).toHaveLength(2);
      expect(dialogues[0].voiceUrl).toContain('ChrVoice_1100300');
      expect(dialogues[0].voiceUrl).toContain('0_T010');

      // Offset-indexed inlineTriggers recorded on dialogue command and ActiveDialogue
      const triggers0 = (dialogues[0] as { inlineTriggers?: Array<{ charOffset: number; command: { type: string } }> })
        .inlineTriggers;
      expect(triggers0).toBeDefined();
      const faceTrigger = triggers0!.find((t) => t.command.type === 'CHARA_FACE');
      expect(faceTrigger).toBeDefined();
      // [line 6] = 6 chars + "負けんじゃないわよ。" (10 chars) = 16
      expect(faceTrigger!.charOffset).toBe(16);

      // Inline [wait tVoice] outcome preserved on StepResult (not silently discarded!)
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.waitVoice).toBe(true);
      expect((s1.state.dialogue as { inlineTriggers?: unknown[] })?.inlineTriggers?.length).toBeGreaterThan(0);

      // [tVoiceUser] populates gender-specific voice URLs
      const s2Female = advanceExecution(parsed, s1.state, femaleCtx);
      expect(s2Female.state.dialogue?.voiceUrl).toContain('ChrVoice_2');
      expect(s2Female.state.dialogue?.voiceUrl).toContain('0_F1');
    });

    it('calls resetDialogue() on [wait voiceCancel] so speaker does not leak to subsequent narration', () => {
      const script = `
＠マシュ
[voice 98001000_0_B010]先輩！[wait voiceCancel]
ナレーション
[k]
[end]
`;
      const parsed = parseScript('JP', 'p1_16_voicecancel', script);
      const dialogues = parsed.commands.filter((c) => c.type === 'DIALOGUE');
      expect(dialogues).toHaveLength(2);
      expect(dialogues[0].speaker?.rawName).toBe('マシュ');
      // Second dialogue is narration (no ＠ line), so speaker MUST be undefined (not leaked マシュ!)
      expect(dialogues[1].speaker).toBeUndefined();

      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
      expect(s1.waitVoice).toBe(true);
    });

    it('parses [subStretch on/off] and [subStretchout #A full <dur> <scale>] accurately', () => {
      const script = `
[subCameraOn 1]
[subStretch on]
[subStretch #A off]
[subStretchout #A full 0.8 1.1]
[end]
`;
      const parsed = parseScript('JP', 'p1_16_substretch', script);
      const subCmds = parsed.commands.filter((c) => c.type === 'SUB_CAMERA');
      const stretchOut = subCmds.find((c) => c.action === 'subStretchout');
      expect(stretchOut?.durationSec).toBe(0.8);
      expect(stretchOut?.scale ?? stretchOut?.stretchX).toBe(1.1);

      const res = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(res.state.subCameras['#A'].stretchX).toBeCloseTo(1.1, 3);
    });
  });

  // ---------------------------------------------------------------------------
  // P2 engine bugs
  // ---------------------------------------------------------------------------
  describe('P2 engine fixes', () => {
    it('subRenderShake without #target uses argOffset (p(1)..p(4)) instead of shifting args by 1', () => {
      const script = `
[subCameraOn 1]
[subRenderShake 0.05 5 8 0.5]
[end]
`;
      const parsed = parseScript('JP', 'p2_subrendershake', script);
      const res = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(res.state.subCameras['#A'].shake).toMatchObject({
        intervalSec: 0.05,
        powerX: 5,
        powerY: 8,
        durationSec: 0.5,
      });
    });

    it('[-] inline color reset clears only colorHex and preserves font size', () => {
      const script = `
＠マシュ
[f large][ff0000]赤[-]通常色[f -]標準
[k]
[end]
`;
      const parsed = parseScript('JP', 'p2_color_reset', script);
      const dlg = parsed.commands.find((c) => c.type === 'DIALOGUE');
      expect(dlg?.type).toBe('DIALOGUE');
      if (dlg?.type === 'DIALOGUE') {
        const textNodes = dlg.nodes.filter((n) => n.type === 'text');
        expect(textNodes[0]).toMatchObject({ text: '赤', colorHex: 'ff0000', size: 'large' });
        expect(textNodes[1]).toMatchObject({ text: '通常色', colorHex: undefined, size: 'large' });
        expect(textNodes[2]).toMatchObject({ text: '標準', colorHex: undefined, size: undefined });
      }
    });

    it('matches nested [ifClear]/[else]/[endIf] properly without jumping into outer else tail', () => {
      const script = `
[ifClear 100]
＠A
cleared branch
[k]
[else]
[ifClear 200]
＠A
nested inner
[k]
[endIf]
＠A
outer else tail
[k]
[endIf]
＠A
after all
[k]
[end]
`;
      const parsed = parseScript('JP', 'p2_nested_ifclear', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(dialogueNodesToPlainText(s1.state.dialogue!.nodes, maleCtx)).toBe('cleared branch');

      // Next step must jump over BOTH nested ifClear and outer else tail directly to "after all"
      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      expect(dialogueNodesToPlainText(s2.state.dialogue!.nodes, maleCtx)).toBe('after all');
    });

    it('maps empty [charaTalk] to null and matches charaTalk toggles case-insensitively', () => {
      const script = `
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
[charaTalk A]
[charaTalk]
＠
empty talk
[k]
[charaTalk Off]
[charaTalk depthoff]
＠
toggles off
[k]
[charaTalk On]
[charaTalk depthon]
＠
toggles on
[k]
[end]
`;
      const parsed = parseScript('JP', 'p2_charatalk', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(s1.state.talkingCode).toBeNull();

      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      expect(s2.state.charaTalkOn).toBe(false);
      expect(s2.state.charaTalkDepthOn).toBe(false);
      expect(s2.state.talkingCode).toBeNull();

      const s3 = advanceExecution(parsed, s2.state, maleCtx, { skipWaits: true });
      expect(s3.state.charaTalkOn).toBe(true);
      expect(s3.state.charaTalkDepthOn).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // Cross-module support: activeLoopSe, executedPcs, lookahead & active assets
  // ---------------------------------------------------------------------------
  describe('Cross-module support: activeLoopSe, executedPcs, and lookahead/active asset collection', () => {
    it('tracks activeLoopSe across seLoop/seContinue, seVolume, seStop, and soundStopAll', () => {
      const script = `
[seLoop ad1]
[cueSeContinue SE_2000 2_ade100]
[seVolume ad1 0.2 0.5]
＠
step1
[k]
[seStop ad1]
＠
step2
[k]
[soundStopAll]
＠
step3
[k]
[end]
`;
      const parsed = parseScript('JP', 'xm_loop_se', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      const loopSe1 = (s1.state as { activeLoopSe?: Record<string, { url: string; volume: number }> })
        .activeLoopSe;
      expect(loopSe1).toBeDefined();
      expect(loopSe1!['ad1']?.volume).toBe(0.5);
      expect(loopSe1!['2_ade100']?.volume).toBe(1);

      const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
      const loopSe2 = (s2.state as { activeLoopSe?: Record<string, { url: string; volume: number }> })
        .activeLoopSe;
      expect(loopSe2!['ad1']).toBeUndefined();
      expect(loopSe2!['2_ade100']).toBeDefined();

      const s3 = advanceExecution(parsed, s2.state, maleCtx, { skipWaits: true });
      const loopSe3 = (s3.state as { activeLoopSe?: Record<string, { url: string; volume: number }> })
        .activeLoopSe;
      expect(Object.keys(loopSe3 ?? {})).toHaveLength(0);
    });

    it('records executedPcs per step on StageState', () => {
      const script = `
[scene 10100]
[charaSet A 98001000 1 A]
[charaFadein A 0 0,0]
＠A
hello
[k]
[end]
`;
      const parsed = parseScript('JP', 'xm_executed_pcs', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      const executed = (s1.state as { executedPcs?: number[] }).executedPcs;
      expect(executed).toEqual([0, 1, 2, 3]);
    });

    it('collects female variants, IMAGE_CHANGE, inlineCommands, and inline [image] nodes in lookahead and active state assets', () => {
      const script = `
[masterScene 10100 10200]
[masterSet A 98001000 98002000 1 Master]
[masterImageSet B img_m img_f]
[imageChange B img_changed 1 0.5]
＠A
テスト[se ad55][image mark_01][&[image mark_male]:[image mark_female]]
[k]
[end]
`;
      const parsed = parseScript('JP', 'xm_assets', script);

      // Lookahead with female gender must include female bg/chara/image, IMAGE_CHANGE, inline SE, and inline images
      const lookahead = (
        collectLookaheadAssets as (
          s: typeof parsed,
          from: number,
          win?: number,
          gender?: 'male' | 'female'
        ) => Array<{ url: string; kind: 'image' | 'audio' }>
      )(parsed, 0, 20, 'female');
      const urls = lookahead.map((a) => a.url);
      expect(urls.some((u) => u.includes('10200'))).toBe(true);
      expect(urls.some((u) => u.includes('98002000'))).toBe(true);
      expect(urls.some((u) => u.includes('img_f'))).toBe(true);
      expect(urls.some((u) => u.includes('img_changed'))).toBe(true);
      expect(urls.some((u) => u.includes('ad55'))).toBe(true);
      expect(urls.some((u) => u.includes('mark_01'))).toBe(true);
      expect(urls.some((u) => u.includes('mark_female'))).toBe(true);

      // Active state assets must also include inline [image] nodes inside active dialogue
      const s1 = advanceExecution(parsed, createInitialStageState(), femaleCtx, { skipWaits: true });
      const activeUrls = collectActiveStateAssets(parsed, s1.state, s1.audioEffects).map((a) => a.url);
      expect(activeUrls.some((u) => u.includes('mark_01'))).toBe(true);
      expect(activeUrls.some((u) => u.includes('mark_female'))).toBe(true);
    });

    it('applies charaSet params[3] as initial basePosition (0=left, 1=center, 2=right) and face=0 for 2-arg charaFadein', () => {
      const script = `
[charaSet A 8001000 2 Mash]
[charaSet F 6002001 0 Assassin]
[charaSet G 3006001 1 Lancer]
[charaFadein A 0]
[charaFadein F 0]
[charaFadein G 0]
＠Mash
hi
[k]
[end]
`;
      const parsed = parseScript('CN', 'charaset_pos', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(s1.state.characters.A.x).toBe(256);
      expect(s1.state.characters.A.face).toBe(0);
      expect(s1.state.characters.F.x).toBe(-256);
      expect(s1.state.characters.F.face).toBe(0);
      expect(s1.state.characters.G.x).toBe(0);
      expect(s1.state.characters.G.face).toBe(0);
    });

    it('applies imageSet 4th-arg fullscreen default scale (1344/1024) under enableFullScreen and lets explicit charaScale override it', () => {
      const script = `
[enableFullScreen]
[imageSet P cut630_chair 1 1]
[imageSet X cut646_frame 1 1]
[charaScale X 1.32]
[imageSet O cut630_comment 1]
[charaFadein P 0 0,-360]
[charaFadein X 0 0,-345]
[charaFadein O 0 0,-290]
＠Test
ok
[k]
[end]
`;
      const parsed = parseScript('JP', 'imageset_fs4', script);
      const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
      expect(s1.state.characters.P.scale).toBeCloseTo(1344 / 1024, 5);
      expect(s1.state.characters.X.scale).toBeCloseTo(1.32, 5);
      expect(s1.state.characters.O.scale).toBe(1);
    });
  });
});
