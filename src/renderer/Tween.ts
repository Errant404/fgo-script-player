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

// Standard Robert Penner easing constants (Back overshoot, Elastic period, Bounce segments).
const BACK_C1 = 1.70158
const BACK_C2 = BACK_C1 * 1.525
const BACK_C3 = BACK_C1 + 1
const ELASTIC_C4 = (2 * Math.PI) / 3
const ELASTIC_C5 = (2 * Math.PI) / 4.5
const BOUNCE_N1 = 7.5625
const BOUNCE_D1 = 2.75

function easeOutBounce(t: number): number {
  if (t < 1 / BOUNCE_D1) {
    return BOUNCE_N1 * t * t
  }
  if (t < 2 / BOUNCE_D1) {
    const x = t - 1.5 / BOUNCE_D1
    return BOUNCE_N1 * x * x + 0.75
  }
  if (t < 2.5 / BOUNCE_D1) {
    const x = t - 2.25 / BOUNCE_D1
    return BOUNCE_N1 * x * x + 0.9375
  }
  const x = t - 2.625 / BOUNCE_D1
  return BOUNCE_N1 * x * x + 0.984375
}

/**
 * Evaluates standard Robert Penner / Unity iTween easing curves (`sine`, `quad`,
 * `cubic`, `quart`, `quint`, `expo`, `circ`, `back`, `elastic`, `bounce`
 * in/out/inOut) used by FGO character and stage camera animations.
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
    case 'easeInQuint':
      return t * t * t * t * t
    case 'easeOutQuint':
      return 1 - Math.pow(1 - t, 5)
    case 'easeInOutQuint':
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2
    case 'easeInExpo':
      return Math.pow(2, 10 * t - 10)
    case 'easeOutExpo':
      return 1 - Math.pow(2, -10 * t)
    case 'easeInOutExpo':
      return t < 0.5
        ? Math.pow(2, 20 * t - 10) / 2
        : (2 - Math.pow(2, -20 * t + 10)) / 2
    case 'easeInCirc':
      return 1 - Math.sqrt(1 - Math.pow(t, 2))
    case 'easeOutCirc':
      return Math.sqrt(1 - Math.pow(t - 1, 2))
    case 'easeInOutCirc':
      return t < 0.5
        ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2
        : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2
    case 'easeInBack':
      return BACK_C3 * t * t * t - BACK_C1 * t * t
    case 'easeOutBack':
      return 1 + BACK_C3 * Math.pow(t - 1, 3) + BACK_C1 * Math.pow(t - 1, 2)
    case 'easeInOutBack':
      return t < 0.5
        ? (Math.pow(2 * t, 2) * ((BACK_C2 + 1) * 2 * t - BACK_C2)) / 2
        : (Math.pow(2 * t - 2, 2) * ((BACK_C2 + 1) * (t * 2 - 2) + BACK_C2) +
            2) /
            2
    case 'easeInElastic':
      return -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * ELASTIC_C4)
    case 'easeOutElastic':
      return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ELASTIC_C4) + 1
    case 'easeInOutElastic':
      return t < 0.5
        ? -(
            Math.pow(2, 20 * t - 10) *
            Math.sin((20 * t - 11.125) * ELASTIC_C5)
          ) / 2
        : (Math.pow(2, -20 * t + 10) *
            Math.sin((20 * t - 11.125) * ELASTIC_C5)) /
            2 +
            1
    case 'easeInBounce':
      return 1 - easeOutBounce(1 - t)
    case 'easeOutBounce':
      return easeOutBounce(t)
    case 'easeInOutBounce':
      return t < 0.5
        ? (1 - easeOutBounce(1 - 2 * t)) / 2
        : (1 + easeOutBounce(2 * t - 1)) / 2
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
