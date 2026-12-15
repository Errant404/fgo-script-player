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

  it('commits starting position before charaMove, separates opacity/move durations, and honors fade/wt waits', () => {
    const script = `
[charaSet U 5009001 1 ニトクリス]
[fadeout black 1.0]
[wait fade]
[charaFadein U 0.4 0,260]
[charaMove U 0,30 3.0]
[wt 3.4]
[charaFadeout U 0.7]
[end]
`;
    const parsed = parseScript('JP', 'transition_test', script);

    const t1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(t1.interactiveStop).toBe(false);
    expect(t1.waitMs).toBe(1000);

    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.interactiveStop).toBe(false);
    expect(t2.waitMs).toBe(32);
    expect(t2.state.characters.U.y).toBe(260);
    expect(t2.state.characters.U.opacityTransitionSec).toBe(0.4);
    expect(t2.state.characters.U.transitionSec).toBe(0);

    const t3 = advanceExecution(parsed, t2.state, maleCtx);
    expect(t3.interactiveStop).toBe(false);
    expect(t3.waitMs).toBe(3400);
    expect(t3.state.characters.U.y).toBe(30);
    expect(t3.state.characters.U.transitionSec).toBe(3.0);
    expect(t3.state.characters.U.opacityTransitionSec).toBe(0.4);

    const t4 = advanceExecution(parsed, t3.state, maleCtx);
    expect(t4.state.characters.U.opacityTransitionSec).toBe(0.7);
    expect(t4.state.characters.U.transitionSec).toBe(3.0);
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
      easing: undefined,
    });
    expect(t1.waitMs).toBe(400);

    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.state.camera).toEqual({
      x: -100,
      y: -30,
      scale: 1.4,
      rotation: 15,
      durationSec: 0.5,
      easing: 'easeOutQuad',
    });
    expect(t2.state.characters.A.rotation).toBe(-40);
    expect(t2.state.characters.A.transitionSec).toBe(0.4);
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
[wait charaMove]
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
      ['unimplemented', 'wait:charaMove'],
      ['degraded', 'ifClear'],
      ['unimplemented', 'speed'],
      ['unimplemented', 'input'],
      ['unimplemented', 'fowardEffect'],
      ['unimplemented', 'charaEffect'],
      ['unimplemented', 'spriteMaskSet'],
      ['degraded', 'charaSpecialEffect'],
      ['degraded', 'cameraFilter:summon'],
      ['unparsed', 'unknownBrandNewCmd'],
      ['unimplemented', 'inline:twt'],
      ['unimplemented', 'inline:s'],
    ]);
  });
});
