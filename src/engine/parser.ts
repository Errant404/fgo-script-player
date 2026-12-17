import type { Region } from '../types/atlas';
import { getMarkImageUrl, getTVoiceAssetUrl } from '../services/atlasApi';
import { parseNum, type ParseContext } from './commands/helpers';
import { parseRegisteredCommand } from './commands';
import type {
  DialogueFormat,
  DialogueNode,
  DialogueTextAlign,
  DialogueTextSize,
  InlineCommandTrigger,
  ParsedChoiceOption,
  ParsedScript,
  ParsedSpeaker,
  ScriptCommand,
} from './types';

function getPunctuation(region: Region) {
  if (region === 'KR') {
    return { colon: ':', questionMark: '?', exclamationMark: '!' };
  }
  return { colon: '：', questionMark: '？', exclamationMark: '！' };
}

function stripQuotes(s: string | undefined): string {
  if (!s) return '';
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1);
  }
  return s;
}

export function parseParameters(raw: string): string[] {
  const trimmed = raw.replace(/[\r\n]/g, ' ').trim();
  const start = trimmed.startsWith('[') ? 1 : 0;
  const end = trimmed.endsWith(']') ? trimmed.length - 1 : trimmed.length;
  const inner = trimmed.slice(start, end);
  const matches = inner.match(/[^\s"]+|"([^"]*)"/g) ?? [];
  return matches.map((m) => stripQuotes(m));
}

function splitTokens(line: string): string[] {
  const result: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '[') {
      if (depth === 0) {
        if (buf) result.push(buf);
        buf = '[';
      } else {
        buf += '[';
      }
      depth++;
    } else if (ch === ']') {
      if (depth > 0) {
        depth--;
        buf += ']';
        if (depth === 0) {
          result.push(buf);
          buf = '';
        }
      } else {
        buf += ']';
      }
    } else {
      buf += ch;
    }
  }
  if (buf) result.push(buf);
  return result;
}

function splitFirst(str: string, sep: string): [string, string] {
  const idx = str.indexOf(sep);
  if (idx === -1) return [str, ''];
  return [str.slice(0, idx), str.slice(idx + sep.length)];
}

const KNOWN_INLINE_IGNORES = new Set(['k', 'q', 'page', 'c', 'g', 't', 'l', 'clear']);

function estimateDialogueNodesLength(nodes: DialogueNode[]): number {
  let len = 0;
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        len += Array.from(n.text).length;
        break;
      case 'ruby':
        len += Array.from(n.text).length;
        break;
      case 'line':
        len += Math.max(1, n.length);
        break;
      case 'hiddenName':
        len += Array.from(n.trueName || n.hiddenName).length;
        break;
      case 'playerName':
      case 'image':
        len += 1;
        break;
      case 'gender':
        len += Math.max(
          estimateDialogueNodesLength(n.male),
          estimateDialogueNodesLength(n.female)
        );
        break;
    }
  }
  return len;
}

