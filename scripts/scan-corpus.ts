import fs from 'node:fs/promises';
import path from 'node:path';
import type { Region, WarBasic, WarNice } from '../src/types/atlas';
import { parseScript } from '../src/engine/parser';
import {
  advanceExecution,
  createInitialStageState,
  type ExecutionContext,
} from '../src/engine/runtime';

const API_HOST = 'https://api.atlasacademy.io';
const CACHE_ROOT = path.resolve(process.cwd(), '.corpus-cache');
const CONCURRENCY = 20;

interface ScriptEntry {
  scriptId: string;
  scriptUrl: string;
  warId: number;
}

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function fetchCachedText(url: string, cachePath: string): Promise<string | null> {
  try {
    return await fs.readFile(cachePath, 'utf8');
  } catch {
    // Cache miss
  }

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

async function main() {
  const region = parseArg('region', 'JP').toUpperCase() as Region;
  const maxScriptsArg = parseInt(parseArg('limit', '0'), 10);
  const regionDir = path.join(CACHE_ROOT, region);
  await ensureDir(regionDir);

  console.log(`[corpus-scan] Region: ${region}, cache: ${regionDir}`);

  // 1. Fetch basic_war.json
  const warsText = await fetchCachedText(
    `${API_HOST}/export/${region}/basic_war.json`,
    path.join(regionDir, 'basic_war.json')
  );
  if (!warsText) throw new Error('Failed to fetch basic_war.json');
  const wars = JSON.parse(warsText) as WarBasic[];
  console.log(`[corpus-scan] Found ${wars.length} wars. Fetching war details...`);

  // 2. Fetch all nice war details (cached)
  const scriptMap = new Map<string, ScriptEntry>();
  let warDone = 0;
  await mapPool(wars, CONCURRENCY, async (war) => {
    const warText = await fetchCachedText(
      `${API_HOST}/nice/${region}/war/${war.id}`,
      path.join(regionDir, 'wars', `${war.id}.json`)
    );
    warDone++;
    if (warDone % 50 === 0 || warDone === wars.length) {
      process.stdout.write(`\r[corpus-scan] Wars fetched: ${warDone}/${wars.length}`);
    }
    if (!warText) return;
    try {
      const detail = JSON.parse(warText) as WarNice;
      for (const spot of detail.spots ?? []) {
        for (const quest of spot.quests ?? []) {
          for (const ps of quest.phaseScripts ?? []) {
            for (const sc of ps.scripts ?? []) {
              if (sc.scriptId && sc.script && !scriptMap.has(sc.scriptId)) {
                scriptMap.set(sc.scriptId, {
                  scriptId: sc.scriptId,
                  scriptUrl: sc.script,
                  warId: war.id,
                });
              }
            }
          }
        }
      }
    } catch {
      // ignore malformed war json
    }
  });
  console.log('');

  let entries = Array.from(scriptMap.values());
  if (maxScriptsArg > 0) entries = entries.slice(0, maxScriptsArg);
  console.log(`[corpus-scan] Total unique scripts discovered: ${entries.length}. Downloading/caching...`);

  // 3. Download & scan every script
  const unparsedStats = new Map<
    string,
    { count: number; scripts: number; samples: string[]; locations: string[] }
  >();
  const parseErrors: Array<{ scriptId: string; error: string }> = [];
  const runtimeErrors: Array<{ scriptId: string; error: string }> = [];
  const danglingBranches = new Map<string, number>();
  const nanIssues: Array<{ scriptId: string; detail: string }> = [];
  const loopGuardHits: string[] = [];

  let scanned = 0;
  let emptyOrMissing = 0;
  let totalCommands = 0;
  let totalUnparsed = 0;
  let cleanScripts = 0;

  const execCtx: ExecutionContext = {
    masterGender: 'male',
    masterName: 'Ritsuka',
  };

  await mapPool(entries, CONCURRENCY, async (entry) => {
    const raw = await fetchCachedText(
      entry.scriptUrl,
      path.join(regionDir, 'scripts', `${entry.scriptId}.txt`)
    );
    scanned++;
    if (scanned % 200 === 0 || scanned === entries.length) {
      process.stdout.write(`\r[corpus-scan] Scripts scanned: ${scanned}/${entries.length}`);
    }
    if (!raw || raw.trim().length === 0) {
      emptyOrMissing++;
      return;
    }

    let parsed;
    try {
      parsed = parseScript(region, entry.scriptId, raw);
    } catch (err) {
      parseErrors.push({
        scriptId: entry.scriptId,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    totalCommands += parsed.commands.length;
    totalUnparsed += parsed.unparsedCount;
    if (parsed.unparsedCount === 0) cleanScripts++;

    const seenInThisScript = new Set<string>();
    for (const cmd of parsed.commands) {
      if (cmd.type === 'UNPARSED') {
        const key = cmd.parameters[0] || cmd.raw.slice(0, 32);
        let st = unparsedStats.get(key);
        if (!st) {
          st = { count: 0, scripts: 0, samples: [], locations: [] };
          unparsedStats.set(key, st);
        }
        st.count++;
        if (!seenInThisScript.has(key)) {
          seenInThisScript.add(key);
          st.scripts++;
        }
        if (st.samples.length < 3 && !st.samples.includes(cmd.raw.trim())) {
          st.samples.push(cmd.raw.trim());
        }
        if (st.locations.length < 3) {
          st.locations.push(`${entry.scriptId}:L${cmd.lineNumber}`);
        }
      } else if (cmd.type === 'BRANCH') {
        if (cmd.labelName && parsed.labels[cmd.labelName] === undefined) {
          danglingBranches.set(
            entry.scriptId,
            (danglingBranches.get(entry.scriptId) ?? 0) + 1
          );
        }
      }
    }

    // Runtime walkthrough check (rotates choice index on repeated visits to exit quiz/menu loops)
    try {
      let st = createInitialStageState();
      const choiceVisitCount = new Map<number, number>();
      let guard = 0;
      while (!st.ended && guard < 1500) {
        guard++;
        if (st.choices && st.choices.length > 0) {
          const visits = choiceVisitCount.get(st.pc) ?? 0;
          choiceVisitCount.set(st.pc, visits + 1);
          const pick = st.choices[visits % st.choices.length];
          st.pc = pick.targetPc;
          st.choices = null;
        }
        const res = advanceExecution(parsed, st, execCtx, { skipWaits: true });
        st = res.state;
        // Validate no NaN values in active characters
        for (const c of Object.values(st.characters)) {
          if (
            Number.isNaN(c.x) ||
            Number.isNaN(c.y) ||
            Number.isNaN(c.scale) ||
            Number.isNaN(c.alpha)
          ) {
            nanIssues.push({
              scriptId: entry.scriptId,
              detail: `slot ${c.code} x=${c.x} y=${c.y} scale=${c.scale} alpha=${c.alpha}`,
            });
            break;
          }
        }
      }
      if (!st.ended) {
        loopGuardHits.push(entry.scriptId);
      }
    } catch (err) {
      runtimeErrors.push({
        scriptId: entry.scriptId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
  console.log('');

  const sortedUnparsed = Array.from(unparsedStats.entries())
    .map(([command, info]) => ({ command, ...info }))
    .sort((a, b) => b.count - a.count);

  const report = {
    region,
    generatedAt: new Date().toISOString(),
    summary: {
      totalWars: wars.length,
      totalScriptsDiscovered: entries.length,
      scriptsParsed: entries.length - emptyOrMissing - parseErrors.length,
      emptyOrMissing,
      cleanScripts,
      totalCommands,
      totalUnparsed,
      uniqueUnparsedCommands: sortedUnparsed.length,
      parseErrorsCount: parseErrors.length,
      runtimeErrorsCount: runtimeErrors.length,
      nanIssuesCount: nanIssues.length,
      loopGuardHitsCount: loopGuardHits.length,
      danglingBranchScriptsCount: danglingBranches.size,
    },
    unparsedCommands: sortedUnparsed,
    parseErrors: parseErrors.slice(0, 50),
    runtimeErrors: runtimeErrors.slice(0, 50),
    nanIssues: nanIssues.slice(0, 50),
    loopGuardHits: loopGuardHits.slice(0, 50),
  };

  const reportJsonPath = path.join(regionDir, 'report.json');
  await fs.writeFile(reportJsonPath, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n=== CORPUS SCAN SUMMARY ===');
  console.log(JSON.stringify(report.summary, null, 2));
  console.log('\n=== TOP 40 UNPARSED COMMANDS ===');
  for (const item of sortedUnparsed.slice(0, 40)) {
    console.log(
      `${item.command.padEnd(28)} count=${String(item.count).padEnd(7)} scripts=${String(item.scripts).padEnd(6)} ex: ${item.samples[0]}`
    );
  }
  console.log(`\nFull report saved to: ${reportJsonPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
