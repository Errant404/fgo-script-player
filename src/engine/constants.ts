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

/**
 * Default scale for `[imageSet <code> <name> <pos> 1]` under `[enableFullScreen]`.
 * Subsequent `[charaScale]` commands overwrite `slot.scale` normally.
 */
export const IMAGE_FULLSCREEN_DEFAULT_SCALE =
  STAGE_WIDTH_FULLSCREEN / CHARA_FIGURE_DEFAULT_SIZE;

/**
 * Explicit logical dimensions for `Image/` curtain assets under `[enableFullScreen]`.
 * Atlas Academy CDN exports bare 1024x1024 Texture2D PNGs without Unity `UIImageM`
 * prefab dimensions; solid black/white curtains span the widescreen width (1344px)
 * while preserving 1024px vertical height for cinema-bar offsets (`y = ±730..±760`).
 */
export const IMAGE_FULLSCREEN_LOGICAL_SIZE: Record<string, { width: number; height: number }> = {
  back10000: { width: STAGE_WIDTH_FULLSCREEN, height: CHARA_FIGURE_DEFAULT_SIZE },
  back10001: { width: STAGE_WIDTH_FULLSCREEN, height: CHARA_FIGURE_DEFAULT_SIZE },
};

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
// Tie-breaker offsets strictly < SLOT_Z_INDEX_DEPTH_STEP so explicit [charaDepth] always wins
export const SLOT_Z_INDEX_IMAGE_OFFSET = 4;
export const SLOT_Z_INDEX_EQUIP_OFFSET = 6;
export const SLOT_CHILD_DEPTH_OFFSET = 0.1;

export const DIMMED_CHARACTER_BRIGHTNESS = 0.62;

/** Checks whether a character slot code is in a (possibly comma-separated) talkingCode spec (e.g. "B,A"). */
export function isTalkingSlot(talkingCode: string | null, code: string): boolean {
  if (!talkingCode) return false;
  if (talkingCode === code) return true;
  if (!talkingCode.includes(',')) return false;
  return talkingCode.split(',').some((part) => part.trim() === code);
}

/** Removes a faded-out/cleared slot code from a (possibly comma-separated) talkingCode spec. */
export function removeTalkingSlot(talkingCode: string | null, code: string): string | null {
  if (!talkingCode) return null;
  if (talkingCode === code) return null;
  if (!talkingCode.includes(',')) return talkingCode;
  const remaining = talkingCode
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== code);
  return remaining.length > 0 ? remaining.join(',') : null;
}

export function resolveCameraFilterCss(filter: string): string | null {
  switch (filter.toLowerCase()) {
    case 'gray':
      return 'grayscale(1)';
    case 'inversion':
    case 'invert':
      return 'invert(1)';
    case 'darkred':
      return 'sepia(1) saturate(4) hue-rotate(-50deg) brightness(0.6)';
    case 'aberration':
      return 'url(#fgo-aberration)';
    case 'sepia':
      return 'sepia(0.85)';
    default:
      return null;
  }
}
export const FILTER_TRANSITION_SEC = 0.15;

// Runtime execution limits
export const COMMIT_FRAME_WAIT_MS = 32;
export const MAX_EXECUTION_STEPS = 4000;