function parseDialogueContent(
  raw: string,
  ctx: ParseContext,
  lineNumber: number,
  inlineCommandsOut: ScriptCommand[],
  inlineTriggersOut?: InlineCommandTrigger[]
): DialogueNode[] {
  const nodes: DialogueNode[] = [];
  const fmt: DialogueFormat = {};
  let charOffset = 0;

  const parseSub = (
    text: string,
    inheritedFmt: DialogueFormat,
    advanceOffset = true
  ): DialogueNode[] => {
    const subNodes: DialogueNode[] = [];
    const localFmt: DialogueFormat = { ...inheritedFmt };
    for (const token of splitTokens(text)) {
      if (!token.startsWith('[') || !token.endsWith(']')) {
        subNodes.push({ type: 'text', text: token, ...localFmt });
        if (advanceOffset) charOffset += Array.from(token).length;
        continue;
      }

      const inner = token.slice(1, -1);

      // Ruby: [#base:ruby]
      if (inner.startsWith('#')) {
        const body = inner.slice(1);
        const [base, ruby] = splitFirst(body, ':');
        subNodes.push({ type: 'ruby', text: base, ruby: ruby || '', ...localFmt });
        if (advanceOffset) charOffset += Array.from(base).length;
        continue;
      }

      // Gender ternary: [&male:female]
      if (inner.startsWith('&') && inner.includes(':')) {
        const body = inner.slice(1);
        let colonIdx = -1;
        let depth = 0;
        for (let i = 0; i < body.length; i++) {
          if (body[i] === '[') depth++;
          else if (body[i] === ']') depth = Math.max(0, depth - 1);
          else if (body[i] === ':' && depth === 0) {
            colonIdx = i;
            break;
          }
        }
        if (colonIdx !== -1) {
          const maleStr = body.slice(0, colonIdx);
          const femaleStr = body.slice(colonIdx + 1);
          const maleNodes = parseSub(maleStr, localFmt, false);
          const femaleNodes = parseSub(femaleStr, localFmt, false);
          subNodes.push({
            type: 'gender',
            male: maleNodes,
            female: femaleNodes,
            ...localFmt,
          });
          if (advanceOffset) {
            charOffset += Math.max(
              estimateDialogueNodesLength(maleNodes),
              estimateDialogueNodesLength(femaleNodes)
            );
          }
          continue;
        }
      }

      const params = parseParameters(token);
      const cmd = params[0] ?? '';

      // 6-char hex color code e.g. [51d4ff] or [FFFFFF]
      if (/^[0-9a-fA-F]{6}$/.test(cmd)) {
        localFmt.colorHex = cmd;
        continue;
      }

      if (cmd === '-') {
        // NGUI [-] only resets color; [f -] resets font size
        localFmt.colorHex = undefined;
        continue;
      }

      if (cmd === 'f' || cmd === 'fontSize' || cmd === 'font') {
        const sz = params[1];
        if (!sz || sz === '-') {
          localFmt.size = undefined;
        } else if (sz === 'small' || sz === 'medium' || sz === 'large' || sz === 'x-large') {
          localFmt.size = sz as DialogueTextSize;
        }
        continue;
      }

      if (cmd === 'align') {
        const al = params[1];
        if (al === 'center' || al === 'right' || al === 'left') {
          localFmt.align = al as DialogueTextAlign;
        } else {
          localFmt.align = undefined;
        }
        continue;
      }

      if (cmd === 'r' || cmd === 'sr' || cmd === 'csr') {
        subNodes.push({ type: 'newline', ...localFmt });
        continue;
      }

      if (cmd === 's' || cmd === 'speed') {
        const arg = params[1];
        subNodes.push({
          type: 'speed',
          speed: !arg || arg === '-' ? -1 : parseNum(arg, -1),
          ...localFmt,
        });
        continue;
      }

      if (cmd === '%1') {
        subNodes.push({ type: 'playerName', ...localFmt });
        if (advanceOffset) charOffset += 1;
        continue;
      }

      if (cmd === 'line' || /^line\d/.test(cmd)) {
        const len = cmd === 'line' ? parseNum(params[1]) : parseNum(cmd.slice(4));
        const clamped = Math.max(1, Math.round(len));
        subNodes.push({ type: 'line', length: clamped, ...localFmt });
        if (advanceOffset) charOffset += clamped;
        continue;
      }

      if (cmd === 'servantName') {
        const rest = inner.replace(/^servantName\s+/, '');
        const parts = rest.split(':');
        const svtId = parseInt(parts[0] ?? '0', 10) || 0;
        const hiddenName = parts[1] ?? '';
        const trueName = parts[2] ?? hiddenName;
        subNodes.push({
          type: 'hiddenName',
          svtId,
          hiddenName,
          trueName,
          ...localFmt,
        });
        if (advanceOffset) charOffset += Array.from(trueName || hiddenName).length;
        continue;
      }

      if (cmd === 'image' || cmd === 'i') {
        const [imgPart, ruby] = splitFirst(inner, ':');
        const imgName = imgPart.trim().split(/\s+/)[1] ?? '';
        if (imgName) {
          subNodes.push({
            type: 'image',
            imageUrl: getMarkImageUrl(ctx.region, imgName),
            ruby: ruby || undefined,
            ...localFmt,
          });
          if (advanceOffset) charOffset += 1;
        }
        continue;
      }

      if (cmd === 'twt' || cmd === 'wt') {
        const dur = parseNum(params[1]);
        if (dur > 0) {
          subNodes.push({ type: 'pause', durationSec: dur, ...localFmt });
        }
        continue;
      }

      if (cmd === 'wait' && params[1] === 'time') {
        const dur = parseNum(params[2]);
        if (dur > 0) {
          subNodes.push({ type: 'pause', durationSec: dur, ...localFmt });
        }
        continue;
      }

      if (KNOWN_INLINE_IGNORES.has(cmd)) {
        continue;
      }

      // Otherwise delegate inline bracket command to the unified command registry
      const parsedInline = parseRegisteredCommand(params, token, lineNumber, ctx);
      inlineCommandsOut.push(parsedInline);
      inlineTriggersOut?.push({ charOffset, command: parsedInline });
    }
    return subNodes;
  };

  nodes.push(...parseSub(raw, fmt));
  return nodes;
}

