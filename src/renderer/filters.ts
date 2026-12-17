import {
  BlurFilter,
  ColorMatrixFilter,
  Filter,
  GlProgram,
  Matrix,
  Sprite,
  Texture,
  UniformGroup,
  defaultFilterVert,
  type FilterSystem,
  type RenderSurface,
} from 'pixi.js';

/**
 * Parse FGO silhouette color hex (`RRGGBBAA`, `RRGGBB`, or omitted -> solid black).
 */
export function parseSilhouetteRgba(colorHex?: string): [number, number, number, number] {
  if (!colorHex) return [0, 0, 0, 1];
  const clean = colorHex.replace(/^#/, '');
  if (/^[0-9a-fA-F]{8}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
      parseInt(clean.slice(6, 8), 16) / 255,
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
      1,
    ];
  }
  return [0, 0, 0, 1];
}

/**
 * Parse `rgba(r,g,b,a)` string into normalized `[r, g, b, a]` floats.
 */
export function parseRgbaString(rgba: string): [number, number, number, number] {
  const m = rgba.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return [1, 1, 1, 1];
  return [
    Math.max(0, Math.min(1, parseFloat(m[1]) / 255)),
    Math.max(0, Math.min(1, parseFloat(m[2]) / 255)),
    Math.max(0, Math.min(1, parseFloat(m[3]) / 255)),
    m[4] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[4]))) : 1,
  ];
}

/**
 * Parse `#rrggbb` into 24-bit integer for PixiJS Graphics/tint.
 */
