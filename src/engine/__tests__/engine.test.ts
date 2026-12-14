import { describe, expect, it } from 'vitest';
import { parseScript } from '../parser';
import {
  advanceExecution,
  collectActiveStateAssets,
  collectLookaheadAssets,
  createInitialStageState,
  dialogueNodesToPlainText,
  fastForwardToPc,
  fastForwardToStep,
  type ExecutionContext,
} from '../runtime';

const maleCtx: ExecutionContext = { masterGender: 'male', masterName: 'Ritsuka' };
const femaleCtx: ExecutionContext = { masterGender: 'female', masterName: 'Gudako' };

function runAll(raw: string, region: 'JP' | 'CN' | 'NA' | 'KR' = 'JP', ctx = maleCtx) {
  const parsed = parseScript(region, 'test', raw);
  let state = createInitialStageState();
  const audio: Array<{ type: string; fileName?: string; volume?: number; loop?: boolean }> = [];
  let guard = 0;
  while (!state.ended && guard < 200) {
    guard++;
    if (state.choices && state.choices.length > 0) {
      state.pc = state.choices[0].targetPc;
      state.choices = null;
    }
    const res = advanceExecution(parsed, state, ctx, { skipWaits: true });
    state = res.state;
    audio.push(...res.audioEffects);
  }
  return { parsed, state, audio };
}

