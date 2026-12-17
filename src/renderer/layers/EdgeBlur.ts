import { Filter, GlProgram, type Sprite } from 'pixi.js'
import type {
  CharacterEdgeBlurState,
  StageCharacterEdgeBlurOptions,
} from '../../core/types.ts'
import type { StageLayer } from '../StageLayer.ts'
import { lerp, Tween } from '../Tween.ts'

// Smooth fade-out duration (seconds) when `[charaEffectEdgeBlurStop]` stops an active edge blur.
const EDGE_BLUR_STOP_DURATION_SEC = 0.3

const EDGE_BLUR_VERTEX = `
  in vec2 aPosition;
  out vec2 vTextureCoord;
  out vec2 vTexelSize;

  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;

  void main(void) {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
    vTexelSize = uInputSize.zw;
  }
`

// PixiJS v8 GLSL ES 3.00 fragment shader for `[charaEffectEdgeBlur]`.
// Samples 8 radial directions at two concentric rings around each fragment to
// render a colored pulsing outer-edge aura around the character's alpha silhouette.
const EDGE_BLUR_FRAGMENT = `
  in vec2 vTextureCoord;
  in vec2 vTexelSize;
  out vec4 finalColor;

  uniform sampler2D uTexture;
  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform float uRadiusPx;
  uniform float uTime;
  uniform float uFreq;
  uniform float uIntensity;

  void main() {
    vec4 center = texture(uTexture, vTextureCoord);
    if (uIntensity <= 0.001 || uRadiusPx <= 0.0) {
      finalColor = center;
      return;
    }

    vec2 px = vTexelSize * uRadiusPx;
    float acc = 0.0;

    // 8 radial directions x 2 concentric rings (inner 0.5x, outer 1.0x)
    vec2 d0 = vec2(1.0, 0.0);
    vec2 d1 = vec2(0.70710678, 0.70710678);
    vec2 d2 = vec2(0.0, 1.0);
    vec2 d3 = vec2(-0.70710678, 0.70710678);

    acc += texture(uTexture, vTextureCoord + d0 * px).a;
    acc += texture(uTexture, vTextureCoord - d0 * px).a;
    acc += texture(uTexture, vTextureCoord + d1 * px).a;
    acc += texture(uTexture, vTextureCoord - d1 * px).a;
    acc += texture(uTexture, vTextureCoord + d2 * px).a;
    acc += texture(uTexture, vTextureCoord - d2 * px).a;
    acc += texture(uTexture, vTextureCoord + d3 * px).a;
    acc += texture(uTexture, vTextureCoord - d3 * px).a;

    vec2 pxInner = px * 0.5;
    acc += texture(uTexture, vTextureCoord + d0 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord - d0 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord + d1 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord - d1 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord + d2 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord - d2 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord + d3 * pxInner).a * 1.25;
    acc += texture(uTexture, vTextureCoord - d3 * pxInner).a * 1.25;

    float blurAlpha = clamp(acc / 11.0, 0.0, 1.0);
    float pulse = 0.5 + 0.5 * sin(uTime * uFreq * 6.2831853);
    vec3 glowColor = mix(uColor1, uColor2, pulse);

    // Outer glow behind the character silhouette + subtle rim tint
    float outerAlpha = blurAlpha * (1.0 - center.a) * uIntensity;
    float rimFactor = clamp((1.0 - center.a * 0.65) * blurAlpha, 0.0, 1.0) * 0.25 * uIntensity;
    vec3 outRgb = center.rgb + glowColor * (outerAlpha + rimFactor * center.a);
    float outAlpha = clamp(center.a + outerAlpha, 0.0, 1.0);
    finalColor = vec4(outRgb, outAlpha);
  }
`

interface ActiveEdgeBlurEntry {
  slot: string
  sprite: Sprite | null
  color1: number
  color2: number
  blurWidth: number
  frequency: number
  syncScale: boolean
  paused: boolean
  elapsedSec: number
  intensity: number
  stopTween: Tween | null
  filter: Filter | null
}

function rgbToFloat3(hex: number): [number, number, number] {
  return [
    ((hex >> 16) & 0xff) / 255,
    ((hex >> 8) & 0xff) / 255,
    (hex & 0xff) / 255,
  ]
}

function attachFilter(sprite: Sprite, filter: Filter): void {
  const existing = (sprite.filters ?? []).filter((f) => f !== filter)
  sprite.filters = [...existing, filter]
}

function detachFilter(sprite: Sprite | null, filter: Filter | null): void {
  if (!sprite || !filter || !sprite.filters) return
  const remaining = sprite.filters.filter((f) => f !== filter)
  sprite.filters = remaining.length > 0 ? remaining : null
}

