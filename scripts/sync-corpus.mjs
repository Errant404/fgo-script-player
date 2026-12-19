import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REGION = 'JP'
const CONCURRENCY = 32
const MAX_RETRIES = 3
const FLUSH_INTERVAL = 500

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)
const CACHE_DIR = path.join(REPO_ROOT, '.corpus-cache', REGION)
const SCRIPTS_DIR = path.join(CACHE_DIR, 'scripts')
const NICE_WAR_PATH = path.join(CACHE_DIR, 'nice_war.json')
const MANIFEST_PATH = path.join(CACHE_DIR, 'manifest.json')
const REPORT_PATH = path.join(CACHE_DIR, 'sync-report.json')

const NICE_WAR_URL = `https://api.atlasacademy.io/export/${REGION}/nice_war.json`

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function writeFileAtomic(targetPath, data) {
  const tmpPath = `${targetPath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  fs.writeFileSync(tmpPath, data)
  fs.renameSync(tmpPath, targetPath)
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return { region: REGION, niceWarEtag: null, updatedAt: null, scripts: {} }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
    return {
      region: REGION,
      niceWarEtag: parsed.niceWarEtag ?? null,
      updatedAt: parsed.updatedAt ?? null,
      scripts: parsed.scripts && typeof parsed.scripts === 'object' ? parsed.scripts : {},
    }
  } catch {
    return { region: REGION, niceWarEtag: null, updatedAt: null, scripts: {} }
  }
}

function saveManifest(manifest) {
  manifest.updatedAt = new Date().toISOString()
  writeFileAtomic(MANIFEST_PATH, JSON.stringify(manifest, null, 2))
}

async function fetchWithRetry(url, headers = {}) {
  let lastErr = null
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, { headers })
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`)
      } else {
        return res
      }
    } catch (err) {
      lastErr = err
    }
    if (attempt < MAX_RETRIES) {
      await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)))
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${url}`)
}

async function loadNiceWars(manifest) {
  const headers = {}
  if (manifest.niceWarEtag && fs.existsSync(NICE_WAR_PATH)) {
    headers['If-None-Match'] = manifest.niceWarEtag
  }
  const res = await fetchWithRetry(NICE_WAR_URL, headers)
  if (res.status === 304 && fs.existsSync(NICE_WAR_PATH)) {
    console.log(`[sync-corpus] nice_war.json unchanged (304)`)
    return JSON.parse(fs.readFileSync(NICE_WAR_PATH, 'utf8'))
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch nice_war.json: HTTP ${res.status}`)
  }
  const text = await res.text()
  writeFileAtomic(NICE_WAR_PATH, text)
  manifest.niceWarEtag = res.headers.get('etag') ?? manifest.niceWarEtag
  console.log(`[sync-corpus] nice_war.json updated (${(text.length / 1024 / 1024).toFixed(1)} MB)`)
  return JSON.parse(text)
}

function collectScriptEntries(wars) {
  const byId = new Map()
  for (const war of wars) {
    for (const spot of war.spots ?? []) {
      for (const quest of spot.quests ?? []) {
        for (const ps of quest.phaseScripts ?? []) {
          for (const sc of ps.scripts ?? []) {
            if (sc.scriptId && sc.script) {
              byId.set(String(sc.scriptId), String(sc.script))
            }
          }
        }
      }
    }
  }
  return [...byId.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([scriptId, url]) => ({ scriptId, url }))
}

async function main() {
  const t0 = Date.now()
  fs.mkdirSync(SCRIPTS_DIR, { recursive: true })

  const manifest = loadManifest()
  const wars = await loadNiceWars(manifest)
  const entries = collectScriptEntries(wars)
  console.log(`[sync-corpus] ${REGION}: verifying ${entries.length} scripts (concurrency=${CONCURRENCY})...`)

  const added = []
  const modified = []
  const failed = []
  let unchanged = 0
  let processed = 0
  let cursor = 0

  const worker = async () => {
    while (cursor < entries.length) {
      const { scriptId, url } = entries[cursor++]
      const filePath = path.join(SCRIPTS_DIR, `${scriptId}.txt`)
      const fileExists = fs.existsSync(filePath)
      const prev = manifest.scripts[scriptId]

      const headers = {}
      if (fileExists && prev?.lastModified) {
        headers['If-Modified-Since'] = prev.lastModified
      }

      try {
        const res = await fetchWithRetry(url, headers)
        if (res.status === 304 && fileExists) {
          unchanged++
        } else if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer())
          const hash = sha256(buf)
          const lastModified = res.headers.get('last-modified') ?? prev?.lastModified ?? null

          if (!fileExists) {
            writeFileAtomic(filePath, buf)
            manifest.scripts[scriptId] = { url, lastModified, sha256: hash, size: buf.length }
            added.push(scriptId)
          } else {
            const localHash = prev?.sha256 ?? sha256(fs.readFileSync(filePath))
            if (hash !== localHash) {
              writeFileAtomic(filePath, buf)
              modified.push(scriptId)
            } else {
              unchanged++
            }
            manifest.scripts[scriptId] = { url, lastModified, sha256: hash, size: buf.length }
          }
        } else {
          failed.push({ scriptId, url, error: `HTTP ${res.status}` })
        }
      } catch (err) {
        failed.push({
          scriptId,
          url,
          error: err instanceof Error ? err.message : String(err),
        })
      }

      processed++
      if (processed % FLUSH_INTERVAL === 0) {
        saveManifest(manifest)
        const sec = ((Date.now() - t0) / 1000).toFixed(1)
        console.log(
          `[sync-corpus] ${processed}/${entries.length} (${sec}s) | added=${added.length} modified=${modified.length} unchanged=${unchanged} failed=${failed.length}`,
        )
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  saveManifest(manifest)

  const report = {
    region: REGION,
    syncedAt: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    total: entries.length,
    addedCount: added.length,
    modifiedCount: modified.length,
    unchangedCount: unchanged,
    failedCount: failed.length,
    added,
    modified,
    failed,
  }
  writeFileAtomic(REPORT_PATH, JSON.stringify(report, null, 2))

  console.log(
    `[sync-corpus] Done in ${((Date.now() - t0) / 1000).toFixed(1)}s: total=${entries.length}, added=${added.length}, modified=${modified.length}, unchanged=${unchanged}, failed=${failed.length}`,
  )
  if (modified.length > 0) {
    console.log(`[sync-corpus] Modified scripts (${modified.length}):`, modified.slice(0, 20).join(', '))
  }
  if (failed.length > 0) {
    console.error(`[sync-corpus] Failed scripts (${failed.length}):`, failed.slice(0, 10))
    process.exitCode = 1
  }
}

await main()
