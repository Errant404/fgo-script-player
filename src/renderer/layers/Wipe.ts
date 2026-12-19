import { Mesh, MeshGeometry, Shader, type Container } from 'pixi.js'
import type {
  StageWipeOptions,
  WaitHandle,
  WipeState,
} from '../../core/types.ts'
import { resolvedWaitHandle, Tween } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'

const PATTERN_TO_ID: Record<string, number> = {
  cinema: 0,
  circlein: 1,
  loveheartin: 40,
  simpleheartin: 40,
  openeye: 2,
  downtoup: 3,
  uptodown: 4,
  righttoleft: 5,
  rectanglerighttoleft: 5,
  windright: 5,
  lefttoright: 6,
  rectanglelefttoright: 6,
  windleft: 6,
  testcut: 6,
  rectanglestripdowntoup: 7,
  verblind: 8,
  cutver: 9,
  moya: 10,
  gunya: 10,
  gunyatuyo: 10,
  magic: 10,
  fire: 10,
  blackfire: 10,
  clash: 10,
  damage: 10,
  paper: 10,
  moza: 11,
  mozafade: 11,
  mezo: 11,
  noise: 11,
  polka02: 11,
  polka04: 11,
  noiseuzumaki: 12,
  uzumaki: 12,
  uzumakibig: 12,
  guruguru: 12,
  unguruguru: 12,
  sazanami: 13,
  rectanglestriplefttoright: 14,
  rectanglestriprighttoleft: 15,
  rectanglestripuptodown: 16,
  circleout: 17,
  loveheartout: 41,
  heartout: 41,
  heartoutbig: 41,
  heartoutsmall: 41,
  simpleheartout: 41,
  square: 18,
  diaout: 19,
  squaredia: 19,
  cutside: 20,
  cutacross: 20,
  lineacross: 20,
  lineacrossbig: 20,
  sideblind: 21,
  rollright: 22,
  rollflashright: 22,
  windmill: 22,
  rollleft: 23,
  leftuptorightdown: 24,
  leftdowntorightup: 25,
  rightuptoleftdown: 26,
  rightdowntoleftup: 27,
  v: 28,
  unv: 29,
  checkleft: 30,
  checkleftsmall: 30,
  checkright: 31,
  checkrightsmall: 31,
  uncheckleft: 32,
  uncheckleftsmall: 32,
  uncheckright: 33,
  uncheckrightsmall: 33,
  sidestripe: 34,
  verstripe: 35,
  crossstripe: 36,
  unsquare: 37,
  unsquaredia: 38,
  polka01: 39,
  polka03: 39,
  polka05: 39,
  polka06: 39,
  animal: 42,
  animalcross: 42,
  wormeaten: 43,
}

/** Returns whether a wipe pattern name maps to one of the known procedural shader families. */
export function isKnownWipePattern(pattern: string): boolean {
  return pattern.trim().toLowerCase() in PATTERN_TO_ID
}

const WIPE_VERTEX = `
  precision mediump float;
  attribute vec2 aPosition;
  attribute vec2 aUV;

  uniform mat3 uProjectionMatrix;
  uniform mat3 uWorldTransformMatrix;
  uniform mat3 uTransformMatrix;

  varying vec2 vUV;

  void main() {
    vUV = aUV;
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  }
`

