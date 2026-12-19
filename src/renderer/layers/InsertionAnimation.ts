import { Container, Graphics, Sprite } from 'pixi.js'
import { STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type {
  InsertionAnimationState,
  StageInsertionAnimationEndOptions,
  StageInsertionAnimationStartOptions,
  WaitHandle,
} from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'

const INSERTION_ANIM_DURATION_SEC = 0.35
const SLIDE_ENTRY_OFFSET_PX = 360

export type InsertionAnimationKind =
  | 'slideR'
  | 'slideL'
  | 'wipeLtoR'
  | 'wipeRtoL'
  | 'wipeUtoD'
  | 'wipeDtoU'
  | 'wipeHOpenClose'

/**
 * Exact mapping for all 7 `InsertionAnimations/*` bundles present in `asset_storage.json`.
 */
const INSERTION_ANIMATION_KINDS: Record<string, InsertionAnimationKind> = {
  ac_fude_triangle_slide_l: 'slideL',
  ac_fude_triangle_slide_r: 'slideR',
  ac_fude_h_open_close_ltor: 'wipeLtoR',
  ac_fude_h_open_close_rtol: 'wipeRtoL',
  ac_fude_v_open_close_utod: 'wipeUtoD',
  ac_fude_v_open_close_dtou: 'wipeDtoU',
  ac_h_open_close: 'wipeHOpenClose',
}

export function resolveInsertionAnimationKind(
  name: string,
): InsertionAnimationKind {
  const lower = name.trim().toLowerCase()
  const exact = INSERTION_ANIMATION_KINDS[lower]
  if (exact) return exact
  if (lower.includes('slide_l')) return 'slideL'
  if (lower.includes('slide_r')) return 'slideR'
  if (lower.includes('rtol')) return 'wipeRtoL'
  if (lower.includes('dtou')) return 'wipeDtoU'
  if (lower.includes('utod')) return 'wipeUtoD'
  if (lower.includes('h_open_close')) return 'wipeHOpenClose'
  return 'wipeLtoR'
}

interface InsertionEntry {
  name: string
  kind: InsertionAnimationKind
  x: number
  y: number
  imageName: string
  phase: 'idle' | 'starting' | 'active' | 'ending'
  progress: number
  holder: Container | null
  sprite: Sprite | null
  mask: Graphics | null
  displayWidth: number
  displayHeight: number
  anchorY: number
  tween: Tween | null
}

/**
 * PixiJS v8 GPU layer for `[insertionAnimationSet*]` / `[insertionAnimationStart]` /
 * `[insertionAnimationEnd]` brush-stroke cut-in overlays (Samurai Remnant collab & OC4).
 */
export class InsertionAnimationLayer implements StageLayer {
  readonly container = new Container({ label: 'insertionAnimationLayer' })
  private logicalWidth: number
  private logicalHeight: number
  private readonly entries = new Map<string, InsertionEntry>()

  constructor(logicalWidth: number, logicalHeight: number) {
    this.logicalWidth = logicalWidth
    this.logicalHeight = logicalHeight
  }

  setInsertionAnimation(name: string, x: number, y: number): void {
    const existing = this.entries.get(name)
    if (existing) {
      existing.x = x
      existing.y = y
      this.positionHolder(existing)
      return
    }
    this.entries.set(name, {
      name,
      kind: resolveInsertionAnimationKind(name),
      x,
      y,
      imageName: '',
      phase: 'idle',
      progress: 0,
      holder: null,
      sprite: null,
      mask: null,
      displayWidth: 0,
      displayHeight: 0,
      anchorY: 0.5,
      tween: null,
    })
  }

  startInsertionAnimation(
    options: StageInsertionAnimationStartOptions,
  ): WaitHandle {
    const { name, imageName, texture, instant = false } = options
    let entry = this.entries.get(name)
    if (!entry) {
      this.setInsertionAnimation(name, 0, 0)
      entry = this.entries.get(name)!
    }

    this.cancelTween(entry)
    this.disposeVisual(entry)

    const holder = new Container({ label: `insertion:${name}` })
    const sprite = new Sprite(texture)
    const targetSpanWidth =
      !entry.kind.startsWith('slide') && texture.width > this.logicalWidth
        ? this.logicalWidth
        : STAGE_WIDTH_STANDARD
    const scale =
      texture.width > targetSpanWidth ? targetSpanWidth / texture.width : 1
    sprite.scale.set(scale)
    const displayWidth = Math.max(1, texture.width * scale)
    const displayHeight = Math.max(1, texture.height * scale)
    // Atlas `Image/*` cut-ins pack stage artwork in the top `576px` band of a square POT texture
    // (e.g. `1024x1024`), so align the `logicalHeight / 2` horizon rather than `displayHeight / 2`.
    const anchorY =
      displayHeight > this.logicalHeight
        ? (this.logicalHeight / 2) / displayHeight
        : 0.5
    sprite.anchor.set(0.5, anchorY)
    holder.addChild(sprite)

    let mask: Graphics | null = null
    if (!entry.kind.startsWith('slide')) {
      mask = new Graphics()
      holder.addChild(mask)
      sprite.mask = mask
    }

    this.container.addChild(holder)
    entry.imageName = imageName
    entry.holder = holder
    entry.sprite = sprite
    entry.mask = mask
    entry.displayWidth = displayWidth
    entry.displayHeight = displayHeight
    entry.anchorY = anchorY
    entry.phase = 'starting'
    entry.progress = 0
    this.positionHolder(entry)

    if (instant) {
      entry.phase = 'active'
      entry.progress = 1
      this.applyVisual(entry, 1)
      return resolvedWaitHandle()
    }

    this.applyVisual(entry, 0)
    const tween = new Tween({
      durationSec: INSERTION_ANIM_DURATION_SEC,
      easing: 'easeOutCubic',
      onUpdate: (eased) => {
        entry.progress = eased
        this.applyVisual(entry, eased)
      },
      onComplete: () => {
        entry.tween = null
        entry.phase = 'active'
        entry.progress = 1
        this.applyVisual(entry, 1)
      },
    })
    entry.tween = tween
    return tween.toWaitHandle()
  }

  endInsertionAnimation(
    options: StageInsertionAnimationEndOptions,
  ): WaitHandle {
    const { name, instant = false } = options
    const entry = this.entries.get(name)
    if (!entry || !entry.holder) {
      return resolvedWaitHandle()
    }

    this.cancelTween(entry)
    if (instant) {
      this.disposeVisual(entry)
      entry.phase = 'idle'
      entry.progress = 0
      return resolvedWaitHandle()
    }

    entry.phase = 'ending'
    const tween = new Tween({
      durationSec: INSERTION_ANIM_DURATION_SEC,
      easing: 'easeInCubic',
      onUpdate: (eased) => {
        const openness = 1 - eased
        entry.progress = openness
        this.applyVisual(entry, openness)
      },
      onComplete: () => {
        entry.tween = null
        this.disposeVisual(entry)
        entry.phase = 'idle'
        entry.progress = 0
      },
    })
    entry.tween = tween
    return tween.toWaitHandle()
  }

  getState(): InsertionAnimationState[] {
    return [...this.entries.values()].map((e) => ({
      name: e.name,
      imageName: e.imageName,
      x: e.x,
      y: e.y,
      phase: e.phase,
      progress: e.progress,
    }))
  }

  update(dtSec: number): void {
    for (const entry of this.entries.values()) {
      entry.tween?.step(dtSec)
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    for (const entry of this.entries.values()) {
      this.positionHolder(entry)
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      this.cancelTween(entry)
      this.disposeVisual(entry)
    }
    this.entries.clear()
  }

  destroy(): void {
    this.clear()
    this.container.destroy({ children: true })
  }

  private positionHolder(entry: InsertionEntry): void {
    if (!entry.holder) return
    entry.holder.x = this.logicalWidth / 2 + entry.x
    entry.holder.y = this.logicalHeight / 2 - entry.y
  }

  private applyVisual(entry: InsertionEntry, openness: number): void {
    const { sprite, mask, displayWidth: w, displayHeight: h, kind } = entry
    if (!sprite) return
    const t = Math.max(0, Math.min(1, openness))
    sprite.alpha = t

    if (kind === 'slideR') {
      sprite.x = lerp(SLIDE_ENTRY_OFFSET_PX, 0, t)
      sprite.y = 0
      return
    }
    if (kind === 'slideL') {
      sprite.x = lerp(-SLIDE_ENTRY_OFFSET_PX, 0, t)
      sprite.y = 0
      return
    }

    sprite.x = 0
    sprite.y = 0
    if (!mask) return
    mask.clear()
    if (t <= 0) return

    const topY = -h * entry.anchorY
    const visibleH = Math.min(h, this.logicalHeight)
    if (kind === 'wipeLtoR') {
      mask.rect(-w / 2, topY, w * t, visibleH).fill(0xffffff)
    } else if (kind === 'wipeRtoL') {
      const revealW = w * t
      mask.rect(w / 2 - revealW, topY, revealW, visibleH).fill(0xffffff)
    } else if (kind === 'wipeDtoU') {
      const revealH = visibleH * t
      mask.rect(-w / 2, topY + visibleH - revealH, w, revealH).fill(0xffffff)
    } else if (kind === 'wipeHOpenClose') {
      const revealW = w * t
      mask.rect(-revealW / 2, topY, revealW, visibleH).fill(0xffffff)
    } else {
      mask.rect(-w / 2, topY, w, visibleH * t).fill(0xffffff)
    }
  }

  private cancelTween(entry: InsertionEntry): void {
    if (entry.tween) {
      entry.tween.cancel()
      entry.tween = null
    }
  }

  private disposeVisual(entry: InsertionEntry): void {
    if (entry.sprite) {
      entry.sprite.mask = null
    }
    if (entry.mask) {
      entry.mask.destroy()
      entry.mask = null
    }
    if (entry.holder) {
      entry.holder.removeFromParent()
      entry.holder.destroy({ children: true })
      entry.holder = null
    }
    entry.sprite = null
  }
}
