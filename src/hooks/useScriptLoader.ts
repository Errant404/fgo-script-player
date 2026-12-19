import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ScriptSelection } from '../components/ChapterSelector.tsx'
import type { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import type { ScriptRuntime } from '../core/runtime.ts'
import type { ParsedScript, Region, RuntimeState } from '../core/types.ts'
import {
  buildWarPlaylist,
  fetchScriptMeta,
  fetchWarDetail,
  stripQuestTitleMarkup,
} from '../services/atlasApi.ts'
import {
  loadLastProgress,
  saveLastProgress,
  type PlayerSettings,
  type SavedProgress,
} from '../services/storage.ts'

export interface InitialUrlParams {
  region: Region | null
  scriptId: string | null
  step: number
  debug: boolean
}

interface UseScriptLoaderOptions {
  initialUrl: InitialUrlParams
  initialSettingsRegion: Region
  stageReady: boolean
  showDebug: boolean
  state: RuntimeState
  services: {
    loader: AssetLoader
    audio: AudioEngine
    runtime: ScriptRuntime
  }
  setSettings: React.Dispatch<React.SetStateAction<PlayerSettings>>
  onAfterSelectScript: () => void
}

/**
 * Manages script selection, background `asset_storage.json` warm-up, async script fetch
 * & initial `seekToStep`, War metadata enrichment, localStorage progress saving, and
 * `?region=&script=&step=&debug=1` URL synchronization.
 */
export function useScriptLoader({
  initialUrl,
  initialSettingsRegion,
  stageReady,
  showDebug,
  state,
  services,
  setSettings,
  onAfterSelectScript,
}: UseScriptLoaderOptions) {
  const [savedProgress] = useState<SavedProgress | null>(() => loadLastProgress())
  const [selection, setSelection] = useState<ScriptSelection | null>(() =>
    initialUrl.scriptId
      ? {
          region: initialUrl.region ?? initialSettingsRegion,
          scriptId: initialUrl.scriptId,
          resumeStep: initialUrl.step,
        }
      : null,
  )
  const [parsedScript, setParsedScript] = useState<ParsedScript | null>(null)
  const loadAbortRef = useRef<AbortController | null>(null)
  const selectionRef = useRef<ScriptSelection | null>(selection)
  useEffect(() => {
    selectionRef.current = selection
  }, [selection])

  const executeScriptLoad = useCallback(
    (sel: ScriptSelection) => {
      loadAbortRef.current?.abort()
      const controller = new AbortController()
      loadAbortRef.current = controller

      services.audio.setDefaultRegion(sel.region)
      services.runtime.setLoading(true, null)
      void services.loader.ensureAssetStorage?.(sel.region, controller.signal)

      const targetStep = Math.max(1, sel.resumeStep ?? 1)

      void services.loader
        .loadScript(sel.region, sel.scriptId, controller.signal, sel.scriptUrl)
        .then(async (rawText) => {
          if (controller.signal.aborted) return
          const parsed = parseScript(rawText, sel.region, sel.scriptId)
          setParsedScript(parsed)
          services.runtime.loadParsedScript(parsed)
          if (targetStep > 1) {
            await services.runtime.seekToStep(targetStep, {
              instantTarget: true,
              silent: true,
            })
            if (controller.signal.aborted) return
            if (services.runtime.getState().loading) {
              services.runtime.setLoading(false, null)
            }
          } else {
            services.runtime.setLoading(false, null)
            await services.runtime.seekToStep(1)
          }

          if (!sel.playlist && !sel.questName) {
            void fetchScriptMeta(sel.region, sel.scriptId, controller.signal)
              .then(async (meta) => {
                if (controller.signal.aborted || !meta?.quests?.length) return
                const q = meta.quests[0]
                let playlist = sel.playlist
                try {
                  const war = await fetchWarDetail(
                    sel.region,
                    q.warId,
                    controller.signal,
                  )
                  playlist = buildWarPlaylist(
                    war,
                    sel.scriptId,
                    q.type,
                    q.id,
                  )
                } catch {
                  // Optional metadata enrichment; ignore errors.
                }
                if (controller.signal.aborted) return
                setSelection((prev) =>
                  prev &&
                  prev.region === sel.region &&
                  prev.scriptId === sel.scriptId
                    ? {
                        ...prev,
                        warId: prev.warId ?? q.warId,
                        warName: prev.warName ?? q.warLongName,
                        questId: prev.questId ?? q.id,
                        questName:
                          prev.questName ?? stripQuestTitleMarkup(q.name),
                        spotId: prev.spotId ?? q.spotId,
                        playlist: prev.playlist ?? playlist,
                      }
                    : prev,
                )
              })
              .catch(() => {})
          }
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          const msg = err instanceof Error ? err.message : String(err)
          if (
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError') ||
            /\baborted\b/i.test(msg)
          ) {
            return
          }
          services.runtime.setLoading(false, msg)
        })
    },
    [services],
  )

  const loadScript = useCallback(
    (sel: ScriptSelection) => {
      setSelection(sel)
      onAfterSelectScript()
      executeScriptLoad(sel)
    },
    [executeScriptLoad, onAfterSelectScript],
  )

  const initialRegion = useMemo(
    () => initialUrl.region ?? initialSettingsRegion,
    [initialSettingsRegion, initialUrl.region],
  )
  useEffect(() => {
    if (!stageReady || !initialUrl.scriptId) return
    executeScriptLoad({
      region: initialRegion,
      scriptId: initialUrl.scriptId,
      resumeStep: initialUrl.step,
    })
    return () => {
      loadAbortRef.current?.abort()
    }
  }, [stageReady, initialUrl, initialRegion, executeScriptLoad])

  const currentProgress = useMemo<SavedProgress | null>(() => {
    if (!selection || !parsedScript || state.loading || state.step < 1) {
      return null
    }
    if (
      parsedScript.region !== selection.region ||
      parsedScript.scriptId !== selection.scriptId
    ) {
      return null
    }
    return {
      region: selection.region,
      warId: selection.warId,
      warName: selection.warName,
      spotId: selection.spotId,
      questId: selection.questId,
      questName: selection.questName,
      scriptId: selection.scriptId,
      scriptUrl: selection.scriptUrl,
      stepIndex: state.step,
      pc: state.pc,
      updatedAt: 0,
    }
  }, [selection, parsedScript, state.loading, state.step, state.pc])

  const lastProgress = currentProgress ?? savedProgress

  useEffect(() => {
    if (!currentProgress) return
    saveLastProgress({ ...currentProgress, updatedAt: Date.now() })
  }, [currentProgress])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (
      selection &&
      parsedScript &&
      !state.loading &&
      parsedScript.region === selection.region &&
      parsedScript.scriptId === selection.scriptId
    ) {
      url.searchParams.set('region', selection.region)
      url.searchParams.set('script', selection.scriptId)
      url.searchParams.set('step', String(Math.max(1, state.step)))
    }
    if (showDebug) {
      url.searchParams.set('debug', '1')
    } else {
      url.searchParams.delete('debug')
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`
    const currUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextUrl !== currUrl) {
      window.history.replaceState(null, '', nextUrl)
    }
  }, [selection, parsedScript, state.loading, state.step, showDebug])

  const handleChangeRegion = useCallback(
    (newRegion: Region) => {
      setSettings((prev) => ({ ...prev, region: newRegion }))
      const currentSelection = selectionRef.current
      if (currentSelection) {
        loadScript({
          region: newRegion,
          scriptId: currentSelection.scriptId,
          warId: currentSelection.warId,
          warName: currentSelection.warName,
          questId: currentSelection.questId,
          questName: currentSelection.questName,
          resumeStep: Math.max(1, services.runtime.getState().step),
        })
      }
    },
    [loadScript, services.runtime, setSettings],
  )

  return {
    selection,
    parsedScript,
    lastProgress,
    loadScript,
    handleChangeRegion,
  }
}
