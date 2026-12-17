import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import * as DialogueBoxModule from '../DialogueBox';
import { DialogueBox } from '../DialogueBox';
import { DebugInspector } from '../DebugInspector';
import * as AppModule from '../../App';
import { advanceExecution, createInitialStageState, type ExecutionContext } from '../../engine/runtime';
import { parseScript } from '../../engine/parser';
import { StageTimeline } from '../../engine/timeline';
import type { ActiveDialogue, HistoryEntry, ParsedScript, StageState } from '../../engine/types';

const defaultCtx: ExecutionContext = {
  masterGender: 'male',
  masterName: 'Gudao',
};

const defaultLabels = {
  tapToContinue: 'Tap to continue',
  scriptEnd: 'End',
  nextScript: 'Next',
  replay: 'Replay',
  voice: 'Voice',
};

describe('UI & component audit fixes', () => {
  it('P2: DialogueBox applies [align] per line instead of globally across the entire body', () => {
    const dialogue: ActiveDialogue = {
      lineNumber: 10,
      nodes: [
        { type: 'text', text: 'Centered first line', align: 'center' },
        { type: 'newline' },
        { type: 'text', text: 'Right second line', align: 'right' },
        { type: 'newline' },
        { type: 'text', text: 'Default third line' },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(DialogueBox, {
        dialogue,
        choices: null,
        ended: false,
        waitingTouch: false,
        messageVisible: true,
        stepIndex: 1,
        instantReveal: true,
        ctx: defaultCtx,
        onAdvance: () => {},
        onSelectChoice: () => {},
        onReplayVoice: () => {},
        onReplayScript: () => {},
        labels: defaultLabels,
      })
    );

    // Line 1 centered, line 2 right-aligned, line 3 left-aligned (not inheriting center!)
    expect(html).toContain('text-align:center');
    expect(html).toContain('text-align:right');
    expect(html).toContain('text-align:left');
    // Each aligned line should wrap its own text
    expect(html).toMatch(/text-align:center[^>]*>.*?Centered first line/s);
    expect(html).toMatch(/text-align:right[^>]*>.*?Right second line/s);
    expect(html).toMatch(/text-align:left[^>]*>.*?Default third line/s);
  });

  it('P2: DialogueBox reconciles revealed units when masterName/masterGender changes schedule length', () => {
    const reconcileRevealUnits = (DialogueBoxModule as unknown as {
      reconcileRevealUnits?: (args: {
        prevUnits: number;
        prevTotalUnits: number;
        nextTotalUnits: number;
        isTyping: boolean;
        instantReveal: boolean;
      }) => number;
    }).reconcileRevealUnits;

    expect(typeof reconcileRevealUnits).toBe('function');

    // Line finished typing with short masterName (total=10), then masterName lengthens (total=24):
    // must reveal all 24 units instead of truncating tail at 10!
    expect(
      reconcileRevealUnits!({
        prevUnits: 10,
        prevTotalUnits: 10,
        nextTotalUnits: 24,
        isTyping: false,
        instantReveal: false,
      })
    ).toBe(24);

    // Line finished typing with long masterName (total=24), then masterName shortens (total=8):
    expect(
      reconcileRevealUnits!({
        prevUnits: 24,
        prevTotalUnits: 24,
        nextTotalUnits: 8,
        isTyping: false,
        instantReveal: false,
      })
    ).toBe(8);

    // Mid-typing when masterName shortens below prevUnits: clamp cleanly
    expect(
      reconcileRevealUnits!({
        prevUnits: 12,
        prevTotalUnits: 24,
        nextTotalUnits: 8,
        isTyping: true,
        instantReveal: false,
      })
    ).toBe(8);
  });

  it('P1 #24: DialogueBox unmount cleanup resets typing state via onTypingChange(false)', () => {
    const resetTypingOnUnmount = (DialogueBoxModule as unknown as {
      resetTypingOnUnmount?: (
        typingRef: { current: boolean },
        onTypingChange?: (typing: boolean) => void
      ) => void;
    }).resetTypingOnUnmount;

    expect(typeof resetTypingOnUnmount).toBe('function');

    const typingRef = { current: true };
    const onTypingChange = vi.fn();
    resetTypingOnUnmount!(typingRef, onTypingChange);
    expect(typingRef.current).toBe(false);
    expect(onTypingChange).toHaveBeenCalledWith(false);
  });

  it('P2: Choice rollback slices history to exclude the rolled-back choice entry itself', () => {
    const sliceHistoryForRollback = (AppModule as unknown as {
      sliceHistoryForRollback?: (history: HistoryEntry[], entry: HistoryEntry) => HistoryEntry[];
    }).sliceHistoryForRollback;

    expect(typeof sliceHistoryForRollback).toBe('function');

    const snap = createInitialStageState();
    const d1: HistoryEntry = { id: 1, stepIndex: 1, pc: 2, kind: 'dialogue', snapshot: snap };
    const c1: HistoryEntry = {
      id: 2,
      stepIndex: 1,
      pc: 3,
      kind: 'choice',
      chosenText: 'Option A',
      snapshot: snap,
    };
    const d2: HistoryEntry = { id: 3, stepIndex: 2, pc: 5, kind: 'dialogue', snapshot: snap };
    const list = [d1, c1, d2];

    // Rolling back to a choice entry removes the choice entry so re-picking doesn't accumulate ghost choices
    expect(sliceHistoryForRollback!(list, c1).map((h) => h.id)).toEqual([1]);
    // Rolling back to a dialogue entry keeps that dialogue entry
    expect(sliceHistoryForRollback!(list, d1).map((h) => h.id)).toEqual([1]);
  });

  it('P2: autoPlay guard blocks advancement when settings modal is open or UI is hidden', () => {
    const canAutoPlayAdvance = (AppModule as unknown as {
      canAutoPlayAdvance?: (flags: {
        autoPlay: boolean;
        hasScript: boolean;
        hasSelection: boolean;
        loadingScript: boolean;
        bufferingStep: boolean;
        showSelector: boolean;
        showHistory: boolean;
        showSettings: boolean;
        uiHidden: boolean;
        ended: boolean;
        hasChoices: boolean;
        hasMovie: boolean;
        isDialogueTyping: boolean;
        waitingTimer: boolean;
        waitingAudio: boolean;
      }) => boolean;
    }).canAutoPlayAdvance;

    expect(typeof canAutoPlayAdvance).toBe('function');

    const base = {
      autoPlay: true,
      hasScript: true,
      hasSelection: true,
      loadingScript: false,
      bufferingStep: false,
      showSelector: false,
      showHistory: false,
      showSettings: false,
      uiHidden: false,
      ended: false,
      hasChoices: false,
      hasMovie: false,
      isDialogueTyping: false,
      waitingTimer: false,
      waitingAudio: false,
    };

    expect(canAutoPlayAdvance!(base)).toBe(true);
    expect(canAutoPlayAdvance!({ ...base, showSettings: true })).toBe(false);
    expect(canAutoPlayAdvance!({ ...base, uiHidden: true })).toBe(false);
  });

  it('P2: DebugInspector highlights only executedPcs (skips untaken branches and supports backward jumps)', () => {
    const script: ParsedScript = {
      region: 'JP',
      scriptId: 'debug_branch_test',
      rawLines: [
        '[branch lbl_end]',       // L1, pc 0
        '[fadeout black 0.5]',    // L2, pc 1 (skipped!)
        '[fadein black 0.5]',     // L3, pc 2 (skipped!)
        '[label lbl_end]',        // L4, pc 3
        'Line after jump',        // L5, pc 4
        '[branch lbl_back]',      // L6, pc 5
      ],
      commands: [
        { type: 'BRANCH', lineNumber: 1, labelName: 'lbl_end' },
        { type: 'FADE', lineNumber: 2, direction: 'out', color: 'black', durationSec: 0.5 },
        { type: 'FADE', lineNumber: 3, direction: 'in', color: 'black', durationSec: 0.5 },
        { type: 'LABEL', lineNumber: 4, name: 'lbl_end' },
        {
          type: 'DIALOGUE',
          lineNumber: 5,
          nodes: [{ type: 'text', text: 'Line after jump' }],
          inlineCommands: [],
        },
        { type: 'BRANCH', lineNumber: 6, labelName: 'lbl_back' },
      ],
      labels: { lbl_end: 3 },
      charaGraphIds: [],
      unparsedCount: 0,
    };

    // 1. Forward jump: pc 0 -> 3 -> 4 (skipping pc 1 & 2)
    const forwardState: StageState & { executedPcs?: number[] } = {
      ...createInitialStageState(),
      lastStepStartPc: 0,
      pc: 5,
      executedPcs: [0, 3, 4],
    };

    const forwardHtml = renderToStaticMarkup(
      createElement(DebugInspector, {
        script,
        state: forwardState,
        onSeekToPc: () => {},
        onClose: () => {},
      })
    );

    const activeForwardLines = Array.from(
      forwardHtml.matchAll(/class="inspector-line is-active[^"]*"[^>]*><span class="inspector-ln">(\d+)<\/span>/g)
    ).map((m) => Number(m[1]));

    expect(activeForwardLines).toEqual([1, 4, 5]);

    // 2. Backward jump: pc 5 -> 0 (lastStepStartPc > pc)
    const backwardState: StageState & { executedPcs?: number[] } = {
      ...createInitialStageState(),
      lastStepStartPc: 5,
      pc: 1,
      executedPcs: [5, 0],
    };

    const backwardHtml = renderToStaticMarkup(
      createElement(DebugInspector, {
        script,
        state: backwardState,
        onSeekToPc: () => {},
        onClose: () => {},
      })
    );

    const activeBackwardLines = Array.from(
      backwardHtml.matchAll(/class="inspector-line is-active[^"]*"[^>]*><span class="inspector-ln">(\d+)<\/span>/g)
    ).map((m) => Number(m[1]));

    expect(activeBackwardLines).toEqual([1, 6]);
  });

  it('P1 #12 glue: resolveStepWaitDelayMs queries live StageTimeline remaining time and falls back to waitMs when unmounted', () => {
    const resolveStepWaitDelayMs = AppModule.resolveStepWaitDelayMs;
    const script = parseScript(
      'JP',
      'live_wait_test',
      `
[fadeout black 2.0]
[wt 1.0]
[wait fade]
[end]
`
    );

    const tl = new StageTimeline();
    const s1 = advanceExecution(script, createInitialStageState(), defaultCtx);
    expect(s1.waitMs).toBe(1000);
    tl.syncState(s1.state, false);
    tl.tick(1000);

    // [wait fade] static waitMs is 2000, but live timeline remaining time is 1000ms
    const s2 = advanceExecution(script, s1.state, defaultCtx);
    expect(s2.waitChannel).toEqual({ channel: 'fade', targetCode: undefined });
    expect(s2.waitMs).toBe(2000);

    const liveDelay = resolveStepWaitDelayMs(s2.waitMs, s2.waitChannel, (ch, target) => {
      tl.syncState(s2.state, false);
      return tl.getChannelRemainingMs(ch, target);
    });
    expect(liveDelay).toBe(1000);

    // Falls back to static res.waitMs when stageRef is unmounted
    expect(resolveStepWaitDelayMs(s2.waitMs, s2.waitChannel, undefined)).toBe(2000);
  });
});
