import { Container, Graphics, type Sprite } from 'pixi.js'
import type { SpriteMaskMode, SpriteMaskState } from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'

/**
 * PixiJS v8 GPU layer for `[spriteMaskSet <maskId>]`, `[charaMask <slot> <inside|outside|none>]`,
 * and `[spriteMaskOff]`. Attaches left/right split clip masks directly onto character slot
 * sprites retrieved via `getSlotSprite(slot)` without modifying `CharacterLayer`.
 */
export class SpriteMaskLayer implements StageLayer {
  readonly container = new Container({ label: 'spriteMaskLayer' })
  private logicalWidth: number
  private logicalHeight: number
  private readonly getSlotSprite: (slot: string) => Sprite | null
  private activeMaskId: string | null = null
  private readonly slotMasks = new Map<
    string,
    { mode: SpriteMaskMode; mask: Graphics }
  >()

  constructor(
    logicalWidth: number,
    logicalHeight: number,
    getSlotSprite: (slot: string) => Sprite | null,
  ) {
    this.logicalWidth = logicalWidth
    this.logicalHeight = logicalHeight
    this.getSlotSprite = getSlotSprite
  }

  setSpriteMask(maskId: string): void {
    this.activeMaskId = maskId
    this.redrawAll()
  }

  setCharaMask(slot: string, mode: SpriteMaskMode): void {
    this.detachSlotMask(slot)
    if (mode === 'none') {
      return
    }
    const mask = new Graphics()
    this.container.addChild(mask)
    this.drawMask(mask, mode)
    this.slotMasks.set(slot, { mode, mask })

    const sprite = this.getSlotSprite(slot)
    if (sprite) {
      sprite.mask = mask
    }
  }

  clearSpriteMask(): void {
    for (const slot of [...this.slotMasks.keys()]) {
      this.detachSlotMask(slot)
    }
    this.activeMaskId = null
  }

  getState(): SpriteMaskState {
    const slotModes: Record<string, SpriteMaskMode> = {}
    for (const [slot, entry] of this.slotMasks.entries()) {
      slotModes[slot] = entry.mode
    }
    return {
      activeMaskId: this.activeMaskId,
      slotModes,
    }
  }

  update(): void {
    // Re-bind mask if a slot sprite was lazily created by `[charaFadein]` after `[charaMask]`.
    for (const [slot, entry] of this.slotMasks.entries()) {
      const sprite = this.getSlotSprite(slot)
      if (sprite && sprite.mask !== entry.mask) {
        sprite.mask = entry.mask
      }
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    this.redrawAll()
  }

  clear(): void {
    this.clearSpriteMask()
  }

  destroy(): void {
    this.clearSpriteMask()
    this.container.destroy({ children: true })
  }

  private detachSlotMask(slot: string): void {
    const existing = this.slotMasks.get(slot)
    if (!existing) return
    const sprite = this.getSlotSprite(slot)
    if (sprite && sprite.mask === existing.mask) {
      sprite.mask = null
    }
    existing.mask.removeFromParent()
    existing.mask.destroy()
    this.slotMasks.delete(slot)
  }

  private redrawAll(): void {
    for (const entry of this.slotMasks.values()) {
      this.drawMask(entry.mask, entry.mode)
    }
  }

  private drawMask(mask: Graphics, mode: SpriteMaskMode): void {
    const halfW = this.logicalWidth / 2
    mask.clear()
    if (mode === 'inside') {
      mask.rect(0, 0, halfW, this.logicalHeight).fill(0xffffff)
    } else if (mode === 'outside') {
      mask.rect(halfW, 0, halfW, this.logicalHeight).fill(0xffffff)
    }
  }
}
