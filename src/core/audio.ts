import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  BgmTelemetry,
  Region,
  WaitHandle,
} from './types.ts'

interface ActiveBgmTrack {
  name: string
  src: string
  element: HTMLAudioElement
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  analyserNode: AnalyserNode | null
  targetGain: number
  pendingAutoplay: boolean
}

interface ActiveSeTrack {
  id: string
  element: HTMLAudioElement
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  volume: number
  loop: boolean
  resolveEnded: () => void
  endedSettled: boolean
}

interface ActiveVoiceTrack {
  id: string
  element: HTMLAudioElement
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  resolveEnded: () => void
  endedSettled: boolean
}

function createHeadlessAudioMock(src: string): HTMLAudioElement {
  const mock = {
    paused: false,
    currentTime: 0,
    duration: 0,
    src,
    pause() {
      mock.paused = true
    },
  }
  return mock as unknown as HTMLAudioElement
}

function sampleAnalyser(
  analyser: AnalyserNode | null,
  buffer: Float32Array<ArrayBuffer>,
): { rms: number; peak: number } {
  if (!analyser) {
    return { rms: 0, peak: 0 }
  }
  analyser.getFloatTimeDomainData(buffer)
  let sumSq = 0
  let peak = 0
  for (let i = 0; i < buffer.length; i++) {
    const sample = buffer[i]
    const abs = Math.abs(sample)
    if (abs > peak) peak = abs
    sumSq += sample * sample
  }
  const rms = Math.sqrt(sumSq / buffer.length)
  return { rms, peak }
}

// Web Audio AnalyserNode standard 2048-sample Float32 PCM time-domain window.
const ANALYSER_FFT_SIZE = 2048
// HTMLMediaElement.HAVE_FUTURE_DATA (readyState === 3) without requiring DOM globals in Node.
const MEDIA_HAVE_FUTURE_DATA = 3
// Standard normalized Web Audio user bus gain upper bound [0, 1].
const MAX_BUS_VOLUME = 1

/**
 * Waits until an HTMLAudioElement is ready to play (HAVE_FUTURE_DATA / canplay),
 * treating media `error` or `abort` as settled so loading never deadlocks.
 */
function waitMediaReady(el: HTMLAudioElement): Promise<void> {
  if (el.readyState >= MEDIA_HAVE_FUTURE_DATA || el.error) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    const done = () => {
      el.removeEventListener('canplay', done)
      el.removeEventListener('loadeddata', done)
      el.removeEventListener('error', done)
      el.removeEventListener('abort', done)
      resolve()
    }
    el.addEventListener('canplay', done, { once: true })
    el.addEventListener('loadeddata', done, { once: true })
    el.addEventListener('error', done, { once: true })
    el.addEventListener('abort', done, { once: true })
  })
}

/**
 * Web Audio API + streaming `<audio>` engine:
 * - Streaming `<audio crossOrigin="anonymous" loop>` routed through
 *   `MediaElementAudioSourceNode -> GainNode -> AnalyserNode -> masterGain -> masterAnalyser -> destination`.
 * - Real-time PCM RMS & peak telemetry via `AnalyserNode.getFloatTimeDomainData`.
 * - Same-BGM re-trigger ramps `GainNode` without restarting or refetching.
 * - Opening `[soundStopAll]` stops all active playback without discarding
 *   silently prefetched BGM buffers.
 * - Catches `NotAllowedError` on autoplay block and resumes cleanly on first user gesture.
 */
export class AudioEngine implements AudioController {
  private readonly loader: AssetLoaderController
  private defaultRegion: Region

  private audioCtx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private masterAnalyser: AnalyserNode | null = null
  private bgmBus: GainNode | null = null
  private seBus: GainNode | null = null
  private seAnalyser: AnalyserNode | null = null
  private voiceBus: GainNode | null = null
  private voiceAnalyser: AnalyserNode | null = null

