import { type BlurFilter, type Container, Filter, GlProgram, Texture } from 'pixi.js'
import { STAGE_WIDTH_STANDARD } from '../../core/constants.ts'
import type { BlurType } from '../../core/types.ts'
import type { Tween } from '../Tween.ts'
import { attachFilter, detachFilter } from './stageFilter.ts'

export interface SubRenderShakeState {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
  elapsedSec: number
  phaseSec: number
  resolve: () => void
  settled: boolean
}

export interface SubCameraChannelRuntime {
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

/**
 * Destroys and detaches the active WebGL2 luminance-mask filter from `ch`.
 */
export function destroyChannelFilter(ch: SubCameraChannelRuntime): void {
  if (ch.filter) {
    detachFilter(ch.container, ch.filter)
    ch.filter.destroy()
    ch.filter = null
  }
}

/**
 * Normalizes HD `2048x2048` `Image/` mask textures (e.g. `cut359_mask02`,
 * `cut359_mask06`) onto the active stage's logical width quad (`1344x1344` in
 * fullscreen, `1024x1024` in standard) while leaving native `1024x1024` masks
 * at `1024x1024`.
 */
export function resolveMaskLogicalSize(
  maskTex: Texture | null,
  logicalWidth = STAGE_WIDTH_STANDARD,
): {
  w: number
  h: number
} {
  const rawW = maskTex?.width || STAGE_WIDTH_STANDARD
  const rawH = maskTex?.height || STAGE_WIDTH_STANDARD
  const maxDim = Math.max(rawW, rawH)
  if (maxDim > STAGE_WIDTH_STANDARD) {
    const targetDim = Math.max(STAGE_WIDTH_STANDARD, logicalWidth)
    const norm = targetDim / maxDim
    return { w: rawW * norm, h: rawH * norm }
  }
  return { w: rawW, h: rawH }
}

/**
 * Rebuilds the WebGL2 `SubCameraFilter` for `ch` when mask texture or filter
 * mode changes, or tears it down if neither masking nor color grading is active.
 */
export function syncChannelFilter(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  const hasMask = usesMaskFilter(ch.filterType) && ch.maskTexture !== null
  const colorMode = resolveColorMode(ch.filterType)
  if (!hasMask && colorMode === 0) {
    destroyChannelFilter(ch)
    return
  }
  if (typeof document === 'undefined') return

  // Recreate filter when mask texture source changes so WebGL2 texture binding stays fresh.
  destroyChannelFilter(ch)
  try {
    const maskTex = hasMask && ch.maskTexture ? ch.maskTexture : Texture.WHITE
    const maskSize = resolveMaskLogicalSize(
      hasMask ? ch.maskTexture : null,
      logicalWidth,
    )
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
            value: logicalWidth * 0.5 + ch.x,
            type: 'f32',
          },
          uMaskCenterY: {
            value: logicalHeight * 0.5 - ch.y,
            type: 'f32',
          },
          uMaskWidth: { value: maskSize.w * ch.scale, type: 'f32' },
          uMaskHeight: { value: maskSize.h * ch.scale, type: 'f32' },
          uEdgeWidth: { value: edgeWidth, type: 'f32' },
          uEdgeR: { value: ch.edgeColor[0], type: 'f32' },
          uEdgeG: { value: ch.edgeColor[1], type: 'f32' },
          uEdgeB: { value: ch.edgeColor[2], type: 'f32' },
          uEdgeA: { value: ch.edgeColor[3], type: 'f32' },
          uColorMode: { value: colorMode, type: 'f32' },
        },
      },
    })
    attachFilter(ch.container, ch.filter)
  } catch {
    // Headless unit-test environments without WebGL2 fall back cleanly to state tracking.
    detachFilter(ch.container, ch.filter)
    ch.filter = null
  }
}

/**
 * Updates `subCameraUniforms` mask center and size to track channel position,
 * shake offsets, and scale.
 */
export function syncChannelFilterUniforms(
  ch: SubCameraChannelRuntime,
  logicalWidth: number,
  logicalHeight: number,
): void {
  if (!ch.filter) return
  const uniforms = ch.filter.resources.subCameraUniforms.uniforms
  uniforms.uMaskCenterX = logicalWidth * 0.5 + ch.x + ch.shakeOffsetX
  uniforms.uMaskCenterY = logicalHeight * 0.5 - (ch.y + ch.shakeOffsetY)
  const maskSize = resolveMaskLogicalSize(ch.maskTexture, logicalWidth)
  uniforms.uMaskWidth = maskSize.w * ch.scale
  uniforms.uMaskHeight = maskSize.h * ch.scale
}
