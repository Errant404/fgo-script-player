import type { WaitHandle } from '../core/types.ts'

/** Linear interpolation between `from` and `to` for `t` in `[0, 1]`. */
export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t
}

/** Returns an already-settled `WaitHandle` for instant/zero-duration transitions. */
export function resolvedWaitHandle(): WaitHandle {
  return {
    promise: Promise.resolve(),
    settleNow: () => {},
  }
}

/**
 * Evaluates standard Robert Penner / Unity iTween easing curves (`sine`, `quad`,
 * `cubic`, `quart` in/out/inOut) used by FGO character and stage animations.
 * Falls back to linear `t` when `name` is omitted or unrecognized.
 */
export function evaluateEasing(name: string | undefined, t: number): number {
  if (!name || t <= 0 || t >= 1) return t
  switch (name) {
    case 'easeInSine':
      return 1 - Math.cos((t * Math.PI) / 2)
    case 'easeOutSine':
      return Math.sin((t * Math.PI) / 2)
    case 'easeInOutSine':
      return -(Math.cos(Math.PI * t) - 1) / 2
    case 'easeInQuad':
      return t * t
    case 'easeOutQuad':
      return 1 - (1 - t) * (1 - t)
    case 'easeInOutQuad':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    case 'easeInCubic':
      return t * t * t
    case 'easeOutCubic':
      return 1 - Math.pow(1 - t, 3)
    case 'easeInOutCubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    case 'easeInQuart':
      return t * t * t * t
    case 'easeOutQuart':
      return 1 - Math.pow(1 - t, 4)
    case 'easeInOutQuart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2
    default:
      return t
  }
}

export interface TweenOptions {
  durationSec: number
  easing?: string
  onUpdate: (easedProgress: number, rawProgress: number) => void
  onComplete?: () => void
}

/**
 * Reusable frame-stepped tween managing `elapsedSec`, easing evaluation,
 * settlement, cancellation, and `WaitHandle` Promise resolution.
 */
export class Tween {
  readonly durationSec: number
  readonly easing?: string
  elapsedSec = 0
  private settled = false
  private resolveFn!: () => void
  readonly promise: Promise<void>
  private readonly onUpdate: (easedProgress: number, rawProgress: number) => void
  private readonly onComplete?: () => void

  constructor(options: TweenOptions) {
    this.durationSec = Math.max(0, options.durationSec)
    this.easing = options.easing
    this.onUpdate = options.onUpdate
    this.onComplete = options.onComplete
    this.promise = new Promise<void>((resolve) => {
      this.resolveFn = resolve
    })
  }

  get isActive(): boolean {
    return !this.settled
  }

  get progress(): number {
    if (this.settled || this.durationSec <= 0) return 1
    return Math.min(1, this.elapsedSec / this.durationSec)
  }

  step(dtSec: number): boolean {
    if (this.settled) return true
    this.elapsedSec += dtSec
    const raw =
      this.durationSec > 0 ? Math.min(1, this.elapsedSec / this.durationSec) : 1
    if (raw >= 1) {
      this.finish()
      return true
    }
    this.onUpdate(evaluateEasing(this.easing, raw), raw)
    return false
  }

  finish(): void {
    if (this.settled) return
    this.settled = true
    this.elapsedSec = this.durationSec
    this.onUpdate(1, 1)
    this.onComplete?.()
    this.resolveFn()
  }

  cancel(): void {
    if (this.settled) return
    this.settled = true
    this.resolveFn()
  }

  toWaitHandle(): WaitHandle {
    return {
      promise: this.promise,
      settleNow: () => this.finish(),
    }
  }
}