export function parseHexColorInt(hex: string): number {
  const clean = hex.replace(/^#/, '');
  const n = parseInt(clean.slice(0, 6), 16);
  return Number.isFinite(n) ? n : 0x000000;
}

const ABERRATION_FRAG = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform float uOffsetPx;

void main(void) {
  float dx = uOffsetPx * uInputSize.z;
  vec2 rUv = clamp(vTextureCoord + vec2(dx, 0.0), uInputClamp.xy, uInputClamp.zw);
  vec2 bUv = clamp(vTextureCoord - vec2(dx, 0.0), uInputClamp.xy, uInputClamp.zw);
  vec4 r = texture(uTexture, rUv);
  vec4 g = texture(uTexture, vTextureCoord);
  vec4 b = texture(uTexture, bUv);
  float outA = max(max(r.a, g.a), b.a);
  finalColor = vec4(min(vec3(r.r, g.g, b.b), vec3(outA)), outA);
}
`;

export function createAberrationFilter(offsetPx = 5): Filter {
  return Filter.from({
    resolution: 'inherit',
    gl: {
      vertex: defaultFilterVert,
      fragment: ABERRATION_FRAG,
    },
    resources: {
      aberrationUniforms: {
        uOffsetPx: { value: offsetPx, type: 'f32' },
      },
    },
  });
}

const SILHOUETTE_FRAG = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uSilhouetteColor;

void main(void) {
  vec4 src = texture(uTexture, vTextureCoord);
  if (src.a <= 0.001) {
    finalColor = vec4(0.0);
    return;
  }
  vec3 unpremul = src.rgb / src.a;
  // Blend source color toward silhouette tint using silhouette alpha (1.0 = solid silhouette)
  vec3 tinted = mix(unpremul, uSilhouetteColor.rgb, uSilhouetteColor.a);
  finalColor = vec4(tinted * src.a, src.a);
}
`;

export function createSilhouetteFilter(colorHex?: string): Filter {
  const [r, g, b, a] = parseSilhouetteRgba(colorHex);
  return Filter.from({
    resolution: 'inherit',
    gl: {
      vertex: defaultFilterVert,
      fragment: SILHOUETTE_FRAG,
    },
    resources: {
      silhouetteUniforms: {
        uSilhouetteColor: { value: new Float32Array([r, g, b, a]), type: 'vec4<f32>' },
      },
    },
  });
}

const HOLOGRAM_FRAG = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;

void main(void) {
  vec4 src = texture(uTexture, vTextureCoord);
  if (src.a <= 0.001) {
    finalColor = vec4(0.0);
    return;
  }
  vec3 unpremul = src.rgb / src.a;
  float luma = dot(unpremul, vec3(0.299, 0.587, 0.114));
  vec3 cyanTint = mix(unpremul, vec3(0.32, 0.88, 1.0) * (luma * 1.15 + 0.1), 0.62);
  float py = vTextureCoord.y * uInputSize.y;
  float scanline = step(2.0, mod(py, 4.0));
  vec3 finalRgb = mix(cyanTint * 0.72, cyanTint * 1.06, scanline);
  finalColor = vec4(finalRgb * src.a, src.a);
}
`;

export function createHologramFilter(): Filter {
  return Filter.from({
    resolution: 'inherit',
    gl: {
      vertex: defaultFilterVert,
      fragment: HOLOGRAM_FRAG,
    },
  });
}

const SUB_CAMERA_MASK_EDGE_FRAG = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMaskTexture;
uniform mat3 uMaskMatrix;
uniform vec2 uSpriteSize;
uniform vec4 uEdgeColor;
uniform float uEdgeWidth;
uniform float uAlpha;

void main(void) {
  // Exact sprite-local [0, 1] UV computed via PixiJS v8 FilterSystem.calculateSpriteMatrix,
  // invariant across non-final filter chains (subBlur), padding, shake, rotation, and stretch.
  vec2 normUv = (uMaskMatrix * vec3(vTextureCoord, 1.0)).xy;
  if (normUv.x < 0.0 || normUv.x > 1.0 || normUv.y < 0.0 || normUv.y > 1.0) {
    finalColor = vec4(0.0);
    return;
  }

  float maskVal = texture(uMaskTexture, normUv).r;
  float maskAlpha = smoothstep(0.35, 0.65, maskVal);
  if (maskAlpha <= 0.001) {
    finalColor = vec4(0.0);
    return;
  }

  vec4 src = texture(uTexture, vTextureCoord);

  // Draw crisp, gap-free edge border inside mask boundary (2 concentric rings handle wide edgeWidth cleanly)
  if (uEdgeWidth > 0.5 && uEdgeColor.a > 0.01) {
    vec2 stepUv = vec2(uEdgeWidth) / max(uSpriteSize, vec2(1.0));
    float minNeighbor = 1.0;
    for (int ring = 1; ring <= 2; ring++) {
      vec2 rStep = stepUv * (float(ring) * 0.5);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(rStep.x, 0.0), 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv - vec2(rStep.x, 0.0), 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(0.0, rStep.y), 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv - vec2(0.0, rStep.y), 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(rStep.x, rStep.y) * 0.7071, 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(-rStep.x, rStep.y) * 0.7071, 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(rStep.x, -rStep.y) * 0.7071, 0.0, 1.0)).r);
      minNeighbor = min(minNeighbor, texture(uMaskTexture, clamp(normUv + vec2(-rStep.x, -rStep.y) * 0.7071, 0.0, 1.0)).r);
    }
    float edgeFactor = 1.0 - smoothstep(0.35, 0.65, minNeighbor);
    if (edgeFactor > 0.001) {
      float edgeA = uEdgeColor.a * edgeFactor * uAlpha;
      vec4 edgePremul = vec4(uEdgeColor.rgb * edgeA, edgeA);
      vec4 composited = edgePremul + src * (1.0 - edgeA);
      finalColor = composited * maskAlpha;
      return;
    }
  }

  finalColor = src * maskAlpha;
}
`;

export class SubCameraMaskEdgeFilter extends Filter {
  public outputSprite: Sprite | null;

  constructor(
    maskTexture: Texture,
    edgeWidth: number,
    edgeColor: string,
    outputSprite: Sprite | null = null
  ) {
    const rgba = new Float32Array(parseRgbaString(edgeColor));
    const maskUniforms = new UniformGroup({
      uMaskMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
      uSpriteSize: { value: new Float32Array([1024, 1024]), type: 'vec2<f32>' },
      uEdgeColor: { value: rgba, type: 'vec4<f32>' },
      uEdgeWidth: { value: edgeWidth, type: 'f32' },
      uAlpha: { value: 1, type: 'f32' },
    });
    const glProgram = GlProgram.from({
      vertex: defaultFilterVert,
      fragment: SUB_CAMERA_MASK_EDGE_FRAG,
      name: 'sub-camera-mask-edge-filter',
    });
    super({
      glProgram,
      resolution: 'inherit',
      resources: {
        uMaskTexture: maskTexture.source,
        maskUniforms,
      },
    });
    this.outputSprite = outputSprite;
  }

  override apply(
    filterManager: FilterSystem,
    input: Texture,
    output: RenderSurface,
    clearMode: boolean
  ): void {
    if (this.outputSprite) {
      filterManager.calculateSpriteMatrix(
        this.resources.maskUniforms.uniforms.uMaskMatrix as Matrix,
        this.outputSprite
      );
    }
    filterManager.applyFilter(this, input, output, clearMode);
  }
}

export interface SubCameraMaskFilterHandle {
  filter: SubCameraMaskEdgeFilter;
  update: (
    maskTexture: Texture,
    centerX: number,
    centerY: number,
    spriteWidth: number,
    spriteHeight: number,
    edgeWidth: number,
    edgeColor: string,
    alpha: number,
    rotationRad?: number
  ) => void;
}

export function createSubCameraMaskEdgeFilter(
  maskTexture: Texture,
  edgeWidth: number,
  edgeColor: string,
  outputSprite: Sprite | null = null
): SubCameraMaskFilterHandle {
  const filter = new SubCameraMaskEdgeFilter(maskTexture, edgeWidth, edgeColor, outputSprite);

  return {
    filter,
    update(
      nextMask: Texture,
      _centerX: number,
      _centerY: number,
      spriteWidth: number,
      spriteHeight: number,
      nextEdgeWidth: number,
      nextEdgeColor: string,
      nextAlpha: number,
      _rotationRad = 0
    ) {
      filter.resources.uMaskTexture = nextMask.source;
      const uniforms = filter.resources.maskUniforms.uniforms;
      uniforms.uSpriteSize[0] = spriteWidth;
      uniforms.uSpriteSize[1] = spriteHeight;
      const [r, g, b, a] = parseRgbaString(nextEdgeColor);
      uniforms.uEdgeColor[0] = r;
      uniforms.uEdgeColor[1] = g;
      uniforms.uEdgeColor[2] = b;
      uniforms.uEdgeColor[3] = a;
      uniforms.uEdgeWidth = nextEdgeWidth;
      uniforms.uAlpha = Math.max(0, Math.min(1, nextAlpha));
    },
  };
}

/**
 * Create a ColorMatrixFilter configured for a named FGO camera/character filter.
 */
export function buildNamedColorFilter(name: string): ColorMatrixFilter | null {
  const f = name.toLowerCase();
  if (f === 'gray') {
    const cm = new ColorMatrixFilter({ resolution: 'inherit' });
    cm.desaturate();
    return cm;
  }
  if (f === 'inversion' || f === 'invert') {
    const cm = new ColorMatrixFilter({ resolution: 'inherit' });
    cm.negative(false);
    return cm;
  }
  if (f === 'sepia') {
    const cm = new ColorMatrixFilter({ resolution: 'inherit' });
    cm.sepia(false);
    return cm;
  }
  if (f === 'darkred') {
    const cm = new ColorMatrixFilter({ resolution: 'inherit' });
    // Deep crimson tint matching FGO's darkred atmosphere
    cm.matrix = [
      0.95, 0.25, 0.15, 0, 0.04,
      0.08, 0.14, 0.05, 0, 0,
      0.05, 0.05, 0.10, 0, 0,
      0, 0, 0, 1, 0,
    ];
    return cm;
  }
  return null;
}

export function createManagedBlurFilter(repeatEdgePixels = false): BlurFilter {
  const blur = new BlurFilter({
    strength: 0,
    quality: 3,
    resolution: 'inherit',
  });
  blur.repeatEdgePixels = repeatEdgePixels;
  return blur;
}
