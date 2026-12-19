import { Rectangle, type Sprite, Texture } from 'pixi.js'
import {
  BASE_FIGURE_HEIGHT,
  DEFAULT_FACE_SIZE,
  STAGE_WIDTH_STANDARD,
} from '../../core/constants.ts'
import type { SvtScriptMeta } from '../../core/types.ts'

export interface CharaFigureCompositeState {
  sourceTexture: Texture
  svtScript: SvtScriptMeta | null
  face: number
  composedTexture: Texture | null
  composedOwnsSource: boolean
}

export interface CharaFigureLayoutOptions {
  stageCenterX: number
  x: number
  y: number
  scale: number
  svtScript: SvtScriptMeta | null
  /**
   * Whether to apply `svtScript.offsetY` upward shift. Defaults to `true` for
   * full-body `CharacterLayer` sprites; `CommunicationLayer` passes `false`
   * because communication bust `*_merged.png` textures already have their head
   * baked near the top of the frame (`faceY ≈ 21..28`).
   */
  applyOffsetY?: boolean
  shakeOffsetX?: number
  shakeOffsetY?: number
}

export interface CharaFigureFaceRect {
  sx: number
  sy: number
  sw: number
  sh: number
  dx: number
  dy: number
  clearW: number
  clearH: number
}

export interface CharaFigureLayoutSpec {
  bodyW: number
  bodyH: number
  hasFaceSheet: boolean
  baseScale: number
  faceRect: CharaFigureFaceRect | null
}

/**
 * Resolves the `(faceW, faceH)` expression grid cell dimensions from
 * `mstSvtScript` metadata, defaulting to FGO's standard `256x256` cell size.
 */
export function resolveFaceDimensions(svtScript: SvtScriptMeta | null): {
  faceW: number
  faceH: number
} {
  const fallback =
    svtScript && svtScript.faceSize > 0 ? svtScript.faceSize : DEFAULT_FACE_SIZE
  const faceW =
    svtScript?.faceWidth && svtScript.faceWidth > 0
      ? svtScript.faceWidth
      : fallback
  const faceH =
    svtScript?.faceHeight && svtScript.faceHeight > 0
      ? svtScript.faceHeight
      : fallback
  return { faceW, faceH }
}

/**
 * Detects tall 2048px-wide native 1x FGO `*_merged.png` canvases (e.g.
 * `1098312520_merged.png` `2048x2560` or bottom-trimmed `1098312530_merged.png`
 * `2048x1120`) whose body occupies up to `2048x2048` instead of `texW x 768`.
 * Strictly gated on `texW >= 2048` so `1024`-wide oversized-`faceSizeRect`
 * sheets (`faceH = 512..1024`) are never misclassified as 2048px-tall bodies.
 */
export function isTallFigureCanvas(
  texW: number,
  texH: number,
  faceH: number,
  svtScript: SvtScriptMeta | null,
): boolean {
  if (texW < BASE_FIGURE_HEIGHT * 2 || texH <= BASE_FIGURE_HEIGHT) return false
  const standardBodyH = BASE_FIGURE_HEIGHT - DEFAULT_FACE_SIZE // 768
  const faceBottom =
    svtScript?.faceY !== undefined ? svtScript.faceY + faceH : 0
  const offsetY = svtScript?.offsetY ?? 0
  return faceBottom > standardBodyH || offsetY >= 500
}

/**
 * Pure geometry resolver for all FGO / Atlas Academy `*_merged.png` figure sheets:
 * - Standard (`1024x768` body + `256x256` face rows)
 * - Wide (`2048x768` body + `256x256` face rows)
 * - Tall native 1x (`2048x2048` body + face rows, including bottom-trimmed sheets)
 * - Oversized `faceSizeRect` (`faceH > 256`: `1024x1024` body + `1024px` paged faces)
 * - Bottom-trimmed trailing transparent rows on the final expression row
 */