// Procedural GLSL mask approximations for FGO's 28 wipe pattern families
// (analytic geometry / value-noise masks and smoothstep edge feathering,
// since Unity asset-bundle wipe mask textures are not fetched at runtime).
const WIPE_FRAGMENT = `
  precision mediump float;
  varying vec2 vUV;

  uniform float uPattern;
  uniform float uRange;
  uniform float uSoftness;
  uniform float uAspect;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    if (uRange <= 0.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    if (uRange >= 1.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    int pat = int(uPattern + 0.5);
    float m = 1.0;

    if (pat == 0) {
      // cinema: top and bottom letterbox bars (~14% top/bottom at range=0.5)
      float edgeY = min(vUV.y, 1.0 - vUV.y);
      m = clamp(edgeY / 0.28, 0.0, 1.0);
    } else if (pat == 1) {
      // circleIn: radial iris / vignette (corners occlude first, center stays open)
      vec2 d = (vUV - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      m = clamp(1.0 - length(d) / maxR, 0.0, 1.0);
    } else if (pat == 2) {
      // openEye: horizontal almond / eyelid framing
      vec2 d = (vUV - 0.5) * 2.0;
      float eyeDist = length(vec2(d.x * 0.65, d.y * 1.35));
      m = clamp(1.0 - eyeDist, 0.0, 1.0);
    } else if (pat == 3) {
      // downToUp: bottom occludes first
      m = 1.0 - vUV.y;
    } else if (pat == 4) {
      // upToDown: top occludes first
      m = vUV.y;
    } else if (pat == 5) {
      // rightToLeft: right occludes first
      m = 1.0 - vUV.x;
    } else if (pat == 6) {
      // leftToRight: left occludes first
      m = vUV.x;
    } else if (pat == 7) {
      // rectangleStripDownToUp: staggered vertical columns wiping bottom-to-top
      float col = floor(vUV.x * 12.0);
      float stagger = hash21(vec2(col, 3.0)) * 0.25;
      m = clamp((1.0 - vUV.y) * 0.75 + stagger, 0.0, 1.0);
    } else if (pat == 8) {
      // verBlind: periodic vertical Venetian blinds
      m = fract(vUV.x * 16.0);
    } else if (pat == 9) {
      // cutVer: left and right edges close toward center
      m = min(vUV.x, 1.0 - vUV.x) * 2.0;
    } else if (pat == 10) {
      // moya: misty organic vignette
      vec2 d = (vUV - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      float radial = 1.0 - length(d) / maxR;
      float n = valueNoise(vUV * 7.0) * 0.6 + valueNoise(vUV * 14.0) * 0.4;
      m = clamp(radial * 0.7 + n * 0.35, 0.0, 1.0);
    } else if (pat == 11) {
      // moza: blocky mosaic tile mask
      vec2 cell = floor(vUV * vec2(24.0, 14.0));
      m = hash21(cell);
    } else if (pat == 12) {
      // noiseUzumaki: spiral vortex occlusion
      vec2 d = (vUV - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      float dist = length(d) / maxR;
      float angle = atan(d.y, d.x);
      float spiral = fract(angle / 6.2831853 + dist * 2.5);
      m = clamp((1.0 - dist) * 0.6 + spiral * 0.4, 0.0, 1.0);
    } else if (pat == 13) {
      // sazanami: horizontal ripple wave mask
      float wave = 0.5 + 0.5 * sin(vUV.y * 28.0 + sin(vUV.x * 10.0) * 2.0);
      m = clamp(vUV.y * 0.7 + wave * 0.3, 0.0, 1.0);
    } else if (pat == 14) {
      // rectangleStripLeftToRight: staggered horizontal rows wiping left-to-right
      float row = floor(vUV.y * 6.0);
      float stagger = (row / 5.0) * 0.25;
      m = clamp(vUV.x * 0.75 + stagger, 0.0, 1.0);
    } else if (pat == 15) {
      // rectangleStripRightToLeft: staggered horizontal rows wiping right-to-left
      float row = floor(vUV.y * 6.0);
      float stagger = (row / 5.0) * 0.25;
      m = clamp((1.0 - vUV.x) * 0.75 + stagger, 0.0, 1.0);
    } else if (pat == 16) {
      // rectangleStripUpToDown: staggered vertical columns wiping top-to-bottom
      float col = floor(vUV.x * 12.0);
      float stagger = hash21(vec2(col, 7.0)) * 0.25;
      m = clamp(vUV.y * 0.75 + stagger, 0.0, 1.0);
    } else if (pat == 17) {
      // circleOut / loveHeartOut: expanding circle outward from center
      vec2 d = (vUV - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      m = clamp(length(d) / maxR, 0.0, 1.0);
    } else if (pat == 18) {
      // square: expanding square outward from center
      vec2 d = abs(vUV - 0.5) * 2.0;
      m = clamp(max(d.x, d.y), 0.0, 1.0);
    } else if (pat == 19) {
      // diaOut / squareDia: expanding diamond outward from center
      vec2 d = abs(vUV - 0.5);
      m = clamp(d.x + d.y, 0.0, 1.0);
    } else if (pat == 20) {
      // cutSide: left and right curtains closing symmetrically toward center
      m = min(vUV.x, 1.0 - vUV.x) * 2.0;
    } else if (pat == 21) {
      // sideBlind: vertical Venetian blinds closing horizontally
      m = fract(vUV.x * 8.0);
    } else if (pat == 22) {
      // rollRight: clockwise radial sweep from 12 o'clock
      vec2 d = vUV - 0.5;
      float angle = atan(d.x, -d.y);
      m = fract(angle / 6.2831853);
    } else if (pat == 23) {
      // rollLeft: counter-clockwise radial sweep from 12 o'clock
      vec2 d = vUV - 0.5;
      float angle = atan(-d.x, -d.y);
      m = fract(angle / 6.2831853);
    } else if (pat == 24) {
      // leftUpToRightDown: diagonal sweep from top-left
      m = clamp((vUV.x + vUV.y) * 0.5, 0.0, 1.0);
    } else if (pat == 25) {
      // leftDownToRightUp: diagonal sweep from bottom-left
      m = clamp((vUV.x + (1.0 - vUV.y)) * 0.5, 0.0, 1.0);
    } else if (pat == 26) {
      // rightUpToLeftDown: diagonal sweep from top-right
      m = clamp(((1.0 - vUV.x) + vUV.y) * 0.5, 0.0, 1.0);
    } else if (pat == 27) {
      // rightDownToLeftUp: diagonal sweep from bottom-right
      m = clamp(((1.0 - vUV.x) + (1.0 - vUV.y)) * 0.5, 0.0, 1.0);
    } else if (pat == 28) {
      // V: downward-pointing chevron sweep
      m = clamp(vUV.y * 0.65 + abs(vUV.x - 0.5) * 0.7, 0.0, 1.0);
    } else if (pat == 29) {
      // unV: upward-pointing inverted chevron sweep
      m = clamp((1.0 - vUV.y) * 0.65 + abs(vUV.x - 0.5) * 0.7, 0.0, 1.0);
    } else if (pat == 30) {
      // checkLeft / checkLeftSmall: checkerboard cells sweeping left-to-right
      vec2 g = floor(vUV * vec2(16.0, 9.0));
      float checker = mod(g.x + g.y, 2.0) * 0.16;
      m = clamp(vUV.x * 0.84 + checker, 0.0, 1.0);
    } else if (pat == 31) {
      // checkRight / checkRightSmall: checkerboard cells sweeping right-to-left
      vec2 g = floor(vUV * vec2(16.0, 9.0));
      float checker = mod(g.x + g.y, 2.0) * 0.16;
      m = clamp((1.0 - vUV.x) * 0.84 + checker, 0.0, 1.0);
    } else if (pat == 32) {
      // unCheckLeft / unCheckLeftSmall: inverted checkerboard stagger left-to-right
      vec2 g = floor(vUV * vec2(16.0, 9.0));
      float checker = (1.0 - mod(g.x + g.y, 2.0)) * 0.16;
      m = clamp(vUV.x * 0.84 + checker, 0.0, 1.0);
    } else if (pat == 33) {
      // unCheckRight / unCheckRightSmall: inverted checkerboard stagger right-to-left
      vec2 g = floor(vUV * vec2(16.0, 9.0));
      float checker = (1.0 - mod(g.x + g.y, 2.0)) * 0.16;
      m = clamp((1.0 - vUV.x) * 0.84 + checker, 0.0, 1.0);
    } else if (pat == 34) {
      // sideStripe: alternating horizontal opposing stripes
      float row = floor(vUV.y * 10.0);
      float dirX = mod(row, 2.0) < 0.5 ? vUV.x : (1.0 - vUV.x);
      m = dirX;
    } else if (pat == 35) {
      // verStripe: alternating vertical opposing stripes
      float col = floor(vUV.x * 16.0);
      float dirY = mod(col, 2.0) < 0.5 ? vUV.y : (1.0 - vUV.y);
      m = dirY;
    } else if (pat == 36) {
      // crossStripe: crisscross horizontal & vertical weave
      float sx = fract(vUV.x * 12.0);
      float sy = fract(vUV.y * 7.0);
      m = clamp(min(abs(sx - 0.5), abs(sy - 0.5)) * 2.0, 0.0, 1.0);
    } else if (pat == 37) {
      // unSquare: inward square iris closing toward center
      vec2 d = abs(vUV - 0.5) * 2.0;
      m = clamp(1.0 - max(d.x, d.y), 0.0, 1.0);
    } else if (pat == 38) {
      // unSquareDia: inward diamond iris closing toward center
      vec2 d = abs(vUV - 0.5);
      m = clamp(1.0 - (d.x + d.y), 0.0, 1.0);
    } else if (pat == 39) {
      // polka01 / polka03 / polka05 / polka06: tiled polka-dot grid
      vec2 cellUV = fract(vUV * vec2(12.0, 7.0)) - 0.5;
      m = clamp(length(cellUV) * 1.41421356, 0.0, 1.0);
    } else if (pat == 40 || pat == 41) {
      // Heart silhouette wipe (40 = inward loveHeartIn/simpleHeartIn, 41 = outward heartOut*)
      vec2 p = (vUV - vec2(0.5, 0.44)) * vec2(uAspect * 1.35, -1.35);
      p.x = abs(p.x);
      float heart = p.y - sqrt(max(0.0, p.x)) * 0.55;
      float r = length(vec2(p.x, heart)) * 1.15;
      float clamped = clamp(r, 0.0, 1.0);
      m = pat == 40 ? 1.0 - clamped : clamped;
    } else if (pat == 42) {
      // animal / animalCross: organic paw/petal clusters
      vec2 cell = fract(vUV * vec2(8.0, 5.0)) - 0.5;
      float pad = length(cell * vec2(1.0, 1.15));
      m = clamp(pad * 1.3 + valueNoise(vUV * 6.0) * 0.2, 0.0, 1.0);
    } else if (pat == 43) {
      // wormEaten: multi-scale organic erosion holes
      float n1 = valueNoise(vUV * 9.0);
      float n2 = valueNoise(vUV * 21.0);
      m = clamp(n1 * 0.65 + n2 * 0.35, 0.0, 1.0);
    } else {
      vec2 d = (vUV - 0.5) * vec2(uAspect, 1.0);
      float maxR = length(vec2(0.5 * uAspect, 0.5));
      m = clamp(1.0 - length(d) / maxR, 0.0, 1.0);
    }

    float feather = clamp(uSoftness * 0.25, 0.0005, 0.45);
    float alpha = 1.0 - smoothstep(uRange - feather, uRange + feather, m);
    gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
  }
`

