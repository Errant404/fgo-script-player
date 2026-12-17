/**
 * FGO Script Player — Automated Headless Browser E2E Test Suite
 *
 * Run via:
 *   pnpm test:e2e                                        # Auto-spawns Vite on an ephemeral free port
 *   pnpm test:e2e -- --url http://127.0.0.1:5173         # Reuse an already-running dev/preview server
 *   pnpm test:e2e -- --screenshot-dir ./e2e-shots        # Save visual proof PNGs
 *   pnpm test:e2e -- --no-fail                           # Exit 0 even if checks fail (baseline capture)
 *
 * Browser binary resolution (zero hardcoded absolute paths):
 *   1. process.env.CHROME_PATH
 *   2. PATH lookup via `which`: brave, brave-browser, chromium, chromium-browser, google-chrome
 *   3. Playwright default Chromium binary
 */

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium, type Browser, type Page } from 'playwright-core';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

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

const URL_ARG = getFlagValue('url');
const FILTER_ARG = getFlagValue('filter');
const SCREENSHOT_DIR_ARG = getFlagValue('screenshot-dir');
const SCREENSHOT_DIR = SCREENSHOT_DIR_ARG ? path.resolve(SCREENSHOT_DIR_ARG) : null;
const NO_FAIL = process.argv.includes('--no-fail');

// ============================================================================
// Dynamic Browser Binary Discovery (Zero Hardcoded Paths)
// ============================================================================

