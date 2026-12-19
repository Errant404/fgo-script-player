import { extractInlineCommands } from './parser.ts'
import { commandRegistry } from './registry.ts'
import type {
  AssetLoaderController,
  AudioController,
  CharacterSlotState,
  CommandPreloadCollector,
  ParsedScript,
  PreloadSlotInfo,
  Region,
} from './types.ts'

export interface StepPreloadPlan {
  textureUrls: string[]
  svtScriptIds: string[]
  bgmNames: string[]
}

const DEFAULT_PRELOAD_CONCURRENCY = 6
const STEP_BOUNDARY_COMMANDS = new Set(['k', 'page', 'end'])
const BRANCH_STOP_COMMANDS = new Set([
  'branch',
  'branchQuestClear',
  'branchQuestNotClear',
  'branchMaterial',
  'branchRouteSelect',
  'branchRouteNotSelect',
  'branchRevival',
  'branchNotRevival',
  'branchOwnSvtEquip',
  'branchNotOwnSvtEquip',
  'branchGrandSvtCount',
  'masterBranch',
  'ifClear',
])

/**
 * Walks up to `maxSteps` steps starting at `startPc` and delegates to each
 * command's declarative `collectPreload` hook (including inline dialogue tags).
 */
export function collectStepPreloadPlan(
  script: ParsedScript,
  startPc: number,
  existingSlots: Readonly<Record<string, CharacterSlotState>>,
  loader: AssetLoaderController,
  options: {
    maxSteps: number
    fullScreen: boolean
    includeBgm?: boolean
  },
): StepPreloadPlan {
  const { maxSteps, fullScreen, includeBgm = true } = options
  if (maxSteps <= 0 || startPc < 0 || startPc >= script.nodes.length) {
    return { textureUrls: [], svtScriptIds: [], bgmNames: [] }
  }

  const region: Region = script.region
  const slots = new Map<string, PreloadSlotInfo>()
  for (const [slot, state] of Object.entries(existingSlots)) {
    slots.set(slot, {
      charaGraphId: state.charaGraphId,
      isImage: state.isImage,
      isEquip: state.isEquip,
      isScene: state.isScene,
    })
  }

  const textureUrls = new Set<string>()
  const svtScriptIds = new Set<string>()
  const bgmNames = new Set<string>()

  const collector: CommandPreloadCollector = {
    region,
    loader,
    fullScreen,
    slots,
    addTexture(url) {
      if (url) textureUrls.add(url)
    },
    addCharaFigure(charaGraphId) {
      const id = charaGraphId.trim()
      if (!id) return
      if (loader.getCharaFigureMergedUrl) {
        textureUrls.add(loader.getCharaFigureMergedUrl(region, id))
      }
      svtScriptIds.add(id)
    },
    addSlot(slotName) {
      if (!slotName) return
      const info = slots.get(slotName.trim())
      if (!info || !info.charaGraphId) return
      if (info.isScene) {
        textureUrls.add(loader.getBackgroundUrl(region, info.charaGraphId))
        return
      }
      if (info.isEquip) {
        if (loader.getEquipGraphUrl) {
          textureUrls.add(loader.getEquipGraphUrl(region, info.charaGraphId))
        }
        return
      }
      if (info.isImage) {
        if (loader.getImageUrl) {
          textureUrls.add(loader.getImageUrl(region, info.charaGraphId))
        }
        return
      }
      this.addCharaFigure(info.charaGraphId)
    },
    addBgm(bgmName) {
      if (includeBgm && bgmName.trim()) {
        bgmNames.add(bgmName.trim())
      }
    },
  }

  const visitCommand = (name: string, args: string[]) => {
    commandRegistry.get(name)?.collectPreload?.(args, collector)
  }

  let stepsScanned = 0
  for (let i = startPc; i < script.nodes.length && stepsScanned < maxSteps; i++) {
    const node = script.nodes[i]
    if (node.kind === 'choice') {
      break
    }
    if (node.kind === 'text') {
      const { commands } = extractInlineCommands(
        node.raw,
        node.line,
        (name) => commandRegistry.has(name),
      )
      for (const inlineCmd of commands) {
        visitCommand(inlineCmd.name, inlineCmd.args)
      }
      continue
    }
    if (node.kind !== 'command') {
      continue
    }

    const { name, args } = node.command
    if (STEP_BOUNDARY_COMMANDS.has(name)) {
      stepsScanned += 1
      if (name === 'end') break
      continue
    }
    if (stepsScanned > 0 && BRANCH_STOP_COMMANDS.has(name)) {
      break
    }
    visitCommand(name, args)
  }

  return {
    textureUrls: Array.from(textureUrls),
    svtScriptIds: Array.from(svtScriptIds),
    bgmNames: Array.from(bgmNames),
  }
}

/**
 * Runs a preload plan through `loader.loadTexture` / `loader.loadSvtScript`
 * with bounded concurrency and `AbortSignal` cancellation (shared with
 * `AssetLoader`'s reference-counted in-flight deduplication).
 */
export function runStepPreloadPlan(
  plan: StepPreloadPlan,
  region: Region,
  loader: AssetLoaderController,
  audio: AudioController,
  signal: AbortSignal,
  concurrency = DEFAULT_PRELOAD_CONCURRENCY,
): void {
  if (signal.aborted) return

  for (const bgm of plan.bgmNames) {
    audio.prefetchBgm(bgm, region)
  }

  const tasks: Array<() => Promise<unknown>> = []
  for (const url of plan.textureUrls) {
    tasks.push(() => loader.loadTexture(url, signal))
  }
  if (loader.loadSvtScript) {
    const loadSvt = loader.loadSvtScript.bind(loader)
    for (const id of plan.svtScriptIds) {
      tasks.push(() => loadSvt(region, id, signal))
    }
  }
  if (tasks.length === 0) return

  let cursor = 0
  const workerCount = Math.min(Math.max(1, concurrency), tasks.length)
  const runWorker = async () => {
    while (cursor < tasks.length && !signal.aborted) {
      const task = tasks[cursor]
      cursor += 1
      try {
        await task()
      } catch {
        // Preload errors are non-fatal; actual commands surface real failures/gaps.
      }
    }
  }

  for (let w = 0; w < workerCount; w++) {
    void runWorker()
  }
}
