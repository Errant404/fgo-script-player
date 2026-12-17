import {
  Container,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js'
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
  renderTexture: RenderTexture | null
  croppedTexture: Texture | null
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
 * Shared FGO CharaFigure sprite layout used by both `CharacterLayer` and
 * `CommunicationLayer`. Applies `svtScript.offsetX` (+right), `svtScript.offsetY`
 * (+up), `svtScript.scale` (`<= 0` -> `1.0`), and 2048x2048 HD normalization while
 * preserving native 1x scale for 2048x768 wide CharaFigure bodies.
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
  // Use (0, 0) anchor with explicit pivot so svtScript offsetX/offsetY
  // apply cleanly in texture space without double-offsetting.
  sprite.anchor.set(0, 0)
  const texW = sprite.texture.width || STAGE_WIDTH_STANDARD
  const texH = sprite.texture.height || BASE_FIGURE_HEIGHT - DEFAULT_FACE_SIZE
  const offsetX = svtScript?.offsetX ?? 0
  const offsetY = applyOffsetY ? (svtScript?.offsetY ?? 0) : 0
  // FGO svtScript offsetX (+right) and offsetY (+up) shift the figure relative to stage origin.
  sprite.pivot.set(texW / 2 - offsetX, offsetY)
  // Normalize 2048x2048 HD figures into 1024x1024 logical coordinates while
  // preserving native 1x scale for 2048x768 wide CharaFigure bodies.
  const baseScale =
    texW > STAGE_WIDTH_STANDARD && texH > STAGE_WIDTH_STANDARD
      ? STAGE_WIDTH_STANDARD / texW
      : 1
  // svtScript.scale <= 0 means default 1.0 in FGO mstSvtScript data.
  const svtScale = svtScript && svtScript.scale > 0 ? svtScript.scale : 1
  sprite.scale.set(baseScale * scale * svtScale)
  // FGO Unity coords: origin at stage horizontal center, +X right, +Y up.
  sprite.x = stageCenterX + x + shakeOffsetX
  sprite.y = -y + shakeOffsetY
}

/**
 * Shared FGO `*_merged.png` body + expression face GPU compositor used by both
 * `CharacterLayer` and `CommunicationLayer`.
 *
 * Crops the top `texW x (1024 - faceH)` body region (e.g. `768` for standard `256px`
 * faces across both `1024`-wide and `2048`-wide figures) and stamps the 1-indexed
 * `(faceW x faceH)` grid cell below `y = bodyH` at native `(svtScript.faceX, faceY)`
 * into a per-slot `RenderTexture`. When `svtScript` or its `faceX`/`faceY` is absent,
 * face stamping is cleanly skipped while still cropping out the bottom expression strip.
 */
export function composeCharaFigureTexture(
  state: CharaFigureCompositeState,
  targetSprite: Sprite,
  renderer: Renderer | null,
): void {
  const src = state.sourceTexture
  const texW = src.width || STAGE_WIDTH_STANDARD
  const texH = src.height || STAGE_WIDTH_STANDARD
  const { faceW, faceH } = resolveFaceDimensions(state.svtScript)
  const bodyH = Math.min(Math.max(1, BASE_FIGURE_HEIGHT - faceH), texH)
  const hasFaceSheet = texH > bodyH

  if (!hasFaceSheet) {
    if (state.renderTexture) {
      state.renderTexture.destroy(true)
      state.renderTexture = null
    }
    if (state.croppedTexture) {
      state.croppedTexture.destroy(false)
      state.croppedTexture = null
    }
    targetSprite.texture = src
    return
  }

  if (!renderer) {
    if (state.renderTexture) {
      state.renderTexture.destroy(true)
      state.renderTexture = null
    }
    state.croppedTexture?.destroy(false)
    state.croppedTexture = new Texture({
      source: src.source,
      frame: new Rectangle(0, 0, texW, bodyH),
    })
    targetSprite.texture = state.croppedTexture
    return
  }

  if (state.croppedTexture) {
    state.croppedTexture.destroy(false)
    state.croppedTexture = null
  }

  if (
    !state.renderTexture ||
    state.renderTexture.width !== texW ||
    state.renderTexture.height !== bodyH
  ) {
    state.renderTexture?.destroy(true)
    state.renderTexture = RenderTexture.create({
      width: texW,
      height: bodyH,
      resolution: 1,
    })
  }

  const composeRoot = new Container()
  const bodyTex = new Texture({
    source: src.source,
    frame: new Rectangle(0, 0, texW, bodyH),
  })
  const bodySprite = new Sprite(bodyTex)
  composeRoot.addChild(bodySprite)

  let faceTex: Texture | null = null
  const svt = state.svtScript
  if (
    state.face >= 1 &&
    svt &&
    typeof svt.faceX === 'number' &&
    Number.isFinite(svt.faceX) &&
    typeof svt.faceY === 'number' &&
    Number.isFinite(svt.faceY)
  ) {
    const cols = Math.max(1, Math.floor(STAGE_WIDTH_STANDARD / faceW))
    const idx = state.face - 1
    const sx = (idx % cols) * faceW
    const sy = bodyH + Math.floor(idx / cols) * faceH

    if (sx + faceW <= texW && sy + faceH <= texH) {
      faceTex = new Texture({
        source: src.source,
        frame: new Rectangle(sx, sy, faceW, faceH),
      })
      const faceSprite = new Sprite(faceTex)
      faceSprite.x = Math.round(svt.faceX)
      faceSprite.y = Math.round(svt.faceY)
      composeRoot.addChild(faceSprite)
    }
  }

  renderer.render({
    container: composeRoot,
    target: state.renderTexture,
    clear: true,
  })

  targetSprite.texture = state.renderTexture
  composeRoot.destroy({ children: true })
  bodyTex.destroy(false)
  faceTex?.destroy(false)
}
