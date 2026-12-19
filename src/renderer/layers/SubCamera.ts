import { Container } from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type {
  StageSubBlurOptions,
  StageSubCameraFilterOptions,
  StageSubCameraMoveOptions,
  StageSubCameraRollMoveOptions,
  StageSubCameraRollOptions,
  StageSubRenderFadeInOptions,
  StageSubRenderFadeOutOptions,
  StageSubRenderMoveOptions,
  StageSubRenderMoveScaleOptions,
  StageSubRenderShakeOptions,
  StageSubStretchoutOptions,
  SubCameraChannelState,
  SubCameraState,
  WaitHandle,
} from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import {
  applyChannelTransform,
  applySubCameraTransform,
  resetSubCameraEffects,
  startSubRenderShakeHandle,
  stepChannelShake,
  stopChannelShake,
  tweenSubBlur,
  tweenSubBlurClear,
  tweenSubCameraHome,
  tweenSubCameraMove,
  tweenSubCameraRollMove,
  tweenSubRenderMove,
  tweenSubRenderScale,
  tweenSubStretchout,
} from '../utils/subCameraEffects.ts'
import {
  destroyChannelFilter,
  type SubCameraChannelRuntime,
  syncChannelFilter,
} from '../utils/subCameraShader.ts'

export const DEFAULT_SUB_CAMERA_CHANNEL = '#A'
export const SUB_CAMERA_CHANNELS = ['#A', '#B', '#C', '#D'] as const
const MASK_CHANNEL = '#MASK'
const NODISP_CHANNEL = '#NODISP'

/**
 * Dedicated PixiJS v8 sub-camera compositing layer (`[subCameraOn]`,
 * `[subCameraOff]`, `[charaLayer]`, `[subCameraFilter]`,
 * `[subRenderFadein*]`, `[subRenderFadeout]`, `[subRenderDepth]`,
 * `[subRenderMove*]`, `[subRenderScale]`, `[subRenderShake*]`,
 * `[subCameraMove*]`, `[subCameraRoll*]`, `[subBlur*]`, `[subStretch*]`).
 *
 * Each channel (`#A`..`#D`) owns a sortable container mounted above the main
 * character layer. Slots assigned via `[charaLayer <slot> sub #A]` are
 * reparented into that channel's container and clipped/framed in a single
 * WebGL2 shader pass using the channel's luminance mask texture.
 */
export class SubCameraLayer implements StageLayer {
  readonly container = new Container({ label: 'subCameraLayer' })
  private readonly hiddenContainers = new Map<string, Container>()
  private readonly channels = new Map<string, SubCameraChannelRuntime>()
  private readonly slotAssignments = new Map<string, string>()

  private logicalWidth: number
  private logicalHeight: number
  private readonly onSlotReparent: (slot: string) => void

  private enabled = false
  private count = 0
  private subStretchEnabled = false

  constructor(
    width: number = STAGE_WIDTH_STANDARD,
    height: number = STAGE_HEIGHT,
    onSlotReparent: (slot: string) => void = () => {},
  ) {
    this.logicalWidth = width
    this.logicalHeight = height
    this.onSlotReparent = onSlotReparent
    this.container.sortableChildren = true
    this.container.visible = false
  }

  private getOrCreateHiddenContainer(channel: string): Container {
    let c = this.hiddenContainers.get(channel)
    if (!c) {
      c = new Container({ label: `subCamera:${channel}` })
      c.visible = false
      c.sortableChildren = true
      this.hiddenContainers.set(channel, c)
    }
    return c
  }

