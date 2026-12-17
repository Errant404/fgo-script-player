import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { REGIONS, type Region } from './types/atlas';
import { getMessages, REGION_LABELS } from './i18n';
import {
  buildWarPlaylist,
  fetchScriptMeta,
  fetchScriptText,
  fetchSvtScripts,
  fetchWarDetail,
} from './services/atlasApi';
import { resourceCache, type BufferStats } from './services/cache';
import { audioManager } from './services/audio';
import {
  loadLastProgress,
  loadSettings,
  saveLastProgress,
  saveSettings,
  type PlayerSettings,
  type SavedProgress,
} from './services/storage';
import { parseScript } from './engine/parser';
import {
  advanceExecution,
  cloneStageState,
  collectActiveStateAssets,
  collectLookaheadAssets,
  createInitialStageState,
  dialogueNodesToPlainText,
  fastForwardToPc,
  fastForwardToStep,
  findLookaheadBgmUrl,
  type ExecutionContext,
} from './engine/runtime';
import type {
  HistoryEntry,
  ParsedChoiceOption,
  ParsedScript,
  StageState,
} from './engine/types';
import { Stage, type StageHandle } from './components/Stage';
import { DialogueBox, type DialogueBoxHandle } from './components/DialogueBox';
import {
  ChapterSelector,
  type ScriptSelection,
} from './components/ChapterSelector';
import { HistoryDrawer } from './components/HistoryDrawer';
import { DebugInspector } from './components/DebugInspector';
import './App.css';

export function sliceHistoryForRollback(
  history: HistoryEntry[],
  entry: HistoryEntry
): HistoryEntry[] {
  const idx = history.findIndex((h) => h.id === entry.id);
  if (idx === -1) return history;
  return history.slice(0, entry.kind === 'choice' ? idx : idx + 1);
}

export function canAutoPlayAdvance(flags: {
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
}): boolean {
  return (
    flags.autoPlay &&
    flags.hasScript &&
    flags.hasSelection &&
    !flags.loadingScript &&
    !flags.bufferingStep &&
    !flags.showSelector &&
    !flags.showHistory &&
    !flags.showSettings &&
    !flags.uiHidden &&
    !flags.ended &&
    !flags.hasChoices &&
    !flags.hasMovie &&
    !flags.isDialogueTyping &&
    !flags.waitingTimer &&
    !flags.waitingAudio
  );
}

export function resolveStepWaitDelayMs(
  waitMs: number,
  waitChannel: { channel: string; targetCode?: string } | undefined,
  getLiveRemainingMs?: (channel: string, targetCode?: string) => number
): number {
  if (waitChannel && getLiveRemainingMs) {
    return Math.max(0, Math.ceil(getLiveRemainingMs(waitChannel.channel, waitChannel.targetCode)));
  }
  return Math.max(0, waitMs);
}

