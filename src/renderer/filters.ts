import {
  BlurFilter,
  ColorMatrixFilter,
  Filter,
  Texture,
  defaultFilterVert,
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
uniform float uOffsetPx;

void main(void) {
  float dx = uOffsetPx * uInputSize.z;
  vec4 r = texture(uTexture, vTextureCoord + vec2(dx, 0.0));
  vec4 g = texture(uTexture, vTextureCoord);
  vec4 b = texture(uTexture, vTextureCoord - vec2(dx, 0.0));
  finalColor = vec4(r.r, g.g, b.b, g.a);
}
`;

export function createAberrationFilter(offsetPx = 5): Filter {
  return Filter.from({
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
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uSpriteRect;
uniform vec2 uRotCosSin;
uniform vec4 uEdgeColor;
uniform float uEdgeWidth;
uniform float uAlpha;

void main(void) {
  // Exact stage-space pixel coordinate -> inverse-rotated [0, 1] sprite UV
  // uSpriteRect = (centerX, centerY, width, height); uRotCosSin = (cos(rot), sin(rot))
  vec2 stagePos = uOutputFrame.xy + vTextureCoord * uInputSize.xy;
  vec2 rel = stagePos - uSpriteRect.xy;
  vec2 unrot = vec2(
    rel.x * uRotCosSin.x + rel.y * uRotCosSin.y,
    -rel.x * uRotCosSin.y + rel.y * uRotCosSin.x
  );
  vec2 normUv = unrot / max(uSpriteRect.zw, vec2(1.0)) + vec2(0.5);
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
    vec2 stepUv = vec2(uEdgeWidth) / max(uSpriteRect.zw, vec2(1.0));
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
      float ea = uEdgeColor.a * edgeFactor;
      vec3 srcStraight = src.a > 0.001 ? (src.rgb / src.a) : vec3(0.0);
      vec3 blended = mix(srcStraight, uEdgeColor.rgb, ea);
      float outA = max(src.a, ea * uAlpha) * maskAlpha;
      finalColor = vec4(blended * outA, outA);
      return;
    }
  }

  finalColor = src * maskAlpha;
}
`;

export interface SubCameraMaskFilterHandle {
  filter: Filter;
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
  edgeColor: string
): SubCameraMaskFilterHandle {
  const rgba = new Float32Array(parseRgbaString(edgeColor));
  const filter = Filter.from({
    gl: {
      vertex: defaultFilterVert,
      fragment: SUB_CAMERA_MASK_EDGE_FRAG,
    },
    resources: {
      uMaskTexture: maskTexture.source,
      maskUniforms: {
        uSpriteRect: { value: new Float32Array([0, 0, 1024, 1024]), type: 'vec4<f32>' },
        uRotCosSin: { value: new Float32Array([1, 0]), type: 'vec2<f32>' },
        uEdgeColor: { value: rgba, type: 'vec4<f32>' },
        uEdgeWidth: { value: edgeWidth, type: 'f32' },
        uAlpha: { value: 1, type: 'f32' },
      },
    },
  });

  return {
    filter,
    update(
      nextMask: Texture,
      centerX: number,
      centerY: number,
      spriteWidth: number,
      spriteHeight: number,
      nextEdgeWidth: number,
      nextEdgeColor: string,
      nextAlpha: number,
      rotationRad = 0
    ) {
      filter.resources.uMaskTexture = nextMask.source;
      const uniforms = filter.resources.maskUniforms.uniforms;
      uniforms.uSpriteRect[0] = centerX;
      uniforms.uSpriteRect[1] = centerY;
      uniforms.uSpriteRect[2] = spriteWidth;
      uniforms.uSpriteRect[3] = spriteHeight;
      uniforms.uRotCosSin[0] = Math.cos(rotationRad);
      uniforms.uRotCosSin[1] = Math.sin(rotationRad);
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
    const cm = new ColorMatrixFilter();
    cm.desaturate();
    return cm;
  }
  if (f === 'inversion' || f === 'invert') {
    const cm = new ColorMatrixFilter();
    cm.negative(false);
    return cm;
  }
  if (f === 'sepia') {
    const cm = new ColorMatrixFilter();
    cm.sepia(false);
    return cm;
  }
  if (f === 'darkred') {
    const cm = new ColorMatrixFilter();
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

export function createManagedBlurFilter(): BlurFilter {
  return new BlurFilter({ strength: 0, quality: 3 });
}
