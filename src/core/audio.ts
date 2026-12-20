import {
  ANALYSER_FFT_SIZE,
  attachMediaGraph,
  createHeadlessAudioMock,
  flushFadingOutMap,
  MAX_BUS_VOLUME,
  type ManagedMediaTrack,
  rampGainNode,
  sampleAnalyser,
  settleTrackHandle,
  stopOrFadeTrack,
  teardownMediaTrack,
  waitMediaReady,
} from './audioTrack.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  BgmTelemetry,
  Region,
  WaitHandle,
} from './types.ts'

interface ActiveBgmTrack extends ManagedMediaTrack {
  name: string
  region: Region
  targetGain: number
  fadeSec: number
  pendingAutoplay: boolean
  pendingMaterialize: boolean
}

interface ActiveSeTrack extends ManagedMediaTrack {
  id: string
  volume: number
  fadeSec: number
  loop: boolean
  pendingPlay: boolean
  pendingMaterialize: boolean
}

interface ActiveVoiceTrack extends ManagedMediaTrack {
  id: string
  volume: number
  pendingPlay: boolean
}

function clampDuration(sec: number | undefined): number {
  return Math.max(0, Number.isFinite(sec) ? (sec as number) : 0)
}

function clampVolume(vol: number | undefined, fallback = 1): number {
  return Math.max(0, Number.isFinite(vol) ? (vol as number) : fallback)
}