function parseSpeaker(line: string, ctx: ParseContext, lineNumber: number): ParsedSpeaker {
  const noMarker = line.slice(1);
  const { colon } = getPunctuation(ctx.region);
  let speakerCode: string | undefined;
  let name = noMarker;

  const colonIdx = noMarker.indexOf(colon);
  if (colonIdx !== -1 && colonIdx <= 6 && !noMarker.slice(0, colonIdx).includes('[')) {
    speakerCode = noMarker.slice(0, colonIdx).trim();
    name = noMarker.slice(colonIdx + colon.length);
  }

  let spot: string[] | undefined;
  const spotIdx = name.indexOf('=spot');
  if (spotIdx !== -1) {
    const spotRaw = name.slice(spotIdx + 5).trim();
    name = name.slice(0, spotIdx);
    const cleaned = spotRaw.replace(/^[\(\[]/, '').replace(/[\)\]]$/, '');
    spot = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const dummyInline: ScriptCommand[] = [];
  const nodes = parseDialogueContent(name, ctx, lineNumber, dummyInline);

  return {
    rawName: name,
    speakerCode,
    spot,
    nodes,
  };
}

interface PendingChoiceBranch {
  id: number;
  optionNodes: DialogueNode[];
  routeType?: 'none' | 'true' | 'bad';
  commands: ScriptCommand[];
  lineNumber: number;
}

export function parseScript(region: Region, scriptId: string, rawScript: string): ParsedScript {
  const cleaned = rawScript.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const { colon, questionMark, exclamationMark } = getPunctuation(region);

  const ctx: ParseContext = {
    region,
    enableFullScreen: false,
    charaGraphIds: new Set<number>(),
    unparsedCount: 0,
  };

  const commands: ScriptCommand[] = [];

  let inDialogue = false;
  let currentSpeaker: ParsedSpeaker | undefined;
  let dialogueLines: string[] = [];
  let dialogueStartLine = 0;
  let dialogueVoiceUrl: string | undefined;
  let dialogueMaleVoiceUrl: string | undefined;
  let dialogueFemaleVoiceUrl: string | undefined;

  let inChoice = false;
  let choiceBranches: PendingChoiceBranch[] = [];
  let activeChoice: PendingChoiceBranch | null = null;

  const emitCommand = (cmd: ScriptCommand) => {
    if (inChoice && activeChoice) {
      activeChoice.commands.push(cmd);
    } else {
      commands.push(cmd);
    }
  };

  const resetDialogue = () => {
    inDialogue = false;
    currentSpeaker = undefined;
    dialogueLines = [];
    dialogueVoiceUrl = undefined;
    dialogueMaleVoiceUrl = undefined;
    dialogueFemaleVoiceUrl = undefined;
  };

  const flushDialogue = (fallbackLine: number) => {
    if (!inDialogue && dialogueLines.length === 0 && !currentSpeaker) return;
    const joined = dialogueLines.join('');
    const inlineCommands: ScriptCommand[] = [];
    const inlineTriggers: InlineCommandTrigger[] = [];
    const nodes = parseDialogueContent(
      joined,
      ctx,
      dialogueStartLine || fallbackLine,
      inlineCommands,
      inlineTriggers
    );

    if (!dialogueVoiceUrl && !dialogueMaleVoiceUrl && !dialogueFemaleVoiceUrl) {
      const voiceCmd = inlineCommands.find((c) => c.type === 'VOICE');
      if (voiceCmd && voiceCmd.type === 'VOICE') {
        if (voiceCmd.femaleAssetUrl) {
          dialogueMaleVoiceUrl = voiceCmd.assetUrl;
          dialogueFemaleVoiceUrl = voiceCmd.femaleAssetUrl;
        } else {
          dialogueVoiceUrl = voiceCmd.assetUrl;
        }
      }
    }

    if (nodes.length > 0 || currentSpeaker || dialogueVoiceUrl || dialogueMaleVoiceUrl) {
      const startLine = dialogueStartLine || fallbackLine;
      emitCommand({
        type: 'DIALOGUE',
        lineNumber: startLine,
        endLineNumber: Math.max(startLine, fallbackLine),
        speaker: currentSpeaker,
        nodes,
        inlineCommands,
        inlineTriggers: inlineTriggers.length > 0 ? inlineTriggers : undefined,
        voiceUrl: dialogueVoiceUrl,
        maleVoiceUrl: dialogueMaleVoiceUrl,
        femaleVoiceUrl: dialogueFemaleVoiceUrl,
      });
    }
    resetDialogue();
  };

  const flushChoiceBlock = (lineNumber: number) => {
    if (activeChoice) {
      choiceBranches.push(activeChoice);
      activeChoice = null;
    }
    inChoice = false;
    if (choiceBranches.length === 0) return;

    const choicesCmdIndex = commands.length;
    const options: ParsedChoiceOption[] = [];
    const optionLineNumbers = choiceBranches.map((b) => b.lineNumber);
    commands.push({
      type: 'CHOICES',
      lineNumber: optionLineNumbers[0] ?? lineNumber,
      optionLineNumbers,
      options,
    });

    const jumpIndices: number[] = [];
    for (const branch of choiceBranches) {
      const targetPc = commands.length;
      options.push({
        id: branch.id,
        optionNodes: branch.optionNodes,
        targetPc,
        routeType: branch.routeType,
      });
      for (const c of branch.commands) {
        commands.push(c);
      }
      jumpIndices.push(commands.length);
      commands.push({ type: 'JUMP', lineNumber: branch.lineNumber, targetPc: -1 });
    }

    const afterChoicePc = commands.length;
    for (const jIdx of jumpIndices) {
      const jCmd = commands[jIdx];
      if (jCmd && jCmd.type === 'JUMP') {
        jCmd.targetPc = afterChoicePc;
      }
    }

    const choicesCmd = commands[choicesCmdIndex];
    if (choicesCmd && choicesCmd.type === 'CHOICES') {
      choicesCmd.options = options;
    }

    choiceBranches = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.startsWith('//') || line.startsWith('＄')) {
      continue;
    }

    if (line.includes('wait voiceCancel')) {
      const inlineCommands: ScriptCommand[] = [];
      const inlineTriggers: InlineCommandTrigger[] = [];
      const startLine = dialogueStartLine || i + 1;
      const joined = dialogueLines.length > 0 ? [...dialogueLines, line].join('') : line;
      const nodes = parseDialogueContent(joined, ctx, i + 1, inlineCommands, inlineTriggers);
      if (!dialogueVoiceUrl && !dialogueMaleVoiceUrl && !dialogueFemaleVoiceUrl) {
        const voiceCmd = inlineCommands.find((c) => c.type === 'VOICE');
        if (voiceCmd && voiceCmd.type === 'VOICE') {
          if (voiceCmd.femaleAssetUrl) {
            dialogueMaleVoiceUrl = voiceCmd.assetUrl;
            dialogueFemaleVoiceUrl = voiceCmd.femaleAssetUrl;
          } else {
            dialogueVoiceUrl = voiceCmd.assetUrl;
          }
        }
      }
      emitCommand({
        type: 'DIALOGUE',
        lineNumber: startLine,
        endLineNumber: i + 1,
        speaker: currentSpeaker,
        nodes,
        inlineCommands,
        inlineTriggers: inlineTriggers.length > 0 ? inlineTriggers : undefined,
        voiceUrl: dialogueVoiceUrl,
        maleVoiceUrl: dialogueMaleVoiceUrl,
        femaleVoiceUrl: dialogueFemaleVoiceUrl,
      });
      resetDialogue();
      dialogueStartLine = 0;
      continue;
    }

    const firstChar = line[0];

    if (firstChar === '＠') {
      if (dialogueLines.length > 0) {
        flushDialogue(i + 1);
      }
      inDialogue = true;
      dialogueStartLine = i + 1;
      currentSpeaker = parseSpeaker(line, ctx, i + 1);
      continue;
    }

    if (firstChar === questionMark || firstChar === '？') {
      const secondChar = line[1];
      if (secondChar === exclamationMark || secondChar === '！') {
        if (dialogueLines.length > 0) flushDialogue(i + 1);
        flushChoiceBlock(i + 1);
        continue;
      }

      if (dialogueLines.length > 0) flushDialogue(i + 1);

      const activeColon = line.includes(colon) ? colon : '：';
      const [routeDetail, optionText] = splitFirst(line.slice(1), activeColon);
      const choiceId = parseInt(routeDetail.split(',')[0] ?? '1', 10) || 1;
      let routeType: 'none' | 'true' | 'bad' | undefined;
      if (routeDetail.includes(',')) {
        const parts = routeDetail.split(',');
        if (parts[3] === 'trueRoute') routeType = 'true';
        else if (parts[3] === 'badRoute') routeType = 'bad';
        else routeType = 'none';
      }

      if (activeChoice) {
        choiceBranches.push(activeChoice);
      }
      inChoice = true;
      const dummyInline: ScriptCommand[] = [];
      activeChoice = {
        id: choiceId,
        optionNodes: parseDialogueContent(optionText, ctx, i + 1, dummyInline),
        routeType,
        commands: [],
        lineNumber: i + 1,
      };
      continue;
    }

    if (firstChar === '[') {
      const params = parseParameters(line);
      const head = params[0] ?? '';

      if (head === 'k' || head === 'q' || head === 'page') {
        flushDialogue(i + 1);
        continue;
      }

      if (head === 'tVoice') {
        dialogueVoiceUrl = getTVoiceAssetUrl(ctx.region, params[1] ?? '', params[2] ?? '');
        continue;
      }

      if (head === 'tVoiceUser') {
        dialogueMaleVoiceUrl = getTVoiceAssetUrl(ctx.region, params[1] ?? '', params[2] ?? '');
        dialogueFemaleVoiceUrl = getTVoiceAssetUrl(ctx.region, params[3] ?? '', params[4] ?? '');
        continue;
      }

      const isPureSingleBracket =
        line.endsWith(']') && splitTokens(line).length === 1 && !/^[0-9a-fA-F]{6}$/.test(head);

      if (inDialogue && !isPureSingleBracket) {
        if (dialogueStartLine === 0) dialogueStartLine = i + 1;
        dialogueLines.push(line);
        if (line.endsWith('[k]') || line.endsWith('[q]') || line.endsWith('[page]')) {
          flushDialogue(i + 1);
        }
        continue;
      }

      if (
        !inDialogue &&
        (/^[0-9a-fA-F]{6}$/.test(head) ||
          line.startsWith('[#') ||
          line.startsWith('[&') ||
          head === '%1' ||
          head === 'line' ||
          /^line\d/.test(head) ||
          head === 'f' ||
          head === 'font' ||
          head === 'fontSize' ||
          head === 'align' ||
          head === 'servantName' ||
          head === 'i' ||
          head === 'image')
      ) {
        inDialogue = true;
        dialogueStartLine = i + 1;
        dialogueLines.push(line);
        if (line.endsWith('[k]') || line.endsWith('[q]') || line.endsWith('[page]')) {
          flushDialogue(i + 1);
        }
        continue;
      }

      if (inDialogue && isPureSingleBracket) {
        if (
          head === 'r' ||
          head === 'sr' ||
          head === 'csr' ||
          head === '-' ||
          head === 's' ||
          head === 'speed' ||
          head === 'twt' ||
          head === 'line' ||
          /^line\d/.test(head) ||
          head === '%1' ||
          head === 'f' ||
          head === 'font' ||
          head === 'fontSize' ||
          head === 'align' ||
          head === 'image' ||
          head === 'i' ||
          head === 'servantName' ||
          line.startsWith('[#') ||
          line.startsWith('[&')
        ) {
          dialogueLines.push(line);
          continue;
        }
      }

      emitCommand(parseRegisteredCommand(params, line, i + 1, ctx));
      continue;
    }

    if (!inDialogue) {
      inDialogue = true;
      dialogueStartLine = i + 1;
    }
    dialogueLines.push(line);
    if (line.endsWith('[k]') || line.endsWith('[q]') || line.endsWith('[page]')) {
      flushDialogue(i + 1);
    }
  }

  if (dialogueLines.length > 0) {
    flushDialogue(lines.length);
  }
  if (inChoice) {
    flushChoiceBlock(lines.length);
  }

  const labels: Record<string, number> = {};
  const ifStack: Array<{ elseIdx?: number }> = [];
  for (let idx = 0; idx < commands.length; idx++) {
    const c = commands[idx];
    if (c.type === 'LABEL' && c.name) {
      labels[c.name] = idx;
    } else if (c.type === 'IF_CLEAR') {
      ifStack.push({});
    } else if (c.type === 'ELSE') {
      if (ifStack.length > 0) {
        ifStack[ifStack.length - 1].elseIdx = idx;
      } else {
        ifStack.push({ elseIdx: idx });
      }
    } else if (c.type === 'END_IF' && ifStack.length > 0) {
      const frame = ifStack.pop()!;
      if (frame.elseIdx !== undefined) {
        const elseCmd = commands[frame.elseIdx];
        if (elseCmd && elseCmd.type === 'ELSE') {
          elseCmd.endIfPc = idx + 1;
        }
      }
    }
  }

  return {
    region,
    scriptId,
    rawLines: lines,
    commands,
    labels,
    charaGraphIds: Array.from(ctx.charaGraphIds),
    unparsedCount: ctx.unparsedCount,
  };
}
