import { describe, expect, it } from 'vitest';
import { parseScript } from '../parser';
import {
  advanceExecution,
  createInitialStageState,
  dialogueNodesToPlainText,
  fastForwardToPc,
  fastForwardToStep,
  type ExecutionContext,
} from '../runtime';
import { StageTimeline } from '../timeline';
import { computeTypewriterSchedule } from '../../components/DialogueBox';

const maleCtx: ExecutionContext = { masterGender: 'male', masterName: 'Gudao' };

describe('FGO Script Engine Regression Tests', () => {
  it('persists and restores choice branch selections and full history via fastForwardToStep & fastForwardToPc', () => {
    const script = `
[charaSet A 98001000 1 マシュ]
[charaFadein A 0.1 1]
＠A：マシュ
最初のセリフ
[k]
？1,100,saveCollection,trueRoute：選択肢1
＠A：マシュ
分岐1のセリフ
[k]
？2,200,none,badRoute：選択肢2
＠A：マシュ
分岐2のセリフ
[k]
？！
＠A：マシュ
合流後のセリフ
[k]
[end]
`;
    const parsed = parseScript('JP', 'choice_test', script);
    expect(parsed.unparsedCount).toBe(0);

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.choices?.length).toBe(2);
    const choicePc = s2.state.pc;
    const opt2TargetPc = s2.state.choices![1].targetPc;

    const ff = fastForwardToStep(parsed, 3, {}, maleCtx, { [choicePc]: opt2TargetPc });
    expect(dialogueNodesToPlainText(ff.state.dialogue!.nodes, maleCtx)).toBe('分岐2のセリフ');
    expect(ff.history.length).toBe(3);

    const ffPc = fastForwardToPc(parsed, opt2TargetPc, maleCtx);
    expect(dialogueNodesToPlainText(ffPc.state.dialogue!.nodes, maleCtx)).toBe('分岐2のセリフ');
    expect(ffPc.history.length).toBe(3);
  });

  it('records moveFrom before charaMove, separates opacity/move durations, and honors fade/channel/wt waits', () => {
    const script = `
[charaSet U 5009001 1 ニトクリス]
[fadeout black 1.0]
[wait fade]
[charaFadein U 0.4 0,260]
[charaMove U 0,30 3.0]
[wt 3.4]
[charaMove U 120,30 0.8]
[wait charaMove U]
[charaFadeout U 0.7]
[end]
`;
    const parsed = parseScript('JP', 'transition_test', script);

    const t1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(t1.interactiveStop).toBe(false);
    expect(t1.waitMs).toBe(1000);

    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.interactiveStop).toBe(false);
    expect(t2.waitMs).toBe(3400);
    expect(t2.state.characters.U.moveFrom).toEqual({ x: 0, y: 260, nonce: 1 });
    expect(t2.state.characters.U.y).toBe(30);
    expect(t2.state.characters.U.transitionSec).toBe(3.0);
    expect(t2.state.characters.U.opacityTransitionSec).toBe(0.4);

    const t3 = advanceExecution(parsed, t2.state, maleCtx);
    expect(t3.interactiveStop).toBe(false);
    expect(t3.waitMs).toBe(800);
    expect(t3.state.characters.U.x).toBe(120);

    const t4 = advanceExecution(parsed, t3.state, maleCtx);
    expect(t4.state.characters.U.opacityTransitionSec).toBe(0.7);
    expect(t4.state.characters.U.transitionSec).toBe(0.8);
  });

  it('StageTimeline interpolates concurrent alpha/move/camera/subCamera tweens deterministically and snaps cleanly', () => {
    const script = `
[charaSet U 5009001 1 ニトクリス]
[charaFadein U 0.4 0,260]
[charaMoveEase U 0,30 3.0 linear]
[cameraMove 1.0 100,-50 1.5]
[cameraRollMove 1.0 20]
[subCameraOn 1]
[subRenderFadein #A 0.5 0,0]
[subRenderMove #A 200,-100 1.0]
[wt 3.0]
[end]
`;
    const parsed = parseScript('JP', 'timeline_test', script);
    const step = advanceExecution(parsed, createInitialStageState(), maleCtx);

    const timeline = new StageTimeline();
    timeline.syncState(step.state, false);

    // Frame 0: starts at moveFrom (0, 260) with alpha 0
    const f0 = timeline.getFrame();
    expect(f0.slots.U.y).toBe(260);
    expect(f0.slots.U.alpha).toBe(0);
    expect(f0.camera.x).toBe(0);
    expect(f0.subCameras['#A'].alpha).toBe(0);

    // At 200ms: alpha is 0.5 (400ms fade), y moved 200/3000 linearly (~244.67)
    const f200 = timeline.tick(200);
    expect(f200.slots.U.alpha).toBeCloseTo(0.5, 2);
    expect(f200.slots.U.y).toBeCloseTo(260 - 230 * (200 / 3000), 1);
    expect(timeline.getChannelRemainingMs('charaMove', 'U')).toBe(2800);
    expect(timeline.getChannelRemainingMs('charaFade', 'U')).toBe(200);

    // At 1500ms total (+1300ms): fade finished (1.0), move halfway (145), camera finished
    const f1500 = timeline.tick(1300);
    expect(f1500.slots.U.alpha).toBe(1);
    expect(f1500.slots.U.y).toBeCloseTo(145, 1);
    expect(f1500.camera.x).toBe(100);
    expect(f1500.camera.rotation).toBe(20);
    expect(f1500.subCameras['#A'].alpha).toBe(1);
    expect(f1500.subCameras['#A'].x).toBe(200);

    // snapFinite completes remaining move immediately
    const snapped = timeline.snapFinite();
    expect(snapped.slots.U.y).toBe(30);
    expect(timeline.getChannelRemainingMs('charaMove', 'U')).toBe(0);
  });

  it('clears stale talkingCode on fadeout/charaTalk off and matches speaker baseName', () => {
    const script = `
[charaSet A 98001000 1 マシュ]
[charaSet C 2053000 1 ツタンカーメン]
[charaTalk A]
[charaFadein A 0.1 1]
[charaFadeout A 0.1]
[charaTalk off]
[charaFadein C 0.1 1]
[charaTalk on]
＠ツタンカーメン
ほ、マスターどの[line 3]
[k]
[end]
`;
    const parsed = parseScript('JP', 'talk_test', script);
    const res = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(res.state.talkingCode).toBe('C');
    expect(res.state.charaTalkOn).toBe(true);
  });

  it('supports comma-separated multi-slot charaTalk without dimming speakers', () => {
    const script = `
[charaSet A 1098320710 1 カドック]
[charaSet B 1098320710 1 カドック（演出用）]
[charaSet C 98001000 1 マシュ]
[charaTalk B,A]
[charaFadein A 0.1 1]
[charaFadein B 0.1 -20,0]
[charaFadein C 0.1 2]
＠
dual closeup
[k]
[charaFadeout B 0.1]
＠
after fadeout
[k]
[end]
`;
    const parsed = parseScript('JP', 'multitalk_test', script);
    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    const tl = new StageTimeline();
    tl.syncState(s1.state, true);
    const f1 = tl.getFrame();
    expect(f1.slots.A.brightness).toBe(1);
    expect(f1.slots.B.brightness).toBe(1);
    expect(f1.slots.C.brightness).toBeLessThan(1);

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.talkingCode).toBe('A');
    tl.syncState(s2.state, true);
    const f2 = tl.getFrame();
    expect(f2.slots.A.brightness).toBe(1);
    expect(f2.slots.C.brightness).toBeLessThan(1);
  });

  it('keeps fadeOverlay and wipeOverlay independent during fadeout -> wipeout -> fadein -> wipein', () => {
    const script = `
[fadeout black 1.0]
[wait fade]
[wipeout rectangleStripRightToLeft 0.1 1]
[wait wipe]
[scene 51601]
[fadein black 0.1]
[wait fade]
[wipein rectangleStripLeftToRight 0.7 1]
[wait wipe]
＠ゴルドルフ
done
[k]
[end]
`;
    const parsed = parseScript('JP', 'wipe_fade_test', script);
    const tl = new StageTimeline();
    let st = createInitialStageState();

    // Substep 1: fadeout black 1.0 + wait fade
    st = advanceExecution(parsed, st, maleCtx).state;
    tl.syncState(st, false);
    tl.tick(1000);
    expect(tl.getFrame().fadeOverlay.alpha).toBe(1);

    // Substep 2: wipeout 0.1 + wait wipe (fadeOverlay MUST stay 1, wipe closes to progress 1)
    st = advanceExecution(parsed, st, maleCtx).state;
    tl.syncState(st, false);
    tl.tick(100);
    expect(tl.getFrame().fadeOverlay.alpha).toBe(1);
    expect(tl.getFrame().wipeOverlay?.direction).toBe('out');
    expect(tl.getFrame().wipeOverlay?.progress).toBe(1);

    // Substep 3: scene 51601 + fadein black 0.1 + wait fade (wipeout MUST stay closed at progress 1!)
    st = advanceExecution(parsed, st, maleCtx).state;
    tl.syncState(st, false);
    tl.tick(100);
    expect(tl.getFrame().fadeOverlay.alpha).toBe(0);
    expect(tl.getFrame().wipeOverlay?.direction).toBe('out');
    expect(tl.getFrame().wipeOverlay?.progress).toBe(1);

    // Substep 4: wipein 0.7 + wait wipe (wipe opens smoothly 0 -> 1)
    st = advanceExecution(parsed, st, maleCtx).state;
    tl.syncState(st, false);
    expect(tl.getFrame().wipeOverlay?.direction).toBe('in');
    expect(tl.getFrame().wipeOverlay?.progress).toBe(0);
    tl.tick(350);
    expect(tl.getFrame().wipeOverlay?.progress).toBeCloseTo(0.5, 2);
    tl.tick(350);
    expect(tl.getFrame().wipeOverlay).toBeNull();
  });

  it('preserves speaker lineNumber on DIALOGUE when dialogue text starts with a bracket tag', () => {
    const script = `
＠ネモ
[line 3]そうだね。[r]その通りだ。
[k]
＠マシュ
[#先輩:マスター]！
[k]
[end]
`;
    const parsed = parseScript('JP', 'speaker_line_test', script);
    const dialogues = parsed.commands.filter((c) => c.type === 'DIALOGUE');
    expect(dialogues).toHaveLength(2);
    expect(dialogues[0].lineNumber).toBe(2);
    expect(dialogues[0].endLineNumber).toBe(4);
    expect(dialogues[1].lineNumber).toBe(5);
    expect(dialogues[1].endLineNumber).toBe(7);
  });

  it('parses cameraMove, cameraMoveEase, cameraRoll, charaRollMoveEx, and subCamera accurately', () => {
    const script = `
[cameraMove 0.4 150,10 1.25]
[wt 0.4]
[cameraMoveEase -100,-30 1.5 easeOutQuad 1.4]
[cameraRollMove 0.5 15]
[charaSet A 98001000 1 マシュ]
[charaRollMoveEx A 0.4 -40]
[subCameraOn 1]
[subCameraFilter #A maskEdge cut359_mask10 5 255,255,255,255]
[subRenderFadeinFSSideL #A 0.4 -375,-275]
[end]
`;
    const parsed = parseScript('JP', 'cam_test', script);
    const t1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(t1.state.camera).toEqual({
      x: 150,
      y: 10,
      scale: 1.25,
      rotation: 0,
      durationSec: 0.4,
      rollDurationSec: 0,
      easing: undefined,
    });
    expect(t1.waitMs).toBe(400);

    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.state.camera).toEqual({
      x: -100,
      y: -30,
      scale: 1.4,
      rotation: 15,
      durationSec: 1.5,
      rollDurationSec: 0.5,
      easing: 'easeOutQuad',
    });
    expect(t2.state.characters.A.rotation).toBe(-40);
    expect(t2.state.characters.A.rotationTransitionSec).toBe(0.4);
    expect(t2.state.subCameras['#A'].visible).toBe(true);
    expect(t2.state.subCameras['#A'].maskUrl).toContain('cut359_mask10.png');
    expect(t2.state.subCameras['#A'].edgeWidth).toBe(5);
  });

  it('isolates charaLayer sub-camera slots and clears subCameraLayer on normal', () => {
    const script = `
[charaSet A 98001000 1 マシュ]
[charaLayer A sub #A]
[charaFadein A 0 0,300]
＠マシュ
sub camera staged
[k]
[charaLayer A normal]
＠マシュ
back on main camera
[k]
[end]
`;
    const parsed = parseScript('JP', 'sublayer_test', script);
    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(s1.state.characters.A.subCameraLayer).toBe('#A');

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.characters.A.subCameraLayer).toBeUndefined();
  });

  it('re-applies moveFrom cleanly after rollback or slot reuse', () => {
    const script = `
[charaSet D 98001000 1 マシュ]
[charaFadein D 0.1 0,0]
＠マシュ
step 1
[k]
[charaFadeout D 0.1]
[sceneSet D 212400 1]
[charaScale D 1.3]
[wt 0.2]
[charaFadein D 0.7 120,-250]
[charaMove D 150,-250 5.0]
[wt 1.0]
＠
step 2
[k]
[end]
`;
    const parsed = parseScript('JP', 'rollback_movefrom', script);
    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });

    const tl = new StageTimeline();
    // Simulate landing directly on Step 2 (so D has moveFrom nonce=1 recorded)
    tl.syncState(s2.state, true);
    // Roll back to Step 1 (D is back to chara at (0,0) with moveFrom=undefined)
    tl.syncState(s1.state, true);

    // Replay Step 1 -> sceneSet D -> wt 0.2 -> charaFadein+charaMove D
    const w1 = advanceExecution(parsed, s1.state, maleCtx);
    tl.syncState(w1.state, false);
    const w2 = advanceExecution(parsed, w1.state, maleCtx);
    tl.syncState(w2.state, false);

    // Frame 0 of D's move MUST start at (120, -250), NOT slide diagonally from (0, 0)
    const f0 = tl.getFrame();
    expect(f0.slots.D.x).toBeCloseTo(120, 3);
    expect(f0.slots.D.y).toBeCloseTo(-250, 3);

    const fMid = tl.tick(2500);
    expect(fMid.slots.D.x).toBeGreaterThan(120);
    expect(fMid.slots.D.x).toBeLessThan(150);
    expect(fMid.slots.D.y).toBeCloseTo(-250, 3);
  });

  it('annotates unparsed, unimplemented, and degraded commands with gap metadata directly in parser', () => {
    const script = `
[scene 10310]
[skip true]
[bScene 106000:05000000,106000]
[verticalImageSet B img01]
[charaCrossFade A 98001000 1 0.3]
[charaFaceFade A 2 0.2]
[charaFadeTimeLoop A 0.2 0.5]
[charaAttack A easeOut 0,20 0.4]
[cameraRoll 15]
[messageShake 0.3 5]
[jingle BGM_EVENT_1]
[wait effect]
[ifClear 100]
[endIf]
[speed 50]
[input]
[subCameraOn 1]
[fowardEffect bit_talk_41]
[effect bit_sepia01]
[charaEffect A bit_talk_06]
[spriteMaskSet mask01]
[wipeFilter circleIn 0.5 0.5]
[charaMoveReturn A 0,20 0.3]
[charaRelativeLoopMove A 0,10 0.2]
[charaSpecialEffect A erasure 1 1]
[cameraFilter summon]
[unknownBrandNewCmd 1 2]
＠マシュ
テスト[twt 0.5][s 100]です
[k]
[end]
`;
    const parsed = parseScript('JP', 'gap_test', script);
    const gaps = parsed.commands
      .flatMap((c) => [c, ...(c.type === 'DIALOGUE' ? c.inlineCommands : [])])
      .filter((c) => c.gap)
      .map((c) => [c.gap!.level, c.gap!.name]);

    expect(gaps).toEqual([
      ['degraded', 'bScene'],
      ['degraded', 'jingle'],
      ['unimplemented', 'wait:effect'],
      ['degraded', 'ifClear'],
      ['unimplemented', 'input'],
      ['unimplemented', 'fowardEffect'],
      ['unimplemented', 'charaEffect'],
      ['unimplemented', 'spriteMaskSet'],
      ['degraded', 'charaSpecialEffect'],
      ['degraded', 'cameraFilter:summon'],
      ['unparsed', 'unknownBrandNewCmd'],
    ]);
  });

  it('honors RRGGBBAA alpha on flashin, smoothly fades out on flashout, and waits on [wait flash]', () => {
    const script = `
[flashin loop 1.0 1.0 FF000080 00000000]
[wt 1.0]
[flashout 0.7]
[wait flash]
＠玛修
alarm done
[k]
[end]
`;
    const parsed = parseScript('CN', 'flash_test', script);
    const tl = new StageTimeline();

    const w1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(w1.waitMs).toBe(1000);
    expect(w1.state.flash?.alpha).toBeCloseTo(128 / 255, 3);
    tl.syncState(w1.state, false);
    const atPeak = tl.tick(1000);
    expect(atPeak.flash?.color).toBe('#ff0000');
    expect(atPeak.flash?.alpha).toBeCloseTo(128 / 255, 2);

    const w2 = advanceExecution(parsed, w1.state, maleCtx);
    expect(w2.state.flash?.mode).toBe('out');
    expect(w2.waitMs).toBe(700);
    tl.syncState(w2.state, false);
    const midFadeOut = tl.tick(350);
    expect(midFadeOut.flash).not.toBeNull();
    expect(midFadeOut.flash!.alpha).toBeCloseTo((128 / 255) * 0.5, 2);

    const afterFadeOut = tl.tick(400);
    expect(afterFadeOut.flash).toBeNull();
  });

  it('highlights multi-character =spot[I,H] and =spot(A,B) speakers without dimming and emits zero gap', () => {
    const script = `
[charaSet I 98001000 1 河上彦斎]
[charaSet H 98002000 1 沖田総司]
[charaSet G 98003000 1 坂本龍馬]
[charaFadein I 0.1 -256,0]
[charaFadein H 0.1 256,0]
[charaFadein G 0.1 0,0]
＠河上彦斎＆沖田総司=spot[I,H]
斬る！
[k]
＠二人=spot(I,G)
もう一度！
[k]
[end]
`;
    const parsed = parseScript('JP', 'spot_test', script);
    expect(parsed.commands.filter((c) => c.gap)).toHaveLength(0);

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(s1.state.talkingCode).toBe('I,H');
    const tl = new StageTimeline();
    tl.syncState(s1.state, true);
    const f1 = tl.getFrame();
    expect(f1.slots.I.brightness).toBe(1);
    expect(f1.slots.H.brightness).toBe(1);
    expect(f1.slots.G.brightness).toBeLessThan(1);

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.talkingCode).toBe('I,G');
    tl.syncState(s2.state, true);
    const f2 = tl.getFrame();
    expect(f2.slots.I.brightness).toBe(1);
    expect(f2.slots.G.brightness).toBe(1);
    expect(f2.slots.H.brightness).toBeLessThan(1);
  });

  it('supports charaFlip H/V/F/none, subStretch/subStretchout, and backCameraColor', () => {
    const script = `
[backCameraColor white]
[charaSet A 98001000 1 マシュ]
[charaFadein A 0 0,0]
[charaFlip A V]
[subCameraOn 1]
[subStretch #A 0.4 1.5,0.6]
＠マシュ
flipped vertical
[k]
[charaFlip A F]
[subStretchout #A 0.2]
[backCameraColor]
＠マシュ
flipped both and reset
[k]
[end]
`;
    const parsed = parseScript('JP', 'stage_sub_test', script);
    expect(parsed.commands.filter((c) => c.gap)).toHaveLength(0);

    const tl = new StageTimeline();
    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(s1.state.backCameraColor).toBe('#ffffff');
    expect(s1.state.characters.A.flipX).toBe(false);
    expect(s1.state.characters.A.flipY).toBe(true);
    expect(s1.state.subCameras['#A'].stretchX).toBe(1.5);
    expect(s1.state.subCameras['#A'].stretchY).toBe(0.6);

    tl.syncState(s1.state, true);
    const f1 = tl.getFrame();
    expect(f1.backCameraColor).toBe('#ffffff');
    expect(f1.slots.A.flipX).toBe(false);
    expect(f1.slots.A.flipY).toBe(true);
    expect(f1.subCameras['#A'].stretchX).toBe(1.5);
    expect(f1.subCameras['#A'].stretchY).toBe(0.6);

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.backCameraColor).toBe('#000000');
    expect(s2.state.characters.A.flipX).toBe(true);
    expect(s2.state.characters.A.flipY).toBe(true);
    tl.syncState(s2.state, false);
    const fMid = tl.tick(100);
    // Default easing is easeOutQuad: t=0.5 -> 0.75 progress
    expect(fMid.subCameras['#A'].stretchX).toBeCloseTo(1.125, 3);
    expect(fMid.subCameras['#A'].stretchY).toBeCloseTo(0.9, 3);
    const fEnd = tl.tick(150);
    expect(fEnd.subCameras['#A'].stretchX).toBeCloseTo(1, 3);
    expect(fEnd.subCameras['#A'].stretchY).toBeCloseTo(1, 3);
  });

  it('computes accurate typewriter schedules for speed, forcedNormal, and inline twt/wt pauses', () => {
    const script = `
[messageSpeedForcedNormal on]
[speed 20]
＠カドック
これは[twt 2.0]証明[speed 0]だよ[wt 0.5]
[k]
[messageSpeedForcedNormal off]
[speed -]
[end]
`;
    const parsed = parseScript('JP', 'typewriter_test', script);
    expect(parsed.commands.filter((c) => c.gap)).toHaveLength(0);

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(s1.state.dialogue?.textSpeed).toBe(20);
    expect(s1.state.dialogue?.forcedNormal).toBe(true);

    const sched = computeTypewriterSchedule(
      s1.state.dialogue!.nodes,
      maleCtx,
      s1.state.dialogue!.textSpeed
    );
    // "これは" (3 chars at 20 cps = 50ms each -> 0, 50, 100; cursor at 150ms)
    // [twt 2.0] -> cursor at 2150ms
    // "証明" (2 chars at 20 cps -> 2150, 2200; cursor at 2250ms)
    // [speed 0] -> "だよ" instant (2250, 2250)
    // [wt 0.5] -> totalDurationMs = 2750ms
    expect(sched.totalUnits).toBe(7);
    expect(sched.unitRevealAtMs[0]).toBe(0);
    expect(sched.unitRevealAtMs[2]).toBe(100);
    expect(sched.unitRevealAtMs[3]).toBe(2150);
    expect(sched.unitRevealAtMs[5]).toBe(2250);
    expect(sched.unitRevealAtMs[6]).toBe(2250);
    expect(sched.totalDurationMs).toBe(2750);
  });

  it('applies dialogue and choice UI style overrides (messageChange, messageAlign, talkNameBack, selectionCentering, turnPage)', () => {
    const script = `
[messageChange cinema]
[messageAlign bottom]
[turnPageOn f]
[talkNameBack img_talk_namebg02]
[selectionCentering true]
＠女王
舞台の幕が上がる。
[k]
[messageChange]
[messageAlign]
[turnPageOff]
[talkNameBack]
[selectionCentering false]
＠女王
通常に戻る。
[k]
[end]
`;
    const parsed = parseScript('JP', 'ui_style_test', script);
    expect(parsed.commands.filter((c) => c.gap)).toHaveLength(0);

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    expect(s1.state.uiStyle.messageStyle).toBe('cinema');
    expect(s1.state.uiStyle.messageAlign).toBe('bottom');
    expect(s1.state.uiStyle.turnPage).toBe('forced');
    expect(s1.state.uiStyle.selectionCentering).toBe(true);
    expect(s1.state.uiStyle.talkNameBackUrl).toContain('/JP/Marks/img_talk_namebg02.png');

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.uiStyle.messageStyle).toBe('normal');
    expect(s2.state.uiStyle.messageAlign).toBeNull();
    expect(s2.state.uiStyle.turnPage).toBe('off');
    expect(s2.state.uiStyle.selectionCentering).toBe(false);
    expect(s2.state.uiStyle.talkNameBackUrl).toBeNull();
  });

  it('handles voice, se, subCamera, cameraMove, charaScale, and shake wait channels without gaps', () => {
    const script = `
[subCameraOn 1]
[subCameraHome #B 0.3]
[wait subCamera]
[cameraMove 0.5 100,0 1.2]
[wait cameraMove]
[charaSet A 98001000 1 マシュ]
[charaMoveScale A 1.3 0.4]
[wait charaScale A]
[shake 0.05 5 5 0.6]
[wait shake]
[voice 98001000_0_B010]
[wait voice]
[se ad1]
[wait se ad1]
＠マシュ
all waits done
[k]
[end]
`;
    const parsed = parseScript('JP', 'wait_channels_test', script);
    expect(parsed.commands.filter((c) => c.gap)).toHaveLength(0);

    const w1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(w1.waitMs).toBe(300);

    const w2 = advanceExecution(parsed, w1.state, maleCtx);
    expect(w2.waitMs).toBe(500);

    const w3 = advanceExecution(parsed, w2.state, maleCtx);
    expect(w3.waitMs).toBe(400);

    const w4 = advanceExecution(parsed, w3.state, maleCtx);
    expect(w4.waitMs).toBe(600);

    const w5 = advanceExecution(parsed, w4.state, maleCtx);
    expect(w5.waitVoice).toBe(true);
    expect(w5.interactiveStop).toBe(false);

    const w6 = advanceExecution(parsed, w5.state, maleCtx);
    expect(w6.waitSe).toBe('ad1');
    expect(w6.interactiveStop).toBe(false);

    const w7 = advanceExecution(parsed, w6.state, maleCtx);
    expect(w7.interactiveStop).toBe(true);
    expect(w7.state.dialogue?.lineNumber).toBeGreaterThan(0);
  });

  it('keeps charaScale/charaRoll durations independent from charaMove, clears flashin once, and routes overlayFadein & wipeTime', () => {
    const script = `
[sceneSet V 263201 1]
[charaScale V 1.4]
[charaFadein V 0 0,-200]
[charaSet C 1098307100 1 少女]
[charaFadein C 0 0,0]
[imageSet Y black_fade_re 1]
[charaScale Y 2.0]
＠少女
step 1
[k]
[charaScale V 3.0]
[charaFadein V 0.6 800,50]
[charaMove V 820,50 5.0]
[flashin once 0.3 0.3 FFFFFFFF FFFFFF80]
[charaSpecialEffect C wipeTime 0,0 2.0]
[overlayFadein Y 0.1 0,100]
＠
step 2
[k]
[end]
`;
    const parsed = parseScript('JP', 'bugfixes_regression', script);
    const tl = new StageTimeline();

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    tl.syncState(s1.state, true);
    expect(tl.getFrame().slots.V.scale).toBe(1.4);

    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.characters.V.scaleTransitionSec).toBe(0);
    expect(s2.state.characters.V.transitionSec).toBe(5);
    expect(s2.state.characters.C.visible).toBe(false);
    expect(s2.state.characters.Y.visible).toBe(true);
    expect(s2.state.characters.Y.isOverlay).toBe(true);
    expect(s2.state.tintOverlay.alpha).toBe(0);

    // Live sync: V snaps immediately to scale 3.0 while X eases from 800 -> 820 over 5s
    tl.syncState(s2.state, false);
    expect(tl.getFrame().slots.V.scale).toBe(3);
    expect(tl.getFrame().slots.V.x).toBe(800);
    // flashin once clears completely after 0.3s + 0.3s (no permanent white wash)
    const afterFlash = tl.tick(700);
    expect(afterFlash.flash).toBeNull();
    expect(afterFlash.slots.V.x).toBeGreaterThan(800);
    expect(afterFlash.slots.V.x).toBeLessThan(820);

    // Instant seek also clears flashin once
    tl.syncState(s2.state, true);
    expect(tl.getFrame().flash).toBeNull();
  });

  it('keeps fadeOverlay, maskOverlay, and wipeOverlay independent across wipeout -> maskout -> wipeOff -> fadeMove -> wipeFilter -> maskin', () => {
    const script = `
[charaSet B 98106910 1 ？？？]
[charaSet C 4018001 1 ？？？]
[charaFadein B 0 1]
＠B：？？？
step 1
[k]
[messageOff]
[wipeout rightToLeft 0.4 1]
[wait wipe]
[maskout black 0.1]
[wait mask]
[wipeOff]
[charaFadeout B 0.1]
[fadeMove black 0.1 0.7]
[wait fade]
[wipeFilter circleIn 0.7 1.0]
[maskin black 0.4]
[wait mask]
[charaFadein C 0.4 1]
＠C：？？？
step 2
[k]
[maskout black 0.4]
[wait mask]
[wipeOff]
[fadein black 0.1]
[wait fade]
[maskin black 0.1]
[wait mask]
＠B：？？？
step 3
[k]
[end]
`;
    const parsed = parseScript('CN', 'three_curtains_test', script);
    const tl = new StageTimeline();

    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    tl.syncState(s1.state, true);

    // 1. wipeout rightToLeft 0.4
    const w1 = advanceExecution(parsed, s1.state, maleCtx);
    expect(w1.waitMs).toBe(400);
    tl.syncState(w1.state, false);
    tl.tick(400);

    // 2. maskout black 0.1 (independent of wipe)
    const w2 = advanceExecution(parsed, w1.state, maleCtx);
    expect(w2.waitMs).toBe(100);
    tl.syncState(w2.state, false);
    const afterMaskOut = tl.tick(100);
    expect(afterMaskOut.maskOverlay.alpha).toBe(1);

    // 3. wipeOff + fadeMove black 0.1 0.7 -> mask still holds black (no flash!) and wait fade is 100ms
    const w3 = advanceExecution(parsed, w2.state, maleCtx);
    expect(w3.waitMs).toBe(100);
    expect(w3.state.wipeOverlay).toBeNull();
    expect(w3.state.maskOverlay.alpha).toBe(1);
    expect(w3.state.fadeOverlay.alpha).toBeCloseTo(0.7, 3);
    tl.syncState(w3.state, false);
    const duringFadeMove = tl.tick(100);
    expect(duringFadeMove.maskOverlay.alpha).toBe(1);
    expect(duringFadeMove.fadeOverlay.alpha).toBeCloseTo(0.7, 3);

    // 4. wipeFilter circleIn 0.7 1.0 + maskin black 0.4 -> maskin does NOT clobber wipeFilter!
    const w4 = advanceExecution(parsed, w3.state, maleCtx);
    expect(w4.waitMs).toBe(400);
    expect(w4.state.wipeOverlay?.style).toBe('circleIn');
    expect(w4.state.wipeOverlay?.staticProgress).toBeCloseTo(0.7, 3);
    tl.syncState(w4.state, false);
    const afterMaskIn = tl.tick(400);
    expect(afterMaskIn.maskOverlay.alpha).toBe(0);
    expect(afterMaskIn.fadeOverlay.alpha).toBeCloseTo(0.7, 3);
    expect(afterMaskIn.wipeOverlay?.style).toBe('circleIn');
    expect(afterMaskIn.wipeOverlay?.progress).toBeCloseTo(0.7, 3);

    // 5. Advance to step 3 -> fadein black 0.1 clears fadeMove 0.7 back to 0!
    const s2 = advanceExecution(parsed, w4.state, maleCtx, { skipWaits: true });
    const s3 = advanceExecution(parsed, s2.state, maleCtx, { skipWaits: true });
    expect(s3.state.fadeOverlay.alpha).toBe(0);
    expect(s3.state.maskOverlay.alpha).toBe(0);
    expect(s3.state.wipeOverlay).toBeNull();
  });
});