export function App() {
  const [settings, setSettings] = useState<PlayerSettings>(() => loadSettings());
  const [lastProgress, setLastProgress] = useState<SavedProgress | null>(() =>
    loadLastProgress()
  );
  const [bufferStats, setBufferStats] = useState<BufferStats>({
    queued: 0,
    loaded: 0,
    failed: 0,
  });

  const [selection, setSelection] = useState<ScriptSelection | null>(null);
  const [parsedScript, setParsedScript] = useState<ParsedScript | null>(null);
  const [stageState, setStageState] = useState<StageState>(() =>
    createInitialStageState()
  );
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const [loadingScript, setLoadingScript] = useState(false);
  const [bufferingStep, setBufferingStep] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);

  const [showSelector, setShowSelector] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showDebug, setShowDebug] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('debug') === '1';
  });
  const initialUrlLoadedRef = useRef(false);
  const [uiHidden, setUiHidden] = useState(false);
  const [stageScale, setStageScale] = useState(1);
  const [barScale, setBarScale] = useState(1);
  const [forceLandscape, setForceLandscape] = useState(false);
  const [snapNonce, setSnapNonce] = useState(0);
  const [dialogueSnapKey, setDialogueSnapKey] = useState('');
  const [scriptSessionNonce, setScriptSessionNonce] = useState(0);
  const scriptSessionNonceRef = useRef(0);
  const [isDialogueTyping, setIsDialogueTyping] = useState(false);
  const stageRef = useRef<StageHandle | null>(null);
  const dialogueBoxRef = useRef<DialogueBoxHandle | null>(null);

  // Detect phone/mobile portrait and force landscape rotation
  useEffect(() => {
    const checkOrientation = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      const isSmallPortrait = h > w && (Math.min(w, h) <= 640 || (isCoarse && w <= 900));
      setForceLandscape(isSmallPortrait);
      const effW = isSmallPortrait ? h : w;
      const effH = isSmallPortrait ? w : h;
      const viewportScale = Math.min(effW / 1024, effH / 576);
      setBarScale(Math.min(1.45, Math.max(0.85, viewportScale * 0.85)));
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  const handleStageScaleChange = useCallback((scale: number) => {
    setStageScale(scale);
  }, []);

  const waitTimerRef = useRef<number | null>(null);
  const waitingAudioRef = useRef(false);
  const autoTimerRef = useRef<number | null>(null);
  const stepGateIdRef = useRef(0);
  const loadSeqRef = useRef(0);
  const loadingRef = useRef(false);
  const bufferingRef = useRef(false);
  const historyIdRef = useRef(1);
  const stageStateRef = useRef(stageState);
  stageStateRef.current = stageState;

  const setLoadingState = useCallback((next: boolean) => {
    loadingRef.current = next;
    setLoadingScript(next);
  }, []);

  const setBufferingState = useCallback((next: boolean) => {
    bufferingRef.current = next;
    setBufferingStep(next);
  }, []);

  const activeRegion: Region = parsedScript?.region ?? settings.region;
  const t = getMessages(activeRegion);

  const execCtx = useMemo<ExecutionContext>(
    () => ({
      masterGender: settings.masterGender,
      masterName: settings.masterName.trim() || t.defaultMasterName,
    }),
    [settings.masterGender, settings.masterName, t.defaultMasterName]
  );

  // Sync settings to localStorage & AudioManager
  useEffect(() => {
    saveSettings(settings);
    audioManager.configure({
      muted: settings.muted,
      bgmVolume: settings.bgmVolume,
      seVolume: settings.seVolume,
      voiceVolume: settings.voiceVolume,
    });
  }, [settings]);

  // Subscribe to buffer stats
  useEffect(() => {
    return resourceCache.subscribeStats(setBufferStats);
  }, []);

  const clearTimers = useCallback(() => {
    stepGateIdRef.current++;
    waitingAudioRef.current = false;
    setBufferingState(false);
    setIsDialogueTyping(false);
    if (waitTimerRef.current !== null) {
      window.clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, [setBufferingState]);

  const persistProgress = useCallback(
    (sel: ScriptSelection, st: StageState) => {
      const progress: SavedProgress = {
        region: sel.region,
        warId: sel.warId,
        warName: sel.warName,
        spotId: sel.spotId,
        questId: sel.questId,
        questName: sel.questName,
        scriptId: sel.scriptId,
        scriptUrl: sel.scriptUrl,
        stepIndex: st.stepIndex,
        pc: st.pc,
        flags: st.flags,
        choiceSelections: st.choiceSelections,
        updatedAt: Date.now(),
      };
      saveLastProgress(progress);
      setLastProgress(progress);
    },
    []
  );

  const pushHistoryForState = useCallback(
    (st: StageState) => {
      if (st.choices && st.choices.length > 0) {
        // Choice prompt keeps previous dialogue visible; choice entry is pushed when user picks
        return;
      }
      if (st.dialogue) {
        const speakerName = st.dialogue.speaker
          ? dialogueNodesToPlainText(st.dialogue.speaker.nodes, execCtx)
          : undefined;
        const entry: HistoryEntry = {
          id: historyIdRef.current++,
          stepIndex: st.stepIndex,
          pc: st.pc,
          kind: 'dialogue',
          speakerName,
          nodes: st.dialogue.nodes,
          voiceUrl: st.dialogue.voiceUrl,
          snapshot: cloneStageState(st),
        };
        setHistory((prev) => [...prev, entry]);
      } else if (st.movie) {
        const entry: HistoryEntry = {
          id: historyIdRef.current++,
          stepIndex: st.stepIndex,
          pc: st.pc,
          kind: 'movie',
          chosenText: st.movie.movieName,
          snapshot: cloneStageState(st),
        };
        setHistory((prev) => [...prev, entry]);
      }
    },
    [execCtx]
  );

  const runNextStep = useCallback(
    (
      script: ParsedScript,
      fromState: StageState,
      sel: ScriptSelection,
      skipWaits = false
    ) => {
      clearTimers();
      const gateId = stepGateIdRef.current;
      const loadSeq = loadSeqRef.current;
      const res = advanceExecution(script, fromState, execCtx, { skipWaits });
      const stepAssets = collectActiveStateAssets(script, res.state, res.audioEffects);
      const nextBgmUrl = res.state.bgm?.assetUrl;

      const commitStep = () => {
        if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
        const nextDialogueKey = res.state.dialogue
          ? `${res.state.stepIndex}:${res.state.dialogue.lineNumber}`
          : '';
        if (skipWaits) {
          setSnapNonce((n) => n + 1);
          setDialogueSnapKey(nextDialogueKey);
        } else if (res.interactiveStop) {
          setDialogueSnapKey('');
        }
        stageStateRef.current = res.state;
        setStageState(res.state);
        audioManager.applyEffects(res.audioEffects);

        // Enqueue lookahead assets + pre-buffer upcoming BGM track silently
        const lookahead = collectLookaheadAssets(
          script,
          res.state.pc,
          35,
          res.state,
          execCtx.masterGender
        );
        resourceCache.enqueuePreload(lookahead);
        audioManager.prefetchBgmStream(findLookaheadBgmUrl(script, res.state.pc, 35));

        if (res.interactiveStop) {
          pushHistoryForState(res.state);
          persistProgress(sel, res.state);
        } else if (res.waitVoice) {
          waitingAudioRef.current = true;
          audioManager.waitForVoiceEnd().then(() => {
            if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
            waitingAudioRef.current = false;
            runNextStep(script, res.state, sel, false);
          });
        } else if (res.waitSe !== undefined) {
          waitingAudioRef.current = true;
          audioManager.waitForSeEnd(res.waitSe || undefined).then(() => {
            if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
            waitingAudioRef.current = false;
            runNextStep(script, res.state, sel, false);
          });
        } else if (res.waitChannel || res.waitMs > 0) {
          const delayMs = resolveStepWaitDelayMs(
            res.waitMs,
            res.waitChannel,
            stageRef.current
              ? (channel, targetCode) =>
                  stageRef.current!.getChannelRemainingMs(channel, targetCode, {
                    state: res.state,
                    scriptKey: `${script.region}:${script.scriptId}:${scriptSessionNonceRef.current}`,
                    instant: skipWaits,
                  })
              : undefined
          );
          waitTimerRef.current = window.setTimeout(() => {
            if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
            runNextStep(script, res.state, sel, false);
          }, delayMs);
        }
      };

      if (
        resourceCache.isAllReady(stepAssets) &&
        audioManager.isBgmStreamReady(nextBgmUrl)
      ) {
        commitStep();
        return;
      }

      setBufferingState(true);
      Promise.all([
        resourceCache.preloadAndWait(stepAssets),
        audioManager.prepareBgmStream(nextBgmUrl),
      ]).finally(() => {
        if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
        setBufferingState(false);
        commitStep();
      });
    },
    [clearTimers, execCtx, persistProgress, pushHistoryForState, setBufferingState]
  );

  const loadScript = useCallback(
    async (sel: ScriptSelection) => {
      const loadSeq = ++loadSeqRef.current;
      clearTimers();
      audioManager.stopAll();
      resourceCache.resetPreloadQueue();

      // Immediately clear previous script's stage state so old stepIndex/PC/stage never bleed into the new section
      const freshInitial = createInitialStageState();
      stageStateRef.current = freshInitial;
      historyIdRef.current = 1;
      setStageState(freshInitial);
      setParsedScript(null);
      setHistory([]);
      setSnapNonce((n) => n + 1);
      scriptSessionNonceRef.current++;
      setScriptSessionNonce(scriptSessionNonceRef.current);
      setLoadingState(true);
      setScriptError(null);
      setShowSelector(false);
      setShowHistory(false);
      setSelection(sel);

      if (sel.region !== settings.region) {
        setSettings((prev) => ({ ...prev, region: sel.region }));
      }

      // Ensure war playlist is populated even when resuming progress, switching region, or loading by direct scriptId
      if (!sel.playlist || sel.playlist.length === 0) {
        (async () => {
          try {
            let warId = sel.warId;
            let warName = sel.warName;
            let questName = sel.questName;
            let questId = sel.questId;
            let questType: string | undefined;
            let spotId = sel.spotId;
            if (!warId) {
              const meta = await fetchScriptMeta(sel.region, sel.scriptId);
              const q = meta?.quests?.[0];
              if (q) {
                warId = q.warId;
                warName = warName ?? q.warLongName?.split('\n')[0];
                questId = questId ?? q.id;
                questName = questName ?? q.name;
                questType = q.type;
                spotId = spotId ?? q.spotId;
              }
            }
            if (warId) {
              const war = await fetchWarDetail(sel.region, warId);
              const playlist = buildWarPlaylist(war, sel.scriptId, questType, questId);
              if (playlist.length > 0) {
                setSelection((prev) =>
                  prev && prev.scriptId === sel.scriptId && prev.region === sel.region
                    ? {
                        ...prev,
                        warId,
                        warName: prev.warName ?? war.name,
                        questId: prev.questId ?? questId,
                        questName: prev.questName ?? questName,
                        spotId: prev.spotId ?? spotId,
                        playlist,
                      }
                    : prev
                );
              }
            }
          } catch {
            // Non-fatal: playlist navigation simply unavailable
          }
        })();
      }

      try {
        const raw = await fetchScriptText(sel.region, sel.scriptId, sel.scriptUrl);
        if (loadSeq !== loadSeqRef.current) return;
        const parsed = parseScript(sel.region, sel.scriptId, raw);
        setParsedScript(parsed);

        // Prefetch all svtScript metadata for characters in this script
        if (parsed.charaGraphIds.length > 0) {
          await fetchSvtScripts(sel.region, parsed.charaGraphIds);
          if (loadSeq !== loadSeqRef.current) return;
        }

        // Only fast-forward when an explicit resumeStep > 1 is requested (URL ?step=, Resume Last, or region switch)
        const resumeStep = sel.resumeStep ?? 0;

        if (resumeStep > 1) {
          const { state: restored, history: restoredHistory } = fastForwardToStep(
            parsed,
            resumeStep,
            sel.resumeFlags ?? {},
            execCtx,
            sel.resumeChoices
          );
          // Wait until current frame assets and streaming BGM buffer are ready before lifting black screen
          await Promise.all([
            resourceCache.preloadAndWait(collectActiveStateAssets(parsed, restored)),
            audioManager.prepareBgmStream(restored.bgm?.assetUrl),
          ]);
          if (loadSeq !== loadSeqRef.current) return;
          historyIdRef.current = restoredHistory.length + 1;
          stageStateRef.current = restored;
          setSnapNonce((n) => n + 1);
          setDialogueSnapKey(
            restored.dialogue
              ? `${restored.stepIndex}:${restored.dialogue.lineNumber}`
              : ''
          );
          setStageState(restored);
          setHistory(restoredHistory);
          audioManager.syncBgm(restored.bgm);
          audioManager.syncLoopSe(restored.activeLoopSe);
          resourceCache.enqueuePreload(
            collectLookaheadAssets(parsed, restored.pc, 35, restored, execCtx.masterGender)
          );
          audioManager.prefetchBgmStream(findLookaheadBgmUrl(parsed, restored.pc, 35));
          persistProgress(sel, restored);
        } else {
          // Dry-run to the first interactive stop and wait only for assets actually rendered on Step 1
          const initial = createInitialStageState();
          const firstStopPreview = advanceExecution(parsed, initial, execCtx, { skipWaits: true });
          const openingAssets = collectActiveStateAssets(
            parsed,
            firstStopPreview.state,
            firstStopPreview.audioEffects
          );
          await Promise.all([
            resourceCache.preloadAndWait(openingAssets),
            audioManager.prepareBgmStream(firstStopPreview.state.bgm?.assetUrl),
          ]);
          if (loadSeq !== loadSeqRef.current) return;
          resourceCache.enqueuePreload(
            collectLookaheadAssets(parsed, 0, 35, undefined, execCtx.masterGender)
          );
          audioManager.prefetchBgmStream(findLookaheadBgmUrl(parsed, 0, 35));
          runNextStep(parsed, initial, sel, false);
        }
      } catch (err) {
        if (loadSeq !== loadSeqRef.current) return;
        setScriptError(err instanceof Error ? err.message : String(err));
      } finally {
        if (loadSeq === loadSeqRef.current) {
          setLoadingState(false);
        }
      }
    },
    [
      clearTimers,
      execCtx,
      persistProgress,
      runNextStep,
      setLoadingState,
      settings.region,
    ]
  );

  const handleAdvance = useCallback(() => {
    audioManager.ensureBgmPlaying();
    if (!parsedScript || !selection || loadingRef.current || bufferingRef.current) return;
    if (uiHidden) {
      setUiHidden(false);
      return;
    }
    const current = stageStateRef.current;
    if (current.choices && current.choices.length > 0) return;
    if (current.movie) return;
    if (current.ended) return;

    // First tap while typewriter is still revealing finishes the current line immediately
    if (dialogueBoxRef.current?.completeTyping()) return;

    // If currently in a timed or audio wait, skip the wait and advance immediately
    const wasWaiting = waitTimerRef.current !== null || waitingAudioRef.current;
    runNextStep(parsedScript, current, selection, wasWaiting);
  }, [parsedScript, runNextStep, selection, uiHidden]);

  const handleSelectChoice = useCallback(
    (opt: ParsedChoiceOption) => {
      if (!parsedScript || !selection || loadingRef.current || bufferingRef.current) return;
      const current = stageStateRef.current;
      if (!current.choices || current.choices.length === 0) return;
      const chosenText = dialogueNodesToPlainText(opt.optionNodes, execCtx);

      // Record choice snapshot so rolling back returns to the choice screen!
      const choiceEntry: HistoryEntry = {
        id: historyIdRef.current++,
        stepIndex: current.stepIndex,
        pc: current.pc,
        kind: 'choice',
        chosenText,
        snapshot: cloneStageState(current),
      };
      setHistory((prev) => [...prev, choiceEntry]);

      const nextState = cloneStageState(current);
      nextState.choiceSelections[current.pc] = opt.targetPc;
      nextState.lastStepStartPc = opt.targetPc;
      nextState.pc = opt.targetPc;
      nextState.choices = null;
      nextState.dialogue = null;
      // Synchronously mark choice consumed before async buffering/commit to prevent double-submit
      stageStateRef.current = nextState;
      runNextStep(parsedScript, nextState, selection, false);
    },
    [execCtx, parsedScript, runNextStep, selection]
  );

  const handleRollback = useCallback(
    (entry: HistoryEntry) => {
      if (!selection || !parsedScript) return;
      const loadSeq = ++loadSeqRef.current;
      setLoadingState(false);
      clearTimers();
      const gateId = stepGateIdRef.current;
      const restored = cloneStageState(entry.snapshot);
      const stepAssets = collectActiveStateAssets(parsedScript, restored);
      const targetBgmUrl = restored.bgm?.assetUrl;

      const commitRollback = () => {
        if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
        stageStateRef.current = restored;
        setSnapNonce((n) => n + 1);
        setDialogueSnapKey(
          restored.dialogue
            ? `${restored.stepIndex}:${restored.dialogue.lineNumber}`
            : ''
        );
        setStageState(restored);
        setHistory((prev) => sliceHistoryForRollback(prev, entry));
        audioManager.stopVoice();
        audioManager.stopSe();
        audioManager.syncBgm(restored.bgm);
        audioManager.syncLoopSe(restored.activeLoopSe);
        resourceCache.enqueuePreload(
          collectLookaheadAssets(parsedScript, restored.pc, 35, restored, execCtx.masterGender)
        );
        audioManager.prefetchBgmStream(findLookaheadBgmUrl(parsedScript, restored.pc, 35));
        persistProgress(selection, restored);
      };

      setShowHistory(false);
      if (
        resourceCache.isAllReady(stepAssets) &&
        audioManager.isBgmStreamReady(targetBgmUrl)
      ) {
        commitRollback();
        return;
      }

      setBufferingState(true);
      Promise.all([
        resourceCache.preloadAndWait(stepAssets),
        audioManager.prepareBgmStream(targetBgmUrl),
      ]).finally(() => {
        if (gateId !== stepGateIdRef.current || loadSeq !== loadSeqRef.current) return;
        setBufferingState(false);
        commitRollback();
      });
    },
    [clearTimers, execCtx.masterGender, parsedScript, persistProgress, selection, setBufferingState, setLoadingState]
  );

  const handleReplayScript = useCallback(() => {
    if (!parsedScript || !selection) return;
    loadSeqRef.current++;
    setLoadingState(false);
    clearTimers();
    audioManager.stopAll();
    const initial = createInitialStageState();
    stageStateRef.current = initial;
    historyIdRef.current = 1;
    setStageState(initial);
    setHistory([]);
    setDialogueSnapKey('');
    // Incrementing scriptSessionNonce already triggers timeline.reset(); omit setSnapNonce so Step 1 animates smoothly
    scriptSessionNonceRef.current++;
    setScriptSessionNonce(scriptSessionNonceRef.current);
    runNextStep(parsedScript, initial, selection, false);
  }, [clearTimers, parsedScript, runNextStep, selection, setLoadingState]);

  const handleSkipMovie = useCallback(() => {
    if (!parsedScript || !selection || loadingRef.current || bufferingRef.current) return;
    const current = stageStateRef.current;
    if (!current.movie) return;
    const next = cloneStageState(current);
    next.movie = null;
    // Synchronously mark movie consumed so <video onEnded> racing Skip button cannot double-advance
    stageStateRef.current = next;
    runNextStep(parsedScript, next, selection, false);
  }, [parsedScript, runNextStep, selection]);

  const handleSeekToPc = useCallback(
    async (targetPc: number) => {
      if (!parsedScript || !selection) return;
      const loadSeq = ++loadSeqRef.current;
      clearTimers();
      const gateId = stepGateIdRef.current;
      audioManager.stopVoice();
      audioManager.stopSe();
      setLoadingState(true);
      try {
        const { state: restored, history: restoredHistory } = fastForwardToPc(
          parsedScript,
          targetPc,
          execCtx
        );
        resourceCache.resetPreloadQueue();
        await Promise.all([
          resourceCache.preloadAndWait(collectActiveStateAssets(parsedScript, restored)),
          audioManager.prepareBgmStream(restored.bgm?.assetUrl),
        ]);
        if (loadSeq !== loadSeqRef.current || gateId !== stepGateIdRef.current) return;
        historyIdRef.current = restoredHistory.length + 1;
        stageStateRef.current = restored;
        setSnapNonce((n) => n + 1);
        setDialogueSnapKey(
          restored.dialogue
            ? `${restored.stepIndex}:${restored.dialogue.lineNumber}`
            : ''
        );
        setStageState(restored);
        setHistory(restoredHistory);
        audioManager.syncBgm(restored.bgm);
        audioManager.syncLoopSe(restored.activeLoopSe);
        resourceCache.enqueuePreload(
          collectLookaheadAssets(parsedScript, restored.pc, 35, restored, execCtx.masterGender)
        );
        audioManager.prefetchBgmStream(findLookaheadBgmUrl(parsedScript, restored.pc, 35));
        persistProgress(selection, restored);
      } finally {
        if (loadSeq === loadSeqRef.current) {
          setLoadingState(false);
        }
      }
    },
    [clearTimers, execCtx, parsedScript, persistProgress, selection, setLoadingState]
  );

  // Auto-load script from URL query params (?region=NA&script=0300130110&step=21&debug=1)
  useEffect(() => {
    if (initialUrlLoadedRef.current) return;
    initialUrlLoadedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const scriptId = params.get('script')?.trim();
    if (!scriptId) return;
    const regionParam = params.get('region')?.toUpperCase() as Region | undefined;
    const targetRegion: Region =
      regionParam && REGIONS.includes(regionParam) ? regionParam : settings.region;
    const stepParam = parseInt(params.get('step') ?? '', 10);
    loadScript({
      region: targetRegion,
      scriptId,
      resumeStep: Number.isFinite(stepParam) && stepParam > 0 ? stepParam : 0,
    });
  }, [loadScript, settings.region]);

  // Keep URL query params (?region=&script=&step=&debug=) synced with current playback & UI state
  useEffect(() => {
    const url = new URL(window.location.href);
    if (
      selection &&
      parsedScript &&
      !loadingScript &&
      parsedScript.region === selection.region &&
      parsedScript.scriptId === selection.scriptId
    ) {
      url.searchParams.set('region', selection.region);
      url.searchParams.set('script', selection.scriptId);
      url.searchParams.set('step', String(stageState.stepIndex));
    }
    if (showDebug) {
      url.searchParams.set('debug', '1');
    } else {
      url.searchParams.delete('debug');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    const currUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [selection, parsedScript, loadingScript, stageState.stepIndex, showDebug]);

  // Prev / Next script within current war playlist
  const playlistIndex = useMemo(() => {
    if (!selection?.playlist) return -1;
    return selection.playlist.findIndex((p) => p.scriptId === selection.scriptId);
  }, [selection]);

  const nextPlaylistItem = useMemo(() => {
    if (!selection?.playlist || playlistIndex === -1) return null;
    return selection.playlist[playlistIndex + 1] ?? null;
  }, [playlistIndex, selection]);

  const handleGoPlaylist = useCallback(
    (delta: -1 | 1) => {
      if (!selection?.playlist || playlistIndex === -1) return;
      const target = selection.playlist[playlistIndex + delta];
      if (!target) return;
      loadScript({
        region: selection.region,
        warId: selection.warId,
        warName: selection.warName,
        playlist: selection.playlist,
        scriptId: target.scriptId,
        scriptUrl: target.scriptUrl,
        questId: target.questId,
        questName: target.questName,
        spotId: target.spotId,
        resumeStep: 0,
      });
    },
    [loadScript, playlistIndex, selection]
  );

  // Auto-play timer (pauses behind Settings / hidden UI and awaits active voice playback)
  useEffect(() => {
    const canRun = canAutoPlayAdvance({
      autoPlay: settings.autoPlay,
      hasScript: Boolean(parsedScript),
      hasSelection: Boolean(selection),
      loadingScript,
      bufferingStep,
      showSelector,
      showHistory,
      showSettings,
      uiHidden,
      ended: stageState.ended,
      hasChoices: Boolean(stageState.choices && stageState.choices.length > 0),
      hasMovie: Boolean(stageState.movie),
      isDialogueTyping,
      waitingTimer: waitTimerRef.current !== null,
      waitingAudio: waitingAudioRef.current,
    });
    if (!canRun) {
      return;
    }
    let cancelled = false;
    const scheduleAdvance = () => {
      if (cancelled) return;
      autoTimerRef.current = window.setTimeout(() => {
        autoTimerRef.current = null;
        if (!cancelled) {
          handleAdvance();
        }
      }, settings.autoDelayMs);
    };

    audioManager.waitForVoiceEnd().then(scheduleAdvance);

    return () => {
      cancelled = true;
      if (autoTimerRef.current !== null) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
    };
  }, [
    bufferingStep,
    handleAdvance,
    isDialogueTyping,
    loadingScript,
    parsedScript,
    selection,
    settings.autoDelayMs,
    settings.autoPlay,
    showHistory,
    showSelector,
    showSettings,
    stageState,
    uiHidden,
  ]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (showHistory) setShowHistory(false);
        else if (showSettings) setShowSettings(false);
        else if (showSelector && parsedScript) setShowSelector(false);
        return;
      }
      if (showSelector || showHistory || showSettings) return;

      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        handleAdvance();
      } else if (e.key === 'h' || e.key === 'H') {
        setShowHistory(true);
      } else if (e.key === 'm' || e.key === 'M') {
        setSettings((prev) => ({ ...prev, muted: !prev.muted }));
      } else if (e.key === 'd' || e.key === 'D') {
        setShowDebug((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAdvance, parsedScript, showHistory, showSelector, showSettings]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      clearTimers();
      audioManager.stopAll();
    };
  }, [clearTimers]);

  const handleChangeRegion = (newRegion: Region) => {
    setSettings((prev) => ({ ...prev, region: newRegion }));
    if (selection) {
      const current = stageStateRef.current;
      // Reload current script in the new region
      loadScript({
        region: newRegion,
        scriptId: selection.scriptId,
        warId: selection.warId,
        warName: selection.warName,
        questId: selection.questId,
        questName: selection.questName,
        resumeStep: current.stepIndex,
        resumeFlags: current.flags,
        resumeChoices: current.choiceSelections,
      });
    }
  };

  const shellStyle = useMemo(() => {
    const uiScale = Math.min(2.4, Math.max(0.7, stageScale));
    return {
      '--stage-scale': String(stageScale),
      '--ui-scale': String(uiScale),
      '--bar-scale': String(barScale),
    } as CSSProperties;
  }, [stageScale, barScale]);

  return (
    <div
      className={`app-shell ${forceLandscape ? 'force-landscape' : ''}`}
      style={shellStyle}
    >
      {/* Top minimal toolbar */}
      {!uiHidden && (
        <header className="top-bar">
          <div className="top-bar-left">
            <button type="button" onClick={() => setShowSelector(true)}>
              {t.chapters}
            </button>
            <select
              aria-label={t.region}
              value={activeRegion}
              onChange={(e) => handleChangeRegion(e.target.value as Region)}
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {selection && (
              <span className="current-script-label" title={selection.scriptId}>
                {selection.questName ? `${selection.questName} · ` : ''}
                {selection.scriptId}
              </span>
            )}
          </div>

          <div className="top-bar-right">
            {playlistIndex > 0 && (
              <button type="button" onClick={() => handleGoPlaylist(-1)}>
                {t.prevScript}
              </button>
            )}
            {selection?.playlist &&
              playlistIndex !== -1 &&
              playlistIndex < selection.playlist.length - 1 && (
                <button type="button" onClick={() => handleGoPlaylist(1)}>
                  {t.nextScript}
                </button>
              )}
            <button type="button" onClick={() => setShowHistory(true)}>
              {t.history} ({history.length})
            </button>
            <button
              type="button"
              className={settings.autoPlay ? 'active' : ''}
              onClick={() =>
                setSettings((prev) => ({ ...prev, autoPlay: !prev.autoPlay }))
              }
            >
              {t.auto}
            </button>
            <button
              type="button"
              onClick={() =>
                setSettings((prev) => ({ ...prev, muted: !prev.muted }))
              }
            >
              {settings.muted ? t.unmute : t.mute}
            </button>
            <button type="button" onClick={() => setUiHidden(true)}>
              {t.hideUI}
            </button>
            <button type="button" onClick={() => setShowSettings((v) => !v)}>
              {t.settings}
            </button>
          </div>
        </header>
      )}

      {/* Main workspace: Stage + optional split-screen Script Inspector */}
      <div className="workspace-body">
        <main className="player-main">
          {loadingScript && <div className="loading-overlay">{t.loading}</div>}
          {bufferingStep && !loadingScript && (
            <div className="buffering-overlay">
              <span>{t.loading}</span>
            </div>
          )}
          {scriptError && (
            <div className="error-overlay">
              <div>
                {t.error}: {scriptError}
              </div>
              <button type="button" onClick={() => setShowSelector(true)}>
                {t.chapters}
              </button>
            </div>
          )}

          <Stage
            ref={stageRef}
            region={activeRegion}
            scriptKey={
              parsedScript
                ? `${parsedScript.region}:${parsedScript.scriptId}:${scriptSessionNonce}`
                : 'empty'
            }
            state={stageState}
            snapNonce={snapNonce}
            onStageClick={handleAdvance}
            onSkipMovie={handleSkipMovie}
            onScaleChange={handleStageScaleChange}
            skipMovieLabel={t.skipMovie}
            movieNoteLabel={t.movieNote}
          />

          {!uiHidden && parsedScript && !loadingScript && !scriptError && (
            <DialogueBox
              ref={dialogueBoxRef}
              dialogue={stageState.dialogue}
              choices={stageState.choices}
              ended={stageState.ended}
              waitingTouch={stageState.waitingTouch}
              messageVisible={stageState.messageVisible}
              messageShake={stageState.messageShake}
              uiStyle={stageState.uiStyle}
              stepIndex={stageState.stepIndex}
              instantReveal={
                Boolean(stageState.dialogue) &&
                dialogueSnapKey ===
                  `${stageState.stepIndex}:${stageState.dialogue?.lineNumber ?? 0}`
              }
              ctx={execCtx}
              onAdvance={handleAdvance}
              onSelectChoice={handleSelectChoice}
              onReplayVoice={(url) => audioManager.playVoice(url)}
              onTypingChange={setIsDialogueTyping}
              onNextScript={
                selection?.playlist &&
                playlistIndex !== -1 &&
                playlistIndex < selection.playlist.length - 1
                  ? () => handleGoPlaylist(1)
                  : undefined
              }
              onReplayScript={handleReplayScript}
              labels={{
                tapToContinue: t.tapToContinue,
                scriptEnd: t.scriptEnd,
                nextScript: nextPlaylistItem
                  ? `${t.nextScript}: ${nextPlaylistItem.questName}`
                  : t.nextScript,
                replay: t.replay,
                voice: t.voice,
              }}
            />
          )}

          {uiHidden && (
            <button
              type="button"
              className="restore-ui-btn"
              onClick={() => setUiHidden(false)}
            >
              {t.showUI}
            </button>
          )}
        </main>

        {showDebug && !uiHidden && (
          <DebugInspector
            script={parsedScript}
            state={stageState}
            onSeekToPc={handleSeekToPc}
            onClose={() => setShowDebug(false)}
          />
        )}
      </div>

      {/* Minimal footer status bar */}
      {!uiHidden && (
        <footer className="status-bar">
          <div className="status-bar-left">
            <span>
              {t.step}: {stageState.stepIndex}
              {parsedScript ? ` · PC ${stageState.pc}/${parsedScript.commands.length}` : ''}
            </span>
            <span>
              {t.bufferStatus}: {bufferStats.loaded}
              {bufferStats.queued > 0 ? ` (+${bufferStats.queued})` : ''}
            </span>
          </div>
          <button
            type="button"
            className="link-btn"
            onClick={() => setShowDebug((v) => !v)}
          >
            {t.showDebug}
          </button>
        </footer>
      )}

      {/* Minimal Settings Modal */}
      {showSettings && (
        <div className="modal-backdrop" onClick={() => setShowSettings(false)}>
          <div
            className="modal-panel settings-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>{t.settings}</h2>
              <button type="button" onClick={() => setShowSettings(false)}>
                {t.close}
              </button>
            </div>
            <div className="settings-form">
              <label>
                <span>{t.region}</span>
                <select
                  value={settings.region}
                  onChange={(e) => handleChangeRegion(e.target.value as Region)}
                >
                  {REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {REGION_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t.masterName}</span>
                <input
                  type="text"
                  value={settings.masterName}
                  placeholder={t.defaultMasterName}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, masterName: e.target.value }))
                  }
                />
              </label>
              <label>
                <span>{t.masterGender}</span>
                <select
                  value={settings.masterGender}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      masterGender: e.target.value as 'male' | 'female',
                    }))
                  }
                >
                  <option value="male">{t.male}</option>
                  <option value="female">{t.female}</option>
                </select>
              </label>
              <div className="settings-actions">
                <button
                  type="button"
                  onClick={() => {
                    resourceCache.clearAll();
                  }}
                >
                  {t.clearCache}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chapter Selector Modal */}
      {showSelector && (
        <ChapterSelector
          region={activeRegion}
          onSelectScript={loadScript}
          lastProgress={lastProgress}
          onClose={() => setShowSelector(false)}
          canClose={parsedScript !== null}
        />
      )}

      {/* History / Rollback Drawer */}
      {showHistory && (
        <HistoryDrawer
          entries={history}
          ctx={execCtx}
          onRollback={handleRollback}
          onReplayVoice={(url) => audioManager.playVoice(url)}
          onClose={() => setShowHistory(false)}
          labels={{
            history: t.history,
            noHistory: t.noHistory,
            rollback: t.rollback,
            close: t.close,
            choiceSelected: t.choiceSelected,
            narration: t.narration,
            voice: t.voice,
          }}
        />
      )}
    </div>
  );
}

export default App;
