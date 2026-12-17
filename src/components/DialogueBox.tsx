import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { startShakeAnimation } from '../engine/constants';
import type {
  ActiveDialogue,
  DialogueNode,
  DialogueTextAlign,
  DialogueUiStyle,
  ParsedChoiceOption,
  ShakeState,
} from '../engine/types';
import type { ExecutionContext } from '../engine/runtime';
import { useCachedAssetUrl } from '../hooks/useCachedAssetUrl';

const DEFAULT_CHARS_PER_SEC = 38;

function CachedInlineImage({ url, alt }: { url: string; alt: string }) {
  const src = useCachedAssetUrl(url);
  if (!src) return null;
  return <img src={src} alt={alt} className="dialogue-inline-img" />;
}

export interface DialogueBoxHandle {
  /** If currently typing, reveals full text immediately and returns true; otherwise returns false. */
  completeTyping: () => boolean;
}

export interface TypewriterSchedule {
  unitRevealAtMs: number[];
  totalUnits: number;
  totalDurationMs: number;
}

export function computeTypewriterSchedule(
  nodes: DialogueNode[],
  ctx: ExecutionContext,
  initialSpeed?: number | null
): TypewriterSchedule {
  const unitRevealAtMs: number[] = [];
  let cursorMs = 0;
  let currentSpeed =
    initialSpeed === undefined || initialSpeed === null || initialSpeed < 0
      ? DEFAULT_CHARS_PER_SEC
      : initialSpeed;
  let msPerChar = currentSpeed === 0 ? 0 : 1000 / currentSpeed;

  const emitUnits = (count: number) => {
    for (let i = 0; i < count; i++) {
      unitRevealAtMs.push(cursorMs);
      cursorMs += msPerChar;
    }
  };

  const walk = (list: DialogueNode[]) => {
    for (const node of list) {
      switch (node.type) {
        case 'text':
          emitUnits(Array.from(node.text).length);
          break;
        case 'ruby':
          emitUnits(Array.from(node.text).length);
          break;
        case 'playerName':
          emitUnits(Array.from(ctx.masterName).length);
          break;
        case 'line':
          emitUnits(Math.max(1, node.length));
          break;
        case 'hiddenName':
          emitUnits(Array.from(node.trueName || node.hiddenName).length);
          break;
        case 'image':
          emitUnits(1);
          break;
        case 'speed':
          currentSpeed = node.speed < 0 ? DEFAULT_CHARS_PER_SEC : node.speed;
          msPerChar = currentSpeed === 0 ? 0 : 1000 / currentSpeed;
          break;
        case 'pause':
          cursorMs += Math.max(0, node.durationSec * 1000);
          break;
        case 'gender':
          walk(ctx.masterGender === 'male' ? node.male : node.female);
          break;
        case 'newline':
          break;
      }
    }
  };

  walk(nodes);
  return {
    unitRevealAtMs,
    totalUnits: unitRevealAtMs.length,
    totalDurationMs: cursorMs,
  };
}

