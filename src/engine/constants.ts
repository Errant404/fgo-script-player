/**
 * FGO Unity stage geometry, layering, and runtime limits.
 */

// Logical stage dimensions (16:9 standard vs 21:9 fullscreen)
export const STAGE_WIDTH_STANDARD = 1024;
export const STAGE_WIDTH_FULLSCREEN = 1344;
export const STAGE_HEIGHT = 576;
export const STAGE_CENTER_Y = STAGE_HEIGHT / 2;

// Background / sceneSet texture geometry
export const SCENE_TEXTURE_HEIGHT = 626;
export const SCENE_VERTICAL_BLEED_OFFSET = (STAGE_HEIGHT - SCENE_TEXTURE_HEIGHT) / 2; // -25px
/** FGO Unity sceneSet bottom-center baseline Y where scale=1.0 sits vertically centered. */
export const SCENE_SET_CENTER_Y = -200;

// CharaFigure sprite sheet defaults
export const CHARA_FIGURE_DEFAULT_SIZE = 1024;
export const CHARA_FACE_DEFAULT_SIZE = 256;
export const CHARA_FACE_PAGE_SIZE = 1024;

// Equip (Craft Essence) slot layout
export const EQUIP_DISPLAY_WIDTH = 280;
export const EQUIP_DEFAULT_TOP = 60;

// Script coordinate & slot defaults
export const FS_SIDE_OFFSET_X = 150;
export const COMM_CHARA_VERTICAL_OFFSET = -140;
export const COMM_CHARA_ALPHA = 0.9;
export const COMM_CHARA_TRANSITION_SEC = 0.2;
export const COMM_CHARA_DEPTH = 15;
export const EQUIP_DEFAULT_DEPTH = 10;
export const SCENE_SET_DEFAULT_DEPTH = -5;

// Z-index & visual styling constants
export const SLOT_Z_INDEX_BASE = 10;
export const SLOT_Z_INDEX_DEPTH_STEP = 10;
export const SLOT_Z_INDEX_TALKING_BOOST = 2;
export const SLOT_Z_INDEX_EQUIP_OFFSET = 20;
export const SLOT_Z_INDEX_IMAGE_OFFSET = 15;
export const SLOT_CHILD_DEPTH_OFFSET = 0.1;

export const DIMMED_CHARACTER_BRIGHTNESS = 0.62;
export const MAX_BLUR_PX = 12;
export const MAX_TRANSITION_DURATION_SEC = 20;
export const FILTER_TRANSITION_SEC = 0.15;

// Runtime execution limits
export const MAX_WAIT_MS = 6000;
export const COMMIT_FRAME_WAIT_MS = 32;
export const MAX_EXECUTION_STEPS = 4000;
export const PRELOAD_WAIT_TIMEOUT_MS = 8000;