  private getOrCreateChannel(channel: string): SubCameraChannelRuntime {
    const normalized = channel.trim().toUpperCase() || DEFAULT_SUB_CAMERA_CHANNEL
    const existing = this.channels.get(normalized)
    if (existing) return existing

    const container = new Container({ label: `subCamera:${normalized}` })
    container.sortableChildren = true
    container.visible = false
    container.alpha = 0
    container.zIndex = 1
    const contentContainer = new Container({ label: `subCameraContent:${normalized}` })
    contentContainer.sortableChildren = true
    container.addChild(contentContainer)
    this.container.addChild(container)

    const runtime: SubCameraChannelRuntime = {
      channel: normalized,
      container,
      contentContainer,
      x: 0,
      y: 0,
      scale: 1,
      shakeOffsetX: 0,
      shakeOffsetY: 0,
      alpha: 0,
      visible: false,
      depth: 1,
      filterType: 'normal',
      maskName: null,
      maskTexture: null,
      edgeWidth: 0,
      edgeColor: [1, 1, 1, 1],
      edgeType: 0,
      fadeTween: null,
      moveTween: null,
      scaleTween: null,
      shake: null,
      filter: null,
      camX: 0,
      camY: 0,
      camScale: 1,
      camRollDeg: 0,
      camRollPivotX: 0,
      camRollPivotY: 0,
      camMoveTween: null,
      camRollTween: null,
      blurType: null,
      blurStrength: 0,
      blurTween: null,
      blurFilter: null,
      stretchScale: 1,
      stretchTween: null,
    }
    applySubCameraTransform(runtime, this.logicalWidth, this.logicalHeight)
    this.channels.set(normalized, runtime)
    return runtime
  }

  setSubCameraOn(count: number): void {
    const clamped = Math.max(1, Math.min(SUB_CAMERA_CHANNELS.length, Math.floor(count)))
    this.enabled = true
    this.count = Math.max(this.count, clamped)
    this.container.visible = true
    for (let i = 0; i < clamped; i++) {
      this.getOrCreateChannel(SUB_CAMERA_CHANNELS[i])
    }
  }

  setSubCameraOff(): void {
    this.enabled = false
    this.count = 0
    this.subStretchEnabled = false
    this.container.visible = false
    const slots = [...this.slotAssignments.keys()]
    this.slotAssignments.clear()
    for (const slot of slots) {
      this.onSlotReparent(slot)
    }
    for (const ch of this.channels.values()) {
      ch.fadeTween?.cancel()
      ch.fadeTween = null
      resetSubCameraEffects(ch, this.logicalWidth, this.logicalHeight)
      ch.moveTween?.cancel()
      ch.moveTween = null
      ch.scaleTween?.cancel()
      ch.scaleTween = null
      stopChannelShake(ch, this.logicalWidth, this.logicalHeight)
      destroyChannelFilter(ch)
      ch.visible = false
      ch.alpha = 0
      ch.x = 0
      ch.y = 0
      ch.scale = 1
      ch.shakeOffsetX = 0
      ch.shakeOffsetY = 0
      ch.depth = 1
      ch.filterType = 'normal'
      ch.maskName = null
      ch.maskTexture = null
      ch.edgeWidth = 0
      ch.edgeType = 0
      ch.container.visible = false
      ch.container.alpha = 0
      ch.container.scale.set(1)
      ch.container.position.set(0, 0)
      ch.container.zIndex = 1
    }
  }

  setCharaLayer(
    slot: string,
    plane: 'normal' | 'sub',
    channel: string = DEFAULT_SUB_CAMERA_CHANNEL,
  ): void {
    if (plane === 'normal') {
      if (this.slotAssignments.delete(slot)) {
        this.onSlotReparent(slot)
      }
      return
    }
    const normalized = channel.trim().toUpperCase() || DEFAULT_SUB_CAMERA_CHANNEL
    if (normalized === MASK_CHANNEL || normalized === NODISP_CHANNEL) {
      this.getOrCreateHiddenContainer(normalized)
    } else {
      this.getOrCreateChannel(normalized)
    }
    this.slotAssignments.set(slot, normalized)
    this.onSlotReparent(slot)
  }

  getSlotParentContainer(slot: string): Container | null {
    const channel = this.slotAssignments.get(slot)
    if (!channel) return null
    if (channel === MASK_CHANNEL || channel === NODISP_CHANNEL) {
      return this.getOrCreateHiddenContainer(channel)
    }
    return this.getOrCreateChannel(channel).contentContainer
  }

  setSubCameraFilter(options: StageSubCameraFilterOptions): void {
    const ch = this.getOrCreateChannel(options.channel)
    ch.filterType = options.filterType
    ch.maskName = options.maskName ?? null
    ch.maskTexture = options.maskTexture ?? null
    ch.edgeWidth = Math.max(0, options.edgeWidth ?? 0)
    if (options.edgeColor) {
      ch.edgeColor = [...options.edgeColor]
    }
    ch.edgeType = options.edgeType ?? 0
    syncChannelFilter(ch, this.logicalWidth, this.logicalHeight)
  }