export function hasWipePattern(pattern: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    PATTERN_TO_ID,
    pattern.trim().toLowerCase(),
  )
}

export function resolveWipePatternId(pattern: string): number {
  const key = pattern.trim().toLowerCase()
  return PATTERN_TO_ID[key] ?? PATTERN_TO_ID.circlein
}

/**
 * WebGL2 full-stage wipe overlay rendered via a single-pass PixiJS v8 `Mesh` shader.
 * Sits in `effectLayer` (above background/characters, below `fadeLayer`) so
 * `[fadein]` / `[fadeout]` composite cleanly over active `[wipeFilter]` masks.
 */
export class WipeOverlay {
  readonly mesh: Mesh<MeshGeometry, Shader>
  private readonly geometry: MeshGeometry
  private readonly shader: Shader
  private state: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  constructor(width: number, height: number) {
    this.geometry = new MeshGeometry({
      positions: new Float32Array([0, 0, width, 0, width, height, 0, height]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    })

    this.shader = Shader.from({
      gl: {
        vertex: WIPE_VERTEX,
        fragment: WIPE_FRAGMENT,
      },
      resources: {
        wipeUniforms: {
          uPattern: { value: 0, type: 'f32' },
          uRange: { value: 0, type: 'f32' },
          uSoftness: { value: 0, type: 'f32' },
          uAspect: { value: width / height, type: 'f32' },
        },
      },
    })

    this.mesh = new Mesh({
      geometry: this.geometry,
      shader: this.shader,
      label: 'wipeOverlay',
    })
    this.mesh.visible = false
  }

  resize(width: number, height: number): void {
    const posAttr = this.geometry.getAttribute('aPosition')
    const data = posAttr.buffer.data as Float32Array
    data[0] = 0
    data[1] = 0
    data[2] = width
    data[3] = 0
    data[4] = width
    data[5] = height
    data[6] = 0
    data[7] = height
    posAttr.buffer.update()

    const uniforms = this.shader.resources.wipeUniforms.uniforms as {
      uAspect: number
    }
    uniforms.uAspect = width / height
  }

  setFilter(pattern: string, range: number, softness: number): void {
    const clampedRange = Math.max(0, Math.min(1, Number.isFinite(range) ? range : 0))
    const clampedSoftness = Math.max(0, Number.isFinite(softness) ? softness : 0)
    const active = clampedRange > 0

    const uniforms = this.shader.resources.wipeUniforms.uniforms as {
      uPattern: number
      uRange: number
      uSoftness: number
    }
    uniforms.uPattern = resolveWipePatternId(pattern)
    uniforms.uRange = clampedRange
    uniforms.uSoftness = clampedSoftness

    this.mesh.visible = active
    this.state = {
      active,
      pattern: active ? pattern : null,
      range: clampedRange,
      softness: clampedSoftness,
    }
  }

  clear(): void {
    const uniforms = this.shader.resources.wipeUniforms.uniforms as {
      uRange: number
    }
    uniforms.uRange = 0
    this.mesh.visible = false
    this.state = {
      active: false,
      pattern: null,
      range: 0,
      softness: 0,
    }
  }

  getState(): WipeState {
    return { ...this.state }
  }

  destroy(): void {
    this.mesh.destroy()
    this.geometry.destroy()
    this.shader.destroy()
  }
}

/**
 * Coordinates `[wipeFilter]`, `[wipeout]`, `[wipein]`, and `[wipeOff]` state,
 * animation tweens, and the underlying WebGL2 `WipeOverlay` mesh.
 */
export class WipeLayer implements StageLayer {
  private overlay: WipeOverlay | null = null
  private activeTween: Tween | null = null
  private wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  mount(effectLayer: Container, width: number, height: number): void {
    const overlay = new WipeOverlay(width, height)
    if (this.wipeState.active && this.wipeState.pattern) {
      overlay.setFilter(
        this.wipeState.pattern,
        this.wipeState.range,
        this.wipeState.softness,
      )
    }
    effectLayer.addChild(overlay.mesh)
    this.overlay = overlay
  }