/**
 * Web Audio API + streaming `<audio>` engine:
 * - Streaming `<audio crossOrigin="anonymous" loop>` routed through
 *   `MediaElementAudioSourceNode -> GainNode -> AnalyserNode -> masterGain -> masterAnalyser -> destination`.
 * - Shares `ManagedMediaTrack` / gain / teardown helpers from `./audioTrack.ts` across BGM, SE, and Voice.
 * - Defers `<audio>` creation and playback while `playbackHeld` is active (loading / seek fast-forward)
 *   so intermediate skipped cues never emit network bursts or sound before the landing frame renders.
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
  private playbackHeld = false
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
    if (this.audioCtx) return this.audioCtx
    if (typeof window === 'undefined') return null

    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctor) return null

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
    this.masterGain?.gain.setValueAtTime(
      this.muted || this.playbackHeld ? 0 : this.masterVolume,
      now,
    )
    this.bgmBus?.gain.setValueAtTime(this.bgmVolume, now)
    this.seBus?.gain.setValueAtTime(this.seVolume, now)
    this.voiceBus?.gain.setValueAtTime(this.voiceVolume, now)
  }

  private tryResumeAudioContext(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      // Never await `audioCtx.resume()` directly: in Chromium/WebKit without user
      // activation (e.g. direct URL load or page refresh), `resume()` returns a
      // Promise that stays pending indefinitely until a user gesture occurs, which
      // would deadlock script commands (`[bgm]` / `[se]`) before the stage renders.
      void this.audioCtx.resume().catch(() => {
        // Autoplay policy may block resume until user interaction.
      })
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
    const safeFadeSec = clampDuration(fadeSec)
    const safeVolume = clampVolume(volume)
    const ctx = this.ensureAudioGraph()

    // Same-BGM re-trigger: update gain smoothly without restarting or refetching.
    if (this.activeBgm && this.activeBgm.name === name) {
      this.activeBgm.targetGain = safeVolume
      this.activeBgm.fadeSec = instant ? 0 : safeFadeSec
      rampGainNode(ctx, this.activeBgm.gainNode, safeVolume, safeFadeSec, instant)
      return
    }

    this.stopBgm(0)
    const src = this.loader.getBgmUrl(region, name)

    if (typeof Audio === 'undefined') {
      this.activeBgm = {
        name,
        region,
        src,
        element: createHeadlessAudioMock(src),
        sourceNode: null,
        gainNode: null,
        analyserNode: null,
        targetGain: safeVolume,
        fadeSec: instant ? 0 : safeFadeSec,
        pendingAutoplay: this.playbackHeld,
        pendingMaterialize: false,
      }
      return
    }

    // While loading / seeking with instant=true, defer creating `<audio>` and firing
    // HTTP requests until the surviving track is committed at landing step.
    if (this.playbackHeld && instant) {
      this.activeBgm = {
        name,
        region,
        src,
        element: null,
        sourceNode: null,
        gainNode: null,
        analyserNode: null,
        targetGain: safeVolume,
        fadeSec: 0,
        pendingAutoplay: true,
        pendingMaterialize: true,
      }
      return
    }

    const track: ActiveBgmTrack = {
      name,
      region,
      src,
      element: null,
      sourceNode: null,
      gainNode: null,
      analyserNode: null,
      targetGain: safeVolume,
      fadeSec: instant ? 0 : safeFadeSec,
      pendingAutoplay: this.playbackHeld,
      pendingMaterialize: false,
    }
    this.activeBgm = track
    await this.startBgmTrack(track, instant)
  }

  private async startBgmTrack(
    track: ActiveBgmTrack,
    instant: boolean,
  ): Promise<void> {
    const ctx = this.ensureAudioGraph()
    const prefetchKey = `${track.region}:${track.name}`
    const prefetched = this.prefetchedBgm.get(prefetchKey)
    const element = prefetched ?? new Audio()
    if (prefetched) {
      this.prefetchedBgm.delete(prefetchKey)
    } else {
      element.crossOrigin = 'anonymous'
      element.preload = 'auto'
      element.src = track.src
    }
    element.loop = true

    const startGain = instant || track.fadeSec <= 0 ? track.targetGain : 0
    const nodes = attachMediaGraph(ctx, this.bgmBus, element, startGain, true)
    track.element = element
    track.sourceNode = nodes.sourceNode
    track.gainNode = nodes.gainNode
    track.analyserNode = nodes.analyserNode
    track.pendingMaterialize = false

    await waitMediaReady(element)
    if (this.activeBgm !== track) {
      teardownMediaTrack(ctx, track)
      return
    }
    if (this.playbackHeld) {
      track.pendingAutoplay = true
      return
    }

    this.tryResumeAudioContext()
    if (this.activeBgm !== track || this.playbackHeld) {
      if (this.activeBgm === track) track.pendingAutoplay = true
      return
    }

    try {
      await element.play()
      track.pendingAutoplay = false
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        track.pendingAutoplay = true
      }
    }

    if (this.activeBgm === track) {
      rampGainNode(
        ctx,
        track.gainNode,
        track.targetGain,
        track.fadeSec,
        instant,
        !instant && track.fadeSec > 0,
      )
    }
  }

  stopBgm(fadeOutSec = 0): void {
    const safeFade = clampDuration(fadeOutSec)
    if (safeFade <= 0) {
      flushFadingOutMap(this.fadingOutBgm, (t) => teardownMediaTrack(this.audioCtx, t))
    }

    const track = this.activeBgm
    if (!track) return
    this.activeBgm = null

    stopOrFadeTrack(this.audioCtx, track, safeFade, this.fadingOutBgm, (t) =>
      teardownMediaTrack(this.audioCtx, t),
    )
  }

  async playSe(
    id: string,
    url: string,
    opts?: { volume?: number; fadeSec?: number; loop?: boolean; instant?: boolean },
  ): Promise<WaitHandle> {
    const volume = clampVolume(opts?.volume)
    const fadeSec = clampDuration(opts?.fadeSec)
    const loop = opts?.loop ?? false
    const instant = opts?.instant ?? false
    const ctx = this.ensureAudioGraph()

    let resolveEnded!: () => void
    const endedPromise = new Promise<void>((resolve) => {
      resolveEnded = resolve
    })

    const track: ActiveSeTrack = {
      id,
      src: url,
      element: typeof Audio === 'undefined' ? createHeadlessAudioMock(url) : null,
      sourceNode: null,
      gainNode: null,
      volume,
      fadeSec: instant ? 0 : fadeSec,
      loop,
      pendingPlay: this.playbackHeld,
      pendingMaterialize: typeof Audio !== 'undefined' && this.playbackHeld && instant,
      endedSettled: false,
      resolveEnded,
    }
    this.activeSe.add(track)

    if (typeof Audio === 'undefined' || track.pendingMaterialize) {
      return {
        promise: endedPromise,
        settleNow: () => settleTrackHandle(track),
      }
    }

    await this.startSeTrack(track, ctx, instant)
    return {
      promise: endedPromise,
      settleNow: () => settleTrackHandle(track),
    }
  }

  private async startSeTrack(
    track: ActiveSeTrack,
    ctx: AudioContext | null,
    instant: boolean,
  ): Promise<void> {
    const element = new Audio()
    element.crossOrigin = 'anonymous'
    element.loop = track.loop
    element.preload = 'auto'
    element.src = track.src

    const startGain = instant || track.fadeSec <= 0 ? track.volume : 0
    const nodes = attachMediaGraph(ctx, this.seBus, element, startGain, false)
    track.element = element
    track.sourceNode = nodes.sourceNode
    track.gainNode = nodes.gainNode
    track.pendingMaterialize = false

    const onFinished = () => {
      this.teardownSeTrack(track)
    }
    if (!track.loop) {
      element.addEventListener('ended', onFinished, { once: true })
    }
    element.addEventListener('error', onFinished, { once: true })
    element.addEventListener('abort', onFinished, { once: true })

    await waitMediaReady(element)
    if (!this.activeSe.has(track)) {
      this.teardownSeTrack(track)
      return
    }
    if (this.playbackHeld) {
      track.pendingPlay = true
      return
    }

    this.tryResumeAudioContext()
    if (!this.activeSe.has(track) || this.playbackHeld) {
      if (!this.activeSe.has(track)) this.teardownSeTrack(track)
      else track.pendingPlay = true
      return
    }

    rampGainNode(
      ctx,
      track.gainNode,
      track.volume,
      track.fadeSec,
      instant,
      !instant && track.fadeSec > 0,
    )

    try {
      await element.play()
      track.pendingPlay = false
      if (!this.activeSe.has(track)) {
        this.teardownSeTrack(track)
      }
    } catch (err) {
      // Autoplay-blocked looping ambience is kept pending and resumed on the next
      // user gesture (`resumeHeldTracks`); a stale one-shot cue is dropped instead
      // of firing seconds late.
      if (
        track.loop &&
        err instanceof DOMException &&
        err.name === 'NotAllowedError' &&
        this.activeSe.has(track)
      ) {
        track.pendingPlay = true
      } else {
        this.teardownSeTrack(track)
      }
    }
  }

  setSeTrackVolume(
    id: string,
    volume: number,
    durationSec = 0,
    instant = false,
  ): void {
    const safeVolume = clampVolume(volume)
    const safeDuration = clampDuration(durationSec)

    for (const track of this.activeSe) {
      if (track.id !== id) continue
      track.volume = safeVolume
      rampGainNode(this.audioCtx, track.gainNode, safeVolume, safeDuration, instant)
    }
  }

  getSeTrackVolume(id: string): number | undefined {
    for (const track of this.activeSe) {
      if (track.id === id) return track.volume
    }
    return undefined
  }

  stopSe(id?: string, fadeOutSec = 0): void {
    const safeFade = clampDuration(fadeOutSec)
    if (safeFade <= 0) {
      flushFadingOutMap(
        this.fadingOutSe,
        (t) => this.teardownSeTrack(t),
        (t) => id === undefined || t.id === id,
      )
    }

    for (const track of Array.from(this.activeSe)) {
      if (id !== undefined && track.id !== id) continue
      this.activeSe.delete(track)
      stopOrFadeTrack(this.audioCtx, track, safeFade, this.fadingOutSe, (t) =>
        this.teardownSeTrack(t),
      )
    }
  }

  private teardownSeTrack(track: ActiveSeTrack): void {
    this.activeSe.delete(track)
    teardownMediaTrack(this.audioCtx, track)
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

    const volume = clampVolume(opts?.volume)
    const ctx = this.ensureAudioGraph()
    let resolveEnded!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveEnded = resolve
    })

    const track: ActiveVoiceTrack = {
      id,
      src: url,
      element: typeof Audio === 'undefined' ? createHeadlessAudioMock(url) : new Audio(),
      sourceNode: null,
      gainNode: null,
      volume,
      pendingPlay: this.playbackHeld,
      endedSettled: false,
      resolveEnded,
    }
    const settleNow = () => {
      if (this.activeVoice === track) {
        this.stopVoice(0)
      } else {
        settleTrackHandle(track)
      }
    }

    this.activeVoice = track
    if (typeof Audio === 'undefined') {
      return { promise, settleNow }
    }

    const element = track.element!
    element.crossOrigin = 'anonymous'
    element.preload = 'auto'
    element.src = url

    const nodes = attachMediaGraph(ctx, this.voiceBus, element, volume, false)
    track.sourceNode = nodes.sourceNode
    track.gainNode = nodes.gainNode

    element.addEventListener(
      'ended',
      () => {
        if (this.activeVoice === track) this.stopVoice(0)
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

    if (this.playbackHeld) {
      track.pendingPlay = true
    } else {
      this.tryResumeAudioContext()
      try {
        await element.play()
        track.pendingPlay = false
      } catch {
        if (this.activeVoice === track) this.stopVoice(0)
      }
    }

    return { promise, settleNow }
  }

  stopVoice(fadeOutSec = 0): void {
    const safeFade = clampDuration(fadeOutSec)
    if (safeFade <= 0) {
      flushFadingOutMap(this.fadingOutVoice, (t) =>
        teardownMediaTrack(this.audioCtx, t),
      )
    }

    const track = this.activeVoice
    if (!track) return
    this.activeVoice = null

    stopOrFadeTrack(this.audioCtx, track, safeFade, this.fadingOutVoice, (t) =>
      teardownMediaTrack(this.audioCtx, t),
    )
  }

  /** Immediately silences and stops ALL active audio channels while preserving prefetched BGM. */
  stopAll(): void {
    this.stopBgm(0)
    this.stopSe(undefined, 0)
    this.stopVoice(0)
    this.stopAllCount += 1
  }

  /** Linearly fades out and stops ALL active audio channels over `fadeOutSec` seconds. */
  stopAllFade(fadeOutSec = 0): void {
    const safeFade = clampDuration(fadeOutSec)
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
    const el = track.element
    return {
      name: track.name,
      src: track.src,
      currentGain: track.gainNode ? track.gainNode.gain.value : track.targetGain,
      targetGain: track.targetGain,
      paused: el ? el.paused : true,
      playing: Boolean(el && !el.paused && !track.pendingAutoplay),
      currentTime: el && Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration: el && Number.isFinite(el.duration) ? el.duration : 0,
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
      voicePlaying: Boolean(
        this.activeVoice?.element && !this.activeVoice.element.paused,
      ),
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

  /**
   * Holds or releases audio element playback while loading or fast-forwarding a seek.
   * Tracks queued with `instant=true` defer `<audio>` creation until released so intermediate
   * skipped tracks incur zero network or playback work.
   */
  setPlaybackHeld(held: boolean): void {
    const nextHeld = Boolean(held)
    if (this.playbackHeld === nextHeld) return
    this.playbackHeld = nextHeld
    this.applyBusVolumes()
    if (!nextHeld) {
      void this.resumeHeldTracks()
    }
  }

  private async resumeHeldTracks(): Promise<void> {
    if (this.playbackHeld) return
    this.tryResumeAudioContext()
    if (this.playbackHeld) return

    const tasks: Array<Promise<void>> = []

    const bgmTrack = this.activeBgm
    if (bgmTrack && bgmTrack.pendingAutoplay) {
      if (bgmTrack.pendingMaterialize) {
        tasks.push(this.startBgmTrack(bgmTrack, true))
      } else if (typeof Audio === 'undefined' || !bgmTrack.element) {
        bgmTrack.pendingAutoplay = false
      } else {
        tasks.push(
          bgmTrack.element
            .play()
            .then(() => {
              bgmTrack.pendingAutoplay = false
            })
            .catch((err: unknown) => {
              if (err instanceof DOMException && err.name === 'NotAllowedError') {
                bgmTrack.pendingAutoplay = true
              }
            }),
        )
      }
    }

    for (const seTrack of Array.from(this.activeSe)) {
      if (!seTrack.pendingPlay) continue
      if (seTrack.pendingMaterialize) {
        tasks.push(this.startSeTrack(seTrack, this.ensureAudioGraph(), true))
      } else if (typeof Audio === 'undefined' || !seTrack.element) {
        seTrack.pendingPlay = false
      } else {
        tasks.push(
          seTrack.element
            .play()
            .then(() => {
              seTrack.pendingPlay = false
            })
            .catch(() => {
              if (this.activeSe.has(seTrack)) this.teardownSeTrack(seTrack)
            }),
        )
      }
    }

    const voiceTrack = this.activeVoice
    if (voiceTrack && voiceTrack.pendingPlay) {
      if (typeof Audio === 'undefined' || !voiceTrack.element) {
        voiceTrack.pendingPlay = false
      } else {
        tasks.push(
          voiceTrack.element
            .play()
            .then(() => {
              voiceTrack.pendingPlay = false
            })
            .catch(() => {
              if (this.activeVoice === voiceTrack) this.stopVoice(0)
            }),
        )
      }
    }

    if (tasks.length > 0) {
      await Promise.all(tasks)
    }
  }

  async resumeOnUserGesture(): Promise<void> {
    if (this.playbackHeld) return
    await this.resumeHeldTracks()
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
    this.voiceAnalyser = null
  }
}
