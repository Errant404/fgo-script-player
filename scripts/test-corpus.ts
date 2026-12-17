/**
 * FGO Script Player — Automated Real-Script Corpus Test Suite
 *
 * Run via:
 *   pnpm test:corpus                    # ~6s stratified JP + CN gate (~278 scripts)
 *   pnpm test:corpus -- --all-jp        # Full cached JP prevalence scan (~8,897 scripts)
 *   pnpm test:corpus -- --strict        # Exit non-zero if any confirmed violation cluster > 0
 *   pnpm test:corpus -- --no-fetch      # Offline mode (cached scripts only)
 *   pnpm test:corpus -- --cache-dir DIR # Override cache directory (or set CORPUS_CACHE_DIR)
 *   pnpm test:corpus -- --out FILE      # Override JSON report output path
 *   pnpm test:corpus -- --no-report     # Skip writing JSON report file
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { Region, WarBasic, WarNice } from '../src/types/atlas';
import { parseParameters, parseScript } from '../src/engine/parser';
import {
  advanceExecution,
  cloneStageState,
  createInitialStageState,
  fastForwardToStep,
  type ExecutionContext,
} from '../src/engine/runtime';
import {
  StageTimeline,
  type AnimatedStageFrame,
} from '../src/engine/timeline';
import type {
  DialogueNode,
  ParsedScript,
  ScriptCommand,
  StageState,
} from '../src/engine/types';

const API_HOST = 'https://api.atlasacademy.io';
const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const FETCH_CONCURRENCY = 8;

function getFlagValue(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const eqPrefix = `--${name}=`;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith(eqPrefix)) return arg.slice(eqPrefix.length);
    if (arg === `--${name}` && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      return argv[i + 1];
    }
  }
  return undefined;
}

const ALL_JP_MODE = process.argv.includes('--all-jp');
const NO_FETCH = process.argv.includes('--no-fetch');
const STRICT_MODE = process.argv.includes('--strict');
const NO_REPORT = process.argv.includes('--no-report');

const cacheDirArg = getFlagValue('cache-dir') ?? process.env.CORPUS_CACHE_DIR;
const CACHE_ROOT = cacheDirArg
  ? path.resolve(cacheDirArg)
  : path.resolve(REPO_ROOT, '.corpus-cache');

const outArg = getFlagValue('out');
const REPORT_OUT_PATH = outArg
  ? path.resolve(outArg)
  : path.resolve(
      CACHE_ROOT,
      ALL_JP_MODE ? 'corpus-report-all-jp.json' : 'corpus-report.json'
    );

type EraBucket = 'Part1' | 'Part1.5' | 'Part2' | 'OrdealCall' | 'Event94';
type Severity = 'violation' | 'info';

interface CorpusEntry {
  region: Region;
  era: EraBucket;
  warId: number;
  warName: string;
  scriptId: string;
  scriptUrl: string;
  raw?: string;
}

interface FindingSample {
  region: Region;
  era: EraBucket;
  scriptId: string;
  lineNumber: number;
  stepIndex?: number;
  detail: string;
  rawLine?: string;
}

interface FindingCluster {
  id: string;
  severity: Severity;
  category:
    | 'arg_shape'
    | 'renderer_compat'
    | 'batch_clobber'
    | 'stuck_overlay'
    | 'lifecycle_leak'
    | 'ff_rollback_divergence'
    | 'control_flow'
    | 'parser_gap';
  title: string;
  count: number;
  scripts: Set<string>;
  samples: FindingSample[];
}

const clusters = new Map<string, FindingCluster>();

function recordFinding(
  id: string,
  category: FindingCluster['category'],
  title: string,
  sample: FindingSample,
  severity: Severity = 'violation'
) {
  let c = clusters.get(id);
  if (!c) {
    c = { id, severity, category, title, count: 0, scripts: new Set(), samples: [] };
    clusters.set(id, c);
  }
  c.count++;
  const scriptKey = `${sample.region}/${sample.scriptId}`;
  const isNewScript = !c.scripts.has(scriptKey);
  c.scripts.add(scriptKey);
  if (c.samples.length < 8 && (isNewScript || c.samples.length < 3)) {
    c.samples.push(sample);
  }
}

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function readIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function fetchCachedText(
  region: Region,
  relPath: string,
  url: string
): Promise<string | null> {
  const cachePath = path.join(CACHE_ROOT, region, relPath);
  const fromCache = await readIfExists(cachePath);
  if (fromCache !== null) return fromCache.length > 0 ? fromCache : null;

  if (NO_FETCH) return null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url);
      if (res.status === 404) {
        await ensureDir(path.dirname(cachePath));
        await fs.writeFile(cachePath, '', 'utf8');
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await ensureDir(path.dirname(cachePath));
      await fs.writeFile(cachePath, text, 'utf8');
      return text;
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return null;
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

// ============================================================================
// Dynamic Renderer Capability Discovery (stays in sync with PixiStageRenderer)
// ============================================================================

async function loadSupportedWipeStyleTokens(): Promise<string[]> {
  const rendererPath = path.join(REPO_ROOT, 'src', 'renderer', 'PixiStageRenderer.ts');
  const tokens = new Set<string>([
    // Styles intentionally handled by the default left-to-right horizontal wipe
    'lefttoright',
    'rollright',
    'windright',
  ]);
  try {
    const src = await fs.readFile(rendererPath, 'utf8');
    const fnStart = src.indexOf('function drawWipeShape');
    if (fnStart >= 0) {
      const fnEnd = src.indexOf('\nfunction ', fnStart + 20);
      const body = fnEnd > fnStart ? src.slice(fnStart, fnEnd) : src.slice(fnStart, fnStart + 6000);
      for (const m of body.matchAll(/s\.includes\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        tokens.add(m[1].toLowerCase());
      }
    }
  } catch {
    // Fallback to known baseline tokens if file cannot be read
    for (const t of [
      'circle',
      'cinema',
      'eye',
      'leftdowntorightup',
      'rightuptoleftdown',
      'leftuptorightdown',
      'rightdowntoleftup',
      'uptodown',
      'verblind',
      'cutver',
      'downtoup',
      'righttoleft',
      'rollleft',
    ]) {
      tokens.add(t);
    }
  }
  return Array.from(tokens);
}

let supportedWipeTokens: string[] = [];

function isSupportedWipeStyle(style: string): boolean {
  const s = style.toLowerCase();
  return supportedWipeTokens.some((tok) => s.includes(tok));
}

// ============================================================================
// Corpus Selection (Diverse JP + CN across Part 1, 1.5, 2, Ordeal Call, 94-Events)
// ============================================================================

function classifyWarEra(warId: number): EraBucket | null {
  if (warId >= 100 && warId <= 108) return 'Part1';
  if (warId >= 201 && warId <= 204) return 'Part1.5';
  if (warId >= 300 && warId <= 311) return 'Part2';
  if ((warId >= 400 && warId <= 407) || (warId >= 500 && warId <= 503)) return 'OrdealCall';
  if (warId >= 9000 && warId < 10000) return 'Event94';
  return null;
}

function evenlyPick<T>(arr: T[], count: number): T[] {
  if (arr.length <= count) return arr;
  if (count <= 0) return [];
  const out: T[] = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.floor((i * (arr.length - 1)) / Math.max(1, count - 1));
    out.push(arr[idx]);
  }
  return out;
}

async function buildRegionCorpus(
  region: Region,
  quotas: Record<EraBucket, number>
): Promise<CorpusEntry[]> {
  const warsText = await fetchCachedText(
    region,
    'basic_war.json',
    `${API_HOST}/export/${region}/basic_war.json`
  );
  if (!warsText) return [];
  const allWars = JSON.parse(warsText) as WarBasic[];
  const warsByEra: Record<EraBucket, WarBasic[]> = {
    Part1: [],
    'Part1.5': [],
    Part2: [],
    OrdealCall: [],
    Event94: [],
  };
  for (const w of allWars) {
    const era = classifyWarEra(w.id);
    if (era) warsByEra[era].push(w);
  }

  const selectedWars: Array<{ era: EraBucket; war: WarBasic }> = [];
  for (const era of ['Part1', 'Part1.5', 'Part2', 'OrdealCall'] as EraBucket[]) {
    for (const w of warsByEra[era]) selectedWars.push({ era, war: w });
  }
  const evWars = warsByEra.Event94.filter((w) => w.id !== 9999).sort((a, b) => a.id - b.id);
  const pickedEvents = [
    ...evenlyPick(evWars.slice(0, Math.max(0, evWars.length - 8)), 6),
    ...evWars.slice(-8),
  ];
  const seenEv = new Set<number>();
  for (const w of pickedEvents) {
    if (!seenEv.has(w.id)) {
      seenEv.add(w.id);
      selectedWars.push({ era: 'Event94', war: w });
    }
  }

  const candidatesByEra: Record<EraBucket, CorpusEntry[]> = {
    Part1: [],
    'Part1.5': [],
    Part2: [],
    OrdealCall: [],
    Event94: [],
  };
  const seenScriptIds = new Set<string>();

  await mapPool(selectedWars, FETCH_CONCURRENCY, async ({ era, war }) => {
    const warText = await fetchCachedText(
      region,
      path.join('wars', `${war.id}.json`),
      `${API_HOST}/nice/${region}/war/${war.id}`
    );
    if (!warText) return;
    try {
      const detail = JSON.parse(warText) as WarNice;
      const warScripts: CorpusEntry[] = [];
      for (const spot of detail.spots ?? []) {
        for (const quest of spot.quests ?? []) {
          for (const ps of quest.phaseScripts ?? []) {
            for (const sc of ps.scripts ?? []) {
              if (!sc.scriptId || !sc.script) continue;
              if (era === 'Event94' && !sc.scriptId.startsWith('94')) continue;
              if (seenScriptIds.has(sc.scriptId)) continue;
              seenScriptIds.add(sc.scriptId);
              warScripts.push({
                region,
                era,
                warId: war.id,
                warName: war.name,
                scriptId: sc.scriptId,
                scriptUrl: sc.script,
              });
            }
          }
        }
      }
      const sampledFromWar = evenlyPick(warScripts, era === 'Part2' || era === 'OrdealCall' ? 10 : 8);
      candidatesByEra[era].push(...sampledFromWar);
    } catch {
      // ignore malformed war json
    }
  });

  const finalEntries: CorpusEntry[] = [];
  for (const era of Object.keys(quotas) as EraBucket[]) {
    const list = candidatesByEra[era].sort((a, b) =>
      a.warId !== b.warId ? a.warId - b.warId : a.scriptId.localeCompare(b.scriptId)
    );
    finalEntries.push(...evenlyPick(list, quotas[era]));
  }

  await mapPool(finalEntries, FETCH_CONCURRENCY, async (entry) => {
    const raw = await fetchCachedText(
      entry.region,
      path.join('scripts', `${entry.scriptId}.txt`),
      entry.scriptUrl
    );
    if (raw && raw.trim().length > 0) entry.raw = raw;
  });

  return finalEntries.filter((e) => Boolean(e.raw));
}

async function loadAllCachedJpCorpus(): Promise<CorpusEntry[]> {
  const scriptsDir = path.join(CACHE_ROOT, 'JP', 'scripts');
  const files = (await fs.readdir(scriptsDir)).filter((f) => f.endsWith('.txt')).sort();
  const entries: CorpusEntry[] = [];
  for (const f of files) {
    const scriptId = f.replace(/\.txt$/, '');
    let era: EraBucket = 'Event94';
    if (scriptId.startsWith('01')) era = 'Part1';
    else if (scriptId.startsWith('02')) era = 'Part1.5';
    else if (scriptId.startsWith('03')) era = 'Part2';
    else if (scriptId.startsWith('04') || scriptId.startsWith('05')) era = 'OrdealCall';
    const raw = await fs.readFile(path.join(scriptsDir, f), 'utf8');
    if (raw.trim().length === 0) continue;
    entries.push({
      region: 'JP',
      era,
      warId: 0,
      warName: era,
      scriptId,
      scriptUrl: `https://static.atlasacademy.io/JP/Script/${scriptId.slice(0, 2)}/${scriptId}.txt`,
      raw,
    });
  }
  return entries;
}

// ============================================================================
// Invariant 1: Argument Shape, Parser Semantics & Renderer Style Compatibility
// ============================================================================

const NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const INT_RE = /^[+-]?\d+$/;
const POS_CSV_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+),[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const COLOR_HEX_RE = /^#?(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_NAMES = new Set(['black', 'white', 'red', 'blue']);
const SLOT_CODE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isNumStr(s: string | undefined): boolean {
  return s !== undefined && NUM_RE.test(s);
}
function isPosStr(s: string | undefined): boolean {
  if (s === undefined) return false;
  if (POS_CSV_RE.test(s)) return true;
  if (INT_RE.test(s)) {
    const idx = parseInt(s, 10);
    return idx >= 0 && idx <= 6;
  }
  return false;
}
function isColorStr(s: string | undefined): boolean {
  if (!s) return false;
  return COLOR_NAMES.has(s.toLowerCase()) || COLOR_HEX_RE.test(s);
}

function checkObjectFinite(
  obj: unknown,
  pathLabel: string,
  entry: CorpusEntry,
  lineNumber: number,
  rawLine?: string
) {
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) {
      recordFinding(
        `non-finite:${pathLabel}`,
        'arg_shape',
        `Non-finite number (${obj}) at ${pathLabel}`,
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber,
          detail: `${pathLabel}=${obj}`,
          rawLine,
        },
        'violation'
      );
    }
    return;
  }
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) checkObjectFinite(item, `${pathLabel}[]`, entry, lineNumber, rawLine);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'rawLines') continue;
    checkObjectFinite(v, `${pathLabel}.${k}`, entry, lineNumber, rawLine);
  }
}

function auditRawCommandLine(
  entry: CorpusEntry,
  lineNumber: number,
  rawLine: string,
  parsedCmd: ScriptCommand
) {
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('[')) return;
  const params = parseParameters(trimmed);
  const head = params[0] ?? '';

  checkObjectFinite(parsedCmd, `cmd:${head}`, entry, lineNumber, trimmed);

  if (parsedCmd.type === 'UNPARSED') {
    recordFinding(
      `unparsed:${head || 'empty'}`,
      'parser_gap',
      `Unparsed command [${head}]`,
      {
        region: entry.region,
        era: entry.era,
        scriptId: entry.scriptId,
        lineNumber,
        detail: `params=${JSON.stringify(params)}`,
        rawLine: trimmed.slice(0, 140),
      },
      'info'
    );
    return;
  }

  switch (head) {
    case 'scene': {
      if (params[2] !== undefined && isNumStr(params[2]) && parseFloat(params[2]) > 0) {
        if (parsedCmd.type === 'SCENE' && (parsedCmd.crossFadeSec === undefined || parsedCmd.crossFadeSec === 0)) {
          recordFinding(
            'arg-shape:scene-crossfade-wrong-index',
            'arg_shape',
            '[scene bgId <crossFadeSec>] crossfade duration at params[2] is ignored',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `expected crossFadeSec=${params[2]}, parsed=${parsedCmd.crossFadeSec}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      break;
    }
    case 'charaLayer': {
      const arg2 = params[2] ?? '';
      const arg2Low = arg2.toLowerCase();
      const isResetIntent =
        arg2Low === 'main' ||
        arg2Low === 'nomal' ||
        arg2Low === 'nnormal' ||
        arg2Low === 'noraml' ||
        (arg2Low === 'normal' && (arg2 !== 'normal' || params.some((p) => p.startsWith('#'))));
      if (isResetIntent && parsedCmd.type === 'CHARA_LAYER' && parsedCmd.subCameraLayer !== '') {
        recordFinding(
          'arg-shape:charaLayer-reset-misparsed',
          'arg_shape',
          '[charaLayer] main/NORMAL/nomal/normal-#A reset misparsed as parentCode or subCameraLayer',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `parsed={child:${parsedCmd.childCode},parent:${parsedCmd.parentCode},sub:${parsedCmd.subCameraLayer}}`,
            rawLine: trimmed.slice(0, 140),
          },
          'violation'
        );
      }
      break;
    }
    case 'charaRelativeLoopMove':
    case 'charaRelativeLoopMoveEase': {
      const pointCount = parseInt(params[2] ?? '0', 10);
      if (Number.isFinite(pointCount) && pointCount >= 1 && parsedCmd.type === 'CHARA_LOOP_MOVE') {
        const expectedLoopsIdx = 3 + 2 * pointCount;
        const realLoopsStr = params[expectedLoopsIdx];
        const realLoops = realLoopsStr !== undefined && INT_RE.test(realLoopsStr) ? parseInt(realLoopsStr, 10) : undefined;
        const cmdAny = parsedCmd as unknown as {
          waypoints?: unknown[];
          points?: unknown[];
          loops?: number;
          dur1Sec?: number;
          dur2Sec?: number;
        };
        const waypointList = Array.isArray(cmdAny.waypoints)
          ? cmdAny.waypoints
          : Array.isArray(cmdAny.points)
            ? cmdAny.points
            : undefined;
        const hasAllWaypoints = waypointList ? waypointList.length === pointCount : pointCount === 2;

        if (!hasAllWaypoints) {
          recordFinding(
            'arg-shape:charaRelativeLoopMove-npoints-shifted',
            'arg_shape',
            `[${head}] with N!=2 waypoints has shifted/corrupted durations & dropped waypoints`,
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `N=${pointCount} parsed waypoints=${waypointList?.length ?? 'none'} dur1=${cmdAny.dur1Sec} dur2=${cmdAny.dur2Sec} loops=${cmdAny.loops} (realLoops=${realLoopsStr})`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        } else if (realLoops !== undefined && cmdAny.loops !== realLoops) {
          recordFinding(
            'arg-shape:charaRelativeLoopMove-loops-is-pointCount',
            'arg_shape',
            `[${head}] reads waypoint count instead of actual loops count`,
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `parsed loops=${cmdAny.loops}, actual loops=${realLoops}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      break;
    }
    case 'communicationChara':
    case 'communicationCharaLoop': {
      if (params.length >= 6 && INT_RE.test(params[5]) && parsedCmd.type === 'COMMUNICATION_CHARA') {
        const expectedFace = parseInt(params[5], 10);
        if (parsedCmd.face !== expectedFace) {
          recordFinding(
            'arg-shape:communicationChara-face-wrong-index',
            'arg_shape',
            `[${head}] reads params[3] instead of params[5] for face index`,
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `expected face=${expectedFace}, parsed=${parsedCmd.face}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      break;
    }
    case 'wipeFilter': {
      const style = params[1] ?? '';
      if (style && !isSupportedWipeStyle(style)) {
        recordFinding(
          `renderer:wipeFilter-unsupported-style:${style.toLowerCase()}`,
          'renderer_compat',
          `[wipeFilter ${style}] unsupported by drawWipeShape() — falls back to left-to-right solid wipe`,
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `style=${style} staticProgress=${params[2]} feather=${params[3]}`,
            rawLine: trimmed.slice(0, 140),
          },
          'violation'
        );
      }
      break;
    }
    case 'blur': {
      if (params[4] !== undefined && isNumStr(params[4]) && parsedCmd.type === 'BLUR') {
        const endSize = parseFloat(params[4]);
        if (Math.abs(parsedCmd.amount - endSize) > 1e-4) {
          recordFinding(
            'arg-shape:blur-reads-startSize-not-endSize',
            'arg_shape',
            '[blur] reads params[3] (startSize/samples) instead of params[4] (target blur amount)',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `type=${params[1]} parsedAmount=${parsedCmd.amount} actualTarget(p[4])=${endSize}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      break;
    }
    case 'blurOff': {
      if (
        params.length === 2 &&
        isNumStr(params[1]) &&
        parseFloat(params[1]) > 0 &&
        parsedCmd.type === 'BLUR' &&
        parsedCmd.durationSec === 0
      ) {
        recordFinding(
          'arg-shape:blurOff-2token-dur-dropped',
          'arg_shape',
          '[blurOff <dur>] without blur type arg has duration silently dropped to 0',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `rawDur=${params[1]} parsedDur=${parsedCmd.durationSec}`,
            rawLine: trimmed.slice(0, 140),
          },
          'violation'
        );
      }
      break;
    }
    case 'subStretch':
    case 'subStretchout': {
      if (head === 'subStretch' && (params[1] === 'on' || params[1] === 'off')) {
        const subAny = parsedCmd as unknown as Record<string, unknown>;
        const handledToggle =
          parsedCmd.type === 'NOOP' ||
          subAny.stretchEnabled !== undefined ||
          subAny.enabled !== undefined ||
          subAny.toggle !== undefined ||
          (parsedCmd.type === 'SUB_CAMERA' &&
            (parsedCmd.stretchX !== 1 || parsedCmd.stretchY !== 1 || parsedCmd.durationSec !== 0));
        if (!handledToggle) {
          recordFinding(
            'arg-shape:subStretch-on-off-misparsed',
            'arg_shape',
            '[subStretch on/off] toggle syntax misparsed as duration=0, stretch=1',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `params=${JSON.stringify(params)}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      if (head === 'subStretchout') {
        const hasTarget = Boolean(params[1]?.startsWith('#'));
        const modeIdx = hasTarget ? 2 : 1;
        const durIdx = modeIdx + 1;
        if (
          params[modeIdx] === 'full' &&
          isNumStr(params[durIdx]) &&
          parseFloat(params[durIdx]) > 0 &&
          parsedCmd.type === 'SUB_CAMERA' &&
          parsedCmd.durationSec === 0
        ) {
          recordFinding(
            'arg-shape:subStretchout-full-misparsed',
            'arg_shape',
            '[subStretchout #A full <dur> <scale>] reads "full" as durationSec=0 and drops real duration',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber,
              detail: `params=${JSON.stringify(params)} parsedDur=${parsedCmd.durationSec}`,
              rawLine: trimmed.slice(0, 140),
            },
            'violation'
          );
        }
      }
      break;
    }
    case 'overlayFadein':
    case 'overlayFadeout': {
      if (params[1] && !SLOT_CODE_RE.test(params[1]) && !isNumStr(params[1])) {
        recordFinding(
          `arg-shape:${head}-bad-p1`,
          'arg_shape',
          `[${head}] unexpected non-slot/non-numeric p[1]`,
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `params=${JSON.stringify(params)}`,
            rawLine: trimmed.slice(0, 140),
          },
          'info'
        );
      }
      break;
    }
    case 'fadeout':
    case 'fadein':
    case 'maskout':
    case 'maskin':
    case 'fadeMove': {
      if (params[1] && !isColorStr(params[1])) {
        recordFinding(
          `arg-shape:${head}-bad-color`,
          'arg_shape',
          `[${head}] unrecognized color token silently defaulted to #000000`,
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `p[1]=${JSON.stringify(params[1])} params=${JSON.stringify(params)}`,
            rawLine: trimmed.slice(0, 140),
          },
          'info'
        );
      }
      break;
    }
    case 'charaFadein':
    case 'charaFadeinFSL':
    case 'charaFadeinFSR':
    case 'charaFadeinFSSideL':
    case 'charaFadeinFSSideR': {
      if (params[3] !== undefined && !isPosStr(params[3])) {
        recordFinding(
          'arg-shape:charaFadein-bad-pos',
          'arg_shape',
          '[charaFadein*] invalid position arg silently coerced to 0,0',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `p[3]=${JSON.stringify(params[3])}`,
            rawLine: trimmed.slice(0, 140),
          },
          'info'
        );
      }
      break;
    }
    case 'wait': {
      if (parsedCmd.type === 'WAIT' && parsedCmd.kind === 'other') {
        recordFinding(
          `wait:unimplemented:${parsedCmd.channel ?? 'unknown'}`,
          'parser_gap',
          `Unsupported [wait ${parsedCmd.channel}] channel (skipped)`,
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `params=${JSON.stringify(params)}`,
            rawLine: trimmed.slice(0, 140),
          },
          'info'
        );
      }
      break;
    }
  }
}

function auditDialogueNodes(
  nodes: DialogueNode[],
  entry: CorpusEntry,
  lineNumber: number,
  rawLine: string
) {
  for (const n of nodes) {
    if (n.type === 'text') {
      if (/\[[a-zA-Z#&][^\]]*\]/.test(n.text)) {
        recordFinding(
          'dialogue:raw-bracket-leak',
          'parser_gap',
          'Raw bracket token leaked into dialogue text',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber,
            detail: `text=${JSON.stringify(n.text.slice(0, 100))}`,
            rawLine: rawLine.slice(0, 140),
          },
          'info'
        );
      }
    } else if (n.type === 'gender') {
      auditDialogueNodes(n.male, entry, lineNumber, rawLine);
      auditDialogueNodes(n.female, entry, lineNumber, rawLine);
    }
  }
}

function auditStaticControlFlowAndParser(entry: CorpusEntry, parsed: ParsedScript) {
  const seenLabels = new Map<string, number>();
  let ifDepth = 0;

  for (let i = 0; i < parsed.commands.length; i++) {
    const cmd = parsed.commands[i];
    const rawLine = parsed.rawLines[cmd.lineNumber - 1] ?? '';

    if (cmd.type !== 'DIALOGUE' && cmd.type !== 'CHOICES' && cmd.type !== 'JUMP') {
      auditRawCommandLine(entry, cmd.lineNumber, rawLine, cmd);
    }

    if (cmd.type === 'DIALOGUE') {
      auditDialogueNodes(cmd.nodes, entry, cmd.lineNumber, rawLine);
      for (const ic of cmd.inlineCommands) {
        if (ic.type === 'UNPARSED') {
          const head = ic.parameters[0] || ic.raw.slice(0, 24);
          const isVoice = head === 'tVoice' || head === 'tVoiceUser';
          recordFinding(
            `unparsed-inline:${head}`,
            'parser_gap',
            `Unparsed inline command [${head}] inside dialogue`,
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: ic.lineNumber,
              detail: `inline=${ic.raw}`,
              rawLine: rawLine.slice(0, 140),
            },
            isVoice ? 'violation' : 'info'
          );
        }
      }
    } else if (cmd.type === 'CHOICES') {
      if (cmd.options.length === 0) {
        recordFinding(
          'choices:empty',
          'control_flow',
          'CHOICES command with 0 options',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: cmd.lineNumber,
            detail: 'options=[]',
            rawLine: rawLine.slice(0, 140),
          },
          'violation'
        );
      }
      for (const opt of cmd.options) {
        if (opt.targetPc < 0 || opt.targetPc >= parsed.commands.length) {
          recordFinding(
            'choices:target-oob',
            'control_flow',
            'Choice targetPc out of bounds',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: cmd.lineNumber,
              detail: `targetPc=${opt.targetPc} len=${parsed.commands.length}`,
            },
            'violation'
          );
        }
      }
    } else if (cmd.type === 'LABEL') {
      if (seenLabels.has(cmd.name)) {
        recordFinding(
          'control:duplicate-label',
          'control_flow',
          'Duplicate [label] name in script (upstream)',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: cmd.lineNumber,
            detail: `label="${cmd.name}" firstAtL${seenLabels.get(cmd.name)}`,
            rawLine: rawLine.slice(0, 140),
          },
          'info'
        );
      }
      seenLabels.set(cmd.name, cmd.lineNumber);
    } else if (cmd.type === 'BRANCH') {
      if (cmd.labelName && parsed.labels[cmd.labelName] === undefined) {
        recordFinding(
          'control:dangling-branch',
          'control_flow',
          '[branch] targets missing label (upstream)',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: cmd.lineNumber,
            detail: `target="${cmd.labelName}"`,
            rawLine: rawLine.slice(0, 140),
          },
          'info'
        );
      }
    } else if (cmd.type === 'IF_CLEAR') {
      ifDepth++;
    } else if (cmd.type === 'ELSE') {
      if (cmd.endIfPc === undefined) {
        recordFinding(
          'control:unmatched-else',
          'control_flow',
          '[else] missing matching [endIf] (upstream)',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: cmd.lineNumber,
            detail: `pc=${i}`,
            rawLine: rawLine.slice(0, 140),
          },
          'info'
        );
      }
    } else if (cmd.type === 'END_IF') {
      if (ifDepth <= 0) {
        recordFinding(
          'control:unmatched-endif',
          'control_flow',
          '[endIf] without matching [ifClear] (upstream)',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: cmd.lineNumber,
            detail: `pc=${i}`,
            rawLine: rawLine.slice(0, 140),
          },
          'info'
        );
      } else {
        ifDepth--;
      }
    }
  }
}

// ============================================================================
// Runtime Walkthrough: State-Verified Batch Clobbers, Overlays & Lifecycle Leaks
// ============================================================================

function collectBatchCommands(
  script: ParsedScript,
  startPc: number,
  endPc: number,
  startFlags: Record<string, string>,
  masterGender: 'male' | 'female'
): ScriptCommand[] {
  const cmds: ScriptCommand[] = [];
  const flags = { ...startFlags };
  let pc = startPc;
  let guard = 0;
  while (pc < script.commands.length && pc !== endPc && guard < 4000) {
    guard++;
    const cmd = script.commands[pc];
    cmds.push(cmd);
    if (cmd.type === 'FLAG') {
      flags[cmd.name] = cmd.value;
      pc++;
    } else if (cmd.type === 'JUMP') {
      pc = cmd.targetPc;
    } else if (cmd.type === 'ELSE' && cmd.endIfPc !== undefined) {
      pc = cmd.endIfPc;
    } else if (cmd.type === 'BRANCH') {
      const t = script.labels[cmd.labelName];
      if (t !== undefined && (cmd.flagName === undefined || flags[cmd.flagName] === cmd.flagValue)) {
        pc = t;
      } else {
        pc++;
      }
    } else if (cmd.type === 'BRANCH_MASTER_GENDER') {
      const lbl = masterGender === 'male' ? cmd.maleLabel : cmd.femaleLabel;
      const t = script.labels[lbl];
      pc = t !== undefined ? t : pc + 1;
    } else if (cmd.type === 'BRANCH_CONDITIONAL') {
      if (
        (cmd.kind === 'revivalBranch' || cmd.kind === 'masterNameWidth') &&
        cmd.labelName &&
        script.labels[cmd.labelName] !== undefined
      ) {
        pc = script.labels[cmd.labelName];
      } else {
        pc++;
      }
    } else if (cmd.type === 'DIALOGUE' || cmd.type === 'CHOICES' || cmd.type === 'CRI_MOVIE' || cmd.type === 'END') {
      break;
    } else {
      pc++;
    }
  }
  return cmds;
}

function auditBatchStateEffects(
  entry: CorpusEntry,
  parsed: ParsedScript,
  batch: ScriptCommand[],
  state: StageState,
  stepIndex: number
) {
  if (batch.length === 0) return;

  let lastCamMove: { type: string; dur: number; line: number } | null = null;
  let lastCamRoll: { dur: number; line: number } | null = null;
  const subPositioned = new Map<string, { line: number; x: number; y: number }>();
  const subMoveDur = new Map<string, { action: string; dur: number; line: number }>();
  const subScaleDur = new Map<string, { action: string; dur: number; line: number }>();
  const subCamMoveDur = new Map<string, { action: string; dur: number; line: number }>();
  const subCamRollDur = new Map<string, { action: string; dur: number; line: number }>();
  const lastImageChange = new Map<string, { dur: number; line: number; rawLine: string }>();
  const lastSubShakeNoTarget = new Map<string, { params: string[]; line: number; rawLine: string }>();

  for (const cmd of batch) {
    const rawLine = (parsed.rawLines[cmd.lineNumber - 1] ?? '').trim().slice(0, 140);

    if (cmd.type === 'IMAGE_CHANGE' && cmd.durationSec > 0) {
      lastImageChange.set(cmd.code, { dur: cmd.durationSec, line: cmd.lineNumber, rawLine });
    } else if (
      cmd.type === 'CHARA_SET' ||
      cmd.type === 'IMAGE_SET' ||
      cmd.type === 'SCENE_SET' ||
      cmd.type === 'EQUIP_SET' ||
      cmd.type === 'CHARA_CROSS_FADE'
    ) {
      lastImageChange.delete(cmd.code);
    }

    if (cmd.type === 'CAMERA_MOVE' || cmd.type === 'CAMERA_HOME') {
      lastCamMove = { type: cmd.type, dur: cmd.durationSec, line: cmd.lineNumber };
    } else if (cmd.type === 'CAMERA_ROLL') {
      lastCamRoll = { dur: cmd.durationSec, line: cmd.lineNumber };
    }

    if (cmd.type === 'SUB_CAMERA') {
      const id = cmd.target ?? '#A';
      if (cmd.action === 'subCameraOff') {
        subPositioned.clear();
        subMoveDur.clear();
        subScaleDur.clear();
        subCamMoveDur.clear();
        subCamRollDur.clear();
        lastSubShakeNoTarget.clear();
      } else if (cmd.action.startsWith('subRenderFadein')) {
        if (cmd.position) {
          subPositioned.set(id, { line: cmd.lineNumber, x: cmd.position.x, y: cmd.position.y });
        }
      } else if (cmd.action.startsWith('subRenderMove') && !cmd.action.includes('Scale')) {
        subMoveDur.set(id, { action: cmd.action, dur: cmd.durationSec ?? 0, line: cmd.lineNumber });
      } else if (cmd.action === 'subRenderScale' || cmd.action.includes('MoveScale')) {
        subScaleDur.set(id, { action: cmd.action, dur: cmd.durationSec ?? 0, line: cmd.lineNumber });
      } else if (
        cmd.action === 'subCameraMove' ||
        cmd.action === 'subCameraMoveEase' ||
        cmd.action === 'subCameraHome'
      ) {
        subCamMoveDur.set(id, { action: cmd.action, dur: cmd.durationSec ?? 0, line: cmd.lineNumber });
      } else if (cmd.action === 'subCameraRoll' || cmd.action === 'subCameraRollMove') {
        subCamRollDur.set(id, { action: cmd.action, dur: cmd.durationSec ?? 0, line: cmd.lineNumber });
      } else if (cmd.action === 'subRenderShake') {
        const params = parseParameters(rawLine);
        if (params[1] && !params[1].startsWith('#')) {
          lastSubShakeNoTarget.set(id, { params, line: cmd.lineNumber, rawLine });
        }
      } else if (cmd.action === 'subRenderShakeStop') {
        lastSubShakeNoTarget.delete(id);
      }
    }
  }

  // Verify [imageChange] wrote slot.crossFadeSec (not only slot.transitionSec)
  for (const [code, info] of lastImageChange) {
    const slot = state.characters[code];
    if (slot && Math.abs((slot.crossFadeSec ?? 0) - info.dur) > 1e-4) {
      recordFinding(
        'batch:imageChange-writes-transitionSec',
        'batch_clobber',
        '[imageChange] failed to set slot.crossFadeSec (never cross-fades)',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: info.line,
          stepIndex,
          detail: `slot=${code} expected crossFadeSec=${info.dur} got=${slot.crossFadeSec}`,
          rawLine: info.rawLine,
        },
        'violation'
      );
    }
  }

  // Verify [subRenderShake] without #target didn't shift intervalSec/durationSec by 1
  for (const [id, info] of lastSubShakeNoTarget) {
    const sub = state.subCameras[id];
    const expectedInterval = parseFloat(info.params[1] ?? '0');
    if (sub?.shake && Number.isFinite(expectedInterval) && Math.abs(sub.shake.intervalSec - expectedInterval) > 1e-4) {
      recordFinding(
        'arg-shape:subRenderShake-no-target-shift',
        'arg_shape',
        '[subRenderShake] without #target shifted args by 1',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: info.line,
          stepIndex,
          detail: `expected intervalSec=${expectedInterval} got=${sub.shake.intervalSec}`,
          rawLine: info.rawLine,
        },
        'violation'
      );
    }
  }

  // Verify camera move vs roll didn't clobber each other's duration
  // (CAMERA_HOME occurring after CAMERA_ROLL intentionally resets rotation over CAMERA_HOME's duration.)
  const homeOverridesRoll =
    lastCamMove?.type === 'CAMERA_HOME' && lastCamRoll && lastCamMove.line > lastCamRoll.line;
  if (
    !homeOverridesRoll &&
    lastCamMove &&
    lastCamRoll &&
    Math.abs(lastCamMove.dur - lastCamRoll.dur) > 1e-4 &&
    (lastCamMove.dur > 0 || lastCamRoll.dur > 0)
  ) {
    const camAny = state.camera as unknown as { durationSec: number; rollDurationSec?: number };
    const preservedBoth =
      Math.abs(camAny.durationSec - lastCamMove.dur) <= 1e-4 &&
      camAny.rollDurationSec !== undefined &&
      Math.abs(camAny.rollDurationSec - lastCamRoll.dur) <= 1e-4;
    if (!preservedBoth) {
      recordFinding(
        'clobber:camera-move-vs-roll-duration',
        'batch_clobber',
        'Camera move/home and roll share single camera.durationSec; second command clobbers first duration',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: Math.max(lastCamMove.line, lastCamRoll.line),
          stepIndex,
          detail: `${lastCamMove.type}(${lastCamMove.dur}s) vs CAMERA_ROLL(${lastCamRoll.dur}s) -> state.durationSec=${camAny.durationSec} rollDurationSec=${camAny.rollDurationSec}`,
        },
        'violation'
      );
    }
  }

  // Verify subCamera moveFrom & decoupled move/scale/roll durations
  for (const [id, sub] of Object.entries(state.subCameras)) {
    const subAny = sub as unknown as {
      transitionSec: number;
      scaleTransitionSec?: number;
      moveFrom?: { x: number; y: number };
      cameraDurationSec: number;
      cameraRollDurationSec?: number;
    };

    const pos = subPositioned.get(id);
    const mv = subMoveDur.get(id);
    const sc = subScaleDur.get(id);

    if (pos && mv && mv.dur > 0 && mv.line >= pos.line && !subAny.moveFrom) {
      recordFinding(
        'clobber:subRenderFadein+Move-no-moveFrom',
        'batch_clobber',
        'subRenderFadein(pos) + subRenderMove*(dur>0) in same batch lacks moveFrom (snaps instead of sliding in)',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: mv.line,
          stepIndex,
          detail: `sub=${id} action=${mv.action} dur=${mv.dur}s`,
        },
        'violation'
      );
    }

    if (pos && sc && sc.dur > 0 && pos.line > sc.line) {
      const preservedScale =
        subAny.scaleTransitionSec !== undefined
          ? Math.abs(subAny.scaleTransitionSec - sc.dur) <= 1e-4
          : Math.abs(subAny.transitionSec - sc.dur) <= 1e-4;
      if (!preservedScale) {
        recordFinding(
          'clobber:subRenderMoveScale-clobbered-by-subRenderFadein',
          'batch_clobber',
          'subRenderFadein(pos) resets sub.transitionSec=0, clobbering preceding subRenderMoveScale duration',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: pos.line,
            stepIndex,
            detail: `sub=${id} ${sc.action}(${sc.dur}s) clobbered -> transitionSec=${subAny.transitionSec} scaleTransitionSec=${subAny.scaleTransitionSec}`,
          },
          'violation'
        );
      }
    }

    if (mv && sc && Math.abs(mv.dur - sc.dur) > 1e-4 && (mv.dur > 0 || sc.dur > 0)) {
      const preservedBoth =
        subAny.scaleTransitionSec !== undefined &&
        Math.abs(subAny.scaleTransitionSec - sc.dur) <= 1e-4 &&
        Math.abs(subAny.transitionSec - mv.dur) <= 1e-4;
      if (!preservedBoth) {
        recordFinding(
          'clobber:subRender-scale-vs-move-shared-transitionSec',
          'batch_clobber',
          'SubCamera scale and move share single transitionSec; durations clobber each other',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: Math.max(mv.line, sc.line),
            stepIndex,
            detail: `sub=${id} ${sc.action}(${sc.dur}s) vs ${mv.action}(${mv.dur}s)`,
          },
          'violation'
        );
      }
    }

    const cmv = subCamMoveDur.get(id);
    const crl = subCamRollDur.get(id);
    if (cmv && crl && Math.abs(cmv.dur - crl.dur) > 1e-4 && (cmv.dur > 0 || crl.dur > 0)) {
      const preservedBoth =
        subAny.cameraRollDurationSec !== undefined &&
        Math.abs(subAny.cameraRollDurationSec - crl.dur) <= 1e-4 &&
        Math.abs(subAny.cameraDurationSec - cmv.dur) <= 1e-4;
      if (!preservedBoth) {
        recordFinding(
          'clobber:subCamera-move-vs-roll-duration',
          'batch_clobber',
          'SubCamera move and roll share single cameraDurationSec',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: Math.max(cmv.line, crl.line),
            stepIndex,
            detail: `sub=${id} ${cmv.action}(${cmv.dur}s) vs ${crl.action}(${crl.dur}s)`,
          },
          'violation'
        );
      }
    }
  }
}

interface WalkthroughSummary {
  steps: number;
  ended: boolean;
  complexityScore: number;
  hasFlagsAndBranch: boolean;
}

function runScriptWalkthrough(
  entry: CorpusEntry,
  parsed: ParsedScript,
  ctx: ExecutionContext
): WalkthroughSummary {
  let state = createInitialStageState();
  const timeline = new StageTimeline();
  const choiceVisitCount = new Map<number, number>();
  const everOverlaySlots = new Set<string>();
  const clearedOverlaySlots = new Set<string>();
  const activeDynamicMaskLayers = new Set<string>();
  let subCameraSessionActive = false;
  let inBacklogBlock = false;
  let complexityScore = 0;
  let sawFlag = false;
  let sawBranch = false;

  let guard = 0;
  while (!state.ended && guard < 3000) {
    guard++;
    if (state.choices && state.choices.length > 0) {
      const visits = choiceVisitCount.get(state.pc) ?? 0;
      choiceVisitCount.set(state.pc, visits + 1);
      const pick = state.choices[visits % state.choices.length];
      state = cloneStageState(state);
      state.choiceSelections[state.pc] = pick.targetPc;
      state.pc = pick.targetPc;
      state.choices = null;
      complexityScore += 3;
    }

    const startPc = state.pc;
    const startFlags = { ...state.flags };
    const prevState = state;

    const res = advanceExecution(parsed, state, ctx, { skipWaits: false });
    state = res.state;

    // Detect MAX_EXECUTION_STEPS forced end
    if (
      state.ended &&
      state.pc < parsed.commands.length &&
      parsed.commands[state.pc]?.type !== 'END' &&
      parsed.commands[state.pc - 1]?.type !== 'END'
    ) {
      recordFinding(
        'control:max-execution-steps',
        'control_flow',
        'MAX_EXECUTION_STEPS (4000) hit — script silently truncated/ended',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: parsed.commands[state.pc]?.lineNumber ?? 0,
          stepIndex: state.stepIndex,
          detail: `startPc=${startPc} stuckAtPc=${state.pc}/${parsed.commands.length}`,
        },
        'violation'
      );
      break;
    }

    const batch = collectBatchCommands(parsed, startPc, state.pc, startFlags, ctx.masterGender);
    auditBatchStateEffects(entry, parsed, batch, state, state.stepIndex);

    for (const c of batch) {
      const rawTrim = (parsed.rawLines[c.lineNumber - 1] ?? '').trim();
      if (rawTrim === '[backlogStart]') inBacklogBlock = true;
      else if (rawTrim === '[backlogEnd]') inBacklogBlock = false;

      if (c.type === 'SUB_CAMERA') {
        complexityScore += 2;
        if (c.action === 'subCameraOn') {
          subCameraSessionActive = true;
        } else if (c.action === 'subCameraOff') {
          subCameraSessionActive = false;
          activeDynamicMaskLayers.clear();
        } else if (c.action === 'subCameraFilter') {
          const rawTokens = parseParameters(parsed.rawLines[c.lineNumber - 1] ?? '');
          const filterIdx = rawTokens.findIndex(
            (tok) => tok === 'mask' || tok === 'maskEdge'
          );
          const maskArg = filterIdx >= 0 ? rawTokens[filterIdx + 1] : undefined;
          if (maskArg && maskArg.startsWith('#')) {
            activeDynamicMaskLayers.add(maskArg);
          }
        }
      }
      if (c.type === 'WIPE' || c.type === 'FLASH' || c.type === 'MASK') complexityScore += 1;
      if (c.type === 'CHARA_CROSS_FADE' || c.type === 'CHARA_ROLL' || c.type === 'CHARA_LOOP_MOVE') complexityScore += 1;
      if (c.type === 'FLAG') sawFlag = true;
      if (c.type === 'BRANCH' && c.flagName) sawBranch = true;

      if (c.type === 'CHARA_FADE_IN') {
        const slot = state.characters[c.code];
        if (
          slot &&
          slot.subCameraLayer &&
          subCameraSessionActive &&
          !state.subCameras[slot.subCameraLayer] &&
          !activeDynamicMaskLayers.has(slot.subCameraLayer)
        ) {
          recordFinding(
            'lifecycle:charaFadein-trapped-in-deleted-subCameraLayer',
            'lifecycle_leak',
            '[charaFadein] on slot bound to nonexistent subCameraLayer while sub-camera session is active',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: c.lineNumber,
              stepIndex: state.stepIndex,
              detail: `slot=${c.code} bound to missing subCameraLayer=${slot.subCameraLayer} (activeSubs=[${Object.keys(state.subCameras).join(',')}])`,
              rawLine: (parsed.rawLines[c.lineNumber - 1] ?? '').trim().slice(0, 140),
            },
            'violation'
          );
        }
        if (c.overlay) {
          everOverlaySlots.add(c.code);
          clearedOverlaySlots.delete(c.code);
        } else if (clearedOverlaySlots.has(c.code) && slot?.isOverlay) {
          recordFinding(
            'lifecycle:sticky-isOverlay-leak',
            'lifecycle_leak',
            'Slot retains isOverlay=true after overlayFadeout when reused by normal charaFadein',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: c.lineNumber,
              stepIndex: state.stepIndex,
              detail: `slot=${c.code} still has isOverlay=true`,
              rawLine: (parsed.rawLines[c.lineNumber - 1] ?? '').trim().slice(0, 140),
            },
            'violation'
          );
        }
      }
      if (c.type === 'CHARA_FADE_OUT' && everOverlaySlots.has(c.code)) {
        clearedOverlaySlots.add(c.code);
      }
      if (c.type === 'CHARA_SET' || c.type === 'IMAGE_SET' || c.type === 'SCENE_SET' || c.type === 'EQUIP_SET') {
        everOverlaySlots.delete(c.code);
        clearedOverlaySlots.delete(c.code);
      }
    }

    timeline.syncState(state, false);
    if (res.waitMs > 0) timeline.tick(res.waitMs);
    else if (!res.interactiveStop) timeline.tick(16);

    const frame = timeline.getFrame();
    const lineNum = state.dialogue?.lineNumber ?? parsed.commands[Math.max(0, state.pc - 1)]?.lineNumber ?? 0;

    // High-signal runtime invariants checked ONLY at interactive dialogue stops
    if (res.interactiveStop && state.dialogue) {
      // 1. _COMM dimmed bug: check actual timeline-computed brightness!
      const commSlot = state.characters['_COMM'];
      const commFrame = frame.slots['_COMM'];
      if (
        commSlot &&
        commSlot.visible &&
        commFrame &&
        commFrame.brightness < 0.85 &&
        state.charaTalkOn &&
        state.talkingCode &&
        state.talkingCode !== '_COMM'
      ) {
        const tSlot = state.characters[state.talkingCode];
        if (!tSlot || !tSlot.visible) {
          recordFinding(
            'lifecycle:comm-chara-dimmed-while-speaking',
            'lifecycle_leak',
            'communicationChara (_COMM) dimmed while speaking because talkingCode holds logical slot',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: state.dialogue.lineNumber,
              stepIndex: state.stepIndex,
              detail: `talkingCode="${state.talkingCode}" commBrightness=${commFrame.brightness.toFixed(2)}`,
            },
            'violation'
          );
        }
      }

      // 2. Non-finite or out-of-bounds state
      for (const [code, slot] of Object.entries(state.characters)) {
        if (
          !Number.isFinite(slot.x) ||
          !Number.isFinite(slot.y) ||
          !Number.isFinite(slot.scale) ||
          !Number.isFinite(slot.alpha)
        ) {
          recordFinding(
            'bounds:slot-nan',
            'lifecycle_leak',
            'Character slot has NaN/Infinity field',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: lineNum,
              stepIndex: state.stepIndex,
              detail: `slot=${code}`,
            },
            'violation'
          );
        }
        if (slot.visible && (slot.scale <= 0 || slot.scale > 25)) {
          recordFinding(
            'bounds:slot-scale',
            'lifecycle_leak',
            'Visible slot has invalid scale (<=0 or >25)',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: lineNum,
              stepIndex: state.stepIndex,
              detail: `slot=${code} scale=${slot.scale}`,
            },
            'violation'
          );
        }
        if (slot.alpha < -1e-4 || slot.alpha > 1.0001) {
          recordFinding(
            'bounds:slot-alpha',
            'lifecycle_leak',
            'Slot alpha outside [0, 1]',
            {
              region: entry.region,
              era: entry.era,
              scriptId: entry.scriptId,
              lineNumber: lineNum,
              stepIndex: state.stepIndex,
              detail: `slot=${code} alpha=${slot.alpha}`,
            },
            'violation'
          );
        }
      }

      // 3. maskOverlay stuck opaque while fadeOverlay is clear and characters are visible
      //    (Exclude intentional [backlogStart]..[backlogEnd] pre-population behind [maskout].)
      const visibleMainChars = Object.values(state.characters).filter(
        (c) => c.visible && c.alpha > 0.01 && !c.subCameraLayer && c.assetType === 'chara'
      );
      if (
        !inBacklogBlock &&
        state.maskOverlay.alpha >= 0.95 &&
        state.fadeOverlay.alpha < 0.05 &&
        visibleMainChars.length > 0
      ) {
        recordFinding(
          'overlay:mask-stuck-opaque-over-visible-chars',
          'stuck_overlay',
          'maskOverlay stuck opaque (>=0.95) while fadeOverlay=0 and characters are visible during dialogue',
          {
            region: entry.region,
            era: entry.era,
            scriptId: entry.scriptId,
            lineNumber: state.dialogue.lineNumber,
            stepIndex: state.stepIndex,
            detail: `maskAlpha=${state.maskOverlay.alpha} visibleChars=[${visibleMainChars.map((c) => c.code).join(',')}]`,
          },
          'violation'
        );
      }
    }

    if (prevState.pc === state.pc && !res.interactiveStop && !state.ended) {
      recordFinding(
        'control:pc-stalled',
        'control_flow',
        'PC stalled in advanceExecution',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: lineNum,
          stepIndex: state.stepIndex,
          detail: `pc=${state.pc}`,
        },
        'violation'
      );
      break;
    }
  }

  if (!state.ended) {
    recordFinding(
      'control:walkthrough-loop-guard',
      'control_flow',
      'Walkthrough hit 3000-step safety guard',
      {
        region: entry.region,
        era: entry.era,
        scriptId: entry.scriptId,
        lineNumber: parsed.commands[state.pc]?.lineNumber ?? 0,
        stepIndex: state.stepIndex,
        detail: `pc=${state.pc}/${parsed.commands.length}`,
      },
      'violation'
    );
  }

  return {
    steps: state.stepIndex,
    ended: state.ended,
    complexityScore,
    hasFlagsAndBranch: sawFlag && sawBranch,
  };
}

// ============================================================================
// Invariant 5: Live vs Fast-Forward & Stateful Rollback Equivalence
// ============================================================================

function approxEqual(a: number, b: number, eps = 1e-3): boolean {
  return Math.abs(a - b) <= eps;
}

function diffFrames(a: AnimatedStageFrame, b: AnimatedStageFrame, stateForInfiniteCheck: StageState): string[] {
  const diffs: string[] = [];
  if (a.backgroundUrl !== b.backgroundUrl) diffs.push(`bg`);
  if (a.prevBackgroundUrl !== b.prevBackgroundUrl) diffs.push(`prevBackgroundUrl:${a.prevBackgroundUrl}!=${b.prevBackgroundUrl}`);
  if (a.fadeOverlay.color !== b.fadeOverlay.color || !approxEqual(a.fadeOverlay.alpha, b.fadeOverlay.alpha)) diffs.push(`fadeOverlay`);
  if (a.maskOverlay.color !== b.maskOverlay.color || !approxEqual(a.maskOverlay.alpha, b.maskOverlay.alpha)) diffs.push(`maskOverlay`);
  if (a.tintOverlay.color !== b.tintOverlay.color || !approxEqual(a.tintOverlay.alpha, b.tintOverlay.alpha)) diffs.push(`tintOverlay`);
  if (Boolean(a.wipeOverlay) !== Boolean(b.wipeOverlay)) diffs.push(`wipeOverlay`);
  if (Boolean(a.flash) !== Boolean(b.flash)) diffs.push(`flash`);
  if (a.talkingCode !== b.talkingCode) diffs.push(`talkingCode:${a.talkingCode}!=${b.talkingCode}`);

  const allSlots = new Set([...Object.keys(a.slots), ...Object.keys(b.slots)]);
  for (const code of allSlots) {
    const sa = a.slots[code];
    const sb = b.slots[code];
    if (!sa || !sb) {
      diffs.push(`slot[${code}]:presence`);
      continue;
    }
    const rawSlot = stateForInfiniteCheck.characters[code];
    const hasInfMotion =
      (rawSlot?.shake && rawSlot.shake.durationSec <= 0) ||
      (rawSlot?.loopMove && rawSlot.loopMove.loops <= 0);
    const hasInfFade = rawSlot?.fadeLoop && rawSlot.fadeLoop.loops <= 0;

    if (sa.assetUrl !== sb.assetUrl) diffs.push(`slot[${code}].assetUrl`);
    if (sa.face !== sb.face) diffs.push(`slot[${code}].face:${sa.face}!=${sb.face}`);
    if (sa.prevAssetUrl !== sb.prevAssetUrl) diffs.push(`slot[${code}].prevAssetUrl:${sa.prevAssetUrl}!=${sb.prevAssetUrl}`);
    if (sa.prevFaceOnly !== sb.prevFaceOnly) diffs.push(`slot[${code}].prevFaceOnly:${sa.prevFaceOnly}!=${sb.prevFaceOnly}`);
    if (!hasInfMotion && (!approxEqual(sa.x, sb.x, 1) || !approxEqual(sa.y, sb.y, 1))) {
      diffs.push(`slot[${code}].pos:(${sa.x.toFixed(1)},${sa.y.toFixed(1)})!=(${sb.x.toFixed(1)},${sb.y.toFixed(1)})`);
    }
    if (!approxEqual(sa.scale, sb.scale)) diffs.push(`slot[${code}].scale:${sa.scale}!=${sb.scale}`);
    if (!hasInfFade && !approxEqual(sa.alpha, sb.alpha, 0.02)) {
      diffs.push(`slot[${code}].alpha:${sa.alpha.toFixed(2)}!=${sb.alpha.toFixed(2)}`);
    }
    if (Boolean(sa.cutin) !== Boolean(sb.cutin)) diffs.push(`slot[${code}].cutin`);
  }
  return diffs;
}

function testLiveVsFastForwardAndRollback(
  entry: CorpusEntry,
  parsed: ParsedScript,
  ctx: ExecutionContext
) {
  let state = createInitialStageState();
  const liveTimeline = new StageTimeline();
  const choiceSelections: Record<number, number> = {};
  const stops: Array<{
    stepIndex: number;
    state: StageState;
    snappedFrame: AnimatedStageFrame;
    choicesSoFar: Record<number, number>;
  }> = [];

  let guard = 0;
  while (!state.ended && guard < 3000) {
    guard++;
    if (state.choices && state.choices.length > 0) {
      const pick = state.choices[0];
      choiceSelections[state.pc] = pick.targetPc;
      state = cloneStageState(state);
      state.choiceSelections[state.pc] = pick.targetPc;
      state.pc = pick.targetPc;
      state.choices = null;
    }

    const res = advanceExecution(parsed, state, ctx, { skipWaits: false });
    state = res.state;
    liveTimeline.syncState(state, false);
    if (res.waitMs > 0) {
      liveTimeline.tick(res.waitMs);
    } else if (!res.interactiveStop) {
      liveTimeline.tick(16);
    } else {
      const snappedFrame = liveTimeline.snapFinite();
      if (state.dialogue && !state.ended) {
        stops.push({
          stepIndex: state.stepIndex,
          state: cloneStageState(state),
          snappedFrame,
          choicesSoFar: { ...choiceSelections },
        });
      }
    }
  }

  if (stops.length < 4) return;
  const uniqueIndices = Array.from(
    new Set([
      Math.floor(stops.length * 0.25),
      Math.floor(stops.length * 0.5),
      Math.floor(stops.length * 0.75),
      stops.length - 1,
    ])
  );

  for (const idx of uniqueIndices) {
    const cp = stops[idx];

    // 1. Live vs fastForwardToStep (empty initial flags)
    const ff = fastForwardToStep(parsed, cp.stepIndex, {}, ctx, cp.choicesSoFar);
    if (ff.state.pc !== cp.state.pc || ff.state.dialogue?.lineNumber !== cp.state.dialogue?.lineNumber) {
      recordFinding(
        'divergence:ff-pc-or-dialogue',
        'ff_rollback_divergence',
        'Live vs fastForwardToStep landed on different PC / dialogue line',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: cp.state.dialogue?.lineNumber ?? 0,
          stepIndex: cp.stepIndex,
          detail: `livePc=${cp.state.pc} ffPc=${ff.state.pc}`,
        },
        'violation'
      );
    }

    // 2. Settled live frame vs fresh instant FF frame
    const ffTimeline = new StageTimeline();
    ffTimeline.syncState(ff.state, true);
    const frameDiffs = diffFrames(cp.snappedFrame, ffTimeline.getFrame(), cp.state);
    if (frameDiffs.length > 0) {
      const key = frameDiffs[0].split(':')[0].replace(/\[[^\]]+\]/, '[*]');
      recordFinding(
        `divergence:live-vs-ff-frame:${key}`,
        'ff_rollback_divergence',
        `Settled live frame vs instant FF frame divergence (${key})`,
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: cp.state.dialogue?.lineNumber ?? 0,
          stepIndex: cp.stepIndex,
          detail: frameDiffs.slice(0, 5).join('; '),
        },
        'violation'
      );
    }

    // 3. Rollback on reused StageTimeline (syncState(earlier, instant=true))
    const rollbackTimeline = new StageTimeline();
    for (const s of stops) {
      rollbackTimeline.syncState(s.state, false);
      rollbackTimeline.tick(50);
    }
    rollbackTimeline.syncState(cp.state, true);
    const freshTimeline = new StageTimeline();
    freshTimeline.syncState(cp.state, true);
    const rbDiffs = diffFrames(freshTimeline.getFrame(), rollbackTimeline.getFrame(), cp.state);
    if (rbDiffs.length > 0) {
      const key = rbDiffs[0].split(':')[0].replace(/\[[^\]]+\]/, '[*]');
      recordFinding(
        `divergence:rollback-reuse:${key}`,
        'ff_rollback_divergence',
        `StageTimeline.syncState(earlier, instant=true) leaks stale cross-fade/face-fade state on rollback (${key})`,
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: cp.state.dialogue?.lineNumber ?? 0,
          stepIndex: cp.stepIndex,
          detail: rbDiffs.slice(0, 5).join('; '),
        },
        'violation'
      );
    }
  }
}

// ============================================================================
// Main Runner
// ============================================================================

async function main() {
  const t0 = Date.now();
  supportedWipeTokens = await loadSupportedWipeStyleTokens();
  const execCtx: ExecutionContext = { masterGender: 'male', masterName: 'Ritsuka' };

  let corpus: CorpusEntry[] = [];
  if (ALL_JP_MODE) {
    console.log(`[test:corpus] Mode: ALL CACHED JP SCRIPTS (cache: ${path.relative(REPO_ROOT, CACHE_ROOT) || '.'})`);
    corpus = await loadAllCachedJpCorpus();
  } else {
    console.log(`[test:corpus] Mode: Stratified JP + CN Gate (~278 scripts, cache: ${path.relative(REPO_ROOT, CACHE_ROOT) || '.'})`);
    const jpEntries = await buildRegionCorpus('JP', {
      Part1: 30,
      'Part1.5': 20,
      Part2: 65,
      OrdealCall: 45,
      Event94: 45,
    });
    const cnEntries = await buildRegionCorpus('CN', {
      Part1: 10,
      'Part1.5': 8,
      Part2: 24,
      OrdealCall: 16,
      Event94: 15,
    });
    corpus = [...jpEntries, ...cnEntries];
  }

  const byRegionEra: Record<string, number> = {};
  for (const e of corpus) {
    const k = `${e.region}:${e.era}`;
    byRegionEra[k] = (byRegionEra[k] ?? 0) + 1;
  }
  console.log(`[test:corpus] Loaded ${corpus.length} scripts:`, byRegionEra);

  let totalCommands = 0;
  let totalSteps = 0;
  let parseErrors = 0;
  let runtimeErrors = 0;
  const parsedEntries: Array<{
    entry: CorpusEntry;
    parsed: ParsedScript;
    complexity: number;
    hasFlagsAndBranch: boolean;
  }> = [];

  for (const entry of corpus) {
    if (!entry.raw) continue;
    let parsed: ParsedScript;
    try {
      parsed = parseScript(entry.region, entry.scriptId, entry.raw);
    } catch (err) {
      parseErrors++;
      recordFinding(
        'crash:parseScript',
        'control_flow',
        'parseScript threw an exception',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: 0,
          detail: err instanceof Error ? err.message : String(err),
        },
        'violation'
      );
      continue;
    }

    totalCommands += parsed.commands.length;
    auditStaticControlFlowAndParser(entry, parsed);

    try {
      const summary = runScriptWalkthrough(entry, parsed, execCtx);
      totalSteps += summary.steps;
      parsedEntries.push({
        entry,
        parsed,
        complexity: summary.complexityScore,
        hasFlagsAndBranch: summary.hasFlagsAndBranch,
      });
    } catch (err) {
      runtimeErrors++;
      recordFinding(
        'crash:runtime',
        'control_flow',
        'Runtime walkthrough threw an exception',
        {
          region: entry.region,
          era: entry.era,
          scriptId: entry.scriptId,
          lineNumber: 0,
          detail: err instanceof Error ? err.message : String(err),
        },
        'violation'
      );
    }
  }

  const flagBranchScripts = parsedEntries.filter((p) => p.hasFlagsAndBranch).slice(0, 30);
  const topComplex = [...parsedEntries]
    .sort((a, b) => b.complexity - a.complexity)
    .slice(0, ALL_JP_MODE ? 80 : 45);
  const ffSet = new Map<string, (typeof parsedEntries)[number]>();
  for (const item of [...topComplex, ...flagBranchScripts]) {
    ffSet.set(`${item.entry.region}/${item.entry.scriptId}`, item);
  }
  const ffSample = Array.from(ffSet.values());

  console.log(`[test:corpus] Running Live vs Fast-Forward & Rollback checks on ${ffSample.length} scripts...`);
  for (const item of ffSample) {
    testLiveVsFastForwardAndRollback(item.entry, item.parsed, execCtx);
  }

  const elapsedMs = Date.now() - t0;

  const rankedClusters = Array.from(clusters.values())
    .map((c) => ({
      id: c.id,
      severity: c.severity,
      category: c.category,
      title: c.title,
      affectedScripts: c.scripts.size,
      totalHits: c.count,
      samples: c.samples,
    }))
    .sort((a, b) => b.affectedScripts - a.affectedScripts || b.totalHits - a.totalHits);

  const violations = rankedClusters.filter((c) => c.severity === 'violation');
  const infos = rankedClusters.filter((c) => c.severity === 'info');
  const totalViolationHits = violations.reduce((sum, c) => sum + c.totalHits, 0);

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedMs,
    mode: ALL_JP_MODE ? 'all-jp' : 'stratified-jp-cn',
    strict: STRICT_MODE,
    corpusStats: {
      totalScripts: corpus.length,
      byRegionEra,
      totalCommands,
      totalInteractiveSteps: totalSteps,
      parseErrors,
      runtimeErrors,
      ffRollbackSampleSize: ffSample.length,
    },
    violationClusterCount: violations.length,
    totalViolationHits,
    infoClusterCount: infos.length,
    clusters: rankedClusters,
  };

  if (!NO_REPORT) {
    await ensureDir(path.dirname(REPORT_OUT_PATH));
    await fs.writeFile(REPORT_OUT_PATH, JSON.stringify(report, null, 2), 'utf8');
  }

  console.log('\n====================================================================');
  console.log(`CORPUS TEST COMPLETE in ${(elapsedMs / 1000).toFixed(2)}s`);
  console.log(
    `Scripts: ${corpus.length} | Commands: ${totalCommands} | Steps: ${totalSteps} | FF Sample: ${ffSample.length}`
  );
  console.log(
    `Confirmed Violations: ${violations.length} clusters (${totalViolationHits} hits) | Informational: ${infos.length} clusters`
  );
  console.log('====================================================================\n');

  const categories: FindingCluster['category'][] = [
    'renderer_compat',
    'arg_shape',
    'batch_clobber',
    'lifecycle_leak',
    'stuck_overlay',
    'ff_rollback_divergence',
    'control_flow',
    'parser_gap',
  ];

  console.log('=== CONFIRMED VIOLATIONS ===');
  if (violations.length === 0) {
    console.log('  (none — all invariants clean!)\n');
  } else {
    for (const cat of categories) {
      const items = violations.filter((c) => c.category === cat);
      if (items.length === 0) continue;
      console.log(`--- [${cat.toUpperCase()}] (${items.length} clusters) ---`);
      for (const item of items.slice(0, 15)) {
        const ex = item.samples[0];
        const exLoc = ex ? `${ex.region}/${ex.scriptId}:L${ex.lineNumber}` : '';
        console.log(
          `  ${item.id.padEnd(54)} scripts=${String(item.affectedScripts).padEnd(5)} hits=${String(item.totalHits).padEnd(6)} ex=${exLoc}`
        );
        if (ex?.detail) console.log(`      -> ${ex.detail.slice(0, 125)}`);
      }
      console.log('');
    }
  }

  if (infos.length > 0) {
    console.log(`=== INFORMATIONAL / UPSTREAM QUIRKS (${infos.length} clusters, top 10) ===`);
    for (const item of infos.slice(0, 10)) {
      const ex = item.samples[0];
      const exLoc = ex ? `${ex.region}/${ex.scriptId}:L${ex.lineNumber}` : '';
      console.log(
        `  ${item.id.padEnd(54)} scripts=${String(item.affectedScripts).padEnd(5)} hits=${String(item.totalHits).padEnd(6)} ex=${exLoc}`
      );
    }
    console.log('');
  }

  if (!NO_REPORT) {
    console.log(`JSON report written to: ${path.relative(REPO_ROOT, REPORT_OUT_PATH)}`);
  }

  if (STRICT_MODE && violations.length > 0) {
    console.error(
      `[test:corpus] --strict FAILED: ${violations.length} confirmed violation clusters (${totalViolationHits} hits).`
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
