import { Container, Graphics } from 'pixi.js'
import type {
  ActiveEffectState,
  StageCharacterSpriteState,
  StageEffectOptions,
  WaitHandle,
} from '../../core/types.ts'
import { resolvedWaitHandle } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

export type EffectFamily =
  | 'sepia'
  | 'speedlines'
  | 'snow'
  | 'rain'
  | 'aura'
  | 'noise'
  | 'blood_stay'
  | 'slash'
  | 'impact'
  | 'explosion'
  | 'burst'

export interface EffectClassification {
  family: EffectFamily
  looping: boolean
  durationSec: number
}

// Cap per-tick animation delta at 100ms to prevent visual jumps after background tab pauses.
const MAX_FRAME_DT_SEC = 0.1
// Off-stage parking coordinates in FGO scripts (e.g. `1200,1200`, `2000,2000`, `2500,2500`, `0,-10000`)
// clear max stage half-width (672px) and closeup vertical offsets (~350-500px) cleanly beyond +/-900px.
export const OFFSTAGE_EFFECT_PARK_THRESHOLD = 900

/**
 * Classifies an FGO `bit_talk_*` effect prefab name into a procedural fallback family
 * (one-shot durations and Graphics particle parameters below are procedural approximations
 * because Unity prefab timelines are not bundled in Atlas Academy static assets).
 */
export function classifyEffectFamily(name: string): EffectClassification {
  const lower = name.toLowerCase()
  if (lower.includes('sepia')) {
    return { family: 'sepia', looping: true, durationSec: 0 }
  }
  if (lower.startsWith('bit_talk_41') || lower.startsWith('bit_talk_42')) {
    return { family: 'speedlines', looping: true, durationSec: 0 }
  }
  if (lower.includes('snow')) {
    return { family: 'snow', looping: true, durationSec: 0 }
  }
  if (lower.includes('rain')) {
    return { family: 'rain', looping: true, durationSec: 0 }
  }
  if (lower.includes('blood_stay')) {
    return { family: 'blood_stay', looping: true, durationSec: 0 }
  }
  if (lower.includes('noise') || lower.startsWith('bit_talk_10')) {
    return { family: 'noise', looping: true, durationSec: 0 }
  }
  if (
    lower.startsWith('bit_talk_06') ||
    lower.startsWith('bit_talk_36') ||
    lower.includes('np_buf') ||
    lower.includes('aura') ||
    lower.includes('petal') ||
    lower.includes('cherry') ||
    lower.includes('ember') ||
    lower.includes('mist') ||
    lower.includes('fire')
  ) {
    return { family: 'aura', looping: true, durationSec: 0 }
  }
  if (
    lower.includes('slash') ||
    lower.includes('kengeki') ||
    lower.includes('claw')
  ) {
    return { family: 'slash', looping: false, durationSec: 0.65 }
  }
  if (
    lower.startsWith('bit_talk_14') ||
    lower.startsWith('bit_talk_13') ||
    lower.startsWith('bit_talk_12') ||
    lower.includes('impact') ||
    lower.includes('blow') ||
    lower.includes('rubble') ||
    lower.includes('voice')
  ) {
    return { family: 'impact', looping: false, durationSec: 0.7 }
  }
  if (
    lower.includes('explosion') ||
    lower.includes('shot') ||
    lower.includes('beam') ||
    lower.includes('magic') ||
    lower.includes('pon') ||
    lower.includes('lightning') ||
    lower.includes('thunder') ||
    lower.includes('blood_splash') ||
    lower.startsWith('bit_talk_07') ||
    lower.startsWith('bit_talk_20') ||
    lower.startsWith('bit_talk_29') ||
    lower.startsWith('bit_talk_35')
  ) {
    return { family: 'explosion', looping: false, durationSec: 0.8 }
  }
  return { family: 'burst', looping: false, durationSec: 0.7 }
}

interface EffectInstance {
  name: string
  slot?: string
  family: EffectFamily
  looping: boolean
  foreground: boolean
  background: boolean
  paused: boolean
  durationSec: number
  elapsedSec: number
  x: number
  y: number
  offsetX: number
  offsetY: number
  flipX: boolean
  flipY: boolean
  scale: number
  graphics: Graphics
  promise: Promise<void>
  resolve: () => void
  settled: boolean
}

function hashSeed(index: number, salt: number): number {
  const s = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453123
  return s - Math.floor(s)
}

/**
 * PixiJS v8 procedural visual effect layer:
 * - `backgroundContainer`: `[backEffect]` plane (above `backgroundLayer`, below `characterLayer`)
 * - `container`: normal `[effect]` / `[charaEffect]` plane (above `characterLayer`, below communication/wipes)
 * - `foregroundContainer`: foreground `[fowardEffect]` plane (above communication/wipes, below flash/fade)
 */