function countRevealedAtMs(schedule: TypewriterSchedule, elapsedMs: number): number {
  const arr = schedule.unitRevealAtMs;
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= elapsedMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface DialogueBoxProps {
  dialogue: ActiveDialogue | null;
  choices: ParsedChoiceOption[] | null;
  ended: boolean;
  waitingTouch: boolean;
  messageVisible: boolean;
  messageShake?: ShakeState | null;
  uiStyle?: DialogueUiStyle;
  stepIndex?: number;
  instantReveal?: boolean;
  ctx: ExecutionContext;
  onAdvance: () => void;
  onSelectChoice: (option: ParsedChoiceOption) => void;
  onReplayVoice: (url: string) => void;
  onNextScript?: () => void;
  onReplayScript: () => void;
  onTypingChange?: (typing: boolean) => void;
  labels: {
    tapToContinue: string;
    scriptEnd: string;
    nextScript: string;
    replay: string;
    voice: string;
  };
}

function sizeToFontSize(size?: string): string | undefined {
  switch (size) {
    case 'small':
      return '0.82em';
    case 'medium':
      return '1em';
    case 'large':
      return '1.25em';
    case 'x-large':
      return '1.5em';
    default:
      return undefined;
  }
}

function renderSlicedText(text: string, budget?: { remaining: number }): ReactNode {
  if (!budget) return text;
  const chars = Array.from(text);
  if (budget.remaining >= chars.length) {
    budget.remaining -= chars.length;
    return text;
  }
  if (budget.remaining <= 0) {
    return (
      <span className="dialogue-unrevealed" aria-hidden="true">
        {text}
      </span>
    );
  }
  const shown = chars.slice(0, budget.remaining).join('');
  const hidden = chars.slice(budget.remaining).join('');
  budget.remaining = 0;
  return (
    <>
      {shown}
      <span className="dialogue-unrevealed" aria-hidden="true">
        {hidden}
      </span>
    </>
  );
}

function renderNodesInternal(
  nodes: DialogueNode[],
  ctx: ExecutionContext,
  keyPrefix: string,
  budget?: { remaining: number }
): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    const style: CSSProperties = {};
    if (node.colorHex) style.color = `#${node.colorHex}`;
    const fs = sizeToFontSize(node.size);
    if (fs) style.fontSize = fs;

    switch (node.type) {
      case 'text':
        return (
          <span key={key} style={style}>
            {renderSlicedText(node.text, budget)}
          </span>
        );
      case 'newline':
        return <br key={key} />;
      case 'ruby': {
        const hadBudget = !budget || budget.remaining > 0;
        return (
          <ruby key={key} style={style}>
            {renderSlicedText(node.text, budget)}
            {node.ruby ? (
              <rt className={hadBudget ? undefined : 'dialogue-unrevealed'}>{node.ruby}</rt>
            ) : null}
          </ruby>
        );
      }
      case 'playerName':
        return (
          <span key={key} style={style}>
            {renderSlicedText(ctx.masterName, budget)}
          </span>
        );
      case 'line':
        return (
          <span key={key} className="dialogue-inline-line" style={style}>
            {renderSlicedText('―'.repeat(Math.max(1, node.length)), budget)}
          </span>
        );
      case 'hiddenName': {
        const display = node.trueName || node.hiddenName;
        return (
          <span
            key={key}
            style={style}
            title={
              node.hiddenName && node.hiddenName !== node.trueName
                ? `${node.hiddenName} / ${node.trueName}`
                : undefined
            }
          >
            {renderSlicedText(display, budget)}
          </span>
        );
      }
      case 'image': {
        const visible = !budget || budget.remaining > 0;
        if (budget && budget.remaining > 0) budget.remaining -= 1;
        return (
          <ruby key={key} style={style} className={visible ? undefined : 'dialogue-unrevealed'}>
            <CachedInlineImage url={node.imageUrl} alt={node.ruby || 'mark'} />
            {node.ruby ? <rt>{node.ruby}</rt> : null}
          </ruby>
        );
      }
      case 'gender': {
        const branch = ctx.masterGender === 'male' ? node.male : node.female;
        return (
          <span key={key} style={style}>
            {renderNodesInternal(branch, ctx, key, budget)}
          </span>
        );
      }
      case 'speed':
      case 'pause':
      default:
        return null;
    }
  });
}

export function reconcileRevealUnits(args: {
  prevUnits: number;
  prevTotalUnits: number;
  nextTotalUnits: number;
  isTyping: boolean;
  instantReveal: boolean;
}): number {
  const { prevUnits, prevTotalUnits, nextTotalUnits, isTyping, instantReveal } = args;
  if (instantReveal) return nextTotalUnits;
  if (!isTyping && prevUnits >= prevTotalUnits) {
    return nextTotalUnits;
  }
  return Math.max(0, Math.min(prevUnits, nextTotalUnits));
}

export function resetTypingOnUnmount(
  typingRef: { current: boolean },
  onTypingChange?: (typing: boolean) => void
) {
  if (typingRef.current) {
    typingRef.current = false;
    onTypingChange?.(false);
  }
}

interface AlignedDialogueLine {
  nodes: DialogueNode[];
  align: DialogueTextAlign;
}

function flattenGenderNodes(nodes: DialogueNode[], ctx: ExecutionContext): DialogueNode[] {
  const out: DialogueNode[] = [];
  for (const node of nodes) {
    if (node.type === 'gender') {
      const branch = ctx.masterGender === 'male' ? node.male : node.female;
      for (const child of flattenGenderNodes(branch, ctx)) {
        out.push({
          ...child,
          colorHex: child.colorHex ?? node.colorHex,
          size: child.size ?? node.size,
          align: child.align ?? node.align,
        });
      }
    } else {
      out.push(node);
    }
  }
  return out;
}