// Unity Penner easing curves mapped to standard CSS cubic-bezier
const UNITY_EASING_MAP: Record<string, string> = {
  linear: 'linear',
  easeinsine: 'cubic-bezier(0.12, 0, 0.39, 0)',
  easeoutsine: 'cubic-bezier(0.61, 1, 0.88, 1)',
  easeinoutsine: 'cubic-bezier(0.37, 0, 0.63, 1)',
  easeinquad: 'cubic-bezier(0.11, 0, 0.5, 0)',
  easeoutquad: 'cubic-bezier(0.5, 1, 0.89, 1)',
  easeinoutquad: 'cubic-bezier(0.45, 0, 0.55, 1)',
  easeincubic: 'cubic-bezier(0.32, 0, 0.67, 0)',
  easeoutcubic: 'cubic-bezier(0.33, 1, 0.68, 1)',
  easeinoutcubic: 'cubic-bezier(0.65, 0, 0.35, 1)',
  easeinquart: 'cubic-bezier(0.5, 0, 0.75, 0)',
  easeoutquart: 'cubic-bezier(0.25, 1, 0.5, 1)',
  easeinoutquart: 'cubic-bezier(0.76, 0, 0.24, 1)',
  easeinquint: 'cubic-bezier(0.64, 0, 0.78, 0)',
  easeoutquint: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeinoutquint: 'cubic-bezier(0.83, 0, 0.17, 1)',
  easeinexpo: 'cubic-bezier(0.7, 0, 0.84, 0)',
  easeoutexpo: 'cubic-bezier(0.16, 1, 0.3, 1)',
  easeinoutexpo: 'cubic-bezier(0.87, 0, 0.13, 1)',
  easeincirc: 'cubic-bezier(0.55, 0, 1, 0.45)',
  easeoutcirc: 'cubic-bezier(0, 0.55, 0.45, 1)',
  easeinoutcirc: 'cubic-bezier(0.85, 0, 0.15, 1)',
  easeinback: 'cubic-bezier(0.36, 0, 0.66, -0.56)',
  easeoutback: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  easeinoutback: 'cubic-bezier(0.68, -0.6, 0.32, 1.6)',
};

export function resolveEasing(name?: string): string {
  if (!name) return 'ease';
  return UNITY_EASING_MAP[name.toLowerCase()] ?? 'ease';
}

/**
 * Evaluate a Unity Penner easing function at normalized progress t in [0, 1].
 */
export function evaluateEasing(name: string | undefined, rawT: number): number {
  const t = Math.max(0, Math.min(1, rawT));
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const key = (name ?? '').toLowerCase();
  const c1 = 1.70158;
  const c2 = c1 * 1.525;
  const c3 = c1 + 1;
  switch (key) {
    case 'linear':
      return t;
    case 'easeinsine':
      return 1 - Math.cos((t * Math.PI) / 2);
    case 'easeoutsine':
      return Math.sin((t * Math.PI) / 2);
    case 'easeinoutsine':
      return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'easeinquad':
      return t * t;
    case 'easeoutquad':
      return 1 - (1 - t) * (1 - t);
    case 'easeinoutquad':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case 'easeincubic':
      return t * t * t;
    case 'easeoutcubic':
      return 1 - Math.pow(1 - t, 3);
    case 'easeinoutcubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'easeinquart':
      return t * t * t * t;
    case 'easeoutquart':
      return 1 - Math.pow(1 - t, 4);
    case 'easeinoutquart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    case 'easeinquint':
      return t * t * t * t * t;
    case 'easeoutquint':
      return 1 - Math.pow(1 - t, 5);
    case 'easeinoutquint':
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    case 'easeinexpo':
      return Math.pow(2, 10 * t - 10);
    case 'easeoutexpo':
      return 1 - Math.pow(2, -10 * t);
    case 'easeinoutexpo':
      return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
    case 'easeincirc':
      return 1 - Math.sqrt(1 - t * t);
    case 'easeoutcirc':
      return Math.sqrt(1 - Math.pow(t - 1, 2));
    case 'easeinoutcirc':
      return t < 0.5
        ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2
        : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2;
    case 'easeinback':
      return c3 * t * t * t - c1 * t * t;
    case 'easeoutback':
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    case 'easeinoutback':
      return t < 0.5
        ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
        : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
    default:
      // Smooth default matching FGO/CSS ease-out-quad feel
      return 1 - (1 - t) * (1 - t);
  }
}

export interface ShakeParams {
  intervalSec: number;
  powerX: number;
  powerY: number;
  durationSec: number;
}

export function startShakeAnimation(el: HTMLElement, spec: ShakeParams): Animation | null {
  if (typeof el.animate !== 'function') return null;
  const px = spec.powerX;
  const py = spec.powerY;
  if (px === 0 && py === 0) return null;
  const stepMs = Math.max(16, Math.round((spec.intervalSec || 0.05) * 1000));
  const cycleMs = stepMs * 4;
  const iterations =
    spec.durationSec > 0 ? Math.max(1, Math.ceil((spec.durationSec * 1000) / cycleMs)) : Infinity;
  return el.animate(
    [
      { translate: '0px 0px' },
      { translate: `${px}px ${-py}px` },
      { translate: `${-px}px ${py}px` },
      { translate: `${Math.round(px * 0.6)}px ${Math.round(py * 0.6)}px` },
      { translate: '0px 0px' },
    ],
    { duration: cycleMs, iterations, easing: 'linear' }
  );
}