  fadeInSubRender(options: StageSubRenderFadeInOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    this.enabled = true
    this.container.visible = true
    ch.fadeTween?.cancel()
    ch.fadeTween = null

    ch.x = options.x
    ch.y = options.y
    ch.visible = true
    ch.container.visible = true
    applyChannelTransform(ch, this.logicalWidth, this.logicalHeight)

    const durationSec = Math.max(0, options.durationSec)
    if (options.instant || durationSec === 0) {
      ch.alpha = 1
      ch.container.alpha = 1
      return resolvedWaitHandle()
    }

    const fromAlpha = ch.alpha
    const tween = new Tween({
      durationSec,
      onUpdate: (t) => {
        const next = lerp(fromAlpha, 1, t)
        ch.alpha = next
        ch.container.alpha = next
      },
      onComplete: () => {
        ch.fadeTween = null
      },
    })
    ch.fadeTween = tween
    return tween.toWaitHandle()
  }

  fadeOutSubRender(options: StageSubRenderFadeOutOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    ch.fadeTween?.cancel()
    ch.fadeTween = null

    const startX = ch.x
    const startY = ch.y
    const targetX = options.x ?? startX
    const targetY = options.y ?? startY
    const durationSec = Math.max(0, options.durationSec)

    if (options.instant || durationSec === 0) {
      ch.x = targetX
      ch.y = targetY
      ch.alpha = 0
      ch.visible = false
      ch.container.alpha = 0
      ch.container.visible = false
      applyChannelTransform(ch, this.logicalWidth, this.logicalHeight)
      return resolvedWaitHandle()
    }

    const fromAlpha = ch.alpha
    const tween = new Tween({
      durationSec,
      onUpdate: (t) => {
        const nextAlpha = lerp(fromAlpha, 0, t)
        ch.x = lerp(startX, targetX, t)
        ch.y = lerp(startY, targetY, t)
        ch.alpha = nextAlpha
        ch.container.alpha = nextAlpha
        applyChannelTransform(ch, this.logicalWidth, this.logicalHeight)
      },
      onComplete: () => {
        ch.visible = false
        ch.container.visible = false
        ch.fadeTween = null
      },
    })
    ch.fadeTween = tween
    return tween.toWaitHandle()
  }

  setSubRenderDepth(channel: string, depth: number): void {
    const ch = this.getOrCreateChannel(channel)
    ch.depth = depth
    ch.container.zIndex = depth
  }