describe('FGO Script Parser & Runtime Engine', () => {
  it('covers audio commands (bgm, jingle, se, cueSe, seVolume, voiceStop, soundStopAll variants)', () => {
    const script = `
＄01-00-00-00-1-0
[bgm BGM_EVENT_2 0.5 0.8]
[bgmVolume BGM_EVENT_2 0.4 0.3]
[se ad775]
[seVolume ad775 0 0.2]
[seLoop ad10]
[seContinue adm21 3]
[cueSe SE_21 21_ad1140]
[cueSeContinue SE_21 21_ad1141]
[cueSeVolume 21_ad1140 0 0.5]
[cueSeContinueVolume 21_ad1141 0.5 0.7]
[seContinueVolume adm21 0.2 0.6]
[seStop ad10 0.2]
[cueSeStop 21_ad1140 0.2]
[seContinueStop adm21 0.2]
[cueSeContinueStop 21_ad1141 0.2]
[voice 800100_0_B010]
[voiceStop 800100_0_B010]
[jingle BGM_ENDING_1]
[bgmStopEnd BGM_ENDING_1 0.4]
[soundStopAllFade 0.4]
[soundStopAllEnd]
[end]
`;
    const { parsed, state, audio } = runAll(script);
    expect(parsed.unparsedCount).toBe(0);
    expect(state.ended).toBe(true);
    expect(state.bgm).toBeNull();
    expect(audio.some((a) => a.type === 'bgm' && a.fileName === 'BGM_EVENT_2')).toBe(true);
    expect(audio.some((a) => a.type === 'seVolume' && a.fileName === 'ad775' && a.volume === 0.2)).toBe(true);
    expect(audio.some((a) => a.type === 'se' && a.fileName === 'adm21' && a.loop === true)).toBe(true);
    expect(audio.some((a) => a.type === 'voiceStop')).toBe(true);
    expect(audio.filter((a) => a.type === 'soundStopAll').length).toBe(2);
  });

  it('covers character commands, masterSet gender, charaRollAxis flip, imageChange, shadow, communicationChara', () => {
    const script = `
[charaSet A 98001000 1 マシュ]
[masterSet M 1098128700 1098128710 0 マスター]
[masterImageSet J cut396_costume_m cut396_costume_w 1]
[imageSet I cut001]
[verticalImageSet V cut002]
[horizontalImageSet H cut003]
[equipSet E 9800010 0 礼装]
[sceneSet S 132900 1]
[charaTalk on]
[charaTalk depthOn]
[charaTalk A]
[charaFace A 12]
[charaFaceFade A 5 0.2]
[charaFadein A 0.2 1]
[charaFadeinFSSideL M 0.2 -300,0]
[charaFadeinFSSideR I 0.2 300,0]
[charaFadeinFSLNotNotch V 0.1 -200,0]
[charaFadeinFSRNotNotch H 0.1 200,0]
[charaMoveEase A 100,20 0.5 easeOutQuad]
[charaMoveScale A 1.25 0.3]
[charaMoveScaleEase A 1.4 0.3 easeOutQuint]
[charaRollAxis A y 180 0.1]
[charaDepth A 5]
[charaShadow M true]
[imageChange I cut543_ntco02 normal 0.1]
[charaPutFSSideR E 120,0]
[charaLayer E A]
[charaShake A 5 5 5 0.3]
[charaShakeStop A]
[charaAttack A normal -250,0 0.4]
[charaEffect A bit_talk_10]
[charaEffectEdgeBlur A FFFFFF FFFFFF 3 3]
[charaEffectEdgeBlurStop A]
[charaSpecialEffect A appearance 1 0.5]
[charaSpecialEffectStop A]
[charaCutin A leftToRight 0.3]
[charaCutout V 0.2]
[charaClear H]
[charaCrossFade A 8001000 2 0.3]
[charaChange A 8001000 3 fade 0.3]
[charaFadeTime A 0.2 0.8]
[communicationChara 98003003 1 5 0 5]
[communicationCharaFace 4]
＠ロマン
通信テスト
[k]
[communicationCharaClear]
[end]
`;
    const parsed = parseScript('JP', 'chara_test', script);
    expect(parsed.unparsedCount).toBe(0);

    // Run as female master and stop at the dialogue (before communicationCharaClear)
    const step1 = advanceExecution(parsed, createInitialStageState(), femaleCtx, { skipWaits: true });
    const st = step1.state;
    expect(st.characters.A.charaGraphId).toBe(8001000);
    expect(st.characters.A.face).toBe(3);
    expect(st.characters.A.flipX).toBe(true);
    expect(st.characters.A.scale).toBe(1.4);
    expect(st.characters.A.alpha).toBe(0.8);
    expect(st.characters.M.charaGraphId).toBe(1098128710); // female masterSet
    expect(st.characters.M.filter).toBe('silhouette'); // charaShadow true
    expect(st.characters.J.assetUrl).toContain('cut396_costume_w.png'); // female masterImageSet
    expect(st.characters.I.assetUrl).toContain('cut543_ntco02.png'); // imageChange
    expect(st.characters.H.visible).toBe(false); // charaClear
    expect(st.characters.V.visible).toBe(false); // charaCutout
    expect(st.characters._COMM.visible).toBe(true);
    expect(st.characters._COMM.charaGraphId).toBe(98003003);
    expect(st.characters._COMM.x).toBe(0); // position index 1 = center
    expect(st.characters._COMM.face).toBe(4);

    // Advance past communicationCharaClear
    const step2 = advanceExecution(parsed, st, femaleCtx, { skipWaits: true });
    expect(step2.state.characters._COMM.visible).toBe(false);
    expect(step2.state.ended).toBe(true);
  });

  it('covers stage, camera, masterScene, bScene, masks, wipes, blurOff, pictureFrameTop, fowardEffect, subCamera, movie', () => {
    const script = `
[enableFullScreen]
[masterScene 37103 37113 1.0]
[pictureFrameTop cut063_cinema]
[cameraMoveEase 50,-20 0.5 easeOutSine 1.2]
[cameraFilter gray]
[blur lens 0.3 4]
[blurOff lens 0.1]
[maskout black 0.5]
[maskin black 0.5]
[fadeMove white 0.5 0.4]
[wipeFilter circleIn 0.5 1]
[wipeOff]
[flashin once 0.2 0.2 white]
[flashout 0.2]
[overlayFadein 0.2 0.3 black]
[overlayFadeout 0.2]
[shake 0.3 5 5 5]
[shakeStop]
[messageShake 0.05 4 4 0.5]
[messageShakeStop]
[fowardEffect bit_chapterstart00]
[fowardEffectStop bit_chapterstart00]
[fowardEffectDestroy bit_chapterstart00]
[subCameraOn 2]
[subCameraFilter #A maskEdge cut359_mask07 3 0,0,0,0]
[subRenderFadein #A 0.4 0,0]
[subRenderMoveEase #A 10,20 0.3 easeOutQuint]
[subRenderScale #A 0.9]
[subRenderDepth #A 1]
[subBlur #A lens 1 2 10 1 subBlur]
[subBlurOff #A lens 0.2 normal]
[subRenderFadeout #A 0.4]
[subCameraOff]
[bScene 106000：05000000,157900]
[messageOff]
[messageOn]
[wait touch]
[movie talk_mov010]
[end]
`;
    const parsed = parseScript('JP', 'stage_test', script);
    expect(parsed.unparsedCount).toBe(0);

    // Stop 1: wait touch
    const s1 = advanceExecution(parsed, createInitialStageState(), femaleCtx, { skipWaits: true });
    expect(s1.state.fullScreen).toBe(true);
    expect(s1.state.waitingTouch).toBe(true);
    expect(s1.state.backgroundUrl).toContain('back157900_1344_626.png');
    expect(s1.state.pictureFrameUrl).toContain('cut063_cinema_fs.png');
    expect(s1.state.blurAmount).toBe(0);
    expect(s1.state.camera.x).toBe(50);
    expect(s1.state.camera.scale).toBe(1.2);

    // Stop 2: movie
    const s2 = advanceExecution(parsed, s1.state, femaleCtx, { skipWaits: true });
    expect(s2.state.movie?.movieName).toBe('talk_mov010');

    // Stop 3: end
    const s3 = advanceExecution(parsed, s2.state, femaleCtx, { skipWaits: true });
    expect(s3.state.ended).toBe(true);
  });

  it('covers conditional control flow: ifClear/else/endIf, masterBranch, revivalBranch, flags', () => {
    const script = `
[ifClear 60152100]
＠マシュ
クリア済みルート
[k]
[else]
＠マシュ
未クリア分岐（スキップされるべき）
[k]
[endIf]
[masterBranch _M _F]
[label _M]
[flag picked male]
[branch _after]
[label _F]
[flag picked female]
[label _after]
[branch _maleHit picked male]
＠マシュ
女性ルート
[k]
[branch _done]
[label _maleHit]
＠マシュ
男性ルート
[k]
[label _done]
[revivalBranch _revNormal _revAlt]
[label _revAlt]
＠マシュ
復刻ルート
[k]
[label _revNormal]
＠マシュ
通常ルート
[k]
[end]
`;
    const parsed = parseScript('JP', 'ctrl_test', script);
    expect(parsed.unparsedCount).toBe(0);

    const texts: string[] = [];
    let st = createInitialStageState();
    while (!st.ended) {
      const r = advanceExecution(parsed, st, maleCtx, { skipWaits: true });
      st = r.state;
      if (st.dialogue) {
        texts.push(dialogueNodesToPlainText(st.dialogue.nodes, maleCtx));
      }
    }
    expect(texts).toEqual(['クリア済みルート', '男性ルート', '通常ルート']);
  });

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

    // Reach choice step
    const s1 = advanceExecution(parsed, createInitialStageState(), maleCtx, { skipWaits: true });
    const s2 = advanceExecution(parsed, s1.state, maleCtx, { skipWaits: true });
    expect(s2.state.choices?.length).toBe(2);
    const choicePc = s2.state.pc;
    const opt2TargetPc = s2.state.choices![1].targetPc;

    // Fast-forward with saved choice pointing to Option 2
    const ff = fastForwardToStep(parsed, 3, {}, maleCtx, { [choicePc]: opt2TargetPc });
    expect(dialogueNodesToPlainText(ff.state.dialogue!.nodes, maleCtx)).toBe('分岐2のセリフ');
    expect(ff.history.length).toBe(3);
    expect(ff.history[1].kind).toBe('choice');
    expect(ff.history[1].chosenText).toBe('選択肢2');

    // Fast-forward by PC directly into Option 2 branch
    const ffPc = fastForwardToPc(parsed, opt2TargetPc, maleCtx);
    expect(dialogueNodesToPlainText(ffPc.state.dialogue!.nodes, maleCtx)).toBe('分岐2のセリフ');

    // Asset collectors
    const activeAssets = collectActiveStateAssets(parsed, ff.state);
    expect(activeAssets.some((a) => a.url.includes('98001000_merged.png'))).toBe(true);
    const lookahead = collectLookaheadAssets(parsed, 0, 20);
    expect(lookahead.length).toBeGreaterThan(0);
  });

  it('covers inline dialogue formatting, ruby, nested gender, KR punctuation, twt, and NOOPs', () => {
    const krScript = `
[skip false]
[clear]
[input name]
＠A:마슈=spot(A,B)
[51d4ff][f large][align center][#특이점:기점] [&그:그녀] [%1] [line 3] [servantName 602900:파라이소:치요메] [image mark01:주석][twt 0.5][s 100][se ad1][-][r]둘째 줄
[k]
?1:선택 1
?2:선택 2
?!
[end]
`;
    const parsed = parseScript('KR', 'kr_test', krScript);
    expect(parsed.unparsedCount).toBe(0);

    const s1 = advanceExecution(parsed, createInitialStageState(), femaleCtx, { skipWaits: true });
    expect(s1.state.dialogue?.speaker?.speakerCode).toBe('A');
    expect(s1.state.dialogue?.speaker?.spot).toEqual(['A', 'B']);
    const text = dialogueNodesToPlainText(s1.state.dialogue!.nodes, femaleCtx);
    expect(text).toContain('특이점');
    expect(text).toContain('그녀'); // female gender branch
    expect(text).toContain('Gudako'); // %1
    expect(text).toContain('———'); // line 3
    expect(text).toContain('치요메'); // servantName
    expect(text).toContain('\n둘째 줄');
    expect(s1.audioEffects.some((a) => a.type === 'se' && a.fileName === 'ad1')).toBe(true);

    const s2 = advanceExecution(parsed, s1.state, femaleCtx, { skipWaits: true });
    expect(s2.state.choices?.length).toBe(2);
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
[end]
`;
    const parsed = parseScript('JP', 'gap_test', script);
    const gaps = parsed.commands.filter((c) => c.gap).map((c) => [c.gap!.level, c.gap!.name]);

    expect(gaps).toEqual([
      ['degraded', 'bScene'],
      ['degraded', 'verticalImageSet'],
      ['degraded', 'charaCrossFade'],
      ['degraded', 'charaFaceFade'],
      ['degraded', 'charaFadeTimeLoop'],
      ['degraded', 'charaAttack'],
      ['unimplemented', 'cameraRoll'],
      ['degraded', 'messageShake'],
      ['degraded', 'jingle'],
      ['unimplemented', 'wait:charaMove'],
      ['degraded', 'ifClear'],
      ['unimplemented', 'speed'],
      ['unimplemented', 'input'],
      ['unimplemented', 'subCameraOn'],
      ['unimplemented', 'fowardEffect'],
      ['unimplemented', 'charaEffect'],
      ['unimplemented', 'spriteMaskSet'],
      ['degraded', 'wipeFilter'],
      ['degraded', 'charaMoveReturn'],
      ['degraded', 'charaRelativeLoopMove'],
      ['degraded', 'charaSpecialEffect'],
      ['degraded', 'cameraFilter:summon'],
      ['unparsed', 'unknownBrandNewCmd'],
    ]);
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

    // Tick 1: [fadeout black 1.0] + [wait fade] -> waits full 1000ms
    const t1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(t1.interactiveStop).toBe(false);
    expect(t1.waitMs).toBe(1000);

    // Tick 2: [charaFadein U 0.4 0,260] -> pauses 32ms before [charaMove U 0,30 3.0]
    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.interactiveStop).toBe(false);
    expect(t2.waitMs).toBe(32);
    expect(t2.state.characters.U.y).toBe(260);
    expect(t2.state.characters.U.opacityTransitionSec).toBe(0.4);
    expect(t2.state.characters.U.transitionSec).toBe(0);

    // Tick 3: [charaMove U 0,30 3.0] + [wt 3.4] -> moves to y=30 over 3.0s, keeps opacity 0.4s, waits 3400ms
    const t3 = advanceExecution(parsed, t2.state, maleCtx);
    expect(t3.interactiveStop).toBe(false);
    expect(t3.waitMs).toBe(3400);
    expect(t3.state.characters.U.y).toBe(30);
    expect(t3.state.characters.U.transitionSec).toBe(3.0);
    expect(t3.state.characters.U.opacityTransitionSec).toBe(0.4);

    // Tick 4: [charaFadeout U 0.7] -> updates opacity duration without clobbering move duration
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

  it('parses cameraMove (<dur> <x,y> <scale>) and cameraMoveEase (<x,y> <dur> <easing> <scale>) accurately', () => {
    const script = `
[cameraMove 0.4 150,10 1.25]
[wt 0.4]
[cameraMoveEase -100,-30 1.5 easeOutQuad 1.4]
[end]
`;
    const parsed = parseScript('JP', 'cam_test', script);
    const t1 = advanceExecution(parsed, createInitialStageState(), maleCtx);
    expect(t1.state.camera).toEqual({ x: 150, y: 10, scale: 1.25, durationSec: 0.4 });
    expect(t1.waitMs).toBe(400);

    const t2 = advanceExecution(parsed, t1.state, maleCtx);
    expect(t2.state.camera).toEqual({ x: -100, y: -30, scale: 1.4, durationSec: 1.5 });
  });
});