  resize(width: number, height: number): void {
    this.overlay?.resize(width, height)
  }

  setWipeFilter(pattern: string, range: number, softness: number): void {
    this.cancelTween()
    const clampedRange = Math.max(0, Math.min(1, Number.isFinite(range) ? range : 0))
    const clampedSoftness = Math.max(0, Number.isFinite(softness) ? softness : 0)
    const active = clampedRange > 0
    this.wipeState = {
      active,
      pattern: active ? pattern : null,
      range: clampedRange,
      softness: clampedSoftness,
      direction: null,
      transitioning: false,
      progress: 1,
    }
    this.overlay?.setFilter(pattern, clampedRange, clampedSoftness)
  }

  startWipe(options: StageWipeOptions): WaitHandle {
    const {
      pattern,
      direction,
      durationSec,
      softness = 1,
      instant = false,
    } = options
    const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
    const safeSoftness = Math.max(0, Number.isFinite(softness) ? softness : 1)

    this.cancelTween()

    if (instant || safeDuration <= 0) {
      const finalRange = direction === 'out' ? 1 : 0
      if (this.overlay) {
        if (finalRange > 0) {
          this.overlay.setFilter(pattern, finalRange, safeSoftness)
        } else {
          this.overlay.clear()
        }
      }
      this.wipeState = {
        active: finalRange > 0,
        pattern: finalRange > 0 ? pattern : null,
        range: finalRange,
        softness: safeSoftness,
        direction,
        transitioning: false,
        progress: 1,
      }
      return resolvedWaitHandle()
    }

    const startRange = direction === 'out' ? 0 : 1
    if (this.overlay) {
      if (startRange > 0) {
        this.overlay.setFilter(pattern, startRange, safeSoftness)
      } else {
        this.overlay.clear()
      }
    }
    this.wipeState = {
      active: true,
      pattern,
      range: startRange,
      softness: safeSoftness,
      direction,
      transitioning: true,
      progress: 0,
    }

    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (progress) => {
        const range = direction === 'out' ? progress : 1 - progress
        if (this.overlay) {
          if (range > 0) {
            this.overlay.setFilter(pattern, range, safeSoftness)
          } else {
            this.overlay.clear()
          }
        }
        const stillActive = progress < 1 || range > 0
        this.wipeState = {
          active: stillActive,
          pattern: stillActive ? pattern : null,
          range,
          softness: safeSoftness,
          direction,
          transitioning: progress < 1,
          progress,
        }
      },
      onComplete: () => {
        if (this.activeTween === tween) {
          this.activeTween = null
        }
      },
    })
    this.activeTween = tween
    return tween.toWaitHandle()
  }

  update(dtSec: number): void {
    this.activeTween?.step(dtSec)
  }

  private cancelTween(): void {
    if (this.activeTween) {
      this.activeTween.cancel()
      this.activeTween = null
    }
  }

  clearWipe(): void {
    this.cancelTween()
    this.wipeState = {
      active: false,
      pattern: null,
      range: 0,
      softness: 0,
      direction: null,
      transitioning: false,
      progress: 1,
    }
    this.overlay?.clear()
  }

  getWipeState(): WipeState {
    return { ...this.wipeState }
  }

  clear(): void {
    this.clearWipe()
  }

  destroy(): void {
    this.cancelTween()
    if (this.overlay) {
      this.overlay.destroy()
      this.overlay = null
    }
  }
}
