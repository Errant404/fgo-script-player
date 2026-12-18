import { Container, Filter, GlProgram, Texture } from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type {
  StageSubCameraFilterOptions,
  StageSubRenderFadeInOptions,
  StageSubRenderFadeOutOptions,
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

interface SubCameraChannelRuntime {
  channel: string
  container: Container
  x: number
  y: number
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
  filter: Filter | null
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
    this.container.addChild(container)

    const runtime: SubCameraChannelRuntime = {
      channel: normalized,
      container,
      x: 0,
      y: 0,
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
      filter: null,
    }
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
      this.destroyChannelFilter(ch)
      ch.visible = false
      ch.alpha = 0
      ch.x = 0
      ch.y = 0
      ch.depth = 1
      ch.filterType = 'normal'
      ch.maskName = null
      ch.maskTexture = null
      ch.edgeWidth = 0
      ch.edgeType = 0
      ch.container.visible = false
      ch.container.alpha = 0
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
    return this.getOrCreateChannel(channel).container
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
    ch.container.position.set(ch.x, -ch.y)
    this.syncChannelFilterUniforms(ch)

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
      ch.container.position.set(ch.x, -ch.y)
      ch.container.alpha = 0
      ch.container.visible = false
      this.syncChannelFilterUniforms(ch)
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
        ch.container.position.set(ch.x, -ch.y)
        ch.container.alpha = nextAlpha
        this.syncChannelFilterUniforms(ch)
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

  getSubCameraState(): SubCameraState {
    const channels: Record<string, SubCameraChannelState> = {}
    for (const [key, ch] of this.channels.entries()) {
      const slots: string[] = []
      for (const [slot, assigned] of this.slotAssignments.entries()) {
        if (assigned === key) slots.push(slot)
      }
      const transitioning = ch.fadeTween !== null && ch.fadeTween.isActive
      channels[key] = {
        channel: ch.channel,
        visible: ch.visible,
        alpha: ch.alpha,
        x: ch.x,
        y: ch.y,
        depth: ch.depth,
        filterType: ch.filterType,
        maskName: ch.maskName,
        edgeWidth: ch.edgeWidth,
        edgeType: ch.edgeType,
        slots: slots.sort(),
        transitioning,
        progress: ch.fadeTween ? ch.fadeTween.progress : ch.visible ? 1 : 0,
      }
    }
    return {
      enabled: this.enabled,
      count: this.count,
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
    uniforms.uMaskCenterX = this.logicalWidth * 0.5 + ch.x
    uniforms.uMaskCenterY = this.logicalHeight * 0.5 - ch.y
  }

  update(dtSec: number): void {
    for (const ch of this.channels.values()) {
      ch.fadeTween?.step(dtSec)
    }
  }

  resize(width: number, height: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    for (const ch of this.channels.values()) {
      this.syncChannelFilterUniforms(ch)
    }
  }

  clear(): void {
    this.setSubCameraOff()
  }

  destroy(): void {
    this.clear()
    for (const ch of this.channels.values()) {
      ch.container.destroy({ children: false })
    }
    this.channels.clear()
    for (const hidden of this.hiddenContainers.values()) {
      hidden.destroy({ children: false })
    }
    this.hiddenContainers.clear()
  }
}