export function groupDialogueLines(
  nodes: DialogueNode[],
  ctx: ExecutionContext,
  defaultAlign: DialogueTextAlign
): AlignedDialogueLine[] {
  const flat = flattenGenderNodes(nodes, ctx);
  const lines: AlignedDialogueLine[] = [];
  let current: DialogueNode[] = [];

  const pushCurrent = () => {
    const lineAlign = current.find((n) => n.align)?.align ?? defaultAlign;
    lines.push({ nodes: current, align: lineAlign });
    current = [];
  };

  for (const node of flat) {
    if (node.type === 'newline') {
      pushCurrent();
    } else {
      current.push(node);
    }
  }
  pushCurrent();
  return lines;
}

export function renderDialogueNodes(
  nodes: DialogueNode[],
  ctx: ExecutionContext,
  keyPrefix = 'n',
  revealedLimit?: number
): ReactNode[] {
  const budget = revealedLimit !== undefined ? { remaining: revealedLimit } : undefined;
  return renderNodesInternal(nodes, ctx, keyPrefix, budget);
}

export const DialogueBox = forwardRef<DialogueBoxHandle, DialogueBoxProps>(function DialogueBox(
  {
    dialogue,
    choices,
    ended,
    waitingTouch,
    messageVisible,
    messageShake,
    uiStyle,
    stepIndex = 0,
    instantReveal = false,
    ctx,
    onAdvance,
    onSelectChoice,
    onReplayVoice,
    onNextScript,
    onReplayScript,
    onTypingChange,
    labels,
  },
  ref
) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shakeNonce = messageShake?.nonce ?? 0;
  const shakeRef = useRef(messageShake);
  shakeRef.current = messageShake;

  const dialogueKey = dialogue ? `${stepIndex}:${dialogue.lineNumber}` : '';
  const dialogueRef = useRef(dialogue);
  dialogueRef.current = dialogue;

  const schedule = useMemo<TypewriterSchedule | null>(() => {
    const dlg = dialogueRef.current;
    if (!dialogueKey || !dlg) return null;
    return computeTypewriterSchedule(dlg.nodes, ctx, dlg.textSpeed);
  }, [dialogueKey, ctx]);

  const [revealState, setRevealState] = useState<{
    key: string;
    units: number;
  }>(() => ({
    key: dialogueKey,
    units:
      !schedule
        ? 0
        : instantReveal || schedule.totalDurationMs <= 0
          ? schedule.totalUnits
          : countRevealedAtMs(schedule, 0),
  }));
  const [isTyping, setIsTyping] = useState(false);

  const rafRef = useRef<number | null>(null);
  const typingRef = useRef(false);
  const startedKeyRef = useRef<string>('');
  const prevTotalUnitsRef = useRef<number>(schedule?.totalUnits ?? 0);
  const onTypingChangeRef = useRef(onTypingChange);
  onTypingChangeRef.current = onTypingChange;
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  const setTypingState = useCallback((next: boolean) => {
    if (typingRef.current !== next) {
      typingRef.current = next;
      setIsTyping(next);
      onTypingChangeRef.current?.(next);
    }
  }, []);

  const cancelRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  // Ensure unmounting while typing never leaks `isDialogueTyping = true` to App
  useEffect(() => {
    return () => {
      cancelRaf();
      resetTypingOnUnmount(typingRef, onTypingChangeRef.current);
    };
  }, [cancelRaf]);

  const completeTyping = useCallback((): boolean => {
    if (!typingRef.current) return false;
    cancelRaf();
    const total = scheduleRef.current?.totalUnits ?? 0;
    setRevealState((prev) => ({ ...prev, units: total }));
    setTypingState(false);
    return true;
  }, [cancelRaf, setTypingState]);

  useImperativeHandle(ref, () => ({ completeTyping }), [completeTyping]);

  // Drive typewriter reveal whenever a new dialogue line arrives (never restart on same dialogueKey during [wt])
  useEffect(() => {
    const activeSchedule = scheduleRef.current;
    if (!dialogueKey || !activeSchedule) {
      cancelRaf();
      startedKeyRef.current = '';
      prevTotalUnitsRef.current = 0;
      setRevealState({ key: '', units: 0 });
      setTypingState(false);
      return;
    }

    if (dialogueKey === startedKeyRef.current) {
      if (instantReveal) {
        cancelRaf();
        prevTotalUnitsRef.current = activeSchedule.totalUnits;
        setRevealState({ key: dialogueKey, units: activeSchedule.totalUnits });
        setTypingState(false);
      }
      return;
    }

    cancelRaf();
    startedKeyRef.current = dialogueKey;
    prevTotalUnitsRef.current = activeSchedule.totalUnits;

    if (instantReveal || activeSchedule.totalDurationMs <= 0) {
      setRevealState({ key: dialogueKey, units: activeSchedule.totalUnits });
      setTypingState(false);
      return;
    }

    const initialCount = countRevealedAtMs(activeSchedule, 0);
    setRevealState({ key: dialogueKey, units: initialCount });
    setTypingState(true);

    const startTime = performance.now();
    let lastCount = initialCount;

    const tick = (now: number) => {
      const liveSchedule = scheduleRef.current ?? activeSchedule;
      const elapsed = Math.max(0, now - startTime);
      const nextCount = countRevealedAtMs(liveSchedule, elapsed);
      if (nextCount !== lastCount) {
        lastCount = nextCount;
        setRevealState({ key: dialogueKey, units: nextCount });
      }
      if (elapsed >= liveSchedule.totalDurationMs && nextCount >= liveSchedule.totalUnits) {
        rafRef.current = null;
        if (lastCount !== liveSchedule.totalUnits) {
          setRevealState({ key: dialogueKey, units: liveSchedule.totalUnits });
        }
        setTypingState(false);
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      cancelRaf();
    };
  }, [dialogueKey, instantReveal, cancelRaf, setTypingState]);

  // Reconcile revealed unit count when masterName/masterGender changes schedule length for the same dialogueKey
  useEffect(() => {
    if (!dialogueKey || !schedule || dialogueKey !== startedKeyRef.current) return;
    const prevTotal = prevTotalUnitsRef.current;
    if (prevTotal === schedule.totalUnits) return;
    prevTotalUnitsRef.current = schedule.totalUnits;
    setRevealState((prev) => {
      if (prev.key !== dialogueKey) return prev;
      const nextUnits = reconcileRevealUnits({
        prevUnits: prev.units,
        prevTotalUnits: prevTotal,
        nextTotalUnits: schedule.totalUnits,
        isTyping: typingRef.current,
        instantReveal,
      });
      return nextUnits === prev.units ? prev : { key: dialogueKey, units: nextUnits };
    });
  }, [dialogueKey, schedule, instantReveal]);

  // Compute synchronous display count on the very first frame of a new dialogue to prevent any 1-frame flash
  const revealedUnits = (() => {
    if (!schedule) return 0;
    if (instantReveal || schedule.totalDurationMs <= 0) {
      return schedule.totalUnits;
    }
    if (revealState.key !== dialogueKey) {
      return countRevealedAtMs(schedule, 0);
    }
    return revealState.units;
  })();

  useEffect(() => {
    const spec = shakeRef.current;
    const el = panelRef.current;
    if (!shakeNonce || !spec || !el) return;
    const anim = startShakeAnimation(el, spec);
    return () => anim?.cancel();
  }, [shakeNonce]);

  const talkNameBackSrc = useCachedAssetUrl(uiStyle?.talkNameBackUrl ?? undefined);

  if (ended) {
    return (
      <div className="dialogue-panel dialogue-ended">
        <div className="dialogue-ended-title">{labels.scriptEnd}</div>
        <div className="dialogue-ended-actions">
          <button type="button" onClick={onReplayScript}>
            {labels.replay}
          </button>
          {onNextScript && (
            <button type="button" onClick={onNextScript}>
              {labels.nextScript}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (choices && choices.length > 0) {
    const choicesClass = uiStyle?.selectionCentering
      ? 'choices-panel choices-panel--centered'
      : 'choices-panel';
    return (
      <div className={choicesClass}>
        {choices.map((opt, idx) => (
          <button
            key={`${opt.id}-${idx}`}
            type="button"
            className="choice-btn"
            onClick={(e) => {
              e.stopPropagation();
              onSelectChoice(opt);
            }}
          >
            {renderDialogueNodes(opt.optionNodes, ctx, `choice-${idx}`)}
          </button>
        ))}
      </div>
    );
  }

  if (!messageVisible && !waitingTouch) {
    return null;
  }

  if (!dialogue && waitingTouch) {
    return (
      <div className="dialogue-panel dialogue-touch-hint" onClick={onAdvance}>
        <span>{labels.tapToContinue}</span>
      </div>
    );
  }

  if (!dialogue) return null;

  const isCinema = uiStyle?.messageStyle === 'cinema';
  const msgAlign = uiStyle?.messageAlign ?? null;
  const posClass =
    msgAlign === 'top'
      ? 'dialogue-panel--pos-top'
      : msgAlign === 'center'
        ? 'dialogue-panel--pos-center'
        : msgAlign === 'bottom'
          ? 'dialogue-panel--pos-bottom'
          : '';
  const panelClass = [
    'dialogue-panel',
    isCinema ? 'dialogue-panel--cinema' : '',
    posClass,
  ]
    .filter(Boolean)
    .join(' ');

  const defaultTextAlign: DialogueTextAlign =
    msgAlign === 'center' || msgAlign === 'right' || msgAlign === 'left'
      ? msgAlign
      : isCinema
        ? 'center'
        : 'left';

  const alignedLines = groupDialogueLines(dialogue.nodes, ctx, defaultTextAlign);
  const hasPerLineAlign = alignedLines.some((l) => l.nodes.some((n) => Boolean(n.align)));

  const hasSpeaker = Boolean(dialogue.speaker && dialogue.speaker.nodes.length > 0);
  const effectivelyTyping =
    isTyping || Boolean(schedule && revealedUnits < schedule.totalUnits);
  const showTurnPage = !effectivelyTyping && (uiStyle?.turnPage ?? 'on') !== 'off';
  const revealLimit =
    schedule && revealedUnits < schedule.totalUnits ? revealedUnits : undefined;
  const lineBudget = revealLimit !== undefined ? { remaining: revealLimit } : undefined;

  return (
    <div
      ref={panelRef}
      className={panelClass}
      data-message-style={uiStyle?.messageStyle ?? 'normal'}
      data-message-align={msgAlign ?? ''}
      data-turn-page={uiStyle?.turnPage ?? 'on'}
      onClick={onAdvance}
    >
      {(hasSpeaker || dialogue.voiceUrl) && (
        <div className="dialogue-header">
          <div
            className={
              hasSpeaker && talkNameBackSrc
                ? 'dialogue-speaker dialogue-speaker--with-back'
                : 'dialogue-speaker'
            }
            style={
              hasSpeaker && talkNameBackSrc
                ? { backgroundImage: `url(${talkNameBackSrc})` }
                : undefined
            }
          >
            {dialogue.speaker
              ? renderDialogueNodes(dialogue.speaker.nodes, ctx, 'spk')
              : null}
          </div>
          {dialogue.voiceUrl && (
            <button
              type="button"
              className="dialogue-voice-btn"
              onClick={(e) => {
                e.stopPropagation();
                onReplayVoice(dialogue.voiceUrl!);
              }}
            >
              {labels.voice}
            </button>
          )}
        </div>
      )}
      <div
        className="dialogue-body"
        style={hasPerLineAlign ? undefined : { textAlign: defaultTextAlign }}
        data-typing={effectivelyTyping ? 'true' : 'false'}
        data-revealed={revealedUnits}
        data-total={schedule?.totalUnits ?? 0}
      >
        {hasPerLineAlign
          ? alignedLines.map((line, idx) => {
              const hasVisibleNode = line.nodes.some(
                (n) => n.type !== 'speed' && n.type !== 'pause'
              );
              return (
                <div
                  key={`line-${idx}`}
                  className="dialogue-line"
                  style={{ textAlign: line.align }}
                >
                  {hasVisibleNode
                    ? renderNodesInternal(line.nodes, ctx, `body-${idx}`, lineBudget)
                    : <br />}
                </div>
              );
            })
          : renderDialogueNodes(dialogue.nodes, ctx, 'body', revealLimit)}
      </div>
      {showTurnPage && (
        <span
          className={
            uiStyle?.turnPage === 'forced'
              ? 'dialogue-turn-page dialogue-turn-page--forced'
              : 'dialogue-turn-page'
          }
          aria-hidden="true"
        >
          ▾
        </span>
      )}
    </div>
  );
});