export function resolveCharaFigureLayout(
  texW: number,
  texH: number,
  svtScript: SvtScriptMeta | null,
  face: number,
): CharaFigureLayoutSpec {
  const { faceW, faceH } = resolveFaceDimensions(svtScript)
  const tallNative = isTallFigureCanvas(texW, texH, faceH, svtScript)
  const bodyH = tallNative
    ? Math.min(BASE_FIGURE_HEIGHT * 2, texH)
    : faceH > DEFAULT_FACE_SIZE
      ? Math.min(BASE_FIGURE_HEIGHT, texH)
      : Math.min(Math.max(1, BASE_FIGURE_HEIGHT - faceH), texH)
  const hasFaceSheet = texH > bodyH
  const baseScale =
    !tallNative && texW > STAGE_WIDTH_STANDARD && bodyH > STAGE_WIDTH_STANDARD
      ? STAGE_WIDTH_STANDARD / texW
      : 1

  let faceRect: CharaFigureFaceRect | null = null
  if (
    hasFaceSheet &&
    face >= 1 &&
    svtScript &&
    typeof svtScript.faceX === 'number' &&
    Number.isFinite(svtScript.faceX) &&
    typeof svtScript.faceY === 'number' &&
    Number.isFinite(svtScript.faceY)
  ) {
    const cols = Math.max(1, Math.floor(STAGE_WIDTH_STANDARD / faceW))
    const idx = face - 1
    let sx: number
    let sy: number
    if (faceH > DEFAULT_FACE_SIZE) {
      const rowsPerPage = Math.max(1, Math.floor(BASE_FIGURE_HEIGHT / faceH))
      const facesPerPage = cols * rowsPerPage
      const pageIndex = Math.floor(idx / facesPerPage)
      const localIdx = idx % facesPerPage
      sx = (localIdx % cols) * faceW
      sy =
        bodyH +
        pageIndex * BASE_FIGURE_HEIGHT +
        Math.floor(localIdx / cols) * faceH
    } else {
      sx = (idx % cols) * faceW
      sy = bodyH + Math.floor(idx / cols) * faceH
    }

    if (sx + faceW <= texW && sy < texH) {
      faceRect = {
        sx,
        sy,
        sw: faceW,
        sh: Math.min(faceH, texH - sy),
        dx: Math.round(svtScript.faceX),
        dy: Math.round(svtScript.faceY),
        clearW: faceW,
        clearH: faceH,
      }
    }
  }

  return { bodyW: texW, bodyH, hasFaceSheet, baseScale, faceRect }
}

/** Disposes any composed texture owned by `state` (canvas source or sub-rect view). */
export function disposeComposedTexture(
  state: Pick<CharaFigureCompositeState, 'composedTexture' | 'composedOwnsSource'>,
): void {
  if (state.composedTexture) {
    state.composedTexture.destroy(state.composedOwnsSource)
    state.composedTexture = null
    state.composedOwnsSource = false
  }
}

function isDrawableResource(resource: unknown): resource is CanvasImageSource {
  if (!resource || typeof document === 'undefined') return false
  if (typeof ImageBitmap !== 'undefined' && resource instanceof ImageBitmap) {
    return true
  }
  if (
    typeof HTMLImageElement !== 'undefined' &&
    resource instanceof HTMLImageElement
  ) {
    return true
  }
  if (
    typeof HTMLCanvasElement !== 'undefined' &&
    resource instanceof HTMLCanvasElement
  ) {
    return true
  }
  return false
}

/**
 * Shared FGO CharaFigure sprite layout used by both `CharacterLayer` and
 * `CommunicationLayer`. Applies `svtScript.offsetX` (+right), `svtScript.offsetY`
 * (+up), `svtScript.scale` (`<= 0` -> `1.0`), and layout `baseScale`.
 */