function createEdgeBlurFilter(entry: ActiveEdgeBlurEntry): Filter | null {
  if (typeof document === 'undefined') {
    return null
  }
  const glProgram = GlProgram.from({
    vertex: EDGE_BLUR_VERTEX,
    fragment: EDGE_BLUR_FRAGMENT,
  })
  // Convert FGO blurWidth (typical 3..6) to pixel sampling radius (3px per unit)
  const radiusPx = Math.max(2, entry.blurWidth * 3)
  return new Filter({
    glProgram,
    padding: Math.ceil(radiusPx) + 8,
    resources: {
      edgeBlurUniforms: {
        uColor1: { value: rgbToFloat3(entry.color1), type: 'vec3<f32>' },
        uColor2: { value: rgbToFloat3(entry.color2), type: 'vec3<f32>' },
        uRadiusPx: { value: radiusPx, type: 'f32' },
        uTime: { value: entry.elapsedSec, type: 'f32' },
        uFreq: { value: entry.frequency, type: 'f32' },
        uIntensity: { value: entry.paused ? 0 : entry.intensity, type: 'f32' },
      },
    },
  })
}

function syncFilterUniforms(entry: ActiveEdgeBlurEntry): void {
  if (!entry.filter) return
  const uniforms = entry.filter.resources.edgeBlurUniforms.uniforms
  const scaleFactor =
    entry.syncScale && entry.sprite ? Math.max(0.25, Math.abs(entry.sprite.scale.x)) : 1
  uniforms.uColor1 = rgbToFloat3(entry.color1)
  uniforms.uColor2 = rgbToFloat3(entry.color2)
  uniforms.uRadiusPx = Math.max(2, entry.blurWidth * 3) * scaleFactor
  uniforms.uTime = entry.elapsedSec
  uniforms.uFreq = entry.frequency
  uniforms.uIntensity = entry.paused ? 0 : entry.intensity
}

/**
 * Dedicated `StageLayer` managing per-slot `[charaEffectEdgeBlur]` colored aura
 * filters on PixiJS v8 without duplicating `CharacterLayer` sprite state.
 */
export class EdgeBlurLayer implements StageLayer {
  private readonly getSlotSprite: (slot: string) => Sprite | null
  private readonly entries = new Map<string, ActiveEdgeBlurEntry>()

  constructor(getSlotSprite: (slot: string) => Sprite | null) {
    this.getSlotSprite = getSlotSprite
  }

  private ensureAttached(entry: ActiveEdgeBlurEntry): void {
    const liveSprite = this.getSlotSprite(entry.slot)
    if (!liveSprite) return
    if (entry.sprite !== liveSprite) {
      detachFilter(entry.sprite, entry.filter)
      entry.sprite = liveSprite
    }
    if (!entry.filter) {
      entry.filter = createEdgeBlurFilter(entry)
    }
    if (entry.filter) {
      attachFilter(liveSprite, entry.filter)
      syncFilterUniforms(entry)
    }
  }

  private removeEntry(slot: string): void {
    const entry = this.entries.get(slot)
    if (!entry) return
    entry.stopTween?.cancel()
    entry.stopTween = null
    detachFilter(entry.sprite, entry.filter)
    entry.filter?.destroy()
    entry.filter = null
    entry.sprite = null
    this.entries.delete(slot)
  }

  start(options: StageCharacterEdgeBlurOptions): void {
    this.removeEntry(options.slot)
    const entry: ActiveEdgeBlurEntry = {
      slot: options.slot,
      sprite: null,
      color1: options.color1,
      color2: options.color2,
      blurWidth: options.blurWidth,
      frequency: options.frequency,
      syncScale: options.syncScale ?? false,
      paused: options.paused ?? false,
      elapsedSec: 0,
      intensity: 1,
      stopTween: null,
      filter: null,
    }
    this.entries.set(options.slot, entry)
    this.ensureAttached(entry)
  }

  resume(slot: string): void {
    const entry = this.entries.get(slot)
    if (!entry) return
    entry.paused = false
    this.ensureAttached(entry)
  }

  stop(slot: string, instant = false): void {
    const entry = this.entries.get(slot)
    if (!entry) return
    if (instant || entry.paused) {
      this.removeEntry(slot)
      return
    }
    entry.stopTween?.cancel()
    const startIntensity = entry.intensity
    entry.stopTween = new Tween({
      durationSec: EDGE_BLUR_STOP_DURATION_SEC,
      onUpdate: (t) => {
        entry.intensity = lerp(startIntensity, 0, t)
        syncFilterUniforms(entry)
      },
      onComplete: () => {
        this.removeEntry(slot)
      },
    })
  }

  destroySlot(slot: string): void {
    this.removeEntry(slot)
  }

  getState(slot: string): CharacterEdgeBlurState | null {
    const entry = this.entries.get(slot)
    if (!entry) return null
    return {
      active: true,
      paused: entry.paused,
      color1: entry.color1,
      color2: entry.color2,
      blurWidth: entry.blurWidth,
      frequency: entry.frequency,
      syncScale: entry.syncScale,
      intensity: entry.paused ? 0 : entry.intensity,
    }
  }

  update(dtSec: number): void {
    for (const entry of [...this.entries.values()]) {
      this.ensureAttached(entry)
      if (!entry.paused) {
        entry.elapsedSec += dtSec
        syncFilterUniforms(entry)
      }
      entry.stopTween?.step(dtSec)
    }
  }

  clear(): void {
    for (const slot of [...this.entries.keys()]) {
      this.removeEntry(slot)
    }
  }

  destroy(): void {
    this.clear()
  }
}