/**
 * Returns [fromClipPath, toClipPath] for a directional/shape wipe overlay or character cut-in.
 * For `mode === 'cover'` (wipeout / maskout), the overlay grows from empty to full.
 * For `mode === 'reveal'` (wipein / maskin / charaCutin), the element reveals from empty to full
 * (for overlay reveal, caller uses 'uncover' which shrinks overlay from full to empty).
 */
export function getWipeClipPaths(
  style: string,
  mode: 'cover' | 'uncover' | 'reveal' | 'hide'
): [string, string] {
  const s = style.toLowerCase();

  // Circle / iris wipe
  if (s.includes('circle')) {
    if (mode === 'cover' || mode === 'reveal') {
      return ['circle(0% at 50% 50%)', 'circle(75% at 50% 50%)'];
    }
    return ['circle(75% at 50% 50%)', 'circle(0% at 50% 50%)'];
  }

  // Eyelid open/close (top & bottom black eyelids closing to center / opening from center)
  if (s.includes('eye')) {
    const openFrame =
      'polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%)';
    const closedFrame =
      'polygon(evenodd, 0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%, 0% 50%, 100% 50%, 100% 50%, 0% 50%, 0% 50%)';
    if (mode === 'cover' || mode === 'hide') {
      return [openFrame, closedFrame];
    }
    return [closedFrame, openFrame];
  }

  // Diagonal wipes
  if (s.includes('leftdowntorightup') || s.includes('rightuptoleftdown')) {
    if (mode === 'cover' || mode === 'reveal') {
      return ['polygon(0% 100%, 0% 100%, 0% 100%, 0% 100%)', 'polygon(0% 100%, 0% -100%, 200% 100%, 100% 100%)'];
    }
    return ['polygon(0% 100%, 0% -100%, 200% 100%, 100% 100%)', 'polygon(100% 0%, 100% 0%, 100% 0%, 100% 0%)'];
  }
  if (s.includes('leftuptorightdown') || s.includes('rightdowntoleftup')) {
    if (mode === 'cover' || mode === 'reveal') {
      return ['polygon(0% 0%, 0% 0%, 0% 0%, 0% 0%)', 'polygon(0% 0%, 200% 0%, 100% 100%, 0% 200%)'];
    }
    return ['polygon(0% 0%, 200% 0%, 100% 100%, 0% 200%)', 'polygon(100% 100%, 100% 100%, 100% 100%, 100% 100%)'];
  }

  // Vertical wipes
  if (s.includes('uptodown') || s.includes('verblind') || s.includes('cutver')) {
    if (mode === 'cover' || mode === 'reveal') return ['inset(0% 0% 100% 0%)', 'inset(0% 0% 0% 0%)'];
    return ['inset(0% 0% 0% 0%)', 'inset(100% 0% 0% 0%)'];
  }
  if (s.includes('downtoup')) {
    if (mode === 'cover' || mode === 'reveal') return ['inset(100% 0% 0% 0%)', 'inset(0% 0% 0% 0%)'];
    return ['inset(0% 0% 0% 0%)', 'inset(0% 0% 100% 0%)'];
  }

  // Right-to-left horizontal wipe
  if (s.includes('righttoleft') || s.includes('rollleft')) {
    if (mode === 'cover' || mode === 'reveal') return ['inset(0% 0% 0% 100%)', 'inset(0% 0% 0% 0%)'];
    return ['inset(0% 0% 0% 0%)', 'inset(0% 100% 0% 0%)'];
  }

  // Default: Left-to-right horizontal wipe (leftToRight, rectangleStripLeftToRight, rollRight, windRight)
  if (mode === 'cover' || mode === 'reveal') return ['inset(0% 100% 0% 0%)', 'inset(0% 0% 0% 0%)'];
  return ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'];
}