function resolveBrowserExecutable(): { executablePath?: string; source: string } {
  const envPath = process.env.CHROME_PATH?.trim();
  if (envPath && existsSync(envPath)) {
    return { executablePath: envPath, source: 'CHROME_PATH' };
  }

  const candidates = [
    'brave',
    'brave-browser',
    'chromium',
    'chromium-browser',
    'google-chrome',
  ];
  for (const bin of candidates) {
    try {
      const resolved = execFileSync('which', [bin], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (resolved && existsSync(resolved)) {
        return { executablePath: resolved, source: `PATH:${bin}` };
      }
    } catch {
      // candidate not in PATH
    }
  }

  return { executablePath: undefined, source: 'playwright-default' };
}

// ============================================================================
// Ephemeral Vite Dev Server Lifecycle (when --url is omitted)
// ============================================================================

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to bind ephemeral port')));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // server still booting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

async function startEphemeralVite(): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(
    'pnpm',
    ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    }
  );

  let stderrTail = '';
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + String(chunk)).slice(-1500);
  });

  const stop = async () => {
    if (child.exitCode !== null || child.killed) return;
    child.kill('SIGTERM');
    await Promise.race([
      new Promise<void>((r) => child.once('exit', () => r())),
      new Promise<void>((r) =>
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          r();
        }, 3000)
      ),
    ]);
  };

  try {
    await waitForHttpReady(baseUrl, 25000);
  } catch (err) {
    await stop();
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nVite stderr:\n${stderrTail}`);
  }

  return { baseUrl, stop };
}

// ============================================================================
// Zero-Dependency 8-bit PNG Decoder for Canvas Pixel Assertions
// ============================================================================

interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf: Buffer): DecodedPng {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('Invalid PNG signature');
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buf.length) break;

    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = new Uint8Array(height * stride);

  let inOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inOff++];
    const rowOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[inOff++];
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0;
      const b = y > 0 ? recon[rowOff - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowOff - stride + x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 0xff;
      recon[rowOff + x] = val;
    }
  }

  if (bpp === 4) return { width, height, rgba: recon };

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

interface RegionStats {
  pixels: number;
  meanLuma: number;
  nonBlackRatio: number;
  lumaVariance: number;
}

function measureRegion(
  img: DecodedPng,
  x0Frac: number,
  y0Frac: number,
  x1Frac: number,
  y1Frac: number
): RegionStats {
  const x0 = Math.max(0, Math.floor(img.width * x0Frac));
  const y0 = Math.max(0, Math.floor(img.height * y0Frac));
  const x1 = Math.min(img.width, Math.ceil(img.width * x1Frac));
  const y1 = Math.min(img.height, Math.ceil(img.height * y1Frac));

  let count = 0;
  let sumLuma = 0;
  let sumLumaSq = 0;
  let nonBlack = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * img.width + x) * 4;
      const r = img.rgba[idx];
      const g = img.rgba[idx + 1];
      const b = img.rgba[idx + 2];
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumLuma += luma;
      sumLumaSq += luma * luma;
      if (r + g + b > 24) nonBlack++;
      count++;
    }
  }

  const meanLuma = count > 0 ? sumLuma / count : 0;
  const variance = count > 0 ? Math.max(0, sumLumaSq / count - meanLuma * meanLuma) : 0;
  return {
    pixels: count,
    meanLuma,
    nonBlackRatio: count > 0 ? nonBlack / count : 0,
    lumaVariance: variance,
  };
}

function diffRegions(
  a: DecodedPng,
  b: DecodedPng,
  x0Frac: number,
  y0Frac: number,
  x1Frac: number,
  y1Frac: number
): { changedRatio: number; meanRgbDelta: number } {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  const x0 = Math.max(0, Math.floor(w * x0Frac));
  const y0 = Math.max(0, Math.floor(h * y0Frac));
  const x1 = Math.min(w, Math.ceil(w * x1Frac));
  const y1 = Math.min(h, Math.ceil(h * y1Frac));

  let count = 0;
  let changed = 0;
  let deltaSum = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      const d =
        Math.abs(a.rgba[ia] - b.rgba[ib]) +
        Math.abs(a.rgba[ia + 1] - b.rgba[ib + 1]) +
        Math.abs(a.rgba[ia + 2] - b.rgba[ib + 2]);
      deltaSum += d;
      if (d > 24) changed++;
      count++;
    }
  }

  return {
    changedRatio: count > 0 ? changed / count : 0,
    meanRgbDelta: count > 0 ? deltaSum / count : 0,
  };
}

// ============================================================================
// Telemetry & Probe Harness
// ============================================================================

interface ProbeTelemetry {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: Array<{ status: number; url: string }>;
  expectedFallback404s: number;
  mediaRequestCounts: Map<string, number>;
}

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface ProbeSummary {
  id: string;
  passed: boolean;
  elapsedMs: number;
  checks: CheckResult[];
  telemetry: {
    consoleErrors: number;
    pageErrors: number;
    httpErrors: number;
    expectedFallback404s: number;
    duplicateMediaUrls: Array<{ url: string; count: number }>;
  };
}

function isExpectedAtlasFallback404(url: string, status: number): boolean {
  // FGO background loader intentionally probes *_1344_626.png before falling back to *.png
  return status === 404 && url.includes('static.atlasacademy.io') && url.endsWith('_1344_626.png');
}

function isTrackedMediaOrApiUrl(url: string): boolean {
  return (
    url.includes('static.atlasacademy.io') ||
    url.includes('api.atlasacademy.io/raw/') ||
    url.includes('api.atlasacademy.io/nice/')
  );
}

async function saveShot(buf: Buffer, filename: string) {
  if (!SCREENSHOT_DIR) return;
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, filename), buf);
}

async function waitForStageReady(page: Page, timeoutMs = 30000) {
  await page.waitForSelector('.stage-pixi-host canvas', { timeout: timeoutMs });
  await page.waitForFunction(
    () => !document.querySelector('.loading-overlay') && !document.querySelector('.buffering-overlay'),
    { timeout: timeoutMs }
  );
  await page.waitForSelector('.dialogue-panel, .choice-btn', { timeout: timeoutMs });
  await page.waitForTimeout(700);
}

async function captureStagePng(page: Page, filename?: string): Promise<DecodedPng> {
  const stageEl = page.locator('.stage-canvas');
  const box = await stageEl.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error('Stage canvas bounding box unavailable');
  }
  const clip = {
    x: Math.max(0, Math.floor(box.x)),
    y: Math.max(0, Math.floor(box.y)),
    width: Math.max(1, Math.floor(box.width)),
    height: Math.max(1, Math.floor(box.height)),
  };
  const buf = await page.screenshot({ type: 'png', clip });
  if (filename) await saveShot(buf, filename);
  return decodePng(buf);
}

async function runProbe(
  browser: Browser,
  id: string,
  fn: (page: Page, checks: CheckResult[], telemetry: ProbeTelemetry) => Promise<void>
): Promise<ProbeSummary | null> {
  if (FILTER_ARG && !new RegExp(FILTER_ARG, 'i').test(id)) {
    return null;
  }
  const t0 = Date.now();
  console.log(`[test:e2e] -> Running ${id}...`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();

  const telemetry: ProbeTelemetry = {
    consoleErrors: [],
    pageErrors: [],
    httpErrors: [],
    expectedFallback404s: 0,
    mediaRequestCounts: new Map(),
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Browser logs generic "Failed to load resource: the server responded with a status of 404"
      // for expected *_1344_626.png fallback probes; HTTP response listener tracks real 4xx/5xx.
      if (txt.includes('Failed to load resource') && txt.includes('404')) return;
      telemetry.consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => {
    telemetry.pageErrors.push(err.message);
  });
  page.on('request', (req) => {
    const url = req.url();
    if (isTrackedMediaOrApiUrl(url)) {
      telemetry.mediaRequestCounts.set(url, (telemetry.mediaRequestCounts.get(url) ?? 0) + 1);
    }
  });
  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 400) {
      if (isExpectedAtlasFallback404(url, status)) {
        telemetry.expectedFallback404s++;
      } else {
        telemetry.httpErrors.push({ status, url });
      }
    }
  });

  const checks: CheckResult[] = [];
  try {
    await fn(page, checks, telemetry);
  } catch (err) {
    checks.push({
      name: 'probe-execution',
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    await ctx.close();
  }

  const duplicateMediaUrls = Array.from(telemetry.mediaRequestCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([url, count]) => ({ url, count }))
    .sort((a, b) => b.count - a.count);

  checks.push({
    name: 'zero-pageerror',
    passed: telemetry.pageErrors.length === 0,
    detail:
      telemetry.pageErrors.length === 0
        ? '0 pageerrors'
        : `${telemetry.pageErrors.length}: ${telemetry.pageErrors[0]}`,
  });
  checks.push({
    name: 'zero-console-error',
    passed: telemetry.consoleErrors.length === 0,
    detail:
      telemetry.consoleErrors.length === 0
        ? '0 console.errors'
        : `${telemetry.consoleErrors.length}: ${telemetry.consoleErrors[0]}`,
  });
  checks.push({
    name: 'zero-http-4xx-5xx',
    passed: telemetry.httpErrors.length === 0,
    detail:
      telemetry.httpErrors.length === 0
        ? `0 unexpected HTTP errors (${telemetry.expectedFallback404s} expected _1344_626 fallback 404s)`
        : `${telemetry.httpErrors.length} errors, e.g. ${telemetry.httpErrors[0].status} ${telemetry.httpErrors[0].url}`,
  });
  checks.push({
    name: 'zero-duplicate-media-storm',
    passed: duplicateMediaUrls.length === 0,
    detail:
      duplicateMediaUrls.length === 0
        ? '0 duplicate media/API fetches'
        : `${duplicateMediaUrls.length} duplicated URLs (max=${duplicateMediaUrls[0].count}x ${duplicateMediaUrls[0].url})`,
  });

  const passed = checks.every((c) => c.passed);
  const elapsedMs = Date.now() - t0;
  console.log(
    `[test:e2e] <- ${passed ? 'PASS' : 'FAIL'} ${id} (${(elapsedMs / 1000).toFixed(2)}s)`
  );
  return {
    id,
    passed,
    elapsedMs,
    checks,
    telemetry: {
      consoleErrors: telemetry.consoleErrors.length,
      pageErrors: telemetry.pageErrors.length,
      httpErrors: telemetry.httpErrors.length,
      expectedFallback404s: telemetry.expectedFallback404s,
      duplicateMediaUrls,
    },
  };
}

// ============================================================================
// Curated High-Risk Real FGO Script Probes
// ============================================================================

async function runAllProbes(browser: Browser, baseUrl: string): Promise<ProbeSummary[]> {
  const rawResults: Array<ProbeSummary | null> = [];
  const results = {
    push: (item: ProbeSummary | null) => {
      if (item) rawResults.push(item);
    },
  };

  // 1a. JP/0100060620 step 38 — wipeFilter cinema 0.5 0 (regression guard: top/bottom bars only, left-center NOT black)
  results.push(
    await runProbe(browser, 'JP/0100060620-wipeFilter-cinema', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100060620&step=38`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '01a_jp_0100060620_step38_cinema.png');

      // Left-center stage region (would be 100% solid black if cinema fell back to L->R wipe)
      const leftCenter = measureRegion(img, 0.16, 0.35, 0.42, 0.65);
      // Top-right bar region (should be solid black cinema letterbox bar)
      const topBar = measureRegion(img, 0.55, 0.02, 0.92, 0.08);

      checks.push({
        name: 'left-center-not-black-wall',
        passed: leftCenter.meanLuma > 15 && leftCenter.nonBlackRatio > 0.5,
        detail: `meanLuma=${leftCenter.meanLuma.toFixed(1)}, nonBlack=${(leftCenter.nonBlackRatio * 100).toFixed(1)}%`,
      });
      checks.push({
        name: 'top-cinema-letterbox-bar-present',
        passed: topBar.meanLuma < 15,
        detail: `topBar meanLuma=${topBar.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 1b. JP/9401191750 step 40 — wipeFilter moya 0.5 1.0 (must NOT draw left-50% black wall)
  results.push(
    await runProbe(browser, 'JP/9401191750-wipeFilter-moya', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9401191750&step=40`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '01b_jp_9401191750_step40_moya.png');

      // Left-center stage region: BEFORE fix, unsupported 'moya' falls through to g.rect(0, 0, w*0.5, h) -> 0.0 luma / 0.0% non-black!
      // AFTER fix, dark cavern BG + soft radial vignette leaves left-center clearly visible (~10 luma, ~59% non-black).
      const leftCenter = measureRegion(img, 0.14, 0.25, 0.44, 0.68);
      checks.push({
        name: 'moya-left-center-not-black-wall',
        passed: leftCenter.meanLuma >= 6 && leftCenter.nonBlackRatio >= 0.3,
        detail: `meanLuma=${leftCenter.meanLuma.toFixed(1)}, nonBlack=${(leftCenter.nonBlackRatio * 100).toFixed(1)}%`,
      });
    })
  );

  // 2. JP/0300131151 step 39 -> 40 — charaLayer NORMAL character visibility
  //    Step 39 shows Mash (slot A) at center; Step 40 shows Kadoc (slot C) at center on same BG.
  //    BEFORE fix: both A and C are trapped in deleted #A -> empty BG on both steps (~0% diff).
  //    AFTER fix: Mash vs Kadoc occupy center stage (>10% pixel delta).
  results.push(
    await runProbe(browser, 'JP/0300131151-charaLayer-NORMAL', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300131151&step=39`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const step39Text = (await page.locator('.dialogue-body').textContent()) ?? '';
      const img39 = await captureStagePng(page, '02a_jp_0300131151_step39_mash.png');

      // Advance to step 40 (Kadoc replaces Mash on identical background 170500)
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForTimeout(200);
      await page.waitForFunction(
        (prev) => {
          const el = document.querySelector('.dialogue-body');
          return Boolean(el && el.textContent && el.textContent !== prev && el.textContent.includes('現在'));
        },
        step39Text,
        { timeout: 15000 }
      );
      await page.waitForTimeout(700);
      const img40 = await captureStagePng(page, '02b_jp_0300131151_step40_kadoc.png');

      const centerDiff = diffRegions(img39, img40, 0.32, 0.12, 0.68, 0.72);
      checks.push({
        name: 'characters-visible-after-charaLayer-NORMAL',
        passed: centerDiff.changedRatio >= 0.08,
        detail: `step39-vs-step40 center diff=${(centerDiff.changedRatio * 100).toFixed(1)}% (meanDelta=${centerDiff.meanRgbDelta.toFixed(1)})`,
      });
    })
  );

  // 3. JP/0300121450 step 22 -> 23 — subRenderFadein + subRenderMove horizontal slide-in
  //    L458: [subRenderFadein 0.4 -1500,-350] + L459: [subRenderMove 0,-350 0.4]
  //    BEFORE fix: lacks moveFrom -> snaps straight to x=0, fading in symmetrically on left & right.
  //    AFTER fix: slides in from x=-1500 to x=0 -> early frames show content on left before right settles.
  results.push(
    await runProbe(browser, 'JP/0300121450-subRenderFadein-Move', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300121450&step=22`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const baseImg = await captureStagePng(page, '03a_jp_0300121450_step22_before.png');

      // Advance from step 22 -> step 23:
      // L358..L449 run ~7.0s of wipeout/wt/wipein before L458-459 ([subRenderFadein 0.4 -1500,-350] +
      // [subRenderMove 0,-350 0.4]) slides #A in over 400ms, followed by [wt 0.8] + [wt 0.4] -> step 23.
      await page.locator('.dialogue-panel').click({ force: true });

      // Wait until just before L458 (~6.5s), then sample frames across the L458-459 arrival window
      // until step 23 dialogue appears (or max 9.8s).
      const samples: Array<{ tMs: number; img: DecodedPng }> = [];
      const startTs = Date.now();
      await page.waitForTimeout(6500);
      while (Date.now() - startTs < 9600) {
        const img = await captureStagePng(page);
        samples.push({ tMs: Date.now() - startTs, img });
        const hasStep23 = await page.evaluate(() => {
          const el = document.querySelector('.dialogue-body');
          return Boolean(el && el.textContent && el.textContent.includes('アストルフォ'));
        });
        if (hasStep23) break;
        await page.waitForTimeout(20);
      }

      // Wait for step 23 dialogue to settle
      await page.waitForFunction(
        () => {
          const el = document.querySelector('.dialogue-body');
          return Boolean(el && el.textContent && el.textContent.includes('アストルフォ'));
        },
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);
      const settledImg = await captureStagePng(page, '03b_jp_0300121450_step23_settled.png');

      // SubCamera #A renders at y=-350 (mid-lower band y=44%..80% of the stage)
      const stripSettledDiff = diffRegions(baseImg, settledImg, 0.05, 0.44, 0.95, 0.8);
      checks.push({
        name: 'subcamera-settled-visible',
        passed: stripSettledDiff.changedRatio >= 0.08,
        detail: `subcamera-strip settled diff vs step22=${(stripSettledDiff.changedRatio * 100).toFixed(1)}%`,
      });

      // Verify active transition motion across the L458-459 subRenderFadein+Move arrival window
      // (Exact sub-frame x=-1500->0 trajectory is also asserted deterministically by unit tests & test:corpus.)
      let maxMotionDelta = 0;
      for (let i = 1; i < samples.length; i++) {
        const frameMotion = diffRegions(
          samples[i - 1].img,
          samples[i].img,
          0.05,
          0.44,
          0.95,
          0.8
        ).changedRatio;
        if (frameMotion > maxMotionDelta) maxMotionDelta = frameMotion;
      }
      checks.push({
        name: 'subcamera-slide-in-motion',
        passed: samples.length >= 2 && maxMotionDelta >= 0.05,
        detail: `frames=${samples.length} (${samples[0]?.tMs ?? 0}ms..${samples[samples.length - 1]?.tMs ?? 0}ms), maxInterFrameMotion=${(maxMotionDelta * 100).toFixed(1)}%`,
      });
    })
  );

  // 4. JP/0400042110 step 89 -> 90 — overlayFadein black curtains closed on step 89, open cleanly on step 90
  results.push(
    await runProbe(browser, 'JP/0400042110-step89-to-90', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400042110&step=89`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const dialogue89 = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();
      const img89 = await captureStagePng(page, '04a_jp_0400042110_step89_curtains_closed.png');
      const center89 = measureRegion(img89, 0.15, 0.15, 0.85, 0.65);

      checks.push({
        name: 'step89-dialogue-and-closed-curtains',
        passed: dialogue89.includes('はい') && center89.meanLuma < 15,
        detail: `dialogue=${JSON.stringify(dialogue89.slice(0, 30))}, centerMeanLuma=${center89.meanLuma.toFixed(1)}`,
      });

      // Advance to step 90 (curtains Y/Z slide open over 1.0s revealing BB-space stage)
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => {
          const el = document.querySelector('.dialogue-body');
          return Boolean(el && (el.textContent ?? '').includes('元に戻れた'));
        },
        { timeout: 15000 }
      );
      await page.waitForTimeout(800);
      const img90 = await captureStagePng(page, '04b_jp_0400042110_step90_curtains_open.png');
      const center90 = measureRegion(img90, 0.15, 0.15, 0.85, 0.65);

      checks.push({
        name: 'step90-curtains-opened-bright',
        passed: center90.meanLuma > 25 && center90.lumaVariance > 80,
        detail: `centerMeanLuma=${center90.meanLuma.toFixed(1)}, variance=${center90.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 5. CN/0100070110 step 8 -> 9 — CN region + wipeout/maskout/maskin transition
  results.push(
    await runProbe(browser, 'CN/0100070110-step8-to-9', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=CN&script=0100070110&step=8`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const step8Text = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();
      const img8 = await captureStagePng(page, '05a_cn_0100070110_step8.png');
      const stats8 = measureRegion(img8, 0.1, 0.1, 0.9, 0.85);

      checks.push({
        name: 'cn-step8-rendered',
        passed: step8Text.length > 0 && stats8.meanLuma > 12,
        detail: `len=${step8Text.length}, meanLuma=${stats8.meanLuma.toFixed(1)}`,
      });

      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        (prev) => {
          const el = document.querySelector('.dialogue-body');
          const txt = (el?.textContent ?? '').trim();
          return txt.length > 0 && txt !== prev;
        },
        step8Text,
        { timeout: 15000 }
      );
      await page.waitForTimeout(900);
      const step9Text = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();
      const img9 = await captureStagePng(page, '05b_cn_0100070110_step9.png');
      const stats9 = measureRegion(img9, 0.1, 0.1, 0.9, 0.85);

      checks.push({
        name: 'cn-step9-settled-not-black',
        passed: step9Text.length > 0 && step9Text !== step8Text && stats9.meanLuma > 10,
        detail: `step9Len=${step9Text.length}, meanLuma=${stats9.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 6. JP/0200040140 step 73 -> 74 — Typewriter monotonicity
  results.push(
    await runProbe(browser, 'JP/0200040140-step73-typewriter', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0200040140&step=73`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const step73Text = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();

      checks.push({
        name: 'step73-loaded',
        passed: step73Text.includes('商隊長'),
        detail: `step73=${JSON.stringify(step73Text.slice(0, 40))}`,
      });

      // Install high-frequency observer before clicking advance to step 74
      // (Use string evaluation so tsx/esbuild keepNames never injects __name into the browser context.)
      await page.evaluate(`(() => {
        const prevText = ${JSON.stringify(step73Text)};
        const samples = [];
        const t0 = performance.now();
        let active = true;
        let seenNew = false;

        function record() {
          const el = document.querySelector('.dialogue-body');
          const txt = (el && el.textContent ? el.textContent : '').trim();
          const revAttr = el ? el.getAttribute('data-revealed') : null;
          const revealed = revAttr !== null ? (parseInt(revAttr, 10) || txt.length) : txt.length;
          if (!seenNew) {
            if (txt !== prevText) seenNew = true;
            else return;
          }
          const last = samples[samples.length - 1];
          if (!last || last.len !== txt.length || last.revealed !== revealed) {
            samples.push({ t: Math.round(performance.now() - t0), len: txt.length, revealed, text: txt });
          }
        }

        const observer = new MutationObserver(record);
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['data-revealed', 'data-typing'],
        });

        function tick() {
          if (!active) return;
          record();
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);

        window.__e2eStopTypewriterProbe = function () {
          active = false;
          observer.disconnect();
          record();
          return samples;
        };
      })()`);

      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => {
          const el = document.querySelector('.dialogue-body');
          return Boolean(el && (el.textContent ?? '').includes('強盗の待ち伏せのようです'));
        },
        { timeout: 15000 }
      );
      await page.waitForTimeout(300);

      const samples = await page.evaluate(() => {
        const fn = (
          window as unknown as Record<
            string,
            () => Array<{ t: number; len: number; revealed: number; text: string }>
          >
        ).__e2eStopTypewriterProbe;
        return fn ? fn() : [];
      });
      await captureStagePng(page, '06_jp_0200040140_step74_typewriter.png');

      // Track monotonic progression via DialogueBox's data-revealed attribute (fallback to text length)
      const nonEmpty = samples.filter((s) => s.len > 0 && s.revealed > 0);
      let maxDrop = 0;
      for (let i = 1; i < nonEmpty.length; i++) {
        const drop = nonEmpty[i - 1].revealed - nonEmpty[i].revealed;
        if (drop > maxDrop) maxDrop = drop;
      }
      const uniqueRevealed = Array.from(new Set(nonEmpty.map((s) => s.revealed)));
      const finalRevealed = nonEmpty[nonEmpty.length - 1]?.revealed ?? 0;

      checks.push({
        name: 'typewriter-monotonic-no-rewind',
        passed: maxDrop === 0 && finalRevealed >= 10,
        detail: `samples=${nonEmpty.length}, revealedSeq=[${uniqueRevealed.slice(0, 14).join(',')}], maxDrop=${maxDrop}, final=${finalRevealed}`,
      });
      checks.push({
        name: 'typewriter-progressive-reveal',
        passed: uniqueRevealed.length >= 2,
        detail: `observed ${uniqueRevealed.length} distinct reveal counts`,
      });
    })
  );

  // 7. JP/9409870620 step 7 — CharaFigure [280,256] face slicing (1098297000 face=2, unclipped lower body)
  results.push(
    await runProbe(browser, 'JP/9409870620-face-280x256', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9409870620&step=7`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '07_jp_9409870620_step7_face_280x256.png');
      const torsoLower = measureRegion(img, 0.42, 0.52, 0.58, 0.72);
      checks.push({
        name: 'character-body-and-face-rendered',
        passed: torsoLower.meanLuma > 15 && torsoLower.lumaVariance > 50,
        detail: `torsoLower meanLuma=${torsoLower.meanLuma.toFixed(1)}, var=${torsoLower.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 8. JP/0400052220 step 58 — CharaFigure non-square [721,412] face=18 (unblurred, crisp expression)
  results.push(
    await runProbe(browser, 'JP/0400052220-face-non-square', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400052220&step=58`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '08_jp_0400052220_step58_face_nonsquare.png');
      const stageMid = measureRegion(img, 0.25, 0.12, 0.75, 0.72);
      checks.push({
        name: 'non-square-face-rendered-crisp',
        passed: stageMid.meanLuma > 15 && stageMid.lumaVariance > 80,
        detail: `stageMid meanLuma=${stageMid.meanLuma.toFixed(1)}, var=${stageMid.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 9. JP/9416430810 step 1 — charaRollAxis A x -30 vertical alignment (no 250-380px jump)
  results.push(
    await runProbe(browser, 'JP/9416430810-charaRollAxis-x', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9416430810&step=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '09_jp_9416430810_step1_rollaxis_x.png');
      const centerSlot = measureRegion(img, 0.42, 0.2, 0.58, 0.68);
      checks.push({
        name: 'rollaxis-x-slot-visible-in-frame',
        passed: centerSlot.meanLuma > 15 && centerSlot.lumaVariance > 60,
        detail: `centerSlot meanLuma=${centerSlot.meanLuma.toFixed(1)}, var=${centerSlot.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 10. JP/0100072210 step 101 -> 102 — [scene 10202 2.0] background crossfade (multi-frame gradual transition)
  results.push(
    await runProbe(browser, 'JP/0100072210-scene-crossfade', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100072210&step=101`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const imgBefore = await captureStagePng(page, '10a_jp_0100072210_step101_before.png');

      await page.locator('.dialogue-panel').click({ force: true });
      const frames: DecodedPng[] = [];
      const t0 = Date.now();
      while (Date.now() - t0 < 2300) {
        await page.waitForTimeout(220);
        frames.push(await captureStagePng(page));
      }
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('緊急事態発生'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(400);
      const imgAfter = await captureStagePng(page, '10b_jp_0100072210_step102_after.png');

      let transitionPairs = 0;
      for (let i = 1; i < frames.length; i++) {
        const d = diffRegions(frames[i - 1], frames[i], 0.08, 0.08, 0.92, 0.72);
        if (d.changedRatio >= 0.05) transitionPairs++;
      }
      const endDiff = diffRegions(imgBefore, imgAfter, 0.08, 0.08, 0.92, 0.72);
      checks.push({
        name: 'scene-crossfade-multi-frame-progression',
        passed: transitionPairs >= 2 && endDiff.changedRatio >= 0.15,
        detail: `activePairs=${transitionPairs}/${Math.max(0, frames.length - 1)}, endDiff=${(endDiff.changedRatio * 100).toFixed(1)}%`,
      });
    })
  );

  // 11. JP/0100000111 step 6 — communicationChara 98003003 0 5 0 2 (Roman bright, not dimmed to 62% by charaTalk B)
  results.push(
    await runProbe(browser, 'JP/0100000111-comm-chara-brightness-face', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100000111&step=6`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '11_jp_0100000111_step6_comm_roman.png');
      // Roman hologram is at pos=0 (left), Mash (dimmed) is at pos=2 (right)
      const romanRegion = measureRegion(img, 0.12, 0.12, 0.36, 0.65);
      checks.push({
        name: 'comm-hologram-visible-and-bright',
        passed: romanRegion.meanLuma > 55 && romanRegion.lumaVariance > 200,
        detail: `romanRegion meanLuma=${romanRegion.meanLuma.toFixed(1)}, var=${romanRegion.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 12. JP/0300060740 step 45 — [blur lens 2.0 3 20] strong blur + repeatEdgePixels (no black border vignette)
  results.push(
    await runProbe(browser, 'JP/0300060740-blur-intensity-and-edges', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300060740&step=45`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '12_jp_0300060740_step45_blur_lens20.png');
      const leftEdge = measureRegion(img, 0.005, 0.2, 0.03, 0.65);
      const center = measureRegion(img, 0.25, 0.2, 0.75, 0.65);
      checks.push({
        name: 'blur-edge-not-black-vignetted',
        passed: center.meanLuma > 15 && leftEdge.nonBlackRatio >= 0.4,
        detail: `centerLuma=${center.meanLuma.toFixed(1)}, leftEdgeLuma=${leftEdge.meanLuma.toFixed(1)}, edgeNonBlack=${(leftEdge.nonBlackRatio * 100).toFixed(1)}%`,
      });
    })
  );

  // 13. JP/0100070421 step 6 -> 7 — [fadeout black 2.0] -> [wt 1.0] -> [wait fade] live remaining time
  results.push(
    await runProbe(browser, 'JP/0100070421-wait-fade-live-remaining', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100070421&step=6`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const tStart = Date.now();
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('羊が'),
        { timeout: 15000 }
      );
      const elapsedMs = Date.now() - tStart;
      await page.waitForTimeout(300);
      await captureStagePng(page, '13_jp_0100070421_step7_after_wait_fade.png');
      // Expected live total: wt(1.0) + remaining fade(1.0) + wt(1.5) + fadein(1.5) = ~5.0s (old bug double-waited fade -> >=6.0s+)
      checks.push({
        name: 'wait-fade-uses-remaining-not-full-duration',
        passed: elapsedMs >= 4200 && elapsedMs <= 5950,
        detail: `transitionElapsed=${elapsedMs}ms (expected ~5000ms, old bug >=6000ms)`,
      });
    })
  );

  // 14. JP/0400050321 step 15 — [charaRelativeLoopMove D 2 0,-4 0,0 0.6 0.6 0] infinite loop stays moving past 2 cycles
  results.push(
    await runProbe(browser, 'JP/0400050321-relative-loop-move-infinite', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400050321&step=15`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      // Wait past 2 full cycles (>2.6s) where old bug froze permanently (misparsed pointCount=2 as loops=2)
      await page.waitForTimeout(2600);
      const frameA = await captureStagePng(page, '14a_jp_0400050321_step15_loop_a.png');
      await page.waitForTimeout(450);
      const frameB = await captureStagePng(page, '14b_jp_0400050321_step15_loop_b.png');
      const loopDiff = diffRegions(frameA, frameB, 0.1, 0.08, 0.9, 0.72);
      checks.push({
        name: 'infinite-loop-move-continues-past-2-cycles',
        passed: loopDiff.changedRatio >= 0.015,
        detail: `t+2.6s vs t+3.05s diff=${(loopDiff.changedRatio * 100).toFixed(2)}% (meanDelta=${loopDiff.meanRgbDelta.toFixed(1)})`,
      });
    })
  );

  // 15. JP/0100011051 step 15 -> 16 — [charaSpecialEffect D erasure] hides Sanson cleanly
  results.push(
    await runProbe(browser, 'JP/0100011051-special-effect-erasure', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100011051&step=15`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img15 = await captureStagePng(page, '15a_jp_0100011051_step15_sanson.png');
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('これで三人'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(600);
      const img16 = await captureStagePng(page, '15b_jp_0100011051_step16_after_erasure.png');
      const centerDiff = diffRegions(img15, img16, 0.3, 0.08, 0.7, 0.72);
      checks.push({
        name: 'erasure-replaces-character-cleanly',
        passed: centerDiff.changedRatio >= 0.15,
        detail: `step15-vs-step16 center diff=${(centerDiff.changedRatio * 100).toFixed(1)}%`,
      });
    })
  );

  // 16. JP/0400032610 step 50 — Inline [tVoice ChrVoice_1100300 0_T010] actually loads voice MP3
  results.push(
    await runProbe(browser, 'JP/0400032610-inline-tVoice', async (page, checks, telemetry) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400032610&step=49`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('負けんじゃないわよ'),
        { timeout: 20000 }
      );
      await page.waitForTimeout(500);
      await captureStagePng(page, '16_jp_0400032610_step50_inline_tVoice.png');
      const voiceUrls = Array.from(telemetry.mediaRequestCounts.keys()).filter(
        (u) => u.includes('ChrVoice_1100300') && u.includes('0_T010')
      );
      checks.push({
        name: 'inline-tVoice-asset-requested',
        passed: voiceUrls.length >= 1,
        detail: voiceUrls.length >= 1 ? `loaded ${voiceUrls[0]}` : 'no ChrVoice_1100300 0_T010 request seen',
      });
    })
  );

  // 17. JP/0300130010 step 2 — subCameraFilter + subBlur renders cleanly with 0 WebGL errors
  results.push(
    await runProbe(browser, 'JP/0300130010-subCameraFilter-subBlur', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300130010&step=2`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '17_jp_0300130010_step2_subblur.png');
      const stageMid = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'subcamera-with-subblur-rendered',
        passed: stageMid.meanLuma > 15 && stageMid.lumaVariance > 80,
        detail: `stageMid meanLuma=${stageMid.meanLuma.toFixed(1)}, var=${stageMid.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 18. JP/0400069120 step 48 -> 49 — [flashin loop ... FF000080] visible ABOVE [fadeout black 1.0]
  results.push(
    await runProbe(browser, 'JP/0400069120-flash-above-fadeout', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400069120&step=48`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await page.locator('.dialogue-panel').click({ force: true });
      // Wait for fadeout black 1.0 to finish (~1050ms), then sample during [flashin loop 0.7 1 FF000080] + [wt 1.0]
      await page.waitForTimeout(1150);
      let maxRedExcess = 0;
      let peakShot: Buffer | null = null;
      for (let i = 0; i < 6; i++) {
        const stageEl = page.locator('.stage-canvas');
        const box = await stageEl.boundingBox();
        if (box) {
          const buf = await page.screenshot({
            type: 'png',
            clip: {
              x: Math.max(0, Math.floor(box.x)),
              y: Math.max(0, Math.floor(box.y)),
              width: Math.max(1, Math.floor(box.width)),
              height: Math.max(1, Math.floor(box.height)),
            },
          });
          const png = decodePng(buf);
          let rSum = 0;
          let gSum = 0;
          let n = 0;
          const x0 = Math.floor(png.width * 0.25);
          const x1 = Math.floor(png.width * 0.75);
          const y0 = Math.floor(png.height * 0.25);
          const y1 = Math.floor(png.height * 0.75);
          for (let y = y0; y < y1; y += 2) {
            for (let x = x0; x < x1; x += 2) {
              const idx = (y * png.width + x) * 4;
              rSum += png.rgba[idx];
              gSum += png.rgba[idx + 1];
              n++;
            }
          }
          const redExcess = n > 0 ? (rSum - gSum) / n : 0;
          if (redExcess > maxRedExcess) {
            maxRedExcess = redExcess;
            peakShot = buf;
          }
        }
        await page.waitForTimeout(120);
      }
      if (peakShot) await saveShot(peakShot, '18_jp_0400069120_flash_above_black.png');
      checks.push({
        name: 'red-flash-visible-above-black-fadeout',
        passed: maxRedExcess >= 20,
        detail: `peak (R-G) over black fadeout=${maxRedExcess.toFixed(1)} (old bug=0.0 behind fadeOverlay)`,
      });
    })
  );

  // 19. UI Interactions E2E: ChapterSelector region isolation, SettingsModal masterName live update, Choice rollback no ghost duplicates, DebugInspector seek
  results.push(
    await runProbe(browser, 'UI-interactions-region-name-choice-inspector', async (page, checks, telemetry) => {
      // (a) MasterName live update without truncation on JP/0100000011 step 27 ("ふむ、[%1]君と。...")
      await page.goto(`${baseUrl}/?region=JP&script=0100000011&step=27&debug=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const beforeBody = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();

      // Open Settings modal, set a much longer masterName, close Settings
      await page.locator('.top-bar button', { hasText: /設定|Settings/i }).click();
      const nameInput = page.locator('.modal-panel.settings-panel input[type="text"]').first();
      await nameInput.fill('カルデア最後のマスター藤丸立香');
      await page.locator('.modal-panel.settings-panel .modal-header button').first().click();
      await page.waitForTimeout(250);
      const afterBody = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();
      checks.push({
        name: 'masterName-change-no-truncation',
        passed:
          afterBody.includes('カルデア最後のマスター藤丸立香') &&
          afterBody.includes('最後の一人というワケか。'),
        detail: `beforeLen=${beforeBody.length}, afterLen=${afterBody.length}, tailOk=${afterBody.includes('最後の一人というワケか。')}`,
      });

      // (b) ChapterSelector region switch + close without selecting must NOT mutate active JP region
      await page.locator('.top-bar button', { hasText: /章選択|Chapters/i }).click();
      const drawerSelect = page.locator('.modal-panel.selector-panel select').first();
      await drawerSelect.selectOption('CN');
      await page.waitForTimeout(300);
      await page.locator('.modal-panel.selector-panel .modal-header button').last().click();
      await page.waitForTimeout(300);
      const topRegionVal = await page.locator('.top-bar select').first().inputValue();
      const cnSvtFetches = Array.from(telemetry.mediaRequestCounts.keys()).filter((u) =>
        u.includes('/raw/CN/svtScript')
      );
      checks.push({
        name: 'chapter-selector-region-isolated',
        passed: topRegionVal === 'JP' && cnSvtFetches.length === 0,
        detail: `topBarRegion=${topRegionVal}, cnSvtFetches=${cnSvtFetches.length}`,
      });

      // (c) DebugInspector rapid seek + active executed-PC highlight
      const inspectorLines = page.locator('.inspector-line');
      const totalInspectorLines = await inspectorLines.count();
      if (totalInspectorLines > 100) {
        await inspectorLines.nth(60).click();
        await inspectorLines.nth(19).click();
        await page.waitForFunction(
          () => !document.querySelector('.loading-overlay') && !document.querySelector('.buffering-overlay'),
          { timeout: 15000 }
        );
        await page.waitForTimeout(400);
      }
      const activeInspectorCount = await page.locator('.inspector-line.is-active').count();
      checks.push({
        name: 'debug-inspector-rapid-seek-and-highlight',
        passed: totalInspectorLines > 100 && activeInspectorCount >= 1,
        detail: `totalLines=${totalInspectorLines}, activeHighlighted=${activeInspectorCount}`,
      });
    })
  );

  // 20. UI Choice Rollback E2E: rolling back to a choice entry and picking another option leaves zero ghost duplicate
  results.push(
    await runProbe(browser, 'UI-choice-rollback-no-ghost', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100000011&step=3`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const choiceBtns = page.locator('.choice-btn');
      const choiceCount = await choiceBtns.count();
      await choiceBtns.nth(0).click();
      await page.waitForTimeout(900);
      // Open History/Rollback modal and roll back to the choice entry
      await page.locator('.top-bar button', { hasText: /ログ|History/i }).click();
      const rollbackChoiceItem = page
        .locator('.modal-panel.history-panel .history-item')
        .filter({ hasText: /何かの鳴き声/ })
        .first();
      await rollbackChoiceItem.locator('.history-item-actions button').first().click();
      await page.waitForTimeout(500);
      // Now pick option 2
      await page.locator('.choice-btn').nth(1).click();
      await page.waitForTimeout(900);
      await page.locator('.top-bar button', { hasText: /ログ|History/i }).click();
      const option1GhostCount = await page
        .locator('.modal-panel.history-panel .history-item')
        .filter({ hasText: /何かの鳴き声/ })
        .count();
      const option2Count = await page
        .locator('.modal-panel.history-panel .history-item')
        .filter({ hasText: /頬を舐められた/ })
        .count();
      checks.push({
        name: 'choice-rollback-no-ghost-duplicate',
        passed: choiceCount >= 2 && option1GhostCount === 0 && option2Count === 1,
        detail: `choices=${choiceCount}, option1Ghosts=${option1GhostCount}, option2Entries=${option2Count}`,
      });
    })
  );

  // 21. JP/0100071920 step 170 -> 171 — same-batch [wipeOff] + [wipeout rightToLeft 0.1 1] nonce collision
  //     [wt 0.4] -> [fadeout black 1.0] -> [wt 0.1] -> [wipeOff] -> [wipeout rightToLeft 0.1 1] -> [fadein black 0.1] -> [wipein rightToLeft 0.5 1]
  //     Verifies wipeout is NOT dropped by local nonce=1 collision and Gilgamesh settles cleanly!
  results.push(
    await runProbe(browser, 'JP/0100071920-wipeOff-then-wipeout-nonce', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100071920&step=170`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await page.locator('.dialogue-panel').click({ force: true });
      // Sample across the transition window until Gilgamesh dialogue appears, capturing the darkest wipeout/fadeout frame
      let minLuma = 999;
      let darkestBuf: Buffer | null = null;
      const tStart = Date.now();
      while (Date.now() - tStart < 4200) {
        await page.waitForTimeout(180);
        const stageEl = page.locator('.stage-canvas');
        const box = await stageEl.boundingBox();
        if (box) {
          const buf = await page.screenshot({
            type: 'png',
            clip: {
              x: Math.max(0, Math.floor(box.x)),
              y: Math.max(0, Math.floor(box.y)),
              width: Math.max(1, Math.floor(box.width)),
              height: Math.max(1, Math.floor(box.height)),
            },
          });
          const s = measureRegion(decodePng(buf), 0.15, 0.15, 0.85, 0.7);
          if (s.meanLuma < minLuma) {
            minLuma = s.meanLuma;
            darkestBuf = buf;
          }
        }
        const done = await page.evaluate(() =>
          (document.querySelector('.dialogue-body')?.textContent ?? '').includes('マシな顔色')
        );
        if (done) break;
      }
      if (darkestBuf) await saveShot(darkestBuf, '21a_jp_0100071920_wipeout_held.png');
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('マシな顔色'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);
      const afterImg = await captureStagePng(page, '21b_jp_0100071920_step171_gilgamesh.png');
      const afterStats = measureRegion(afterImg, 0.15, 0.15, 0.85, 0.7);
      checks.push({
        name: 'wipeout-not-dropped-after-wipeOff',
        passed: minLuma < 20 && afterStats.meanLuma > 35,
        detail: `minTransitionLuma=${minLuma.toFixed(1)} (must close dark), settledLuma=${afterStats.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 22. JP/0200021310 step 5 -> 6 — decoupled [cameraMove 2.0] + [cameraRollMove 0.3 -359] x4
  results.push(
    await runProbe(browser, 'JP/0200021310-cameraMove-cameraRollMove', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0200021310&step=5`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('いい位置だ'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);
      const img = await captureStagePng(page, '22_jp_0200021310_step6_columbus.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'camera-move-and-roll-settled-cleanly',
        passed: stats.meanLuma > 25 && stats.lumaVariance > 100,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 23. JP/0400040631 step 1 — decoupled [subRenderMoveScale #A 1.1 0.5] + [subRenderFadein #A 0.5 50,0] + [subRenderMove #A 0,0 0.5]
  results.push(
    await runProbe(browser, 'JP/0400040631-subRenderMoveScale-Fadein', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400040631&step=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '23_jp_0400040631_step1_subscale.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'subcamera-scale-and-fadein-rendered',
        passed: stats.meanLuma > 20 && stats.lumaVariance > 80,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 24. JP/0500010620 step 166 -> 167 -> rollback to 166 — StageTimeline rollback leaves zero prevFaceOnly ghost
  results.push(
    await runProbe(browser, 'JP/0500010620-rollback-no-ghost-face', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0500010620&step=166`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const fresh166 = await captureStagePng(page, '24a_jp_0500010620_step166_fresh.png');
      const step166Text = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();

      // Advance to step 167
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        (prev) => {
          const txt = (document.querySelector('.dialogue-body')?.textContent ?? '').trim();
          return txt.length > 0 && txt !== prev;
        },
        step166Text,
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);

      // Roll back via HistoryDrawer to step 166
      await page.locator('.top-bar button', { hasText: /ログ|History/i }).click();
      const targetItem = page
        .locator('.modal-panel.history-panel .history-item')
        .filter({ hasText: step166Text.slice(0, 8) })
        .last();
      await targetItem.locator('.history-item-actions button').first().click();
      await page.waitForTimeout(600);
      const rolled166 = await captureStagePng(page, '24b_jp_0500010620_step166_rolledback.png');

      const diff = diffRegions(fresh166, rolled166, 0.1, 0.08, 0.9, 0.68);
      checks.push({
        name: 'rollback-matches-fresh-without-ghost-face',
        passed: diff.changedRatio < 0.08,
        detail: `fresh-vs-rollback diff=${(diff.changedRatio * 100).toFixed(2)}% (meanDelta=${diff.meanRgbDelta.toFixed(1)})`,
      });
    })
  );

  // 25. JP/0500010010 step 94 — [charaRelativeLoopMove A 3 0,4 0,-4 0,0 0.2 0.4 0.2 10] (N=3 waypoints)
  results.push(
    await runProbe(browser, 'JP/0500010010-relativeLoopMove-N3', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0500010010&step=94`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '25_jp_0500010010_step94_loopN3.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'relative-loop-move-N3-rendered',
        passed: stats.meanLuma > 15 && stats.lumaVariance > 60,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 26. JP/0300060630 step 173 — sticky slot.isOverlay reset on normal [charaFadein B 0 0,-200]
  results.push(
    await runProbe(browser, 'JP/0300060630-sticky-isOverlay-reset', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300060630&step=173`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '26_jp_0300060630_step173_overlay_reset.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'slot-reused-after-overlayFadein-rendered',
        passed: stats.meanLuma > 15 && stats.lumaVariance > 60,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 27. JP/9409560810 step 21 -> 22 — [imageChange K cut559_shinystar3_light_off fade 0.1]
  results.push(
    await runProbe(browser, 'JP/9409560810-imageChange-crossfade', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9409560810&step=21`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img21 = await captureStagePng(page, '27a_jp_9409560810_step21_before.png');
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('願い星箱'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);
      const img22 = await captureStagePng(page, '27b_jp_9409560810_step22_after.png');
      const diff = diffRegions(img21, img22, 0.1, 0.1, 0.9, 0.72);
      checks.push({
        name: 'imageChange-step-transitioned-cleanly',
        passed: diff.changedRatio >= 0.15,
        detail: `step21-vs-step22 diff=${(diff.changedRatio * 100).toFixed(1)}%`,
      });
    })
  );

  // 28. JP/9409960210 step 73 -> 74 — [subStretch on] + [subStretchout #A full 0.8 1.1]
  results.push(
    await runProbe(browser, 'JP/9409960210-subStretchout-full', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9409960210&step=73`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await page.locator('.dialogue-panel').click({ force: true });
      await page.waitForFunction(
        () => (document.querySelector('.dialogue-body')?.textContent ?? '').includes('ルギマート'),
        { timeout: 15000 }
      );
      await page.waitForTimeout(500);
      const img = await captureStagePng(page, '28_jp_9409960210_step74_substretchout.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'subStretchout-full-rendered',
        passed: stats.meanLuma > 15 && stats.lumaVariance > 80,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 29. JP/0400074110 step 31 — [charaLayer X main] reset variant renders character visibly
  results.push(
    await runProbe(browser, 'JP/0400074110-charaLayer-main', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400074110&step=31`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '29_jp_0400074110_step31_charaLayer_main.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'charaLayer-main-characters-visible',
        passed: stats.meanLuma > 20 && stats.lumaVariance > 100,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 30. JP/0400070820 step 208 — [charaLayer S nomal] official typo reset renders slot S visibly
  results.push(
    await runProbe(browser, 'JP/0400070820-charaLayer-nomal', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400070820&step=208`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '30_jp_0400070820_step208_charaLayer_nomal.png');
      const stats = measureRegion(img, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'charaLayer-nomal-characters-visible',
        passed: stats.meanLuma > 20 && stats.lumaVariance > 100,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 31. JP/0400020510 step 82 — [subCameraOff] preserves slot.subCameraLayer for subsequent [subCameraOn 1] + purple-bordered #A mask
  results.push(
    await runProbe(browser, 'JP/0400020510-subCameraOff-reuses-subCameraLayer', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400020510&step=82`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '31_jp_0400020510_step82_subCameraOff.png');
      const slitStats = measureRegion(img, 0.15, 0.36, 0.85, 0.74);
      checks.push({
        name: 'subCamera-slit-renders-sharp-after-subCameraOff-then-On',
        passed: slitStats.meanLuma > 60 && slitStats.lumaVariance > 3000,
        detail: `slit meanLuma=${slitStats.meanLuma.toFixed(1)}, var=${slitStats.lumaVariance.toFixed(1)} (missing #A was var~2300)`,
      });
    })
  );

  // 32. JP/9409870310 step 161 — CharaFigure [300,400] face=7 across y=2048 page seam + trimmed 2439 height
  results.push(
    await runProbe(browser, 'JP/9409870310-face-300x400-seam-trimmed', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9409870310&step=161`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '32_jp_9409870310_step161_face_300x400.png');
      const stats = measureRegion(img, 0.25, 0.12, 0.75, 0.72);
      checks.push({
        name: 'face-300x400-page-seam-rendered',
        passed: stats.meanLuma > 15 && stats.lumaVariance > 80,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 33. JP/9413661621 step 26 — CharaFigure [750,422] face=2 (perRow=1, rowsPerPage=2)
  results.push(
    await runProbe(browser, 'JP/9413661621-face-750x422', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9413661621&step=26`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '33_jp_9413661621_step26_face_750x422.png');
      const stats = measureRegion(img, 0.25, 0.12, 0.75, 0.72);
      checks.push({
        name: 'face-750x422-rendered',
        passed: stats.meanLuma > 15 && stats.lumaVariance > 80,
        detail: `meanLuma=${stats.meanLuma.toFixed(1)}, var=${stats.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 34. JP/0400041630 step 1 & JP/0200021640 step 14 — per-line [align center] blocks & [-] preserving [f large]
  results.push(
    await runProbe(browser, 'JP/0400041630-align-and-0200021640-color-reset', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0400041630&step=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const alignedLines = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('.dialogue-body .dialogue-line, .dialogue-body div'));
        return els.filter((el) => getComputedStyle(el).textAlign === 'center').length;
      });
      await captureStagePng(page, '34a_jp_0400041630_step1_align.png');
      checks.push({
        name: 'per-line-align-center-rendered',
        passed: alignedLines >= 2,
        detail: `centeredLineBlocks=${alignedLines}`,
      });

      await page.goto(`${baseUrl}/?region=JP&script=0200021640&step=14`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      await captureStagePng(page, '34b_jp_0200021640_step14_color_reset_size.png');
      const bodyText = ((await page.locator('.dialogue-body').textContent()) ?? '').trim();
      checks.push({
        name: 'inline-color-reset-renders-with-sizes',
        passed: bodyText.includes('友よ') && bodyText.includes('忌避者よ'),
        detail: `body=${JSON.stringify(bodyText.slice(0, 35))}`,
      });
    })
  );

  // 35. JP/0300080010 step 77 & JP/0400000110 step 242 — 3-arg [scene] & 2-token [blurOff 1.0]
  results.push(
    await runProbe(browser, 'JP/0300080010-scene3arg-and-0400000110-blurOff', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300080010&step=77`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img77 = await captureStagePng(page, '35a_jp_0300080010_step77_scene3arg.png');
      const stats77 = measureRegion(img77, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'scene-3arg-rendered',
        passed: stats77.meanLuma > 10 && stats77.lumaVariance > 40,
        detail: `meanLuma=${stats77.meanLuma.toFixed(1)}, var=${stats77.lumaVariance.toFixed(1)}`,
      });

      await page.goto(`${baseUrl}/?region=JP&script=0400000110&step=242`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img242 = await captureStagePng(page, '35b_jp_0400000110_step242_blurOff.png');
      const stats242 = measureRegion(img242, 0.15, 0.12, 0.85, 0.72);
      checks.push({
        name: 'blurOff-2token-settled-sharp',
        passed: stats242.meanLuma > 15 && stats242.lumaVariance > 80,
        detail: `meanLuma=${stats242.meanLuma.toFixed(1)}, var=${stats242.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 36. UI Stress E2E: double-click guard, Hide UI + AutoPlay pause, Settings + AutoPlay pause, Clear Cache live survival
  results.push(
    await runProbe(browser, 'UI-stress-doubleclick-autoplay-hideui-cache', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0100000011&step=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);

      // (a) Stage layout stability (no ResizeObserver 2px barScale oscillation)
      const boxes: number[] = [];
      for (let i = 0; i < 4; i++) {
        const b = await page.locator('.stage-canvas').boundingBox();
        if (b) boxes.push(Math.round(b.height));
        await page.waitForTimeout(100);
      }
      const uniqueHeights = new Set(boxes);
      checks.push({
        name: 'stage-layout-zero-oscillation',
        passed: uniqueHeights.size === 1,
        detail: `sampledHeights=[${boxes.join(',')}]`,
      });

      // (b) AutoPlay + Hide UI must NOT forcibly unhide UI after autoDelayMs
      await page.locator('.top-bar button', { hasText: /オート|Auto/i }).click();
      await page.locator('.top-bar button', { hasText: /UI非表示|Hide UI/i }).click();
      await page.waitForTimeout(2200);
      const stillHidden = (await page.locator('.restore-ui-btn').count()) === 1;
      await page.locator('.restore-ui-btn').click();
      // Turn off AutoPlay
      await page.locator('.top-bar button', { hasText: /オート|Auto/i }).click();
      checks.push({
        name: 'autoplay-respects-hide-ui',
        passed: stillHidden,
        detail: `uiRemainedHiddenAfter2.2s=${stillHidden}`,
      });

      // (c) Settings -> Clear Cache does NOT break rendered canvas or throw errors
      await page.locator('.top-bar button', { hasText: /設定|Settings/i }).click();
      const clearBtn = page.locator('.modal-panel.settings-panel button', {
        hasText: /キャッシュ|Clear/i,
      });
      const hasClearBtn = (await clearBtn.count()) > 0;
      if (hasClearBtn) {
        await clearBtn.first().click();
        await page.waitForTimeout(300);
      }
      await page.locator('.modal-panel.settings-panel .modal-header button').first().click();
      await page.waitForTimeout(300);
      const afterClearImg = await captureStagePng(page, '36_ui_after_clear_cache.png');
      const afterClearStats = measureRegion(afterClearImg, 0.15, 0.15, 0.85, 0.72);
      checks.push({
        name: 'clear-cache-keeps-stage-alive',
        passed: afterClearStats.meanLuma > 5,
        detail: `clickedClear=${hasClearBtn}, meanLuma=${afterClearStats.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 37. CN/0400042110 step 27 — fullscreen back10000 top/bottom cinema bars cover full 1344px width (zero side notches)
  results.push(
    await runProbe(browser, 'CN/0400042110-step27-fullscreen-cinema-bars', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=CN&script=0400042110&step=27`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '37_cn_0400042110_step27_cinema_bars.png');
      const topLeft = measureRegion(img, 0.01, 0.02, 0.09, 0.11);
      const topRight = measureRegion(img, 0.91, 0.02, 0.99, 0.11);
      const botLeft = measureRegion(img, 0.01, 0.89, 0.09, 0.98);
      const botRight = measureRegion(img, 0.91, 0.89, 0.99, 0.98);
      const center = measureRegion(img, 0.1, 0.3, 0.9, 0.7);
      const maxCornerLuma = Math.max(
        topLeft.meanLuma,
        topRight.meanLuma,
        botLeft.meanLuma,
        botRight.meanLuma
      );
      checks.push({
        name: 'cinema-bars-span-full-width-no-notches',
        passed: maxCornerLuma < 5,
        detail: `TL=${topLeft.meanLuma.toFixed(1)}, TR=${topRight.meanLuma.toFixed(1)}, BL=${botLeft.meanLuma.toFixed(1)}, BR=${botRight.meanLuma.toFixed(1)}`,
      });
      checks.push({
        name: 'cinema-slit-characters-visible',
        passed: center.meanLuma > 30 && center.lumaVariance > 200,
        detail: `centerLuma=${center.meanLuma.toFixed(1)}, var=${center.lumaVariance.toFixed(1)}`,
      });
    })
  );

  // 38. JP/0300090821 step 13 — fullscreen back10000 50% dim overlay spans full width without bright side strips
  results.push(
    await runProbe(browser, 'JP/0300090821-step13-fullscreen-back10000-dim', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=0300090821&step=13`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img = await captureStagePng(page, '38_jp_0300090821_step13_dim_overlay.png');
      const outerLeft = measureRegion(img, 0.01, 0.1, 0.09, 0.6);
      const innerLeft = measureRegion(img, 0.14, 0.1, 0.24, 0.6);
      const outerRight = measureRegion(img, 0.91, 0.1, 0.99, 0.6);
      const innerRight = measureRegion(img, 0.76, 0.1, 0.86, 0.6);
      checks.push({
        name: 'dim-overlay-no-bright-side-strips',
        passed:
          outerLeft.meanLuma < 55 &&
          outerRight.meanLuma < 55 &&
          outerLeft.meanLuma <= innerLeft.meanLuma + 20 &&
          outerRight.meanLuma <= innerRight.meanLuma + 20,
        detail: `outerL=${outerLeft.meanLuma.toFixed(1)} vs innerL=${innerLeft.meanLuma.toFixed(1)}, outerR=${outerRight.meanLuma.toFixed(1)} vs innerR=${innerRight.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 39. JP/9413930410 step 67 & JP/9408000310 step 40 — 2048x2048 HD Image/ frames normalized to 1024 logical quad
  results.push(
    await runProbe(browser, 'JP/9413930410-and-9408000310-hd-imageset-scale', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9413930410&step=67`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img67 = await captureStagePng(page, '39a_jp_9413930410_step67_cut646_frame.png');
      const topWoodFrame = measureRegion(img67, 0.2, 0.02, 0.8, 0.12);
      checks.push({
        name: 'cut646-hd-wooden-frame-visible',
        passed: topWoodFrame.meanLuma > 40 && topWoodFrame.lumaVariance > 50,
        detail: `topWoodLuma=${topWoodFrame.meanLuma.toFixed(1)}, var=${topWoodFrame.lumaVariance.toFixed(1)}`,
      });

      await page.goto(`${baseUrl}/?region=JP&script=9408000310&step=40`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img40 = await captureStagePng(page, '39b_jp_9408000310_step40_cut431_mono.png');
      const leftBurst = measureRegion(img40, 0.02, 0.05, 0.1, 0.35);
      const rightBurst = measureRegion(img40, 0.9, 0.05, 0.98, 0.35);
      checks.push({
        name: 'cut431-hd-white-starburst-visible',
        passed: leftBurst.meanLuma > 130 && rightBurst.meanLuma > 130,
        detail: `leftBurstLuma=${leftBurst.meanLuma.toFixed(1)}, rightBurstLuma=${rightBurst.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 40. CN/0100000621 step 1 — charaSet basePosition (0=left, 2=right) separates two shadow servants
  results.push(
    await runProbe(browser, 'CN/0100000621-step1-charaset-base-position', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=CN&script=0100000621&step=1`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img621 = await captureStagePng(page, '40a_cn_0100000621_step1_two_shadows.png');
      const leftShadow = measureRegion(img621, 0.1, 0.25, 0.32, 0.72);
      const centerGap = measureRegion(img621, 0.44, 0.2, 0.56, 0.52);
      const rightShadow = measureRegion(img621, 0.62, 0.25, 0.84, 0.72);
      checks.push({
        name: '0100000621-two-shadows-separated-with-visible-center-gap',
        passed: leftShadow.meanLuma < 25 && rightShadow.meanLuma < 25 && centerGap.meanLuma > 35,
        detail: `left=${leftShadow.meanLuma.toFixed(1)}, centerGap=${centerGap.meanLuma.toFixed(1)}, right=${rightShadow.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 41. CN/0100000630 step 9 — charaSet basePosition keeps Caster (0=left) separated from Mash (2=right)
  results.push(
    await runProbe(browser, 'CN/0100000630-step9-charaset-base-position', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=CN&script=0100000630&step=9`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img630 = await captureStagePng(page, '40b_cn_0100000630_step9_caster_mash.png');
      const casterHead = measureRegion(img630, 0.16, 0.12, 0.34, 0.45);
      const mashFace = measureRegion(img630, 0.68, 0.16, 0.86, 0.52);
      checks.push({
        name: '0100000630-caster-left-and-mash-right-separated',
        passed: casterHead.meanLuma > 35 && mashFace.meanLuma > 55,
        detail: `casterLeft=${casterHead.meanLuma.toFixed(1)}, mashRight=${mashFace.meanLuma.toFixed(1)}`,
      });
    })
  );

  // 42. JP/9413890220 step 64 & JP/0300071440 step 42 — 4-arg imageSet fullscreen scale & explicit charaDepth ordering
  results.push(
    await runProbe(browser, 'JP/9413890220-and-0300071440-imageset-4arg-and-depth', async (page, checks) => {
      await page.goto(`${baseUrl}/?region=JP&script=9413890220&step=64`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img64 = await captureStagePng(page, '41a_jp_9413890220_step64_vtuber_studio.png');
      const leftRibbonEdge = measureRegion(img64, 0.0, 0.1, 0.04, 0.85);
      const rightRibbonEdge = measureRegion(img64, 0.96, 0.1, 1.0, 0.85);
      const phantasmoonFace = measureRegion(img64, 0.64, 0.25, 0.78, 0.52);
      checks.push({
        name: '9413890220-ribbon-edges-flush-and-chara-in-front-of-chair',
        passed:
          leftRibbonEdge.meanLuma > 140 &&
          rightRibbonEdge.meanLuma > 140 &&
          phantasmoonFace.meanLuma > 130,
        detail: `leftEdge=${leftRibbonEdge.meanLuma.toFixed(1)}, rightEdge=${rightRibbonEdge.meanLuma.toFixed(1)}, face=${phantasmoonFace.meanLuma.toFixed(1)}`,
      });

      await page.goto(`${baseUrl}/?region=JP&script=0300071440&step=42`, {
        waitUntil: 'domcontentloaded',
      });
      await waitForStageReady(page);
      const img42 = await captureStagePng(page, '41b_jp_0300071440_step42_douman_cutin.png');
      const rightEdgeCutin = measureRegion(img42, 0.92, 0.25, 0.99, 0.48);
      checks.push({
        name: '0300071440-douman-cutin-spans-full-width',
        passed: rightEdgeCutin.meanLuma > 60,
        detail: `rightEdgeLuma=${rightEdgeCutin.meanLuma.toFixed(1)}`,
      });
    })
  );

  return rawResults.filter((r): r is ProbeSummary => r !== null);
}

// ============================================================================
// Main Runner
// ============================================================================

async function main() {
  const t0 = Date.now();
  const browserInfo = resolveBrowserExecutable();
  console.log(
    `[test:e2e] Browser: ${browserInfo.source}${browserInfo.executablePath ? ` (${path.basename(browserInfo.executablePath)})` : ''}`
  );

  let baseUrl = URL_ARG ? URL_ARG.replace(/\/+$/, '') : '';
  let stopVite: (() => Promise<void>) | null = null;

  if (!baseUrl) {
    console.log('[test:e2e] No --url provided; spawning ephemeral Vite dev server...');
    const vite = await startEphemeralVite();
    baseUrl = vite.baseUrl;
    stopVite = vite.stop;
    console.log(`[test:e2e] Ephemeral Vite ready at ${baseUrl}`);
  } else {
    console.log(`[test:e2e] Using target server: ${baseUrl}`);
    await waitForHttpReady(baseUrl, 10000);
  }

  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      ...(browserInfo.executablePath ? { executablePath: browserInfo.executablePath } : {}),
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    });

    const summaries = await runAllProbes(browser, baseUrl);
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);

    const passedProbes = summaries.filter((s) => s.passed).length;
    const totalChecks = summaries.reduce((acc, s) => acc + s.checks.length, 0);
    const passedChecks = summaries.reduce(
      (acc, s) => acc + s.checks.filter((c) => c.passed).length,
      0
    );

    console.log('\n====================================================================');
    console.log(`E2E BROWSER SUITE COMPLETE in ${elapsedSec}s`);
    console.log(
      `Probes: ${passedProbes}/${summaries.length} passed | Checks: ${passedChecks}/${totalChecks} passed`
    );
    if (SCREENSHOT_DIR) {
      console.log(`Screenshots saved to: ${path.relative(REPO_ROOT, SCREENSHOT_DIR) || '.'}`);
    }
    console.log('====================================================================\n');

    for (const s of summaries) {
      const icon = s.passed ? 'PASS' : 'FAIL';
      console.log(`[${icon}] ${s.id} (${(s.elapsedMs / 1000).toFixed(2)}s)`);
      for (const c of s.checks) {
        console.log(`    ${c.passed ? '✓' : '✗'} ${c.name}: ${c.detail}`);
      }
    }
    console.log('');

    if (passedProbes < summaries.length && !NO_FAIL) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (stopVite) await stopVite().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