  private readonly masterBuffer = new Float32Array(
    new ArrayBuffer(ANALYSER_FFT_SIZE * Float32Array.BYTES_PER_ELEMENT),
  )
  private readonly bgmBuffer = new Float32Array(
    new ArrayBuffer(ANALYSER_FFT_SIZE * Float32Array.BYTES_PER_ELEMENT),
  )
  private readonly seBuffer = new Float32Array(
    new ArrayBuffer(ANALYSER_FFT_SIZE * Float32Array.BYTES_PER_ELEMENT),
  )
  private readonly voiceBuffer = new Float32Array(
    new ArrayBuffer(ANALYSER_FFT_SIZE * Float32Array.BYTES_PER_ELEMENT),
  )

  private activeBgm: ActiveBgmTrack | null = null
  private readonly fadingOutBgm = new Map<
    ActiveBgmTrack,
    ReturnType<typeof setTimeout>
  >()
  private readonly prefetchedBgm = new Map<string, HTMLAudioElement>()
  private readonly activeSe = new Set<ActiveSeTrack>()
  private readonly fadingOutSe = new Map<
    ActiveSeTrack,
    ReturnType<typeof setTimeout>
  >()
  private activeVoice: ActiveVoiceTrack | null = null
  private readonly fadingOutVoice = new Map<
    ActiveVoiceTrack,
    ReturnType<typeof setTimeout>
  >()

  private muted = false
  private masterVolume = 1.0
  private bgmVolume = 1.0
  private seVolume = 1.0
  private voiceVolume = 1.0
  private stopAllCount = 0

  constructor(loader: AssetLoaderController, defaultRegion: Region = 'JP') {
    this.loader = loader
    this.defaultRegion = defaultRegion
  }

  setDefaultRegion(region: Region): void {
    this.defaultRegion = region
  }

  private ensureAudioGraph(): AudioContext | null {
    if (this.audioCtx) {
      return this.audioCtx
    }
    if (typeof window === 'undefined') {
      return null
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctor) {
      return null
    }

    const ctx = new Ctor()
    const masterGain = ctx.createGain()
    const masterAnalyser = ctx.createAnalyser()
    masterAnalyser.fftSize = ANALYSER_FFT_SIZE

    const bgmBus = ctx.createGain()
    const seBus = ctx.createGain()
    const seAnalyser = ctx.createAnalyser()
    seAnalyser.fftSize = ANALYSER_FFT_SIZE
    const voiceBus = ctx.createGain()
    const voiceAnalyser = ctx.createAnalyser()
    voiceAnalyser.fftSize = ANALYSER_FFT_SIZE

    bgmBus.connect(masterGain)
    seBus.connect(seAnalyser)
    seAnalyser.connect(masterGain)
    voiceBus.connect(voiceAnalyser)
    voiceAnalyser.connect(masterGain)
    masterGain.connect(masterAnalyser)
    masterAnalyser.connect(ctx.destination)

    this.audioCtx = ctx
    this.masterGain = masterGain
    this.masterAnalyser = masterAnalyser
    this.bgmBus = bgmBus
    this.seBus = seBus
    this.seAnalyser = seAnalyser
    this.voiceBus = voiceBus
    this.voiceAnalyser = voiceAnalyser

    this.applyBusVolumes()
    return ctx
  }

  private applyBusVolumes(): void {
    const ctx = this.audioCtx
    if (!ctx) return
    const now = ctx.currentTime
    if (this.masterGain) {
      this.masterGain.gain.setValueAtTime(
        this.muted ? 0 : this.masterVolume,
        now,
      )
    }
    if (this.bgmBus) {
      this.bgmBus.gain.setValueAtTime(this.bgmVolume, now)
    }
    if (this.seBus) {
      this.seBus.gain.setValueAtTime(this.seVolume, now)
    }
    if (this.voiceBus) {
      this.voiceBus.gain.setValueAtTime(this.voiceVolume, now)
    }
  }

  prefetchBgm(name: string, region: Region = this.defaultRegion): void {
    if (typeof Audio === 'undefined' || !name) return
    const key = `${region}:${name}`
    if (this.prefetchedBgm.has(key)) return
    if (this.activeBgm && this.activeBgm.name === name) return

    const el = new Audio()
    el.crossOrigin = 'anonymous'
    el.loop = true
    el.preload = 'auto'
    el.src = this.loader.getBgmUrl(region, name)
    el.load()
    this.prefetchedBgm.set(key, el)
  }

