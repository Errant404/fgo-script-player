import type { Region } from '../types/atlas';
import {
  ASSET_HOST,
  getBackgroundAssetUrl,
  getBgmAssetUrl,
  getCharaFigureMergedUrl,
  getEquipAssetUrl,
  getImageAssetUrl,
  getMarkImageUrl,
  getMovieAssetUrl,
  getSoundEffectUrl,
  getTVoiceAssetUrl,
  getVoiceAssetUrl,
} from '../services/atlasApi';
import type {
  DialogueFormat,
  DialogueNode,
  DialogueTextAlign,
  DialogueTextSize,
  ParsedChoiceOption,
  ParsedScript,
  ParsedSpeaker,
  ScriptCommand,
  ScriptPosition,
} from './types';

const POSITION_LIST: ScriptPosition[] = [
  { x: -256, y: 0 },
  { x: 0, y: 0 },
  { x: 256, y: 0 },
  { x: -438, y: 0 },
  { x: -512, y: 0 },
  { x: 438, y: 0 },
  { x: 512, y: 0 },
];

function getPunctuation(region: Region) {
  if (region === 'KR') {
    return { colon: ':', questionMark: '?', exclamationMark: '!' };
  }
  return { colon: '：', questionMark: '？', exclamationMark: '！' };
}

function parsePosition(posStr?: string): ScriptPosition {
  if (!posStr) return { x: 0, y: 0 };
  if (posStr.includes(',')) {
    const [xs, ys] = posStr.split(',');
    const x = parseFloat(xs);
    const y = parseFloat(ys);
    return {
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
    };
  }
  const idx = parseInt(posStr, 10);
  if (Number.isFinite(idx) && POSITION_LIST[idx]) {
    return { ...POSITION_LIST[idx] };
  }
  return { x: 0, y: 0 };
}

