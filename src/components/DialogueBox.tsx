import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { startShakeAnimation } from '../engine/constants';
import type { ActiveDialogue, DialogueNode, ParsedChoiceOption, ShakeState } from '../engine/types';
import type { ExecutionContext } from '../engine/runtime';
import { useCachedAssetUrl } from '../hooks/useCachedAssetUrl';

function CachedInlineImage({ url, alt }: { url: string; alt: string }) {
  const src = useCachedAssetUrl(url);
  if (!src) return null;
  return <img src={src} alt={alt} className="dialogue-inline-img" />;
}

interface DialogueBoxProps {
  dialogue: ActiveDialogue | null;
  choices: ParsedChoiceOption[] | null;
  ended: boolean;
  waitingTouch: boolean;
  messageVisible: boolean;
  messageShake?: ShakeState | null;
  ctx: ExecutionContext;
  onAdvance: () => void;
  onSelectChoice: (option: ParsedChoiceOption) => void;
  onReplayVoice: (url: string) => void;
  onNextScript?: () => void;
  onReplayScript: () => void;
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

export function renderDialogueNodes(
  nodes: DialogueNode[],
  ctx: ExecutionContext,
  keyPrefix = 'n'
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
            {node.text}
          </span>
        );
      case 'newline':
        return <br key={key} />;
      case 'ruby':
        return (
          <ruby key={key} style={style}>
            {node.text}
            {node.ruby ? <rt>{node.ruby}</rt> : null}
          </ruby>
        );
      case 'playerName':
        return (
          <span key={key} style={style}>
            {ctx.masterName}
          </span>
        );
      case 'line':
        return (
          <span key={key} className="dialogue-inline-line" style={style}>
            {'―'.repeat(Math.max(1, node.length))}
          </span>
        );
      case 'hiddenName':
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
            {node.trueName || node.hiddenName}
          </span>
        );
      case 'image':
        return (
          <ruby key={key} style={style}>
            <CachedInlineImage url={node.imageUrl} alt={node.ruby || 'mark'} />
            {node.ruby ? <rt>{node.ruby}</rt> : null}
          </ruby>
        );
      case 'gender': {
        const branch = ctx.masterGender === 'male' ? node.male : node.female;
        return (
          <span key={key} style={style}>
            {renderDialogueNodes(branch, ctx, key)}
          </span>
        );
      }
      case 'speed':
      default:
        return null;
    }
  });
}

export function DialogueBox({
  dialogue,
  choices,
  ended,
  waitingTouch,
  messageVisible,
  messageShake,
  ctx,
  onAdvance,
  onSelectChoice,
  onReplayVoice,
  onNextScript,
  onReplayScript,
  labels,
}: DialogueBoxProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shakeNonce = messageShake?.nonce ?? 0;
  const shakeRef = useRef(messageShake);
  shakeRef.current = messageShake;

  useEffect(() => {
    const spec = shakeRef.current;
    const el = panelRef.current;
    if (!shakeNonce || !spec || !el) return;
    const anim = startShakeAnimation(el, spec);
    return () => anim?.cancel();
  }, [shakeNonce]);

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
    return (
      <div className="choices-panel">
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

  // Check if any node has center/right align
  const alignNode = dialogue.nodes.find((n) => n.align);
  const textAlign = alignNode?.align ?? 'left';

  return (
    <div ref={panelRef} className="dialogue-panel" onClick={onAdvance}>
      <div className="dialogue-header">
        <div className="dialogue-speaker">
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
      <div className="dialogue-body" style={{ textAlign }}>
        {renderDialogueNodes(dialogue.nodes, ctx, 'body')}
      </div>
    </div>
  );
}