  async playBgm(
    name: string,
    fadeSec: number,
    volume: number,
    opts?: { instant?: boolean; region?: Region },
  ): Promise<void> {
    const region = opts?.region ?? this.defaultRegion
    const instant = opts?.instant ?? false
    const safeFadeSec = Math.max(0, Number.isFinite(fadeSec) ? fadeSec : 0)
    const safeVolume = Math.max(0, Number.isFinite(volume) ? volume : 1)
    const ctx = this.ensureAudioGraph()

    // Same-BGM re-trigger: smooth GainNode ramp without restarting or refetching.
    if (this.activeBgm && this.activeBgm.name === name) {
      this.activeBgm.targetGain = safeVolume
      const gainNode = this.activeBgm.gainNode
      if (ctx && gainNode) {
        const now = ctx.currentTime
        const currentVal = gainNode.gain.value
        gainNode.gain.cancelScheduledValues(now)
        gainNode.gain.setValueAtTime(currentVal, now)
        if (instant || safeFadeSec <= 0) {
          gainNode.gain.setValueAtTime(safeVolume, now)
        } else {
          gainNode.gain.linearRampToValueAtTime(safeVolume, now + safeFadeSec)
        }
      }
      return
    }

    // Switching to a different BGM: stop previous track cleanly first.
    this.stopBgm(0)

    const src = this.loader.getBgmUrl(region, name)
    if (typeof Audio === 'undefined') {
      // Headless Node unit-test fallback (no DOM Audio element).
      this.activeBgm = {
        name,
        src,
        element: createHeadlessAudioMock(src),
        sourceNode: null,
        gainNode: null,
        analyserNode: null,
        targetGain: safeVolume,
        pendingAutoplay: false,
      }
      return
    }

    const prefetchKey = `${region}:${name}`
    const prefetched = this.prefetchedBgm.get(prefetchKey)
    let element: HTMLAudioElement
    if (prefetched) {
      this.prefetchedBgm.delete(prefetchKey)
      element = prefetched
      element.loop = true
    } else {
      element = new Audio()
      element.crossOrigin = 'anonymous'
      element.loop = true
      element.preload = 'auto'
      element.src = src
    }

    let sourceNode: MediaElementAudioSourceNode | null = null
    let gainNode: GainNode | null = null
    let analyserNode: AnalyserNode | null = null

    if (ctx && this.bgmBus) {
      sourceNode = ctx.createMediaElementSource(element)
      gainNode = ctx.createGain()
      analyserNode = ctx.createAnalyser()
      analyserNode.fftSize = ANALYSER_FFT_SIZE

      const now = ctx.currentTime
      const startGain = instant || safeFadeSec <= 0 ? safeVolume : 0
      gainNode.gain.setValueAtTime(startGain, now)

      sourceNode.connect(gainNode)
      gainNode.connect(analyserNode)
      analyserNode.connect(this.bgmBus)
    }

    const track: ActiveBgmTrack = {
      name,
      src,
      element,
      sourceNode,
      gainNode,
      analyserNode,
      targetGain: safeVolume,
      pendingAutoplay: false,
    }
    this.activeBgm = track

    await waitMediaReady(element)
    // Abort if stopAll() or another playBgm() superseded this track while loading.
    if (this.activeBgm !== track) {
      return
    }

    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        // Autoplay policy may block resume until user interaction.
      }
    }

    try {
      await element.play()
      track.pendingAutoplay = false
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        track.pendingAutoplay = true
      }
    }

    if (this.activeBgm !== track) {
      return
    }

    if (ctx && gainNode) {
      const now = ctx.currentTime
      gainNode.gain.cancelScheduledValues(now)
      if (instant || safeFadeSec <= 0) {
        gainNode.gain.setValueAtTime(safeVolume, now)
      } else {
        gainNode.gain.setValueAtTime(0, now)
        gainNode.gain.linearRampToValueAtTime(safeVolume, now + safeFadeSec)
      }
    }
  }

  stopBgm(fadeOutSec = 0): void {
    const safeFade = Math.max(0, Number.isFinite(fadeOutSec) ? fadeOutSec : 0)

    if (safeFade <= 0) {
      this.flushFadingOutBgm()
    }

    const track = this.activeBgm
    if (!track) return
    this.activeBgm = null

    const ctx = this.audioCtx

    if (ctx && track.gainNode && safeFade > 0) {
      const now = ctx.currentTime
      track.gainNode.gain.cancelScheduledValues(now)
      track.gainNode.gain.setValueAtTime(track.gainNode.gain.value, now)
      track.gainNode.gain.linearRampToValueAtTime(0, now + safeFade)
      const timer = setTimeout(() => {
        this.fadingOutBgm.delete(track)
        this.teardownBgmTrack(track)
      }, Math.ceil(safeFade * 1000))
      this.fadingOutBgm.set(track, timer)
      return
    }

    this.teardownBgmTrack(track)
  }

  private flushFadingOutBgm(): void {
    for (const [track, timer] of this.fadingOutBgm) {
      clearTimeout(timer)
      this.teardownBgmTrack(track)
    }
    this.fadingOutBgm.clear()
  }

  private teardownBgmTrack(track: ActiveBgmTrack): void {
    if (this.audioCtx && track.gainNode) {
      const now = this.audioCtx.currentTime
      track.gainNode.gain.cancelScheduledValues(now)
      track.gainNode.gain.setValueAtTime(0, now)
    }
    try {
      track.element.pause()
      track.element.currentTime = 0
    } catch {
      // Ignore if element is a mock or uninitialized.
    }
    try {
      track.sourceNode?.disconnect()
      track.gainNode?.disconnect()
      track.analyserNode?.disconnect()
    } catch {
      // Ignore disconnect errors on already-disconnected nodes.
    }
  }

  async playSe(
    id: string,
    url: string,
    opts?: { volume?: number; fadeSec?: number; loop?: boolean; instant?: boolean },
  ): Promise<WaitHandle> {
    const volume = Math.max(0, Number.isFinite(opts?.volume) ? (opts?.volume as number) : 1)
    const fadeSec = Math.max(0, Number.isFinite(opts?.fadeSec) ? (opts?.fadeSec as number) : 0)
    const loop = opts?.loop ?? false
    const instant = opts?.instant ?? false
    const ctx = this.ensureAudioGraph()

    let resolveEnded!: () => void
    const endedPromise = new Promise<void>((resolve) => {
      resolveEnded = resolve
    })

    if (typeof Audio === 'undefined') {
      const mockTrack: ActiveSeTrack = {
        id,
        element: createHeadlessAudioMock(url),
        sourceNode: null,
        gainNode: null,
        volume,
        loop,
        resolveEnded: () => {
          if (!mockTrack.endedSettled) {
            mockTrack.endedSettled = true
            resolveEnded()
          }
        },
        endedSettled: false,
      }
      this.activeSe.add(mockTrack)
      return {
        promise: endedPromise,
        settleNow: () => mockTrack.resolveEnded(),
      }
    }

    const element = new Audio()
    element.crossOrigin = 'anonymous'
    element.loop = loop
    element.preload = 'auto'
    element.src = url

    let sourceNode: MediaElementAudioSourceNode | null = null
    let gainNode: GainNode | null = null

    if (ctx && this.seBus) {
      sourceNode = ctx.createMediaElementSource(element)
      gainNode = ctx.createGain()
      const now = ctx.currentTime
      const startGain = instant || fadeSec <= 0 ? volume : 0
      gainNode.gain.setValueAtTime(startGain, now)
      sourceNode.connect(gainNode)
      gainNode.connect(this.seBus)
    }

    const track: ActiveSeTrack = {
      id,
      element,
      sourceNode,
      gainNode,
      volume,
      loop,
      resolveEnded: () => {
        if (!track.endedSettled) {
          track.endedSettled = true
          resolveEnded()
        }
      },
      endedSettled: false,
    }
    this.activeSe.add(track)

    const onFinished = () => {
      this.teardownSeTrack(track)
    }
    if (!loop) {
      element.addEventListener('ended', onFinished, { once: true })
    }
    element.addEventListener('error', onFinished, { once: true })
    element.addEventListener('abort', onFinished, { once: true })

    await waitMediaReady(element)
    if (!this.activeSe.has(track)) {
      track.resolveEnded()
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        // Autoplay policy may block resume until user interaction.
      }
      if (!this.activeSe.has(track)) {
        this.teardownSeTrack(track)
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
    }

    if (ctx && gainNode && !instant && fadeSec > 0) {
      const now = ctx.currentTime
      gainNode.gain.cancelScheduledValues(now)
      gainNode.gain.setValueAtTime(0, now)
      gainNode.gain.linearRampToValueAtTime(volume, now + fadeSec)
    }

    try {
      await element.play()
      if (!this.activeSe.has(track)) {
        this.teardownSeTrack(track)
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
    } catch {
      // If playback fails (e.g. decode error or blocked), settle wait handle so [wait se] never deadlocks.
      this.teardownSeTrack(track)
    }

    return {
      promise: endedPromise,
      settleNow: () => track.resolveEnded(),
    }
  }

  setSeTrackVolume(
    id: string,
    volume: number,
    durationSec = 0,
    instant = false,
  ): void {
    const safeVolume = Math.max(0, Number.isFinite(volume) ? volume : 1)
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    for (const track of this.activeSe) {
      if (track.id !== id) continue
      track.volume = safeVolume
      if (this.audioCtx && track.gainNode) {
        const now = this.audioCtx.currentTime
        track.gainNode.gain.cancelScheduledValues(now)
        if (instant || safeDuration <= 0) {
          track.gainNode.gain.setValueAtTime(safeVolume, now)
        } else {
          track.gainNode.gain.setValueAtTime(track.gainNode.gain.value, now)
          track.gainNode.gain.linearRampToValueAtTime(
            safeVolume,
            now + safeDuration,
          )
        }
      }
    }
  }

  getSeTrackVolume(id: string): number | undefined {
    for (const track of this.activeSe) {
      if (track.id === id) {
        return track.volume
      }
    }
    return undefined
  }

  stopSe(id?: string, fadeOutSec = 0): void {
    const safeFade = Math.max(0, Number.isFinite(fadeOutSec) ? fadeOutSec : 0)

    if (safeFade <= 0) {
      for (const [track, timer] of Array.from(this.fadingOutSe.entries())) {
        if (id === undefined || track.id === id) {
          clearTimeout(timer)
          this.fadingOutSe.delete(track)
          this.teardownSeTrack(track)
        }
      }
    }

    const targets = Array.from(this.activeSe).filter(
      (track) => id === undefined || track.id === id,
    )

    for (const track of targets) {
      this.activeSe.delete(track)
      if (this.audioCtx && track.gainNode && safeFade > 0) {
        const now = this.audioCtx.currentTime
        track.gainNode.gain.cancelScheduledValues(now)
        track.gainNode.gain.setValueAtTime(track.gainNode.gain.value, now)
        track.gainNode.gain.linearRampToValueAtTime(0, now + safeFade)
        const timer = setTimeout(() => {
          this.fadingOutSe.delete(track)
          this.teardownSeTrack(track)
        }, Math.ceil(safeFade * 1000))
        this.fadingOutSe.set(track, timer)
      } else {
        this.teardownSeTrack(track)
      }
    }
  }

  private teardownSeTrack(track: ActiveSeTrack): void {
    this.activeSe.delete(track)
    track.resolveEnded()
    if (this.audioCtx && track.gainNode) {
      const now = this.audioCtx.currentTime
      track.gainNode.gain.cancelScheduledValues(now)
      track.gainNode.gain.setValueAtTime(0, now)
    }
    try {
      track.element.pause()
      track.element.currentTime = 0
    } catch {
      // Ignore
    }
    try {
      track.sourceNode?.disconnect()
      track.gainNode?.disconnect()
    } catch {
      // Ignore
    }
    if (!track.endedSettled) {
      track.endedSettled = true
      track.resolveEnded()
    }
  }

  async playVoice(
    id: string,
    url: string,
    opts?: { volume?: number; instant?: boolean; fallbackUrl?: string | null },
  ): Promise<WaitHandle> {
    this.stopVoice(0)
    if (opts?.instant) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    const volume = Math.max(0, opts?.volume ?? 1)
    const ctx = this.ensureAudioGraph()

    let resolveEnded!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveEnded = resolve
    })

    if (typeof Audio === 'undefined') {
      const track: ActiveVoiceTrack = {
        id,
        element: createHeadlessAudioMock(url),
        sourceNode: null,
        gainNode: null,
        resolveEnded,
        endedSettled: false,
      }
      this.activeVoice = track
      return {
        promise,
        settleNow: () => {
          if (this.activeVoice === track) {
            this.stopVoice(0)
          } else if (!track.endedSettled) {
            track.endedSettled = true
            track.resolveEnded()
          }
        },
      }
    }

    const element = new Audio()
    element.crossOrigin = 'anonymous'
    element.preload = 'auto'
    element.src = url

    let sourceNode: MediaElementAudioSourceNode | null = null
    let gainNode: GainNode | null = null

    if (ctx && this.voiceBus) {
      sourceNode = ctx.createMediaElementSource(element)
      gainNode = ctx.createGain()
      gainNode.gain.setValueAtTime(volume, ctx.currentTime)
      sourceNode.connect(gainNode)
      gainNode.connect(this.voiceBus)
    }

    const track: ActiveVoiceTrack = {
      id,
      element,
      sourceNode,
      gainNode,
      resolveEnded,
      endedSettled: false,
    }
    this.activeVoice = track

    element.addEventListener(
      'ended',
      () => {
        if (this.activeVoice === track) {
          this.stopVoice(0)
        }
      },
      { once: true },
    )

    await waitMediaReady(element)
    if (this.activeVoice !== track) {
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    if (element.error && opts?.fallbackUrl) {
      element.src = opts.fallbackUrl
      element.load()
      await waitMediaReady(element)
      if (this.activeVoice !== track) {
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
    }

    if (element.error) {
      this.stopVoice(0)
      return { promise: Promise.resolve(), settleNow: () => {} }
    }

    try {
      await element.play()
    } catch {
      if (this.activeVoice === track) {
        this.stopVoice(0)
      }
    }

    return {
      promise,
      settleNow: () => {
        if (this.activeVoice === track) {
          this.stopVoice(0)
        } else if (!track.endedSettled) {
          track.endedSettled = true
          track.resolveEnded()
        }
      },
    }
  }

  stopVoice(fadeOutSec = 0): void {
    const safeFade = Math.max(0, Number.isFinite(fadeOutSec) ? fadeOutSec : 0)

    if (safeFade <= 0) {
      for (const [fadingTrack, timer] of this.fadingOutVoice) {
        clearTimeout(timer)
        this.teardownVoiceTrack(fadingTrack)
      }
      this.fadingOutVoice.clear()
    }

    const track = this.activeVoice
    if (!track) return
    this.activeVoice = null

    const ctx = this.audioCtx
    if (ctx && track.gainNode && safeFade > 0) {
      const now = ctx.currentTime
      track.gainNode.gain.cancelScheduledValues(now)
      track.gainNode.gain.setValueAtTime(track.gainNode.gain.value, now)
      track.gainNode.gain.linearRampToValueAtTime(0, now + safeFade)
      const timer = setTimeout(() => {
        this.fadingOutVoice.delete(track)
        this.teardownVoiceTrack(track)
      }, Math.ceil(safeFade * 1000))
      this.fadingOutVoice.set(track, timer)
      return
    }

    this.teardownVoiceTrack(track)
  }

  private teardownVoiceTrack(track: ActiveVoiceTrack): void {
    if (this.audioCtx && track.gainNode) {
      const now = this.audioCtx.currentTime
      track.gainNode.gain.cancelScheduledValues(now)
      track.gainNode.gain.setValueAtTime(0, now)
    }
    try {
      track.element.pause()
      track.element.currentTime = 0
    } catch {
      // Ignore
    }
    try {
      track.sourceNode?.disconnect()
      track.gainNode?.disconnect()
    } catch {
      // Ignore
    }
    if (!track.endedSettled) {
      track.endedSettled = true
      track.resolveEnded()
    }
  }

  /**
   * Immediately silences and stops ALL active audio channels (BGM, SE, Voice),
   * while preserving silently prefetched BGM buffers.
   */
  stopAll(): void {
    this.stopBgm(0)
    this.stopSe(undefined, 0)
    this.stopVoice(0)
    this.stopAllCount += 1
  }

  /**
   * Linearly fades out and stops ALL active audio channels (BGM, SE, Voice)
   * over `fadeOutSec` seconds, while preserving silently prefetched BGM buffers.
   * When `fadeOutSec <= 0`, delegates immediately to `stopAll()`.
   */
  stopAllFade(fadeOutSec = 0): void {
    const safeFade = Math.max(0, Number.isFinite(fadeOutSec) ? fadeOutSec : 0)
    if (safeFade <= 0) {
      this.stopAll()
      return
    }
    this.stopBgm(safeFade)
    this.stopSe(undefined, safeFade)
    this.stopVoice(safeFade)
    this.stopAllCount += 1
  }

  getBgmState(): BgmTelemetry | null {
    const track = this.activeBgm
    if (!track) return null
    const { rms, peak } = sampleAnalyser(track.analyserNode, this.bgmBuffer)
    return {
      name: track.name,
      src: track.src,
      currentGain: track.gainNode ? track.gainNode.gain.value : track.targetGain,
      targetGain: track.targetGain,
      paused: track.element.paused,
      playing: !track.element.paused && !track.pendingAutoplay,
      currentTime: Number.isFinite(track.element.currentTime)
        ? track.element.currentTime
        : 0,
      duration: Number.isFinite(track.element.duration)
        ? track.element.duration
        : 0,
      rms,
      peak,
    }
  }

  getTelemetry(): AudioTelemetry {
    const { rms: masterRms, peak: masterPeak } = sampleAnalyser(
      this.masterAnalyser,
      this.masterBuffer,
    )
    const { rms: seRms, peak: sePeak } = sampleAnalyser(
      this.seAnalyser,
      this.seBuffer,
    )
    const { rms: voiceRms, peak: voicePeak } = sampleAnalyser(
      this.voiceAnalyser,
      this.voiceBuffer,
    )
    return {
      bgm: this.getBgmState(),
      seCount: this.activeSe.size,
      activeSeIds: Array.from(this.activeSe, (t) => t.id),
      seRms,
      sePeak,
      voicePlaying: this.activeVoice !== null && !this.activeVoice.element.paused,
      voiceId: this.activeVoice?.id ?? null,
      voiceRms,
      voicePeak,
      muted: this.muted,
      masterVolume: this.masterVolume,
      bgmVolume: this.bgmVolume,
      seVolume: this.seVolume,
      voiceVolume: this.voiceVolume,
      masterRms,
      masterPeak,
      audioContextState: this.audioCtx?.state ?? 'uninitialized',
      stopAllCount: this.stopAllCount,
      prefetchedBgmNames: Array.from(this.prefetchedBgm.keys()),
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.applyBusVolumes()
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(MAX_BUS_VOLUME, volume))
    this.applyBusVolumes()
  }

  setBgmVolume(volume: number): void {
    this.bgmVolume = Math.max(0, Math.min(MAX_BUS_VOLUME, volume))
    this.applyBusVolumes()
  }

  setSeVolume(volume: number): void {
    this.seVolume = Math.max(0, Math.min(MAX_BUS_VOLUME, volume))
    this.applyBusVolumes()
  }

  setVoiceVolume(volume: number): void {
    this.voiceVolume = Math.max(0, Math.min(MAX_BUS_VOLUME, volume))
    this.applyBusVolumes()
  }

  async resumeOnUserGesture(): Promise<void> {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume()
      } catch {
        // Ignore
      }
    }
    const track = this.activeBgm
    if (track && track.pendingAutoplay) {
      try {
        await track.element.play()
        track.pendingAutoplay = false
      } catch {
        // Ignore
      }
    }
  }

  dispose(): void {
    this.stopAll()
    for (const el of this.prefetchedBgm.values()) {
      try {
        el.pause()
        el.src = ''
      } catch {
        // Ignore
      }
    }
    this.prefetchedBgm.clear()
    if (this.audioCtx) {
      void this.audioCtx.close()
      this.audioCtx = null
    }
    this.masterGain = null
    this.masterAnalyser = null
    this.bgmBus = null
    this.seBus = null
    this.seAnalyser = null
    this.voiceBus = null
  }
}
