// FGO Unity 16:9 logical stage width (1024x576) and 21:9 fullscreen width (1344x576).
export const STAGE_WIDTH_STANDARD = 1024
export const STAGE_WIDTH_FULLSCREEN = 1344
export const STAGE_HEIGHT = 576

// Standard FGO `Back/` texture height (25px vertical bleed over STAGE_HEIGHT = 576).
export const SCENE_TEXTURE_HEIGHT = 626
export const SCENE_VERTICAL_BLEED_OFFSET =
  (STAGE_HEIGHT - SCENE_TEXTURE_HEIGHT) / 2 // -25px
// FGO `[sceneSet]` sprite local Y offset inside its slot container (scaled by slot.scale).
export const SCENE_SET_CENTER_Y = -200

// FGO standard CharaFigure canvas height (bodyH = 1024 - faceH = 768 for 256px faces).
export const BASE_FIGURE_HEIGHT = 1024
// Standard FGO 1024x1024 `_merged.png` 4x4 expression grid cell size in pixels.
export const DEFAULT_FACE_SIZE = 256

// Atlas Academy public REST API and static asset CDN hosts.
export const ATLAS_API_BASE = 'https://api.atlasacademy.io'
export const ATLAS_STATIC_BASE = 'https://static.atlasacademy.io'