export class EffectOverlay implements StageLayer {
  readonly backgroundContainer = new Container({ label: 'backEffectOverlay' })
  readonly container = new Container({ label: 'effectOverlay' })
  readonly foregroundContainer = new Container({ label: 'fowardEffectOverlay' })
  private width: number
  private height: number
  private readonly instances: EffectInstance[] = []

  private readonly getSlotSprites?: () => Record<string, StageCharacterSpriteState>

  constructor(
    width: number,
    height: number,
    getSlotSprites?: () => Record<string, StageCharacterSpriteState>,
  ) {
    this.width = width
    this.height = height
    this.getSlotSprites = getSlotSprites
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    for (const inst of this.instances) {
      this.positionInstance(inst)
      this.drawInstance(inst)
    }
  }

  play(options: StageEffectOptions): WaitHandle {
    const {
      name,
      slot,
      x = 0,
      y = 0,
      offsetX = 0,
      offsetY = 0,
      flipX = false,
      flipY = false,
      scale = 1,
      foreground = false,
      background = false,
      paused = false,
      instant = false,
    } = options
    const { family, looping, durationSec } = classifyEffectFamily(name)

    if (instant && !looping && !paused) {
      return resolvedWaitHandle()
    }

    // Replace existing looping instance with the same name, plane & slot to prevent duplicate stacking.
    if (looping) {
      this.removeMatching(name, foreground, slot, true, background)
    }

    const graphics = new Graphics()
    const prefix = background
      ? 'backEffect'
      : foreground
        ? 'fowardEffect'
        : 'effect'
    graphics.label = slot ? `${prefix}:${slot}:${name}` : `${prefix}:${name}`
    graphics.visible = !paused
    const targetContainer = background
      ? this.backgroundContainer
      : foreground
        ? this.foregroundContainer
        : this.container
    targetContainer.addChild(graphics)

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })

    const inst: EffectInstance = {
      name,
      ...(slot !== undefined ? { slot } : {}),
      family,
      looping,
      foreground,
      background,
      paused,
      durationSec,
      elapsedSec: instant && !paused ? 0.5 : 0,
      x,
      y,
      offsetX,
      offsetY,
      flipX,
      flipY,
      scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
      graphics,
      promise,
      resolve: resolveFn,
      settled: false,
    }

    this.positionInstance(inst)
    this.drawInstance(inst)
    this.instances.push(inst)

    if (looping || paused) {
      if (looping) {
        inst.settled = true
        resolveFn()
      }
      return resolvedWaitHandle()
    }

    return {
      promise,
      settleNow: () => {
        this.finishInstance(inst)
      },
    }
  }

  update(dtSec: number): void {
    if (this.instances.length === 0) return
    if (this.getSlotSprites) {
      this.syncSlotPositions(this.getSlotSprites())
    }
    const safeDt = Math.max(0, Math.min(MAX_FRAME_DT_SEC, dtSec))
    for (let i = this.instances.length - 1; i >= 0; i -= 1) {
      const inst = this.instances[i]
      if (inst.paused) continue
      inst.elapsedSec += safeDt
      if (!inst.looping && inst.elapsedSec >= inst.durationSec) {
        this.finishInstance(inst)
        continue
      }
      this.drawInstance(inst)
    }
  }

  pauseEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    for (const inst of this.instances) {
      if (this.matchesInstance(inst, name, foreground, slot, background)) {
        inst.paused = true
      }
    }
  }

  resumeEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
    instant = false,
  ): WaitHandle {
    const resumedOneShots: EffectInstance[] = []
    for (let i = this.instances.length - 1; i >= 0; i -= 1) {
      const inst = this.instances[i]
      if (!this.matchesInstance(inst, name, foreground, slot, background)) {
        continue
      }
      inst.paused = false
      this.positionInstance(inst)
      if (instant && !inst.looping) {
        this.finishInstance(inst)
        continue
      }
      if (instant && inst.looping) {
        inst.elapsedSec = 0.5
      }
      this.drawInstance(inst)
      if (!inst.looping) {
        resumedOneShots.push(inst)
      }
    }

    if (resumedOneShots.length === 0) {
      return resolvedWaitHandle()
    }

    return {
      promise: Promise.all(resumedOneShots.map((inst) => inst.promise)).then(
        () => {},
      ),
      settleNow: () => {
        for (const inst of resumedOneShots) {
          this.finishInstance(inst)
        }
      },
    }
  }

  stop(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    if (
      name !== undefined ||
      foreground !== undefined ||
      slot !== undefined ||
      background !== undefined
    ) {
      this.removeMatching(name, foreground, slot, false, background)
    } else {
      this.clear()
    }
  }

  destroyEffect(
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): void {
    this.stop(name, foreground, slot, background)
  }

  clear(): void {
    for (let i = this.instances.length - 1; i >= 0; i -= 1) {
      this.finishInstance(this.instances[i])
    }
  }

  getActiveEffects(): ActiveEffectState[] {
    return this.instances.map((inst) => ({
      name: inst.name,
      ...(inst.slot !== undefined ? { slot: inst.slot } : {}),
      family: inst.family,
      x: inst.x,
      y: inst.y,
      flipX: inst.flipX,
      flipY: inst.flipY,
      scale: inst.scale,
      looping: inst.looping,
      foreground: inst.foreground,
      background: inst.background,
      ...(inst.paused ? { paused: true } : {}),
      progress: inst.looping
        ? 1
        : Math.min(1, inst.durationSec > 0 ? inst.elapsedSec / inst.durationSec : 1),
    }))
  }

  destroy(): void {
    this.clear()
    this.backgroundContainer.destroy({ children: true })
    this.container.destroy({ children: true })
    this.foregroundContainer.destroy({ children: true })
  }

  private matchesInstance(
    inst: EffectInstance,
    name?: string,
    foreground?: boolean,
    slot?: string,
    background?: boolean,
  ): boolean {
    if (name !== undefined && inst.name !== name) return false
    if (foreground !== undefined && inst.foreground !== foreground) return false
    if (background !== undefined && inst.background !== background) return false
    if (slot !== undefined && inst.slot !== slot) return false
    return true
  }

  private removeMatching(
    name?: string,
    foreground?: boolean,
    slot?: string,
    exactSlot = false,
    background?: boolean,
  ): void {
    for (let i = this.instances.length - 1; i >= 0; i -= 1) {
      const inst = this.instances[i]
      const nameMatch = name === undefined || inst.name === name
      const fgMatch = foreground === undefined || inst.foreground === foreground
      const bgMatch = background === undefined || inst.background === background
      const slotMatch = exactSlot
        ? inst.slot === slot
        : slot === undefined || inst.slot === slot
      if (nameMatch && fgMatch && bgMatch && slotMatch) {
        this.finishInstance(inst)
      }
    }
  }

  private finishInstance(inst: EffectInstance): void {
    const idx = this.instances.indexOf(inst)
    if (idx !== -1) {
      this.instances.splice(idx, 1)
    }
    if (inst.graphics.parent) {
      inst.graphics.parent.removeChild(inst.graphics)
    }
    inst.graphics.destroy()
    if (!inst.settled) {
      inst.settled = true
      inst.resolve()
    }
  }

  moveSlot(slot: string, slotX: number, slotY: number): void {
    for (const inst of this.instances) {
      if (inst.slot === slot) {
        this.updateSlotInstance(inst, slotX, slotY)
      }
    }
  }

  syncSlotPositions(
    sprites: Record<string, StageCharacterSpriteState>,
  ): void {
    for (const inst of this.instances) {
      const sprite = inst.slot ? sprites[inst.slot] : undefined
      if (sprite) {
        this.updateSlotInstance(inst, sprite.x, sprite.y)
      }
    }
  }

  private updateSlotInstance(
    inst: EffectInstance,
    slotX: number,
    slotY: number,
  ): void {
    const nextX = slotX + inst.offsetX
    const nextY = slotY + inst.offsetY
    if (inst.x === nextX && inst.y === nextY) return
    inst.x = nextX
    inst.y = nextY
    this.positionInstance(inst)
  }

  private positionInstance(inst: EffectInstance): void {
    const isFullScreenFamily =
      inst.family === 'sepia' ||
      inst.family === 'speedlines' ||
      inst.family === 'snow' ||
      inst.family === 'rain' ||
      inst.family === 'noise' ||
      inst.family === 'blood_stay'

    if (isFullScreenFamily) {
      const isOffStage =
        Math.abs(inst.x) >= OFFSTAGE_EFFECT_PARK_THRESHOLD ||
        Math.abs(inst.y) >= OFFSTAGE_EFFECT_PARK_THRESHOLD
      inst.graphics.visible = !inst.paused && !isOffStage
      if (isOffStage) {
        inst.graphics.x = this.width / 2 + inst.x
        inst.graphics.y = this.height / 2 - inst.y
      } else {
        inst.graphics.x = this.width / 2
        inst.graphics.y = this.height / 2
      }
    } else {
      inst.graphics.visible = !inst.paused
      inst.graphics.x = this.width / 2 + inst.x
      inst.graphics.y = this.height / 2 - inst.y
    }
    inst.graphics.scale.set(
      inst.scale * (inst.flipX ? -1 : 1),
      inst.scale * (inst.flipY ? -1 : 1),
    )
  }

  private drawInstance(inst: EffectInstance): void {
    const g = inst.graphics
    g.clear()

    const w = this.width
    const h = this.height
    const hw = w / 2
    const hh = h / 2
    const t = inst.looping
      ? inst.elapsedSec
      : Math.min(1, inst.durationSec > 0 ? inst.elapsedSec / inst.durationSec : 1)

    switch (inst.family) {
      case 'sepia': {
        g.rect(-hw, -hh, w, h).fill({ color: 0x704214, alpha: 0.32 })
        // Subtle animated film grain specks
        for (let i = 0; i < 24; i += 1) {
          const px = (hashSeed(i, Math.floor(t * 12)) - 0.5) * w
          const py = (hashSeed(i + 99, Math.floor(t * 12)) - 0.5) * h
          g.circle(px, py, 1.5).fill({ color: 0xf5deb3, alpha: 0.14 })
        }
        break
      }
      case 'speedlines': {
        const isHorizontal = inst.name.toLowerCase().startsWith('bit_talk_42')
        const phase = Math.floor(t * 18)
        if (isHorizontal) {
          for (let i = 0; i < 28; i += 1) {
            const y = (hashSeed(i, phase) - 0.5) * h
            const len = 140 + hashSeed(i + 31, phase) * 260
            const x = ((hashSeed(i + 71, 1) * w + t * 1400) % (w + len)) - hw - len
            g.moveTo(x, y)
              .lineTo(x + len, y)
              .stroke({ color: 0xffffff, width: 2 + (i % 3), alpha: 0.55 })
          }
        } else {
          for (let i = 0; i < 40; i += 1) {
            const angle = (i / 40) * Math.PI * 2 + hashSeed(i, phase) * 0.06
            const innerR = 200 + hashSeed(i + 17, phase) * 110
            const outerR = Math.hypot(hw, hh) + 20
            g.moveTo(Math.cos(angle) * innerR, Math.sin(angle) * innerR)
              .lineTo(Math.cos(angle) * outerR, Math.sin(angle) * outerR)
              .stroke({ color: 0xffffff, width: 2 + (i % 3), alpha: 0.65 })
          }
        }
        break
      }
      case 'snow': {
        for (let i = 0; i < 65; i += 1) {
          const speed = 90 + hashSeed(i, 2) * 130
          const px =
            ((hashSeed(i, 1) * w + t * (40 + (i % 3) * 25)) % w) - hw
          const py = ((hashSeed(i, 3) * h + t * speed) % h) - hh
          const r = 1.5 + hashSeed(i, 4) * 3.5
          g.circle(px, py, r).fill({ color: 0xffffff, alpha: 0.72 })
        }
        break
      }
      case 'rain': {
        for (let i = 0; i < 70; i += 1) {
          const px = ((hashSeed(i, 5) * w + t * 180) % w) - hw
          const py = ((hashSeed(i, 6) * h + t * 880) % h) - hh
          g.moveTo(px, py)
            .lineTo(px - 10, py + 28)
            .stroke({ color: 0xc8e4ff, width: 1.5, alpha: 0.5 })
        }
        break
      }
      case 'noise': {
        const frame = Math.floor(t * 20)
        for (let i = 0; i < 22; i += 1) {
          const y = (hashSeed(i, frame) - 0.5) * h
          const barH = 2 + hashSeed(i + 7, frame) * 10
          g.rect(-hw, y, w, barH).fill({
            color: i % 2 === 0 ? 0xffffff : 0x60a5fa,
            alpha: 0.18 + hashSeed(i + 19, frame) * 0.16,
          })
        }
        break
      }
      case 'blood_stay': {
        g.rect(-hw, -hh, w, 46).fill({ color: 0x7f1d1d, alpha: 0.42 })
        g.rect(-hw, hh - 46, w, 46).fill({ color: 0x7f1d1d, alpha: 0.42 })
        for (let i = 0; i < 14; i += 1) {
          const px = (hashSeed(i, 11) - 0.5) * w * 0.9
          const py = (hashSeed(i, 12) - 0.5) * h * 0.9
          const r = 10 + hashSeed(i, 13) * 26
          g.circle(px, py, r).fill({ color: 0x991b1b, alpha: 0.28 })
        }
        break
      }
      case 'aura': {
        const isFire = inst.name.toLowerCase().includes('fire') || inst.name.toLowerCase().includes('ember')
        const primary = isFire ? 0xff7b29 : 0xffe066
        const secondary = isFire ? 0xffd166 : 0x7dd3fc
        for (let i = 0; i < 36; i += 1) {
          const x = (hashSeed(i, 21) - 0.5) * w * 0.85
          const y = hh - ((hashSeed(i, 22) * h + t * (90 + (i % 5) * 35)) % h)
          const r = 3 + hashSeed(i, 23) * 6
          const alpha = 0.35 + 0.35 * Math.sin(t * 4 + i)
          g.circle(x, y, r).fill({
            color: i % 3 === 0 ? secondary : primary,
            alpha,
          })
        }
        break
      }
      case 'slash': {
        const lower = inst.name.toLowerCase()
        const alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8)
        const reach = 120 + 260 * Math.min(1, t * 2.2)
        const isClaw = lower.includes('claw')
        const isCross = lower.includes('x_slash') || lower.includes('kengeki')
        const isHoriz = lower.includes('h_slash')
        const color = isClaw ? 0xef4444 : 0xe0f2fe
        const drawBlade = (x1: number, y1: number, x2: number, y2: number) => {
          g.moveTo(x1, y1).lineTo(x2, y2).stroke({
            color,
            width: 24 * (1 - t * 0.6),
            alpha: alpha * 0.55,
          })
          g.moveTo(x1, y1).lineTo(x2, y2).stroke({
            color: 0xffffff,
            width: 8 * (1 - t * 0.5),
            alpha,
          })
        }
        if (isCross) {
          drawBlade(-reach, -reach * 0.6, reach, reach * 0.6)
          drawBlade(reach, -reach * 0.6, -reach, reach * 0.6)
        } else if (isHoriz) {
          drawBlade(-reach, 0, reach, 0)
        } else if (isClaw) {
          drawBlade(-reach * 0.7, -reach * 0.6 - 30, reach * 0.7, reach * 0.6 - 30)
          drawBlade(-reach * 0.7, -reach * 0.6, reach * 0.7, reach * 0.6)
          drawBlade(-reach * 0.7, -reach * 0.6 + 30, reach * 0.7, reach * 0.6 + 30)
        } else {
          drawBlade(-reach * 0.5, -reach * 0.8, reach * 0.5, reach * 0.8)
        }
        g.circle(0, 0, 28 + 45 * t).fill({ color: 0xffffff, alpha: alpha * 0.45 })
        break
      }
      case 'impact': {
        const alpha = Math.max(0, 1 - t)
        const radius = 24 + 210 * t
        g.circle(0, 0, radius).stroke({
          color: 0xffedd5,
          width: 14 * (1 - t * 0.7),
          alpha: alpha * 0.85,
        })
        g.circle(0, 0, radius * 0.55).fill({
          color: 0xffffff,
          alpha: alpha * 0.6,
        })
        for (let i = 0; i < 12; i += 1) {
          const angle = (i / 12) * Math.PI * 2 + 0.15
          const r0 = radius * 0.45
          const r1 = radius * (1.05 + (i % 3) * 0.18)
          g.moveTo(Math.cos(angle) * r0, Math.sin(angle) * r0)
            .lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1)
            .stroke({ color: 0xfef08a, width: 5 * alpha, alpha })
        }
        break
      }
      case 'explosion': {
        const isBlood = inst.name.toLowerCase().includes('blood')
        const coreColor = isBlood ? 0xdc2626 : 0xffffff
        const outerColor = isBlood ? 0x7f1d1d : 0xf97316
        const alpha = t < 0.25 ? t / 0.25 : Math.max(0, 1 - (t - 0.25) / 0.75)
        const radius = 36 + 240 * t
        g.circle(0, 0, radius).fill({ color: outerColor, alpha: alpha * 0.5 })
        g.circle(0, 0, radius * 0.65).fill({ color: coreColor, alpha: alpha * 0.75 })
        g.circle(0, 0, radius * 1.15).stroke({
          color: outerColor,
          width: 8 * alpha,
          alpha: alpha * 0.7,
        })
        break
      }
      case 'burst':
      default: {
        const alpha = Math.max(0, 1 - t)
        const radius = 20 + 180 * t
        g.circle(0, 0, radius).stroke({
          color: 0xfde68a,
          width: 10 * alpha,
          alpha: alpha * 0.8,
        })
        g.circle(0, 0, radius * 0.45).fill({
          color: 0xffffff,
          alpha: alpha * 0.5,
        })
        break
      }
    }
  }
}
