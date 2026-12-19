export const ANALYSER_FFT_SIZE = 2048
// HTMLMediaElement.HAVE_FUTURE_DATA (readyState === 3) without requiring DOM globals in Node.
const MEDIA_HAVE_FUTURE_DATA = 3
export const MAX_BUS_VOLUME = 1

export interface ManagedMediaTrack {
  src: string
  element: HTMLAudioElement | null
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  analyserNode?: AnalyserNode | null
  resolveEnded?: () => void
  endedSettled?: boolean
}

export function createHeadlessAudioMock(src: string): HTMLAudioElement {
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

export function sampleAnalyser(
  analyser: AnalyserNode | null | undefined,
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
  return { rms: Math.sqrt(sumSq / buffer.length), peak }
}

/**
 * Waits until an HTMLAudioElement is ready to play (HAVE_FUTURE_DATA / canplay),
 * treating media `error` or `abort` as settled so loading never deadlocks.
 */
export function waitMediaReady(el: HTMLAudioElement): Promise<void> {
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

export function attachMediaGraph(
  ctx: AudioContext | null,
  bus: GainNode | null,
  element: HTMLAudioElement,
  initialGain: number,
  withAnalyser: boolean,
): {
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  analyserNode: AnalyserNode | null
} {
  if (!ctx || !bus) {
    return { sourceNode: null, gainNode: null, analyserNode: null }
  }
  const sourceNode = ctx.createMediaElementSource(element)
  const gainNode = ctx.createGain()
  gainNode.gain.setValueAtTime(initialGain, ctx.currentTime)
  sourceNode.connect(gainNode)

  if (withAnalyser) {
    const analyserNode = ctx.createAnalyser()
    analyserNode.fftSize = ANALYSER_FFT_SIZE
    gainNode.connect(analyserNode)
    analyserNode.connect(bus)
    return { sourceNode, gainNode, analyserNode }
  }

  gainNode.connect(bus)
  return { sourceNode, gainNode, analyserNode: null }
}

export function rampGainNode(
  ctx: AudioContext | null,
  gainNode: GainNode | null,
  targetGain: number,
  durationSec: number,
  instant: boolean,
  fromZero = false,
): void {
  if (!ctx || !gainNode) return
  const now = ctx.currentTime
  gainNode.gain.cancelScheduledValues(now)
  if (instant || durationSec <= 0) {
    gainNode.gain.setValueAtTime(targetGain, now)
    return
  }
  gainNode.gain.setValueAtTime(fromZero ? 0 : gainNode.gain.value, now)
  gainNode.gain.linearRampToValueAtTime(targetGain, now + durationSec)
}

export function settleTrackHandle(track: ManagedMediaTrack): void {
  if (!track.endedSettled) {
    track.endedSettled = true
    track.resolveEnded?.()
  }
}

export function teardownMediaTrack(
  ctx: AudioContext | null,
  track: ManagedMediaTrack,
): void {
  if (ctx && track.gainNode) {
    const now = ctx.currentTime
    track.gainNode.gain.cancelScheduledValues(now)
    track.gainNode.gain.setValueAtTime(0, now)
  }
  if (track.element) {
    try {
      track.element.pause()
      track.element.currentTime = 0
    } catch {
      // Ignore if element is a mock or uninitialized.
    }
  }
  try {
    track.sourceNode?.disconnect()
    track.gainNode?.disconnect()
    track.analyserNode?.disconnect()
  } catch {
    // Ignore disconnect errors on already-disconnected nodes.
  }
  settleTrackHandle(track)
}

export function flushFadingOutMap<T extends ManagedMediaTrack>(
  fadingOut: Map<T, ReturnType<typeof setTimeout>>,
  teardown: (track: T) => void,
  predicate?: (track: T) => boolean,
): void {
  for (const [track, timer] of Array.from(fadingOut.entries())) {
    if (predicate && !predicate(track)) continue
    clearTimeout(timer)
    fadingOut.delete(track)
    teardown(track)
  }
}

export function stopOrFadeTrack<T extends ManagedMediaTrack>(
  ctx: AudioContext | null,
  track: T,
  fadeOutSec: number,
  fadingOut: Map<T, ReturnType<typeof setTimeout>>,
  teardown: (track: T) => void,
): void {
  if (ctx && track.gainNode && fadeOutSec > 0) {
    rampGainNode(ctx, track.gainNode, 0, fadeOutSec, false)
    const timer = setTimeout(() => {
      fadingOut.delete(track)
      teardown(track)
    }, Math.ceil(fadeOutSec * 1000))
    fadingOut.set(track, timer)
    return
  }
  teardown(track)
}
