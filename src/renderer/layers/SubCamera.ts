import { BlurFilter, Container, Filter, GlProgram, Texture } from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type {
  BlurType,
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

export const DEFAULT_SUB_CAMERA_CHANNEL = '#A'
export const SUB_CAMERA_CHANNELS = ['#A', '#B', '#C', '#D'] as const
const MASK_CHANNEL = '#MASK'
const NODISP_CHANNEL = '#NODISP'
// Maps FGO `[subBlur]`/`[subBlur2]` strength (0..4) to PixiJS v8 BlurFilter pixel radius.
const SUB_BLUR_STRENGTH_TO_PX = 2
// PixiJS v8 BlurFilter pass count (4 passes for smooth Gaussian falloff).
const SUB_BLUR_FILTER_QUALITY = 4

// PixiJS v8 GLSL ES 3.00 sub-camera luminance-mask, maskEdge border, and color-grade shader.
const SUBCAMERA_VERTEX = `
  in vec2 aPosition;
  out vec2 vTextureCoord;
  out vec2 vScreenPos;

  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;

  void main(void) {
    vec2 screenPos = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    vec2 clipPos;
    clipPos.x = screenPos.x * (2.0 / uOutputTexture.x) - 1.0;
    clipPos.y = screenPos.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(clipPos, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
    vScreenPos = screenPos;
  }
`

const SUBCAMERA_FRAGMENT = `
  in vec2 vTextureCoord;
  in vec2 vScreenPos;
  out vec4 finalColor;

  uniform sampler2D uTexture;
  uniform sampler2D uMaskTexture;
  uniform float uHasMask;
  uniform float uMaskCenterX;
  uniform float uMaskCenterY;
  uniform float uMaskWidth;
  uniform float uMaskHeight;
  uniform float uEdgeWidth;
  uniform float uEdgeR;
  uniform float uEdgeG;
  uniform float uEdgeB;
  uniform float uEdgeA;
  uniform float uColorMode;

  vec3 applyColorMode(vec3 rgb, float mode) {
    if (mode > 0.5 && mode < 1.5) {
      float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
      return vec3(luma);
    }
    if (mode >= 1.5 && mode < 2.5) {
      return vec3(1.0) - rgb;
    }
    if (mode >= 2.5) {
      return rgb * vec3(0.545, 0.0, 0.0);
    }
    return rgb;
  }

  float sampleMask(vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      return 0.0;
    }
    return texture(uMaskTexture, uv).r;
  }

  void main(void) {
    vec4 color = texture(uTexture, vTextureCoord);
    float maskAlpha = 1.0;
    bool isEdge = false;

    if (uHasMask > 0.5) {
      vec2 maskSize = max(vec2(1.0), vec2(uMaskWidth, uMaskHeight));
      vec2 maskUV = (vScreenPos - vec2(uMaskCenterX, uMaskCenterY)) / maskSize + 0.5;
      maskAlpha = sampleMask(maskUV);
      if (maskAlpha <= 0.01) {
        finalColor = vec4(0.0);
        return;
      }
      if (uEdgeWidth > 0.0 && maskAlpha > 0.5) {
        vec2 stepUV = vec2(uEdgeWidth) / maskSize;
        float n0 = sampleMask(maskUV + vec2(stepUV.x, 0.0));
        float n1 = sampleMask(maskUV + vec2(-stepUV.x, 0.0));
        float n2 = sampleMask(maskUV + vec2(0.0, stepUV.y));
        float n3 = sampleMask(maskUV + vec2(0.0, -stepUV.y));
        float n4 = sampleMask(maskUV + vec2(stepUV.x, stepUV.y));
        float n5 = sampleMask(maskUV + vec2(-stepUV.x, stepUV.y));
        float n6 = sampleMask(maskUV + vec2(stepUV.x, -stepUV.y));
        float n7 = sampleMask(maskUV + vec2(-stepUV.x, -stepUV.y));
        float minN = min(min(min(n0, n1), min(n2, n3)), min(min(n4, n5), min(n6, n7)));
        if (minN < 0.5) {
          isEdge = true;
        }
      }
    }

    if (isEdge) {
      float ea = clamp(uEdgeA, 0.0, 1.0);
      finalColor = vec4(uEdgeR * ea, uEdgeG * ea, uEdgeB * ea, ea);
      return;
    }

    vec4 outColor = color * maskAlpha;
    if (uColorMode > 0.5 && outColor.a > 0.0001) {
      vec3 unpremul = outColor.rgb / outColor.a;
      vec3 graded = applyColorMode(unpremul, uColorMode);
      outColor = vec4(graded * outColor.a, outColor.a);
    }
    finalColor = outColor;
  }
`

function resolveColorMode(filterType: string): number {
  const parts = filterType
    .toLowerCase()
    .split('&')
    .map((p) => p.trim())
  if (parts.includes('gray')) return 1
  if (parts.includes('inversion')) return 2
  if (parts.includes('darkred')) return 3
  return 0
}

function usesMaskFilter(filterType: string): boolean {
  const parts = filterType
    .toLowerCase()
    .split('&')
    .map((p) => p.trim())
  return parts.includes('mask') || parts.includes('maskedge')
}

function usesEdgeFilter(filterType: string): boolean {
  const parts = filterType
    .toLowerCase()
    .split('&')
    .map((p) => p.trim())
  return parts.includes('maskedge')
}

interface SubRenderShakeState {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  phaseSec: number
  resolve: () => void
  settled: boolean
}

interface SubCameraChannelRuntime {
  channel: string
  container: Container
  contentContainer: Container
  x: number
  y: number
  scale: number
  shakeOffsetX: number
  shakeOffsetY: number
  alpha: number
  visible: boolean
  depth: number
  filterType: string
  maskName: string | null
  maskTexture: Texture | null
  edgeWidth: number
  edgeColor: [number, number, number, number]
  edgeType: number
  fadeTween: Tween | null
  moveTween: Tween | null
  scaleTween: Tween | null
  shake: SubRenderShakeState | null
  filter: Filter | null
  // SubCamera Transform & Effects state (Move / Roll / Blur / Stretch)
  camX: number
  camY: number
  camScale: number
  camRollDeg: number
  camRollPivotX: number
  camRollPivotY: number
  camMoveTween: Tween | null
  camRollTween: Tween | null
  blurType: BlurType | null
  blurStrength: number
  blurTween: Tween | null
  blurFilter: BlurFilter | null
  stretchScale: number
  stretchTween: Tween | null
}

/**
 * Dedicated PixiJS v8 sub-camera compositing layer (`[subCameraOn]`,
 * `[subCameraOff]`, `[charaLayer]`, `[subCameraFilter]`,
 * `[subRenderFadein*]`, `[subRenderFadeout]`, `[subRenderDepth]`).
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
    this.applySubCameraTransform(runtime)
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
      if (ch.fadeTween) {
        ch.fadeTween.cancel()
        ch.fadeTween = null
      }
      this.resetSubCameraEffects(ch)
      if (ch.moveTween) {
        ch.moveTween.cancel()
        ch.moveTween = null
      }
      if (ch.scaleTween) {
        ch.scaleTween.cancel()
        ch.scaleTween = null
      }
      this.stopChannelShake(ch)
      this.destroyChannelFilter(ch)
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
    this.syncChannelFilter(ch)
  }

  fadeInSubRender(options: StageSubRenderFadeInOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    this.enabled = true
    this.container.visible = true
    if (ch.fadeTween) {
      ch.fadeTween.cancel()
      ch.fadeTween = null
    }

    ch.x = options.x
    ch.y = options.y
    ch.visible = true
    ch.container.visible = true
    this.applyChannelTransform(ch)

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
    if (ch.fadeTween) {
      ch.fadeTween.cancel()
      ch.fadeTween = null
    }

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
      this.applyChannelTransform(ch)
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
        this.applyChannelTransform(ch)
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

  // --- SubRender Motion (Move / Scale / Shake) ---

  private applyChannelTransform(ch: SubCameraChannelRuntime): void {
    const cx = this.logicalWidth * 0.5
    const cy = this.logicalHeight * 0.5
    const totalX = ch.x + ch.shakeOffsetX
    const totalY = ch.y + ch.shakeOffsetY
    ch.container.scale.set(ch.scale)
    ch.container.position.set(
      cx + totalX - cx * ch.scale,
      cy - totalY - cy * ch.scale,
    )
    this.syncChannelFilterUniforms(ch)
  }

  moveSubRender(options: StageSubRenderMoveOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    if (ch.moveTween) {
      ch.moveTween.cancel()
      ch.moveTween = null
    }

    const startX = ch.x
    const startY = ch.y
    const targetX = options.x
    const targetY = options.y
    const durationSec = Math.max(0, options.durationSec)

    if (options.instant || durationSec === 0) {
      ch.x = targetX
      ch.y = targetY
      this.applyChannelTransform(ch)
      return resolvedWaitHandle()
    }

    const tween = new Tween({
      durationSec,
      easing: options.easing,
      onUpdate: (t) => {
        ch.x = lerp(startX, targetX, t)
        ch.y = lerp(startY, targetY, t)
        this.applyChannelTransform(ch)
      },
      onComplete: () => {
        ch.moveTween = null
      },
    })
    ch.moveTween = tween
    return tween.toWaitHandle()
  }

  setSubRenderScale(channel: string, scale: number): void {
    const ch = this.getOrCreateChannel(channel)
    if (ch.scaleTween) {
      ch.scaleTween.cancel()
      ch.scaleTween = null
    }
    ch.scale = Number.isFinite(scale) && scale > 0 ? scale : 1
    this.applyChannelTransform(ch)
  }

  moveSubRenderScale(options: StageSubRenderMoveScaleOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    if (ch.scaleTween) {
      ch.scaleTween.cancel()
      ch.scaleTween = null
    }

    const startScale = ch.scale
    const targetScale =
      Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
    const durationSec = Math.max(0, options.durationSec)

    if (options.instant || durationSec === 0) {
      ch.scale = targetScale
      this.applyChannelTransform(ch)
      return resolvedWaitHandle()
    }

    const tween = new Tween({
      durationSec,
      easing: options.easing,
      onUpdate: (t) => {
        ch.scale = lerp(startScale, targetScale, t)
        this.applyChannelTransform(ch)
      },
      onComplete: () => {
        ch.scaleTween = null
      },
    })
    ch.scaleTween = tween
    return tween.toWaitHandle()
  }

  startSubRenderShake(options: StageSubRenderShakeOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    this.stopChannelShake(ch)

    const cycleSec = Math.max(0.01, options.cycleSec)
    const durationSec = Math.max(0, options.durationSec)
    if (options.instant || (options.xAmp === 0 && options.yAmp === 0)) {
      ch.shakeOffsetX = 0
      ch.shakeOffsetY = 0
      this.applyChannelTransform(ch)
      return resolvedWaitHandle()
    }

    let resolveFn!: () => void
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve
    })
    const state: SubRenderShakeState = {
      cycleSec,
      xAmp: options.xAmp,
      yAmp: options.yAmp,
      durationSec,
      elapsedSec: 0,
      phaseSec: 0,
      resolve: resolveFn,
      settled: false,
    }
    ch.shake = state

    return {
      promise,
      settleNow: () => {
        if (ch.shake === state) {
          this.stopChannelShake(ch)
        }
      },
    }
  }

  stopSubRenderShake(channel: string): void {
    const normalized = channel.trim().toUpperCase() || DEFAULT_SUB_CAMERA_CHANNEL
    const ch = this.channels.get(normalized)
    if (!ch) return
    this.stopChannelShake(ch)
  }

  private stopChannelShake(ch: SubCameraChannelRuntime): void {
    if (ch.shake && !ch.shake.settled) {
      ch.shake.settled = true
      ch.shake.resolve()
    }
    ch.shake = null
    if (ch.shakeOffsetX !== 0 || ch.shakeOffsetY !== 0) {
      ch.shakeOffsetX = 0
      ch.shakeOffsetY = 0
      this.applyChannelTransform(ch)
    }
  }

  private stepChannelShake(ch: SubCameraChannelRuntime, dtSec: number): void {
    const shake = ch.shake
    if (!shake || shake.settled) return
    shake.elapsedSec += dtSec
    if (shake.durationSec > 0 && shake.elapsedSec >= shake.durationSec) {
      this.stopChannelShake(ch)
      return
    }
    shake.phaseSec += dtSec
    const angle = (shake.phaseSec / shake.cycleSec) * Math.PI * 2
    ch.shakeOffsetX = Math.sin(angle) * shake.xAmp
    ch.shakeOffsetY = Math.cos(angle * 1.3) * shake.yAmp
    this.applyChannelTransform(ch)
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

  private destroyChannelFilter(ch: SubCameraChannelRuntime): void {
    if (ch.filter) {
      ch.container.filters = null
      ch.filter.destroy()
      ch.filter = null
    }
  }

  private syncChannelFilter(ch: SubCameraChannelRuntime): void {
    const hasMask = usesMaskFilter(ch.filterType) && ch.maskTexture !== null
    const colorMode = resolveColorMode(ch.filterType)
    if (!hasMask && colorMode === 0) {
      this.destroyChannelFilter(ch)
      return
    }
    if (typeof document === 'undefined') return

    // Recreate filter when mask texture source changes so WebGL2 texture binding stays fresh.
    this.destroyChannelFilter(ch)
    try {
      const maskTex = hasMask && ch.maskTexture ? ch.maskTexture : Texture.WHITE
      const edgeWidth = usesEdgeFilter(ch.filterType) ? ch.edgeWidth : 0
      const glProgram = GlProgram.from({
        vertex: SUBCAMERA_VERTEX,
        fragment: SUBCAMERA_FRAGMENT,
        name: 'subcamera-mask-filter',
      })
      ch.filter = new Filter({
        glProgram,
        resources: {
          uMaskTexture: maskTex.source,
          subCameraUniforms: {
            uHasMask: { value: hasMask ? 1 : 0, type: 'f32' },
            uMaskCenterX: {
              value: this.logicalWidth * 0.5 + ch.x,
              type: 'f32',
            },
            uMaskCenterY: {
              value: this.logicalHeight * 0.5 - ch.y,
              type: 'f32',
            },
            uMaskWidth: { value: maskTex.width || 1024, type: 'f32' },
            uMaskHeight: { value: maskTex.height || 1024, type: 'f32' },
            uEdgeWidth: { value: edgeWidth, type: 'f32' },
            uEdgeR: { value: ch.edgeColor[0], type: 'f32' },
            uEdgeG: { value: ch.edgeColor[1], type: 'f32' },
            uEdgeB: { value: ch.edgeColor[2], type: 'f32' },
            uEdgeA: { value: ch.edgeColor[3], type: 'f32' },
            uColorMode: { value: colorMode, type: 'f32' },
          },
        },
      })
      ch.container.filters = [ch.filter]
    } catch {
      // Headless unit-test environments without WebGL2 fall back cleanly to state tracking.
      ch.filter = null
      ch.container.filters = null
    }
  }

  private syncChannelFilterUniforms(ch: SubCameraChannelRuntime): void {
    if (!ch.filter) return
    const uniforms = ch.filter.resources.subCameraUniforms.uniforms
    uniforms.uMaskCenterX = this.logicalWidth * 0.5 + ch.x + ch.shakeOffsetX
    uniforms.uMaskCenterY = this.logicalHeight * 0.5 - (ch.y + ch.shakeOffsetY)
    uniforms.uMaskWidth = (ch.maskTexture?.width || 1024) * ch.scale
    uniforms.uMaskHeight = (ch.maskTexture?.height || 1024) * ch.scale
  }

  // --- SubCamera Transform & Effects (Move / Roll / Blur / Stretch) ---

  private applySubCameraTransform(ch: SubCameraChannelRuntime): void {
    const cx = this.logicalWidth * 0.5
    const cy = this.logicalHeight * 0.5
    const px = cx + ch.camRollPivotX
    const py = cy - ch.camRollPivotY
    const combinedScale = Math.max(0.01, ch.camScale * ch.stretchScale)
    ch.contentContainer.pivot.set(px, py)
    ch.contentContainer.position.set(
      px - ch.camX * combinedScale,
      py + ch.camY * combinedScale,
    )
    ch.contentContainer.scale.set(combinedScale)
    ch.contentContainer.rotation = -(ch.camRollDeg * Math.PI) / 180
  }

  private applySubBlurStrength(ch: SubCameraChannelRuntime): void {
    if (typeof document === 'undefined') return
    if (!ch.blurFilter) {
      ch.blurFilter = new BlurFilter({
        strength: ch.blurStrength * SUB_BLUR_STRENGTH_TO_PX,
        quality: SUB_BLUR_FILTER_QUALITY,
      })
      ch.contentContainer.filters = [ch.blurFilter]
    } else {
      ch.blurFilter.strength = ch.blurStrength * SUB_BLUR_STRENGTH_TO_PX
    }
  }

  private teardownSubBlurFilter(ch: SubCameraChannelRuntime): void {
    ch.blurType = null
    ch.blurStrength = 0
    if (ch.blurFilter) {
      ch.contentContainer.filters = null
      ch.blurFilter.destroy()
      ch.blurFilter = null
    }
  }

  private resetSubCameraEffects(ch: SubCameraChannelRuntime): void {
    ch.camMoveTween?.cancel()
    ch.camMoveTween = null
    ch.camRollTween?.cancel()
    ch.camRollTween = null
    ch.blurTween?.cancel()
    ch.blurTween = null
    ch.stretchTween?.cancel()
    ch.stretchTween = null
    this.teardownSubBlurFilter(ch)
    ch.camX = 0
    ch.camY = 0
    ch.camScale = 1
    ch.camRollDeg = 0
    ch.camRollPivotX = 0
    ch.camRollPivotY = 0
    ch.stretchScale = 1
    this.applySubCameraTransform(ch)
  }

  moveSubCamera(options: StageSubCameraMoveOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    ch.camMoveTween?.cancel()
    ch.camMoveTween = null

    const durationSec = Math.max(0, options.durationSec)
    const targetScale = Math.max(0.01, options.scale)

    if (options.instant || durationSec === 0) {
      ch.camX = options.x
      ch.camY = options.y
      ch.camScale = targetScale
      this.applySubCameraTransform(ch)
      return resolvedWaitHandle()
    }

    const fromX = ch.camX
    const fromY = ch.camY
    const fromScale = ch.camScale
    const tween = new Tween({
      durationSec,
      easing: options.easing,
      onUpdate: (t) => {
        ch.camX = lerp(fromX, options.x, t)
        ch.camY = lerp(fromY, options.y, t)
        ch.camScale = lerp(fromScale, targetScale, t)
        this.applySubCameraTransform(ch)
      },
      onComplete: () => {
        ch.camMoveTween = null
      },
    })
    ch.camMoveTween = tween
    return tween.toWaitHandle()
  }

  homeSubCamera(
    channel: string,
    durationSec: number,
    instant?: boolean,
  ): WaitHandle {
    const ch = this.getOrCreateChannel(channel)
    ch.camMoveTween?.cancel()
    ch.camMoveTween = null
    ch.camRollTween?.cancel()
    ch.camRollTween = null

    const safeDuration = Math.max(0, durationSec)
    if (instant || safeDuration === 0) {
      ch.camX = 0
      ch.camY = 0
      ch.camScale = 1
      ch.camRollDeg = 0
      ch.camRollPivotX = 0
      ch.camRollPivotY = 0
      this.applySubCameraTransform(ch)
      return resolvedWaitHandle()
    }

    const fromX = ch.camX
    const fromY = ch.camY
    const fromScale = ch.camScale
    const fromRoll = ch.camRollDeg
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        ch.camX = lerp(fromX, 0, t)
        ch.camY = lerp(fromY, 0, t)
        ch.camScale = lerp(fromScale, 1, t)
        ch.camRollDeg = lerp(fromRoll, 0, t)
        this.applySubCameraTransform(ch)
      },
      onComplete: () => {
        ch.camRollPivotX = 0
        ch.camRollPivotY = 0
        this.applySubCameraTransform(ch)
        ch.camMoveTween = null
      },
    })
    ch.camMoveTween = tween
    return tween.toWaitHandle()
  }

  rollSubCamera(options: StageSubCameraRollOptions): void {
    const ch = this.getOrCreateChannel(options.channel)
    ch.camRollTween?.cancel()
    ch.camRollTween = null
    ch.camRollDeg = options.angleDeg
    ch.camRollPivotX = options.pivotX ?? 0
    ch.camRollPivotY = options.pivotY ?? 0
    this.applySubCameraTransform(ch)
  }

  rollMoveSubCamera(options: StageSubCameraRollMoveOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    ch.camRollTween?.cancel()
    ch.camRollTween = null

    const durationSec = Math.max(0, options.durationSec)
    if (options.instant || durationSec === 0) {
      ch.camRollDeg = options.angleDeg
      this.applySubCameraTransform(ch)
      return resolvedWaitHandle()
    }

    const fromRoll = ch.camRollDeg
    const tween = new Tween({
      durationSec,
      onUpdate: (t) => {
        ch.camRollDeg = lerp(fromRoll, options.angleDeg, t)
        this.applySubCameraTransform(ch)
      },
      onComplete: () => {
        ch.camRollTween = null
      },
    })
    ch.camRollTween = tween
    return tween.toWaitHandle()
  }

  setSubBlur(options: StageSubBlurOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    ch.blurTween?.cancel()
    ch.blurTween = null

    const safeDuration = Math.max(0, options.durationSec)
    const safeStrength = Math.max(0, options.strength)

    if (safeStrength <= 0 && (options.instant || safeDuration === 0)) {
      this.teardownSubBlurFilter(ch)
      return resolvedWaitHandle()
    }

    ch.blurType = options.type
    if (options.instant || safeDuration === 0) {
      ch.blurStrength = safeStrength
      this.applySubBlurStrength(ch)
      return resolvedWaitHandle()
    }

    const fromStrength = ch.blurStrength
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        ch.blurStrength = lerp(fromStrength, safeStrength, t)
        this.applySubBlurStrength(ch)
      },
      onComplete: () => {
        ch.blurTween = null
        if (ch.blurStrength <= 0) {
          this.teardownSubBlurFilter(ch)
        }
      },
    })
    ch.blurTween = tween
    this.applySubBlurStrength(ch)
    return tween.toWaitHandle()
  }

  clearSubBlur(
    channel: string,
    durationSec = 0,
    instant?: boolean,
  ): WaitHandle {
    const ch = this.getOrCreateChannel(channel)
    ch.blurTween?.cancel()
    ch.blurTween = null

    const safeDuration = Math.max(0, durationSec)
    if (instant || safeDuration === 0 || ch.blurStrength <= 0) {
      this.teardownSubBlurFilter(ch)
      return resolvedWaitHandle()
    }

    const fromStrength = ch.blurStrength
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        ch.blurStrength = lerp(fromStrength, 0, t)
        this.applySubBlurStrength(ch)
      },
      onComplete: () => {
        ch.blurTween = null
        this.teardownSubBlurFilter(ch)
      },
    })
    ch.blurTween = tween
    return tween.toWaitHandle()
  }

  setSubStretch(enabled: boolean): void {
    this.subStretchEnabled = enabled
    if (!enabled) {
      for (const ch of this.channels.values()) {
        ch.stretchTween?.cancel()
        ch.stretchTween = null
        ch.stretchScale = 1
        this.applySubCameraTransform(ch)
      }
    }
  }

  setSubStretchout(options: StageSubStretchoutOptions): WaitHandle {
    const ch = this.getOrCreateChannel(options.channel)
    ch.stretchTween?.cancel()
    ch.stretchTween = null

    const safeDuration = Math.max(0, options.durationSec)
    const targetScale = Math.max(0.01, options.scale)

    if (options.instant || safeDuration === 0) {
      ch.stretchScale = targetScale
      this.applySubCameraTransform(ch)
      return resolvedWaitHandle()
    }

    const fromScale = ch.stretchScale
    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        ch.stretchScale = lerp(fromScale, targetScale, t)
        this.applySubCameraTransform(ch)
      },
      onComplete: () => {
        ch.stretchTween = null
      },
    })
    ch.stretchTween = tween
    return tween.toWaitHandle()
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
      this.stepChannelShake(ch, dtSec)
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    for (const ch of this.channels.values()) {
      this.applyChannelTransform(ch)
      this.applySubCameraTransform(ch)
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