function parseNum(val: string | undefined, fallback = 0): number {
  if (val === undefined) return fallback;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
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

interface ParseContext {
  region: Region;
  enableFullScreen: boolean;
  charaGraphIds: Set<number>;
  unparsedCount: number;
}

const KNOWN_INLINE_IGNORES = new Set(['k', 'q', 'page', 'c', 'g', 't', 'l', 'clear']);
const UNIMPLEMENTED_INLINE_WAITS = new Set(['wait', 'wt', 'twt']);

function parseDialogueContent(
  raw: string,
  ctx: ParseContext,
  lineNumber: number,
  inlineCommandsOut: ScriptCommand[]
): DialogueNode[] {
  const nodes: DialogueNode[] = [];
  const fmt: DialogueFormat = {};

  const parseSub = (text: string, inheritedFmt: DialogueFormat): DialogueNode[] => {
    const subNodes: DialogueNode[] = [];
    const localFmt: DialogueFormat = { ...inheritedFmt };
    for (const token of splitTokens(text)) {
      if (!token.startsWith('[') || !token.endsWith(']')) {
        subNodes.push({ type: 'text', text: token, ...localFmt });
        continue;
      }

      const inner = token.slice(1, -1);

      // Ruby: [#base:ruby]
      if (inner.startsWith('#')) {
        const body = inner.slice(1);
        const [base, ruby] = splitFirst(body, ':');
        subNodes.push({ type: 'ruby', text: base, ruby: ruby || '', ...localFmt });
        continue;
      }

      // Gender ternary: [&male:female]
      if (inner.startsWith('&') && inner.includes(':')) {
        const body = inner.slice(1);
        // Split on top-level colon (not inside nested brackets)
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
          subNodes.push({
            type: 'gender',
            male: parseSub(maleStr, localFmt),
            female: parseSub(femaleStr, localFmt),
            ...localFmt,
          });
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
        localFmt.colorHex = undefined;
        localFmt.size = undefined;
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
        subNodes.push({
          type: 'speed',
          speed: params[1] === '-' ? -1 : parseNum(params[1], 1),
          ...localFmt,
        });
        inlineCommandsOut.push({
          type: 'NOOP',
          lineNumber,
          name: cmd,
          args: params.slice(1),
          gap: {
            level: 'unimplemented',
            name: `inline:${cmd}`,
            reason: 'Typewriter text speed control not implemented',
          },
        });
        continue;
      }

      if (cmd === '%1') {
        subNodes.push({ type: 'playerName', ...localFmt });
        continue;
      }

      if (cmd === 'line' || /^line\d/.test(cmd)) {
        const len = cmd === 'line' ? parseNum(params[1]) : parseNum(cmd.slice(4));
        subNodes.push({ type: 'line', length: Math.max(1, Math.round(len)), ...localFmt });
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
        }
        continue;
      }

      if (UNIMPLEMENTED_INLINE_WAITS.has(cmd)) {
        inlineCommandsOut.push({
          type: 'NOOP',
          lineNumber,
          name: cmd,
          args: params.slice(1),
          gap: {
            level: 'unimplemented',
            name: `inline:${cmd}`,
            reason: 'Mid-dialogue typewriter pause not implemented',
          },
        });
        continue;
      }

      if (KNOWN_INLINE_IGNORES.has(cmd)) {
        continue;
      }

      // Otherwise treat as inline bracket command (e.g. [se ...], [charaFace ...], [shake ...], [voice ...])
      const inlineCmd = parseBracketCommand(params, token, lineNumber, ctx);
      inlineCommandsOut.push(inlineCmd);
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

  // Only split on colon if it looks like a speakerCode prefix (short, no brackets)
  const colonIdx = noMarker.indexOf(colon);
  if (colonIdx !== -1 && colonIdx <= 6 && !noMarker.slice(0, colonIdx).includes('[')) {
    speakerCode = noMarker.slice(0, colonIdx).trim();
    name = noMarker.slice(colonIdx + colon.length);
  }

  let spot: string[] | undefined;
  const spotIdx = name.indexOf('=spot');
  if (spotIdx !== -1) {
    const spotRaw = name.slice(spotIdx + 5);
    name = name.slice(0, spotIdx);
    const cleaned = spotRaw.replace(/^\(/, '').replace(/\)$/, '');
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

function normalizeColor(c: string | undefined): string {
  if (!c) return '#000000';
  const low = c.toLowerCase();
  if (low === 'black') return '#000000';
  if (low === 'white') return '#ffffff';
  if (low === 'red') return '#cc1111';
  if (low === 'blue') return '#1133aa';
  if (/^[0-9a-f]{6}$/i.test(low)) return `#${low}`;
  if (/^#[0-9a-f]{6}$/i.test(low)) return low;
  return '#000000';
}

function parseBracketCommand(
  params: string[],
  raw: string,
  lineNumber: number,
  ctx: ParseContext
): ScriptCommand {
  const cmd = params[0] ?? '';

  switch (cmd) {
    case 'enableFullScreen':
      ctx.enableFullScreen = true;
      return { type: 'ENABLE_FULL_SCREEN', lineNumber };

    case 'scene': {
      const bgId = params[1] ?? '';
      const crossFadeSec = params[3] !== undefined ? parseNum(params[3]) : undefined;
      return {
        type: 'SCENE',
        lineNumber,
        bgId,
        assetUrl: getBackgroundAssetUrl(ctx.region, bgId, ctx.enableFullScreen),
        crossFadeSec,
        gap:
          crossFadeSec && crossFadeSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:crossFade`,
                reason: 'Switches background immediately (no cross-fade blend)',
              }
            : undefined,
      };
    }

    case 'masterScene': {
      const maleBg = params[1] ?? '';
      const femaleBg = params[2] ?? maleBg;
      const crossFadeSec = params[3] !== undefined ? parseNum(params[3]) : undefined;
      return {
        type: 'SCENE',
        lineNumber,
        bgId: maleBg,
        assetUrl: getBackgroundAssetUrl(ctx.region, maleBg, ctx.enableFullScreen),
        femaleAssetUrl: getBackgroundAssetUrl(ctx.region, femaleBg, ctx.enableFullScreen),
        crossFadeSec,
        gap:
          crossFadeSec && crossFadeSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:crossFade`,
                reason: 'Switches background immediately (no cross-fade blend)',
              }
            : undefined,
      };
    }

    case 'bScene': {
      // Branching scene list e.g. [bScene 106000：05000000,...,106000] -> use first/default bgId
      const rawArg = params[1] ?? '';
      const segments = rawArg.split(',');
      const fallbackBg = (segments[segments.length - 1] ?? '').split(/[：:]/)[0] || '';
      return {
        type: 'SCENE',
        lineNumber,
        bgId: fallbackBg,
        assetUrl: getBackgroundAssetUrl(ctx.region, fallbackBg, ctx.enableFullScreen),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Uses default fallback background (no quest-clear scene selection)',
        },
      };
    }

    case 'charaSet': {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'CHARA_SET',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        baseFace: parseInt(params[3] ?? '1', 10) || 0,
        baseName: params[4] ?? '',
      };
    }

    case 'masterSet': {
      const maleId = parseInt(params[2] ?? '0', 10) || 0;
      const femaleId = parseInt(params[3] ?? '0', 10) || maleId;
      if (maleId > 0) ctx.charaGraphIds.add(maleId);
      if (femaleId > 0) ctx.charaGraphIds.add(femaleId);
      return {
        type: 'CHARA_SET',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId: maleId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        femaleCharaGraphId: femaleId,
        femaleAssetUrl: getCharaFigureMergedUrl(ctx.region, params[3] ?? params[2] ?? '0'),
        baseFace: parseInt(params[4] ?? '0', 10) || 0,
        baseName: params[5] ?? '',
      };
    }

    case 'imageChange': {
      const imageName = params[2] ?? '';
      return {
        type: 'IMAGE_CHANGE',
        lineNumber,
        code: params[1] ?? '',
        imageName,
        assetUrl: getImageAssetUrl(ctx.region, imageName),
        durationSec: parseNum(params[4]),
      };
    }

    case 'imageSet':
    case 'verticalImageSet':
    case 'horizontalImageSet':
    case 'masterImageSet': {
      const variant =
        cmd === 'verticalImageSet'
          ? 'vertical'
          : cmd === 'horizontalImageSet'
            ? 'horizontal'
            : 'normal';
      const imageName = params[2] ?? '';
      const femaleImageName = cmd === 'masterImageSet' ? params[3] : undefined;
      return {
        type: 'IMAGE_SET',
        lineNumber,
        code: params[1] ?? '',
        imageName,
        assetUrl: getImageAssetUrl(ctx.region, imageName),
        femaleAssetUrl: femaleImageName
          ? getImageAssetUrl(ctx.region, femaleImageName)
          : undefined,
        variant,
        gap:
          variant !== 'normal'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Rendered as static image (no vertical/horizontal strip layout)',
              }
            : undefined,
      };
    }

    case 'equipSet':
      return {
        type: 'EQUIP_SET',
        lineNumber,
        code: params[1] ?? '',
        equipId: params[2] ?? '',
        assetUrl: getEquipAssetUrl(ctx.region, params[2] ?? ''),
        baseFace: parseInt(params[3] ?? '0', 10) || 0,
        baseName: params[4] ?? '',
      };

    case 'sceneSet': {
      const bgId = params[2] ?? '';
      return {
        type: 'SCENE_SET',
        lineNumber,
        code: params[1] ?? '',
        bgId,
        assetUrl: getBackgroundAssetUrl(ctx.region, bgId, ctx.enableFullScreen),
        baseFace: parseInt(params[3] ?? '1', 10) || 1,
      };
    }

    case 'charaChange': {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      const durationSec = parseNum(params[5]);
      return {
        type: 'CHARA_CHANGE',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        baseFace: parseInt(params[3] ?? '1', 10) || 0,
        durationSec,
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Swaps sprite immediately (no fade transition between figures)',
              }
            : undefined,
      };
    }

    case 'charaCrossFade': {
      const charaGraphId = parseInt(params[2] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'CHARA_CROSS_FADE',
        lineNumber,
        code: params[1] ?? '',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[2] ?? '0'),
        baseFace: parseInt(params[3] ?? '1', 10) || 0,
        durationSec: parseNum(params[4]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Swaps sprite immediately (no dual-layer cross-fade blend)',
        },
      };
    }

    case 'charaTalk': {
      const target = params[1] ?? '';
      if (target === 'on' || target === 'off' || target === 'depthOn' || target === 'depthOff') {
        return { type: 'CHARA_TALK_TOGGLE', lineNumber, toggle: target };
      }
      return { type: 'CHARA_TALK', lineNumber, code: target };
    }

    case 'charaFace':
      return {
        type: 'CHARA_FACE',
        lineNumber,
        code: params[1] ?? '',
        face: parseInt(params[2] ?? '0', 10) || 0,
      };

    case 'charaFaceFade':
      return {
        type: 'CHARA_FACE',
        lineNumber,
        code: params[1] ?? '',
        face: parseInt(params[2] ?? '0', 10) || 0,
        durationSec: parseNum(params[3]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Switches expression immediately (no face cross-fade)',
        },
      };

    case 'charaFilter': {
      const filter = params[2] ?? 'normal';
      return {
        type: 'CHARA_FILTER',
        lineNumber,
        code: params[1] ?? '',
        filter,
        colorHex: params[3],
        gap:
          filter !== 'normal' && filter !== 'silhouette'
            ? {
                level: 'degraded',
                name: `charaFilter:${filter}`,
                reason: 'Only silhouette character filter is rendered',
              }
            : undefined,
      };
    }

    case 'charaShadow':
      return {
        type: 'CHARA_FILTER',
        lineNumber,
        code: params[1] ?? '',
        filter: params[2] === 'true' ? 'silhouette' : 'normal',
      };

    case 'charaFadein':
    case 'charaFadeinFSL':
    case 'charaFadeinFSR':
    case 'charaFadeinFSSideL':
    case 'charaFadeinFSSideR':
    case 'charaFadeinFSLNotNotch':
    case 'charaFadeinFSRNotNotch':
      return {
        type: 'CHARA_FADE_IN',
        lineNumber,
        code: params[1] ?? '',
        durationSec: parseNum(params[2]),
        position: params[3] !== undefined ? parsePosition(params[3]) : undefined,
        fsOffset:
          cmd.includes('FSL') || cmd.includes('SideL')
            ? 'left'
            : cmd.includes('FSR') || cmd.includes('SideR')
              ? 'right'
              : undefined,
      };

    case 'charaFadeout':
    case 'charaCutout':
    case 'charaCutStop':
      return {
        type: 'CHARA_FADE_OUT',
        lineNumber,
        code: params[1] ?? '',
        durationSec: parseNum(params[2]),
        gap:
          cmd !== 'charaFadeout'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Fallback to plain fade-out (no cut-in mask exit)',
              }
            : undefined,
      };

    case 'charaClear':
      return {
        type: 'CHARA_CLEAR',
        lineNumber,
        code: params[1] ?? '',
      };

    case 'charaFadeTime':
    case 'charaFadeTimeLoop':
    case 'charaFadeTimeLoopStop':
      return {
        type: 'CHARA_FADE_TIME',
        lineNumber,
        code: params[1] ?? '',
        durationSec: parseNum(params[2]),
        alpha: cmd === 'charaFadeTimeLoopStop' ? 1 : parseNum(params[3], 1),
        gap:
          cmd !== 'charaFadeTime'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Sets static opacity (no looping alpha pulse)',
              }
            : undefined,
      };

    case 'charaMove':
    case 'charaMoveFSL':
    case 'charaMoveFSR':
    case 'charaMoveFSSideL':
    case 'charaMoveFSSideR':
    case 'charaMoveEase':
    case 'charaMoveEaseFSL':
    case 'charaMoveEaseFSR':
    case 'charaMoveEaseFSSideL':
    case 'charaMoveEaseFSSideR':
    case 'charaMoveReturn':
    case 'charaMoveReturnFSL':
    case 'charaMoveReturnFSR':
    case 'charaMoveReturnFSSideL':
    case 'charaMoveReturnFSSideR':
    case 'charaMoveReturnEase':
    case 'charaMoveReturnEaseFSL':
    case 'charaMoveReturnEaseFSR':
    case 'charaMoveReturnEaseFSSideL':
    case 'charaMoveReturnEaseFSSideR':
    case 'charaReturn':
      return {
        type: 'CHARA_MOVE',
        lineNumber,
        code: params[1] ?? '',
        position: parsePosition(params[2]),
        durationSec: parseNum(params[3]),
        fsOffset:
          cmd.includes('FSL') || cmd.includes('SideL')
            ? 'left'
            : cmd.includes('FSR') || cmd.includes('SideR')
              ? 'right'
              : undefined,
        isReturn: cmd.includes('Return'),
        gap: cmd.includes('Return')
          ? {
              level: 'degraded',
              name: cmd,
              reason: 'No bounce-back animation (keeps original position)',
            }
          : cmd.includes('Ease')
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Uses generic CSS ease (ignores custom Unity easing curve)',
              }
            : undefined,
      };

    case 'charaPut':
    case 'charaPutFSL':
    case 'charaPutFSR':
    case 'charaPutFSSideL':
    case 'charaPutFSSideR':
    case 'charaPutFSLNotNotch':
    case 'charaPutFSRNotNotch':
      return {
        type: 'CHARA_PUT',
        lineNumber,
        code: params[1] ?? '',
        position: parsePosition(params[2]),
        fsOffset:
          cmd.includes('FSL') || cmd.includes('SideL')
            ? 'left'
            : cmd.includes('FSR') || cmd.includes('SideR')
              ? 'right'
              : undefined,
      };

    case 'charaScale':
    case 'charaMoveScale':
    case 'charaMoveScaleEase':
      return {
        type: 'CHARA_SCALE',
        lineNumber,
        code: params[1] ?? '',
        scale: parseNum(params[2], 1),
        durationSec: cmd === 'charaScale' ? 0 : parseNum(params[3]),
        gap:
          cmd === 'charaMoveScaleEase'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Uses generic CSS ease (ignores custom Unity easing curve)',
              }
            : undefined,
      };

    case 'charaDepth':
      return {
        type: 'CHARA_DEPTH',
        lineNumber,
        code: params[1] ?? '',
        depth: parseNum(params[2]),
      };

    case 'charaFlip': {
      const dir = params[2] ?? '';
      return {
        type: 'CHARA_FLIP',
        lineNumber,
        code: params[1] ?? '',
        flipX: dir === 'H' || dir === '1' || dir === 'true',
        gap:
          dir === 'V'
            ? {
                level: 'unimplemented',
                name: 'charaFlip:V',
                reason: 'Vertical character flip not implemented (only horizontal flip)',
              }
            : undefined,
      };
    }

    case 'charaRollAxis': {
      const axis = (params[2] ?? '').toLowerCase();
      const angle = parseNum(params[3]);
      if (axis === 'y') {
        return {
          type: 'CHARA_FLIP',
          lineNumber,
          code: params[1] ?? '',
          flipX: Math.abs(angle % 360) >= 90 && Math.abs(angle % 360) <= 270,
        };
      }
      return {
        type: 'CHARA_ROLL',
        lineNumber,
        code: params[1] ?? '',
        angle,
        durationSec: parseNum(params[4]),
        gap:
          axis === 'x'
            ? {
                level: 'degraded',
                name: 'charaRollAxis:x',
                reason: 'Mapped to 2D Z-rotation (no 3D X-axis flip)',
              }
            : undefined,
      };
    }

    case 'charaRoll':
    case 'charaRollMove':
    case 'charaRollMoveEx':
    case 'charaRollAxisLoopStop':
      return {
        type: 'CHARA_ROLL',
        lineNumber,
        code: params[1] ?? '',
        angle: cmd === 'charaRollAxisLoopStop' ? 0 : parseNum(params[2]),
        durationSec: parseNum(params[3]),
        gap:
          cmd === 'charaRollMoveEx' || cmd === 'charaRollAxisLoopStop'
            ? {
                level: 'degraded',
                name: cmd,
                reason:
                  cmd === 'charaRollMoveEx'
                    ? 'Ignores pivot/easing parameters in extended roll'
                    : 'Resets rotation to 0 (no continuous axis loop)',
              }
            : undefined,
      };

    case 'charaAttack':
      // [charaAttack <code> <easing> <x,y> <duration>]
      return {
        type: 'CHARA_MOVE',
        lineNumber,
        code: params[1] ?? '',
        position: parsePosition(params[3]),
        durationSec: parseNum(params[4]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Uses generic CSS ease (ignores custom Unity easing curve)',
        },
      };

    case 'charaShake':
    case 'charaShakeStop':
    case 'charaRelativeLoopMove':
    case 'charaRelativeLoopMoveEase':
    case 'charaRelativeLoopMoveStop':
      return {
        type: 'CHARA_SHAKE',
        lineNumber,
        code: params[1] ?? '',
        power: parseNum(params[2]),
        durationSec: parseNum(params[5] ?? params[4]),
        stop: cmd.endsWith('Stop'),
        gap: cmd.startsWith('charaRelativeLoopMove')
          ? {
              level: 'degraded',
              name: cmd,
              reason: 'Fallback to shake (no relative loop movement)',
            }
          : cmd === 'charaShakeStop'
            ? {
                level: 'unimplemented',
                name: cmd,
                reason: 'Fixed-duration CSS shake cannot be stopped early',
              }
            : {
                level: 'degraded',
                name: cmd,
                reason: 'Fixed CSS keyframe shake (ignores duration/power parameters)',
              },
      };

    case 'charaLayer': {
      const isSubCameraLayer =
        params[2] === 'sub' ||
        params.some((p) => p.startsWith('#'));
      const isNormalLayer = params[2] === 'normal';
      const subTarget = isSubCameraLayer
        ? (params.find((p) => p.startsWith('#')) ?? 'sub')
        : isNormalLayer
          ? ''
          : undefined;
      return {
        type: 'CHARA_LAYER',
        lineNumber,
        parentCode: !isSubCameraLayer && !isNormalLayer && params[2] ? params[1] : undefined,
        childCode: isSubCameraLayer || isNormalLayer ? (params[1] ?? '') : (params[2] ?? params[1] ?? ''),
        subCameraLayer: subTarget,
        gap: isSubCameraLayer
          ? {
              level: 'unimplemented',
              name: 'charaLayer:sub',
              reason: 'Sub-camera layer assignment not implemented',
            }
          : undefined,
      };
    }

    case 'charaSpecialEffect':
    case 'charaSpecialEffectStop':
      return {
        type: 'CHARA_SPECIAL_EFFECT',
        lineNumber,
        code: params[1] ?? '',
        effect: cmd === 'charaSpecialEffectStop' ? '' : (params[2] ?? ''),
        durationSec: parseNum(params[4] ?? params[3]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Fallback to show/hide (no Unity dissolve/particle shader)',
        },
      };

    case 'charaCutin':
    case 'charaCutinPause':
      return {
        type: 'CHARA_CUT_IN',
        lineNumber,
        code: params[1] ?? '',
        effect: params[2] ?? 'leftToRight',
        durationSec: parseNum(params[3]),
        pause: cmd === 'charaCutinPause',
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Fallback to show (no cut-in mask animation)',
        },
      };

    case 'charaEffect':
    case 'charaBackEffect':
    case 'charaEffectEdgeBlur':
    case 'charaEffectEdgeBlurPause':
    case 'charaEffectEdgeBlurStart':
    case 'charaEffectPause':
    case 'charaEffectStart':
    case 'charaMask':
      return {
        type: 'CHARA_EFFECT',
        lineNumber,
        code: params[1] ?? '',
        effect: params[2] ?? cmd,
        stop: false,
        gap: {
          level: 'unimplemented',
          name: cmd,
          reason: 'Unity character effect/shader not rendered',
        },
      };

    case 'charaEffectStop':
    case 'charaEffectDestroy':
    case 'charaBackEffectStop':
    case 'charaBackEffectDestroy':
    case 'charaEffectEdgeBlurStop':
    case 'charaEffectEdgeBlurDestroy':
      return {
        type: 'CHARA_EFFECT',
        lineNumber,
        code: params[1] ?? '',
        effect: params[2] ?? '',
        stop: true,
        gap: {
          level: 'unimplemented',
          name: cmd,
          reason: 'Unity character effect/shader not rendered',
        },
      };

    case 'communicationChara':
    case 'communicationCharaLoop': {
      // [communicationChara <charaId> <positionIndex> <face> ...]
      const charaGraphId = parseInt(params[1] ?? '0', 10) || 0;
      if (charaGraphId > 0) ctx.charaGraphIds.add(charaGraphId);
      return {
        type: 'COMM_CHARA',
        lineNumber,
        action: 'show',
        charaGraphId,
        assetUrl: getCharaFigureMergedUrl(ctx.region, params[1] ?? '0'),
        position: params[2] !== undefined ? parsePosition(params[2]) : { x: 0, y: 0 },
        face: parseInt(params[3] ?? '0', 10) || 0,
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Rendered as semi-transparent sprite (no hologram frame/scanline shader)',
        },
      };
    }

    case 'communicationCharaFace':
      return {
        type: 'COMM_CHARA',
        lineNumber,
        action: 'face',
        face: parseInt(params[1] ?? '0', 10) || 0,
      };

    case 'communicationCharaClear':
    case 'communicationCharaStop':
      return {
        type: 'COMM_CHARA',
        lineNumber,
        action: 'clear',
      };

    case 'fadeout':
    case 'maskout':
    case 'endFade':
      return {
        type: 'FADE',
        lineNumber,
        direction: 'out',
        color: normalizeColor(params[1]),
        durationSec: parseNum(params[2]),
        gap:
          cmd === 'maskout'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Fallback to solid color fade (no mask shape)',
              }
            : undefined,
      };

    case 'fadein':
    case 'maskin':
      return {
        type: 'FADE',
        lineNumber,
        direction: 'in',
        color: normalizeColor(params[1]),
        durationSec: parseNum(params[2]),
        gap:
          cmd === 'maskin'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Fallback to solid color fade (no mask shape)',
              }
            : undefined,
      };

    case 'fadeMove':
      return {
        type: 'OVERLAY',
        lineNumber,
        color: normalizeColor(params[1]),
        alpha: parseNum(params[3]),
        durationSec: parseNum(params[2]),
      };

    case 'wipeout':
    case 'wipeFilter':
      return {
        type: 'WIPE',
        lineNumber,
        direction: 'out',
        style: params[1] ?? 'leftToRight',
        durationSec: parseNum(params[2]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Fallback to black fade (no directional/shape wipe)',
        },
      };

    case 'wipein':
    case 'wipeOff':
      return {
        type: 'WIPE',
        lineNumber,
        direction: 'in',
        style: params[1] ?? 'leftToRight',
        durationSec: parseNum(params[2]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Fallback to black fade (no directional/shape wipe)',
        },
      };

    case 'flashin':
      return {
        type: 'FLASH',
        lineNumber,
        color: normalizeColor(params[3] ?? 'white'),
        durationSec: parseNum(params[2]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Fixed CSS flash animation (ignores exact duration/curve)',
        },
      };

    case 'flashout':
    case 'flashOff':
      return {
        type: 'FADE',
        lineNumber,
        direction: 'in',
        color: '#ffffff',
        durationSec: parseNum(params[1]),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Mapped to white fade-in (no sustained flash clear)',
        },
      };

    case 'overlayFadein':
      return {
        type: 'OVERLAY',
        lineNumber,
        color: normalizeColor(params[3] ?? 'black'),
        alpha: parseNum(params[2]),
        durationSec: parseNum(params[1]),
      };

    case 'overlayFadeout':
      return {
        type: 'OVERLAY',
        lineNumber,
        color: '#000000',
        alpha: 0,
        durationSec: parseNum(params[1]),
      };

    case 'shake':
    case 'shakeStop':
    case 'messageShake':
    case 'messageShakeStop':
      return {
        type: 'SHAKE',
        lineNumber,
        durationSec: parseNum(params[1]),
        power: parseNum(params[3] ?? params[2]),
        stop: cmd.endsWith('Stop'),
        gap: cmd.startsWith('messageShake')
          ? {
              level: 'degraded',
              name: cmd,
              reason: 'Shakes whole stage instead of dialogue box only',
            }
          : cmd === 'shakeStop'
            ? {
                level: 'unimplemented',
                name: cmd,
                reason: 'Fixed-duration CSS shake cannot be stopped early',
              }
            : {
                level: 'degraded',
                name: cmd,
                reason: 'Fixed CSS keyframe shake (ignores duration/power parameters)',
              },
      };

    case 'cameraMove': {
      // [cameraMove <duration> <x,y> <scale>]
      const pos = parsePosition(params[2]);
      return {
        type: 'CAMERA_MOVE',
        lineNumber,
        durationSec: parseNum(params[1]),
        x: pos.x,
        y: pos.y,
        scale: parseNum(params[3], 1),
      };
    }

    case 'cameraMoveEase': {
      // [cameraMoveEase <x,y> <duration> <easing> <scale>]
      const pos = parsePosition(params[1]);
      return {
        type: 'CAMERA_MOVE',
        lineNumber,
        x: pos.x,
        y: pos.y,
        durationSec: parseNum(params[2]),
        scale: parseNum(params[4], 1),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Uses generic CSS ease (ignores custom Unity easing curve)',
        },
      };
    }

    case 'cameraHome':
      return {
        type: 'CAMERA_HOME',
        lineNumber,
        durationSec: parseNum(params[1]),
      };

    case 'cameraRoll':
    case 'cameraRollMove':
      return {
        type: 'CAMERA_HOME',
        lineNumber,
        durationSec: parseNum(params[1]),
        gap: {
          level: 'unimplemented',
          name: cmd,
          reason: 'Camera rotation not implemented (falls back to cameraHome)',
        },
      };

    case 'cameraFilter': {
      const filter = params[1] ?? 'normal';
      return {
        type: 'CAMERA_FILTER',
        lineNumber,
        filter,
        gap:
          filter !== 'normal' && filter !== 'gray'
            ? {
                level: 'degraded',
                name: `cameraFilter:${filter}`,
                reason: 'Only grayscale camera filter is rendered',
              }
            : undefined,
      };
    }

    case 'blur': {
      const durationSec = parseNum(params[2]);
      return {
        type: 'BLUR',
        lineNumber,
        amount: parseNum(params[3] ?? params[2]),
        durationSec,
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Applies blur immediately (no gradual blur transition)',
              }
            : undefined,
      };
    }

    case 'blurOff': {
      const durationSec = parseNum(params[2]);
      return {
        type: 'BLUR',
        lineNumber,
        amount: 0,
        durationSec,
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Clears blur immediately (no gradual blur transition)',
              }
            : undefined,
      };
    }

    case 'subCameraOn':
    case 'subCameraOff':
    case 'subCameraFilter':
    case 'subCameraMove':
    case 'subCameraMoveEase':
    case 'subCameraHome':
    case 'subCameraRoll':
    case 'subCameraRollMove':
    case 'subRenderFadein':
    case 'subRenderFadeinFSL':
    case 'subRenderFadeinFSR':
    case 'subRenderFadeinFSSideL':
    case 'subRenderFadeinFSSideR':
    case 'subRenderFadeout':
    case 'subRenderMove':
    case 'subRenderMoveFSL':
    case 'subRenderMoveFSR':
    case 'subRenderMoveFSSideL':
    case 'subRenderMoveFSSideR':
    case 'subRenderMoveEase':
    case 'subRenderMoveEaseFSL':
    case 'subRenderMoveEaseFSR':
    case 'subRenderMoveEaseFSSideL':
    case 'subRenderMoveEaseFSSideR':
    case 'subRenderScale':
    case 'subRenderMoveScale':
    case 'subRenderMoveScaleEase':
    case 'subRenderDepth':
    case 'subRenderShake':
    case 'subRenderShakeStop':
    case 'subBlur':
    case 'subBlurOff':
    case 'subBlur2':
    case 'subBlur2Off':
    case 'subStretch':
    case 'subStretchout':
      return {
        type: 'SUB_CAMERA',
        lineNumber,
        action: cmd,
        target: params[1]?.startsWith('#') ? params[1] : undefined,
        args: params.slice(1),
        gap: {
          level: 'unimplemented',
          name: cmd,
          reason: 'Sub-camera / split-screen rendering not implemented',
        },
      };

    case 'pictureFrame':
    case 'pictureFrameTop': {
      const name = params[1];
      let assetUrl: string | undefined;
      if (name) {
        assetUrl =
          name === 'cut063_cinema' && ctx.enableFullScreen
            ? `${ASSET_HOST}/${ctx.region}/Image/cut063_cinema_fs/cut063_cinema_fs.png`
            : getImageAssetUrl(ctx.region, name);
      }
      return { type: 'PICTURE_FRAME', lineNumber, assetUrl };
    }

    case 'effect':
    case 'backEffect':
    case 'fowardEffect':
    case 'effectPause':
    case 'effectStart':
    case 'backEffectPause':
    case 'backEffectStart':
    case 'fowardEffectPause':
    case 'fowardEffectStart':
    case 'effectmessage':
    case 'specialEffect':
    case 'distortionstart':
    case 'stretchin':
    case 'stretchout': {
      const effect = params[1] ?? cmd;
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    }

    case 'effectStop':
    case 'effectForceStop':
    case 'backEffectStop':
    case 'fowardEffectStop':
    case 'effectmessageStop':
    case 'distortionstop': {
      const effect = params[1] ?? '';
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        stop: true,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    }

    case 'effectDestroy':
    case 'backEffectDestroy':
    case 'fowardEffectDestroy': {
      const effect = params[1] ?? '';
      return {
        type: 'EFFECT',
        lineNumber,
        effect,
        destroy: true,
        gap: effect.toLowerCase().includes('sepia')
          ? undefined
          : {
              level: 'unimplemented',
              name: cmd,
              reason: 'Unity particle/shader effect not rendered',
            },
      };
    }

    case 'bgm':
    case 'jingle': {
      const fadeinSec = params[2] !== undefined ? parseNum(params[2]) : undefined;
      return {
        type: 'BGM',
        lineNumber,
        fileName: params[1] ?? '',
        assetUrl: getBgmAssetUrl(ctx.region, params[1] ?? ''),
        fadeinSec,
        volume: params[3] !== undefined ? parseNum(params[3], 1) : undefined,
        gap:
          cmd === 'jingle'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Played on looping BGM channel instead of one-shot jingle',
              }
            : fadeinSec && fadeinSec > 0
              ? {
                  level: 'degraded',
                  name: `${cmd}:fadein`,
                  reason: 'Starts at target volume immediately (no fade-in ramp)',
                }
              : undefined,
      };
    }

    case 'bgmStop':
    case 'bgmStopEnd': {
      const fadeoutSec = parseNum(params[2]);
      return {
        type: 'BGM_STOP',
        lineNumber,
        fileName: params[1],
        fadeoutSec,
        gap:
          fadeoutSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:fadeout`,
                reason: 'Stops BGM immediately (no fade-out ramp)',
              }
            : undefined,
      };
    }

    case 'bgmVolume': {
      const durationSec = parseNum(params[3]);
      return {
        type: 'BGM_VOLUME',
        lineNumber,
        volume: parseNum(params[2], 1),
        durationSec,
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:ramp`,
                reason: 'Changes volume immediately (no gradual volume ramp)',
              }
            : undefined,
      };
    }

    case 'se':
    case 'seLoop':
    case 'seContinue':
      return {
        type: 'SE',
        lineNumber,
        fileName: params[1] ?? '',
        assetUrl: getSoundEffectUrl(ctx.region, params[1] ?? ''),
        loop: cmd === 'seLoop' || cmd === 'seContinue',
      };

    case 'cueSe':
    case 'cueSeContinue':
      return {
        type: 'SE',
        lineNumber,
        fileName: params[2] ?? '',
        assetUrl: getSoundEffectUrl(ctx.region, params[2] ?? '', params[1]),
        loop: cmd === 'cueSeContinue',
      };

    case 'seStop':
    case 'cueSeStop':
    case 'seContinueStop':
    case 'cueSeContinueStop': {
      const fadeoutSec = parseNum(params[2]);
      return {
        type: 'SE_STOP',
        lineNumber,
        fileName: params[1],
        fadeoutSec,
        gap:
          fadeoutSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:fadeout`,
                reason: 'Stops SE immediately (no fade-out ramp)',
              }
            : undefined,
      };
    }

    case 'seVolume':
    case 'cueSeVolume':
    case 'seContinueVolume':
    case 'cueSeContinueVolume': {
      const durationSec = parseNum(params[2]);
      return {
        type: 'SE_VOLUME',
        lineNumber,
        fileName: params[1] ?? '',
        durationSec,
        volume: parseNum(params[3], 1),
        gap:
          durationSec > 0
            ? {
                level: 'degraded',
                name: `${cmd}:ramp`,
                reason: 'Changes SE volume immediately (no gradual volume ramp)',
              }
            : undefined,
      };
    }

    case 'voice':
      return {
        type: 'VOICE',
        lineNumber,
        fileName: params[1] ?? '',
        assetUrl: getVoiceAssetUrl(ctx.region, params[1] ?? ''),
      };

    case 'voiceStop':
      return {
        type: 'VOICE_STOP',
        lineNumber,
        fileName: params[1],
      };

    case 'soundStopAll':
    case 'soundStopAllEnd':
    case 'soundStopAllFade':
      return {
        type: 'SOUND_STOP_ALL',
        lineNumber,
        fadeoutSec: cmd === 'soundStopAllFade' ? parseNum(params[1]) : undefined,
        gap:
          cmd === 'soundStopAllFade'
            ? {
                level: 'degraded',
                name: cmd,
                reason: 'Stops audio immediately (no fade-out ramp)',
              }
            : undefined,
      };

    case 'messageOff':
      return { type: 'MESSAGE_VISIBLE', lineNumber, visible: false };

    case 'messageOn':
      return { type: 'MESSAGE_VISIBLE', lineNumber, visible: true };

    case 'wt':
      return { type: 'WAIT', lineNumber, kind: 'time', durationSec: parseNum(params[1]) };

    case 'wait': {
      const waitKind = params[1] ?? 'other';
      if (waitKind === 'touch') {
        return { type: 'WAIT', lineNumber, kind: 'touch', durationSec: 0 };
      }
      if (waitKind === 'time') {
        return { type: 'WAIT', lineNumber, kind: 'time', durationSec: parseNum(params[2]) };
      }
      if (waitKind === 'fade' || waitKind === 'wipe') {
        return { type: 'WAIT', lineNumber, kind: 'fade', durationSec: 0 };
      }
      return {
        type: 'WAIT',
        lineNumber,
        kind: 'other',
        durationSec: 0,
        gap: {
          level: 'unimplemented',
          name: `wait:${waitKind}`,
          reason: 'Animation/channel completion wait not implemented (skipped)',
        },
      };
    }

    case 'criMovie':
    case 'movie':
      return {
        type: 'CRI_MOVIE',
        lineNumber,
        movieName: params[1] ?? '',
        movieUrl: getMovieAssetUrl(ctx.region, params[1] ?? ''),
      };

    case 'label':
      return { type: 'LABEL', lineNumber, name: params[1] ?? '' };

    case 'flag':
      return { type: 'FLAG', lineNumber, name: params[1] ?? '', value: params[2] ?? '' };

    case 'branch':
      return {
        type: 'BRANCH',
        lineNumber,
        labelName: params[1] ?? '',
        flagName: params[2],
        flagValue: params[3],
      };

    case 'masterBranch':
      return {
        type: 'BRANCH_MASTER_GENDER',
        lineNumber,
        maleLabel: params[1] ?? '',
        femaleLabel: params[2] ?? '',
      };

    case 'branchQuestNotClear':
      return {
        type: 'BRANCH_QUEST_NOT_CLEAR',
        lineNumber,
        labelName: params[1] ?? '',
        questId: parseInt(params[2] ?? '0', 10) || 0,
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Archive mode default branch (no player save state)',
        },
      };

    case 'branchQuestClear':
    case 'branchMaterial':
    case 'branchRouteSelect':
    case 'branchNotRouteSelect':
    case 'branchRouteSelectCount':
    case 'revivalBranch':
    case 'branchNotHaveSvtEquip':
    case 'branchSetGrandSvtCount':
    case 'masterNameWidth':
      return {
        type: 'BRANCH_CONDITIONAL',
        lineNumber,
        kind: cmd,
        labelName: cmd === 'masterNameWidth' ? params[3] : params[1],
        args: params.slice(1),
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Archive mode default branch (no player save state)',
        },
      };

    case 'ifClear':
      return {
        type: 'IF_CLEAR',
        lineNumber,
        questId: params[1] ?? '',
        gap: {
          level: 'degraded',
          name: cmd,
          reason: 'Archive mode always assumes quest is cleared',
        },
      };

    case 'else':
      return { type: 'ELSE', lineNumber };

    case 'endIf':
      return { type: 'END_IF', lineNumber };

    case 'end':
      return { type: 'END', lineNumber };

    // Harmless client metadata / engine hints (no visual gap)
    case 'skip':
    case 'clear':
    case 'enableWaitLoadAssetWhenResume':
    case 'tapSkip':
    case 'backlogStart':
    case 'backlogEnd':
    case 'autoAndBackLog':
    case 'selectionUse':
    case 'useSimpleMeshFigure':
    case 'questMessageOverwrite':
      return { type: 'NOOP', lineNumber, name: cmd, args: params.slice(1) };

    // Unimplemented client text / UI / visual / animation systems (parsed as NOOP)
    case 's':
    case 'speed':
    case 'messageSpeedForcedNormal':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Typewriter text speed control not implemented' },
      };

    case 'input':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Interactive player name input not implemented' },
      };

    case 'turnPageOn':
    case 'turnPageOff':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Page-turn animation not implemented' },
      };

    case 'selectionCentering':
    case 'talkNameBack':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Dialogue/choice UI style override not implemented' },
      };

    case 'interruption':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Script interruption hook not implemented' },
      };
    case 'backCameraColor':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Background camera clear color not implemented' },
      };

    case 'messageChange':
    case 'messageAlign':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Message box style override not implemented' },
      };

    case 'capture':
    case 'captureRelease':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Screen capture buffer not implemented' },
      };

    case 'spriteMaskSet':
    case 'spriteMaskOff':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Sprite mask not implemented' },
      };

    case 'warEffectOff':
    case 'warEffectPiece':
    case 'warCharaFadein':
    case 'warBoardTalkScreen':
    case 'warMoveCameraPiece':
    case 'warMoveCameraPos':
    case 'warEventScript':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Grail Front / war board UI not implemented' },
      };

    case 'fsmObjSet':
    case 'fsmObjSetState':
    case 'fsmObjLayer':
    case 'fsmObjDestroy':
    case 'fsmObjSetFloat':
    case 'fsmObjSetString':
    case 'fsmObjSendEvent':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Unity FSM scene object not implemented' },
      };

    case 'insertionAnimationSet':
    case 'insertionAnimationSetFSSideL':
    case 'insertionAnimationSetFSSideR':
    case 'insertionAnimationStart':
    case 'insertionAnimationEnd':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: 'Insertion animation overlay not implemented' },
      };

    case 'advSet':
    case 'advSoundSet':
    case 'advPrepare':
    case 'advPlayAnimator':
    case 'advActorShow':
    case 'advActorHide':
    case 'advRelease':
      return {
        type: 'NOOP',
        lineNumber,
        name: cmd,
        args: params.slice(1),
        gap: { level: 'unimplemented', name: cmd, reason: '3D / ADV actor animation not implemented' },
      };

    default:
      ctx.unparsedCount++;
      return {
        type: 'UNPARSED',
        lineNumber,
        raw,
        parameters: params,
        gap: {
          level: 'unparsed',
          name: params[0] || raw.slice(0, 24),
          reason: 'Unrecognized command syntax',
        },
      };
  }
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

  // Current dialogue buffer
  let inDialogue = false;
  let currentSpeaker: ParsedSpeaker | undefined;
  let dialogueLines: string[] = [];
  let dialogueStartLine = 0;
  let dialogueVoiceUrl: string | undefined;
  let dialogueMaleVoiceUrl: string | undefined;
  let dialogueFemaleVoiceUrl: string | undefined;

  // Choice block buffer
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
    const nodes = parseDialogueContent(joined, ctx, dialogueStartLine || fallbackLine, inlineCommands);

    // If an inline voice command was present and no explicit voice was set, promote it
    if (!dialogueVoiceUrl) {
      const voiceCmd = inlineCommands.find((c) => c.type === 'VOICE');
      if (voiceCmd && voiceCmd.type === 'VOICE') {
        dialogueVoiceUrl = voiceCmd.assetUrl;
      }
    }

    if (nodes.length > 0 || currentSpeaker || dialogueVoiceUrl) {
      const startLine = dialogueStartLine || fallbackLine;
      emitCommand({
        type: 'DIALOGUE',
        lineNumber: startLine,
        endLineNumber: Math.max(startLine, fallbackLine),
        speaker: currentSpeaker,
        nodes,
        inlineCommands,
        voiceUrl: dialogueVoiceUrl,
        maleVoiceUrl: dialogueMaleVoiceUrl,
        femaleVoiceUrl: dialogueFemaleVoiceUrl,
        gap: currentSpeaker?.spot?.length
          ? {
              level: 'unimplemented',
              name: 'speaker:spot',
              reason: 'Multi-character =spot(...) spotlight highlighting not implemented',
            }
          : undefined,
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

    // Emit CHOICES placeholder, then each branch's commands + JUMP to after block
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

    // Update options reference on the CHOICES command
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

    // Special case: inline [wait voiceCancel] dialogue lines
    if (line.includes('wait voiceCancel')) {
      const inlineCommands: ScriptCommand[] = [];
      const nodes = parseDialogueContent(line, ctx, i + 1, inlineCommands);
      const voiceCmd = inlineCommands.find((c) => c.type === 'VOICE');
      emitCommand({
        type: 'DIALOGUE',
        lineNumber: i + 1,
        speaker: currentSpeaker,
        nodes,
        inlineCommands,
        voiceUrl: voiceCmd && voiceCmd.type === 'VOICE' ? voiceCmd.assetUrl : undefined,
      });
      continue;
    }

    const firstChar = line[0];

    // Speaker line
    if (firstChar === '＠') {
      if (dialogueLines.length > 0) {
        flushDialogue(i + 1);
      }
      inDialogue = true;
      dialogueStartLine = i + 1;
      currentSpeaker = parseSpeaker(line, ctx, i + 1);
      continue;
    }

    // Choice lines: ？1：... or ？！ (and ?1:... / ?! for KR)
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

    // Bracket command or dialogue line starting with bracket (e.g. [51d4ff]Text[-])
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

      // If we're currently inside a dialogue block, check if this line is dialogue text starting with a formatting/inline tag
      const isPureSingleBracket =
        line.endsWith(']') && splitTokens(line).length === 1 && !/^[0-9a-fA-F]{6}$/.test(head);

      if (inDialogue && !isPureSingleBracket) {
        if (dialogueLines.length === 0) dialogueStartLine = i + 1;
        dialogueLines.push(line);
        if (line.endsWith('[k]') || line.endsWith('[q]') || line.endsWith('[page]')) {
          flushDialogue(i + 1);
        }
        continue;
      }

      // Also handle narration lines that start with a color/ruby/line/font/gender/image/servantName tag even without ＠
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

      // Check if a single bracket line inside dialogue is actually a standalone command vs inline tag
      if (inDialogue && isPureSingleBracket) {
        if (
          head === 'r' ||
          head === 'sr' ||
          head === 'csr' ||
          head === '-' ||
          head === 's' ||
          head === 'speed' ||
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

      const cmd = parseBracketCommand(params, line, i + 1, ctx);
      emitCommand(cmd);
      continue;
    }

    // Regular dialogue / narration text line
    if (!inDialogue) {
      inDialogue = true;
      dialogueStartLine = i + 1;
    }
    dialogueLines.push(line);
    if (line.endsWith('[k]') || line.endsWith('[q]') || line.endsWith('[page]')) {
      flushDialogue(i + 1);
    }
  }

  // Flush any trailing open dialogue or choice block
  if (dialogueLines.length > 0) {
    flushDialogue(lines.length);
  }
  if (inChoice) {
    flushChoiceBlock(lines.length);
  }

  // Build label -> pc index map and link ELSE -> matching END_IF
  const labels: Record<string, number> = {};
  const elseStack: number[] = [];
  for (let idx = 0; idx < commands.length; idx++) {
    const c = commands[idx];
    if (c.type === 'LABEL' && c.name) {
      labels[c.name] = idx;
    } else if (c.type === 'ELSE') {
      elseStack.push(idx);
    } else if (c.type === 'END_IF' && elseStack.length > 0) {
      const elseIdx = elseStack.pop()!;
      const elseCmd = commands[elseIdx];
      if (elseCmd && elseCmd.type === 'ELSE') {
        elseCmd.endIfPc = idx + 1;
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