  moveSubRender(options: StageSubRenderMoveOptions): WaitHandle {
    return tweenSubRenderMove(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  setSubRenderScale(channel: string, scale: number): void {
    const ch = this.getOrCreateChannel(channel)
    ch.scaleTween?.cancel()
    ch.scaleTween = null
    ch.scale = Number.isFinite(scale) && scale > 0 ? scale : 1
    applyChannelTransform(ch, this.logicalWidth, this.logicalHeight)
  }

  moveSubRenderScale(options: StageSubRenderMoveScaleOptions): WaitHandle {
    return tweenSubRenderScale(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  startSubRenderShake(options: StageSubRenderShakeOptions): WaitHandle {
    return startSubRenderShakeHandle(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  stopSubRenderShake(channel: string): void {
    const normalized = channel.trim().toUpperCase() || DEFAULT_SUB_CAMERA_CHANNEL
    const ch = this.channels.get(normalized)
    if (!ch) return
    stopChannelShake(ch, this.logicalWidth, this.logicalHeight)
  }

  moveSubCamera(options: StageSubCameraMoveOptions): WaitHandle {
    return tweenSubCameraMove(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  homeSubCamera(channel: string, durationSec: number, instant?: boolean): WaitHandle {
    return tweenSubCameraHome(
      this.getOrCreateChannel(channel),
      durationSec,
      instant,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  rollSubCamera(options: StageSubCameraRollOptions): void {
    const ch = this.getOrCreateChannel(options.channel)
    ch.camRollTween?.cancel()
    ch.camRollTween = null
    ch.camRollDeg = options.angleDeg
    ch.camRollPivotX = options.pivotX ?? 0
    ch.camRollPivotY = options.pivotY ?? 0
    applySubCameraTransform(ch, this.logicalWidth, this.logicalHeight)
  }

  rollMoveSubCamera(options: StageSubCameraRollMoveOptions): WaitHandle {
    return tweenSubCameraRollMove(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  setSubBlur(options: StageSubBlurOptions): WaitHandle {
    return tweenSubBlur(this.getOrCreateChannel(options.channel), options)
  }

  clearSubBlur(channel: string, durationSec = 0, instant?: boolean): WaitHandle {
    return tweenSubBlurClear(
      this.getOrCreateChannel(channel),
      durationSec,
      instant,
    )
  }

  setSubStretch(enabled: boolean): void {
    this.subStretchEnabled = enabled
    if (!enabled) {
      for (const ch of this.channels.values()) {
        ch.stretchTween?.cancel()
        ch.stretchTween = null
        ch.stretchScale = 1
        applySubCameraTransform(ch, this.logicalWidth, this.logicalHeight)
      }
    }
  }

  setSubStretchout(options: StageSubStretchoutOptions): WaitHandle {
    return tweenSubStretchout(
      this.getOrCreateChannel(options.channel),
      options,
      this.logicalWidth,
      this.logicalHeight,
    )
  }

  getSubCameraState(): SubCameraState {
    const channels: Record<string, SubCameraChannelState> = {}
    for (const [key, ch] of this.channels.entries()) {
      const slots: string[] = []
      for (const [slot, assigned] of this.slotAssignments.entries()) {
        if (assigned === key) slots.push(slot)
      }
      const transitioning =
        (ch.fadeTween !== null && ch.fadeTween.isActive) ||
        (ch.camMoveTween !== null && ch.camMoveTween.isActive) ||
        (ch.camRollTween !== null && ch.camRollTween.isActive) ||
        (ch.blurTween !== null && ch.blurTween.isActive) ||
        (ch.stretchTween !== null && ch.stretchTween.isActive) ||
        (ch.moveTween !== null && ch.moveTween.isActive) ||
        (ch.scaleTween !== null && ch.scaleTween.isActive)
      channels[key] = {
        channel: ch.channel,
        visible: ch.visible,
        alpha: ch.alpha,
        x: ch.x,
        y: ch.y,
        scale: ch.scale,
        shaking: ch.shake !== null && !ch.shake.settled,
        depth: ch.depth,
        filterType: ch.filterType,
        maskName: ch.maskName,
        edgeWidth: ch.edgeWidth,
        edgeType: ch.edgeType,
        slots: slots.sort(),
        transitioning,
        progress: ch.fadeTween ? ch.fadeTween.progress : ch.visible ? 1 : 0,
        camX: ch.camX,
        camY: ch.camY,
        camScale: ch.camScale,
        camRollDeg: ch.camRollDeg,
        blurType: ch.blurType,
        blurStrength: ch.blurStrength,
        stretchScale: ch.stretchScale,
      }
    }
    return {
      enabled: this.enabled,
      count: this.count,
      subStretchEnabled: this.subStretchEnabled,
      channels,
    }
  }

  update(dtSec: number): void {
    for (const ch of this.channels.values()) {
      ch.fadeTween?.step(dtSec)
      ch.camMoveTween?.step(dtSec)
      ch.camRollTween?.step(dtSec)
      ch.blurTween?.step(dtSec)
      ch.stretchTween?.step(dtSec)
      ch.moveTween?.step(dtSec)
      ch.scaleTween?.step(dtSec)
      stepChannelShake(ch, dtSec, this.logicalWidth, this.logicalHeight)
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    for (const ch of this.channels.values()) {
      applyChannelTransform(ch, width, height)
      applySubCameraTransform(ch, width, height)
    }
  }

  clear(): void {
    this.setSubCameraOff()
  }

  destroy(): void {
    this.clear()
    for (const ch of this.channels.values()) {
      ch.contentContainer.destroy({ children: false })
      ch.container.destroy({ children: false })
    }
    this.channels.clear()
    for (const hidden of this.hiddenContainers.values()) {
      hidden.destroy({ children: false })
    }
    this.hiddenContainers.clear()
  }
}