export function layoutCharaFigureSprite(
  sprite: Sprite,
  options: CharaFigureLayoutOptions,
): void {
  const {
    stageCenterX,
    x,
    y,
    scale,
    svtScript,
    applyOffsetY = true,
    shakeOffsetX = 0,
    shakeOffsetY = 0,
  } = options
  sprite.anchor.set(0, 0)
  const texW = sprite.texture.width || STAGE_WIDTH_STANDARD
  const texH = sprite.texture.height || BASE_FIGURE_HEIGHT - DEFAULT_FACE_SIZE
  const offsetX = svtScript?.offsetX ?? 0
  const offsetY = applyOffsetY ? (svtScript?.offsetY ?? 0) : 0
  sprite.pivot.set(texW / 2 - offsetX, offsetY)

  const { faceH } = resolveFaceDimensions(svtScript)
  const tallNative = isTallFigureCanvas(texW, texH, faceH, svtScript)
  const baseScale =
    !tallNative && texW > STAGE_WIDTH_STANDARD && texH > STAGE_WIDTH_STANDARD
      ? STAGE_WIDTH_STANDARD / texW
      : 1
  const svtScale = svtScript && svtScript.scale > 0 ? svtScript.scale : 1
  sprite.scale.set(baseScale * scale * svtScale)
  sprite.x = stageCenterX + x + shakeOffsetX
  sprite.y = -y + shakeOffsetY
}

/**
 * Single-path FGO `*_merged.png` body + expression compositor.
 *
 * In browsers, composites on a reusable per-slot 2D `<canvas>` wrapped in a
 * PixiJS v8 `Texture` (`source.update()`), so raw multi-page `*_merged.png`
 * sheets (up to `1024x13056`) are never uploaded to WebGL VRAM and never hit
 * GPU `MAX_TEXTURE_SIZE`. In headless Node tests without `document`, falls back
 * to a lightweight `Rectangle` sub-texture view.
 */
export function composeCharaFigureTexture(
  state: CharaFigureCompositeState,
  targetSprite: Sprite,
): void {
  const src = state.sourceTexture
  const texW = src.width || STAGE_WIDTH_STANDARD
  const texH = src.height || STAGE_WIDTH_STANDARD
  const layout = resolveCharaFigureLayout(texW, texH, state.svtScript, state.face)

  if (!layout.hasFaceSheet) {
    disposeComposedTexture(state)
    targetSprite.texture = src
    return
  }

  const resource = src.source?.resource
  if (isDrawableResource(resource)) {
    let canvas: HTMLCanvasElement
    let composed: Texture
    const existing = state.composedTexture
    if (
      existing &&
      state.composedOwnsSource &&
      existing.width === layout.bodyW &&
      existing.height === layout.bodyH &&
      existing.source.resource instanceof HTMLCanvasElement
    ) {
      canvas = existing.source.resource
      composed = existing
    } else {
      disposeComposedTexture(state)
      canvas = document.createElement('canvas')
      canvas.width = layout.bodyW
      canvas.height = layout.bodyH
      composed = Texture.from(canvas)
      state.composedTexture = composed
      state.composedOwnsSource = true
    }

    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.clearRect(0, 0, layout.bodyW, layout.bodyH)
      ctx.drawImage(
        resource,
        0,
        0,
        layout.bodyW,
        layout.bodyH,
        0,
        0,
        layout.bodyW,
        layout.bodyH,
      )
      const f = layout.faceRect
      if (f) {
        // FGO UIFigureRender replaces (not alpha-blends) the face rectangle.
        ctx.clearRect(f.dx, f.dy, f.clearW, f.clearH)
        ctx.drawImage(resource, f.sx, f.sy, f.sw, f.sh, f.dx, f.dy, f.sw, f.sh)
      }
      composed.source.update()
      targetSprite.texture = composed
      return
    }
  }

  // Headless / synthetic-texture fallback (e.g. Node vitest without Canvas 2D)
  disposeComposedTexture(state)
  state.composedTexture = new Texture({
    source: src.source,
    frame: new Rectangle(0, 0, layout.bodyW, layout.bodyH),
  })
  state.composedOwnsSource = false
  targetSprite.texture = state.composedTexture
}
