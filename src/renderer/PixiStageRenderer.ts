import {
  AlphaFilter,
  Application,
  BlurFilter,
  Container,
  Filter,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
} from 'pixi.js';
import type { Region } from '../types/atlas';
import {
  CHARA_FACE_DEFAULT_SIZE,
  CHARA_FACE_PAGE_SIZE,
  CHARA_FIGURE_DEFAULT_SIZE,
  EQUIP_DEFAULT_TOP,
  EQUIP_DISPLAY_WIDTH,
  IMAGE_FULLSCREEN_LOGICAL_SIZE,
  SCENE_SET_CENTER_Y,
  SCENE_TEXTURE_HEIGHT,
  SCENE_VERTICAL_BLEED_OFFSET,
  SLOT_CHILD_DEPTH_OFFSET,
  SLOT_Z_INDEX_BASE,
  SLOT_Z_INDEX_DEPTH_STEP,
  SLOT_Z_INDEX_EQUIP_OFFSET,
  SLOT_Z_INDEX_IMAGE_OFFSET,
  SLOT_Z_INDEX_TALKING_BOOST,
  STAGE_CENTER_Y,
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
  isTalkingSlot,
} from '../engine/constants';
import type {
  AnimatedSlotFrame,
  AnimatedStageFrame,
  AnimatedSubCameraFrame,
} from '../engine/timeline';
import {
  buildNamedColorFilter,
  createAberrationFilter,
  createHologramFilter,
  createManagedBlurFilter,
  createSilhouetteFilter,
  createSubCameraMaskEdgeFilter,
  parseHexColorInt,
  type SubCameraMaskFilterHandle,
} from './filters';
import { PixiTextureStore } from './textureStore';

const SUB_CAMERA_RT_HEIGHT = 1024;

interface SlotDisplayNode {
  container: Container;
  prevGroup: Container;
  prevBodySprite: Sprite;
  prevAssetFaceSprite: Sprite;
  prevGroupAlphaFilter: AlphaFilter;
  currGroup: Container;
  bodySprite: Sprite;
  prevFaceSprite: Sprite;
  faceSprite: Sprite;
  currGroupAlphaFilter: AlphaFilter;
  currGroupAlphaActive: boolean;
  cutinMask: Graphics;
  filterKey: string;
  cachedFilters: Filter[];
  groupAlphaFilter: AlphaFilter;
  groupAlphaActive: boolean;
}

interface SubCameraDisplayNode {
  id: string;
  rtWidth: number;
  renderTexture: RenderTexture;
  sceneRoot: Container;
  cameraPivot: Container;
  slotsContainer: Container;
  slots: Map<string, SlotDisplayNode>;
  outputSprite: Sprite;
  maskFilterHandle: SubCameraMaskFilterHandle | null;
  colorFilterName: string;
  colorFilter: Filter | null;
  blurFilter: BlurFilter;
}

export interface CharaFaceSliceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function usesCharaBottomFaceStrip(
  faceW: number,
  faceH: number,
  figureHeight: number
): boolean {
  return (
    faceW === CHARA_FACE_DEFAULT_SIZE &&
    faceH === CHARA_FACE_DEFAULT_SIZE &&
    figureHeight === CHARA_FIGURE_DEFAULT_SIZE
  );
}

export function computeCharaBodyClipHeight(
  faceW: number,
  faceH: number,
  figureHeight: number
): number {
  return usesCharaBottomFaceStrip(faceW, faceH, figureHeight)
    ? CHARA_FIGURE_DEFAULT_SIZE - CHARA_FACE_DEFAULT_SIZE
    : figureHeight;
}

export function computeImageSpriteScale(
  texWidth: number,
  texHeight: number,
  imageName: string | undefined,
  fullScreen: boolean
): { scaleX: number; scaleY: number } {
  const safeW = Math.max(1, texWidth);
  const safeH = Math.max(1, texHeight);
  const override =
    fullScreen && imageName ? IMAGE_FULLSCREEN_LOGICAL_SIZE[imageName.toLowerCase()] : undefined;
  if (override) {
    return {
      scaleX: override.width / safeW,
      scaleY: override.height / safeH,
    };
  }
  // FGO Unity UIImageM displays non-strip Image/ textures on a 1024x1024 logical quad
  // even when HD assets are packed into 2048x2048 atlases (e.g. cut646_frame, cut431_mono).
  const maxDim = Math.max(safeW, safeH);
  const baseScale =
    maxDim > CHARA_FIGURE_DEFAULT_SIZE ? CHARA_FIGURE_DEFAULT_SIZE / maxDim : 1;
  return { scaleX: baseScale, scaleY: baseScale };
}

export function computeCharaFaceFrame(
  faceNum: number,
  faceW: number,
  faceH: number,
  figureHeight: number,
  texScale: number
): CharaFaceSliceRect {
  const faceIdx = faceNum - 1;
  const perRow = Math.max(1, Math.floor(CHARA_FACE_PAGE_SIZE / faceW));
  const rowsPerPage = Math.max(1, Math.floor(CHARA_FACE_PAGE_SIZE / faceH));
  const col = faceIdx % perRow;
  const row = Math.floor(faceIdx / perRow);
  const page = Math.floor(row / rowsPerPage);
  const rowInPage = row % rowsPerPage;
  const srcX = col * faceW;
  const srcY = usesCharaBottomFaceStrip(faceW, faceH, figureHeight)
    ? CHARA_FIGURE_DEFAULT_SIZE - CHARA_FACE_DEFAULT_SIZE + CHARA_FACE_DEFAULT_SIZE * row
    : figureHeight + CHARA_FACE_PAGE_SIZE * page + rowInPage * faceH;
  return {
    sx: Math.round(srcX / texScale),
    sy: Math.round(srcY / texScale),
    sw: Math.round(faceW / texScale),
    sh: Math.round(faceH / texScale),
  };
}

function drawWipeShape(
  g: Graphics,
  width: number,
  height: number,
  style: string,
  progress: number,
  mode: 'cover' | 'uncover' | 'reveal' | 'hide',
  fillColor: number,
  feather = 0
): void {
  g.clear();
  const p = Math.max(0, Math.min(1, progress));
  const s = style.toLowerCase();

  // Circle / iris wipe
  if (s.includes('circle')) {
    const maxR = Math.hypot(width / 2, height / 2) * 1.05;
    if (mode === 'reveal' || mode === 'hide') {
      // Slot cut-in mask: filled circle = visible region
      const r = mode === 'reveal' ? maxR * p : maxR * (1 - p);
      if (r > 0.5) {
        g.circle(width / 2, height / 2, r).fill(fillColor);
      }
      return;
    }
    if (s.includes('circleout')) {
      // Reverse iris: black disc expands from center (cover) or shrinks to center (uncover)
      const r = mode === 'cover' ? maxR * p : maxR * (1 - p);
      if (r > 0.5) {
        g.circle(width / 2, height / 2, r).fill(fillColor);
      }
      return;
    }
    // Standard circleIn iris: black outside, circular window open in center.
    // Rendered as an annulus stroke from openR to maxR+8 (avoiding Graphics.cut() Earcut
    // failures whenever openR >= width/2 exceeds the viewport rectangle), with optional soft
    // feathered inner rings when FGO wipe gradation (feather > 0) is specified.
    const openR = mode === 'cover' ? maxR * (1 - p) : maxR * p;
    const cx = width / 2;
    const cy = height / 2;
    if (openR <= 0.5) {
      g.rect(0, 0, width, height).fill(fillColor);
    } else if (openR < maxR - 0.5) {
      const featherPx = feather > 0 ? Math.min(openR, 36 * Math.min(3, feather)) : 0;
      const outerR = maxR + 8;
      const strokeW = outerR - openR;
      g.circle(cx, cy, openR + strokeW / 2).stroke({ width: strokeW, color: fillColor });
      if (featherPx > 2) {
        const steps = 8;
        const bandW = featherPx / steps;
        for (let i = 0; i < steps; i++) {
          const rInner = openR - featherPx + i * bandW;
          const rMid = rInner + bandW / 2;
          if (rMid <= 0.5) continue;
          const t = (i + 0.5) / steps;
          const alpha = t * t * (3 - 2 * t);
          g.circle(cx, cy, rMid).stroke({ width: bandW + 0.75, color: fillColor, alpha });
        }
      }
    }
    return;
  }

  // Cinema letterbox bars (e.g. [wipeFilter cinema 0.5 0])
  if (s.includes('cinema')) {
    const closedFrac = mode === 'cover' || mode === 'hide' ? p : 1 - p;
    const barH = height * 0.25 * closedFrac;
    if (barH > 0.5) {
      g.rect(0, 0, width, barH).fill(fillColor);
      g.rect(0, height - barH, width, barH).fill(fillColor);
    }
    return;
  }

  // Eyelid open/close (top & bottom eyelids meeting at center)
  if (s.includes('eye')) {
    const closedFrac = mode === 'cover' || mode === 'hide' ? p : 1 - p;
    const lidH = (height / 2) * closedFrac;
    if (lidH > 0.5) {
      g.rect(0, 0, width, lidH).fill(fillColor);
      g.rect(0, height - lidH, width, lidH).fill(fillColor);
    }
    return;
  }

  // Organic / atmospheric vignette wipes (moya, moza, noiseUzumaki, sazanami, noise, vignette)
  // Render a centered symmetrical feathered iris/vignette rather than falling through to a left-half wall.
  if (
    s.includes('moya') ||
    s.includes('moza') ||
    s.includes('noise') ||
    s.includes('sazanami') ||
    s.includes('vignette') ||
    s.includes('uzumaki')
  ) {
    const maxR = Math.hypot(width / 2, height / 2) * 1.05;
    const cx = width / 2;
    const cy = height / 2;
    if (mode === 'reveal' || mode === 'hide') {
      const r = mode === 'reveal' ? maxR * p : maxR * (1 - p);
      if (r > 0.5) {
        g.circle(cx, cy, r).fill(fillColor);
      }
      return;
    }
    const closedFrac = mode === 'cover' ? p : 1 - p;
    if (closedFrac >= 0.995) {
      g.rect(0, 0, width, height).fill(fillColor);
      return;
    }
    if (closedFrac <= 0.005) return;
    const openR = maxR * Math.pow(1 - closedFrac, 0.65);
    const outerR = maxR + 8;
    const strokeW = Math.max(0, outerR - openR);
    if (strokeW > 0.5) {
      g.circle(cx, cy, openR + strokeW / 2).stroke({ width: strokeW, color: fillColor });
    }
    const featherPx = Math.min(openR * 0.4, 96 * Math.max(0.5, Math.min(2, feather || 1)));
    if (featherPx > 2) {
      const steps = 8;
      const bandW = featherPx / steps;
      for (let i = 0; i < steps; i++) {
        const rInner = openR - featherPx + i * bandW;
        const rMid = rInner + bandW / 2;
        if (rMid <= 0.5) continue;
        const t = (i + 0.5) / steps;
        const alpha = t * t * (3 - 2 * t);
        g.circle(cx, cy, rMid).stroke({ width: bandW + 0.75, color: fillColor, alpha });
      }
    }
    return;
  }

  // Diagonal wipes
  if (s.includes('leftdowntorightup') || s.includes('rightuptoleftdown')) {
    const k = mode === 'cover' || mode === 'reveal' ? p : 1 - p;
    if (k <= 0.001) return;
    if (mode === 'cover' || mode === 'reveal') {
      const span = 2 * k;
      g.poly([0, height, 0, height * (1 - span), width * span, height]).fill(fillColor);
    } else {
      const span = 2 * k;
      g.poly([width, 0, width * (1 - span), 0, width, height * span]).fill(fillColor);
    }
    return;
  }

  if (s.includes('leftuptorightdown') || s.includes('rightdowntoleftup')) {
    const k = mode === 'cover' || mode === 'reveal' ? p : 1 - p;
    if (k <= 0.001) return;
    if (mode === 'cover' || mode === 'reveal') {
      const span = 2 * k;
      g.poly([0, 0, width * span, 0, 0, height * span]).fill(fillColor);
    } else {
      const span = 2 * k;
      g.poly([width, height, width * (1 - span), height, width, height * (1 - span)]).fill(
        fillColor
      );
    }
    return;
  }

  // Vertical wipes
  if (s.includes('uptodown') || s.includes('verblind') || s.includes('cutver')) {
    if (mode === 'cover' || mode === 'reveal') {
      if (p > 0.001) g.rect(0, 0, width, height * p).fill(fillColor);
    } else {
      const y0 = height * p;
      if (height - y0 > 0.5) g.rect(0, y0, width, height - y0).fill(fillColor);
    }
    return;
  }

  if (s.includes('downtoup')) {
    if (mode === 'cover' || mode === 'reveal') {
      const h = height * p;
      if (h > 0.5) g.rect(0, height - h, width, h).fill(fillColor);
    } else {
      const h = height * (1 - p);
      if (h > 0.5) g.rect(0, 0, width, h).fill(fillColor);
    }
    return;
  }

  // Right-to-left horizontal wipe
  if (s.includes('righttoleft') || s.includes('rollleft')) {
    if (mode === 'cover' || mode === 'reveal') {
      const w = width * p;
      if (w > 0.5) g.rect(width - w, 0, w, height).fill(fillColor);
    } else {
      const w = width * (1 - p);
      if (w > 0.5) g.rect(0, 0, w, height).fill(fillColor);
    }
    return;
  }

  // Default: Left-to-right horizontal wipe
  if (mode === 'cover' || mode === 'reveal') {
    const w = width * p;
    if (w > 0.5) g.rect(0, 0, w, height).fill(fillColor);
  } else {
    const x0 = width * p;
    if (width - x0 > 0.5) g.rect(x0, 0, width - x0, height).fill(fillColor);
  }
}

function brightnessToTint(brightness: number): number {
  const v = Math.max(0, Math.min(255, Math.round(brightness * 255)));
  return (v << 16) | (v << 8) | v;
}

/**
 * WebGL2 PixiJS v8 stage renderer for FGO Story Player.
 * Consumes `AnimatedStageFrame` snapshots from `StageTimeline` at 60fps.
 */
export class PixiStageRenderer {
  private app: Application;
  private textureStore = new PixiTextureStore();
  private initialized = false;
  private destroyed = false;
  private logicalWidth = STAGE_WIDTH_STANDARD;
  private region: Region = 'JP';

  // Scene graph containers
  private rootContainer = new Container();
  private mainCameraContainer = new Container();
  private bgContainer = new Container();
  private prevBgSprite = new Sprite();
  private currBgSprite = new Sprite();
  private mainSlotsContainer = new Container();
  private subCamerasContainer = new Container();
  private overlaySlotsContainer = new Container();
  private pictureFrameSprite = new Sprite();
  private sepiaOverlay = new Sprite(Texture.WHITE);
  private tintOverlay = new Sprite(Texture.WHITE);
  private wipeOverlay = new Graphics();
  private wipeDrawKey = '';
  private fadeOverlay = new Sprite(Texture.WHITE);
  private maskOverlay = new Sprite(Texture.WHITE);
  private flashOverlay = new Sprite(Texture.WHITE);

  // Camera filters
  private mainBlurFilter: BlurFilter = createManagedBlurFilter(true);
  private mainCameraFilterName = 'normal';
  private mainCameraNamedFilter: Filter | null = null;
  private aberrationFilter: Filter | null = null;
  private lastBackCameraColor = 0x000000;

  // Dynamic visual pools
  private mainSlots = new Map<string, SlotDisplayNode>();
  private overlaySlots = new Map<string, SlotDisplayNode>();
  private subCameras = new Map<string, SubCameraDisplayNode>();

  constructor() {
    this.app = new Application();
    this.mainSlotsContainer.sortableChildren = true;
    this.subCamerasContainer.sortableChildren = true;
    this.overlaySlotsContainer.sortableChildren = true;

    this.prevBgSprite.anchor.set(0.5, 0.5);
    this.currBgSprite.anchor.set(0.5, 0.5);
    this.bgContainer.addChild(this.prevBgSprite, this.currBgSprite);

    this.mainCameraContainer.addChild(this.bgContainer, this.mainSlotsContainer);

    this.pictureFrameSprite.anchor.set(0.5, 0);
    this.sepiaOverlay.tint = 0x704214;
    this.sepiaOverlay.alpha = 0.24;
    this.sepiaOverlay.visible = false;
    this.tintOverlay.visible = false;
    this.fadeOverlay.visible = false;
    this.maskOverlay.visible = false;
    this.flashOverlay.visible = false;

    this.rootContainer.addChild(
      this.mainCameraContainer,
      this.subCamerasContainer,
      this.overlaySlotsContainer,
      this.pictureFrameSprite,
      this.sepiaOverlay,
      this.tintOverlay,
      this.fadeOverlay,
      this.wipeOverlay,
      this.maskOverlay,
      this.flashOverlay
    );
  }

  async init(hostEl: HTMLElement): Promise<void> {
    if (this.initialized || this.destroyed) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    await this.app.init({
      width: this.logicalWidth,
      height: STAGE_HEIGHT,
      backgroundColor: 0x000000,
      antialias: true,
      resolution: dpr,
      autoDensity: false,
      preserveDrawingBuffer: false,
      preference: 'webgl',
    });

    if (this.destroyed) {
      this.app.destroy(true, { children: true });
      return;
    }

    this.app.ticker.stop();
    this.app.stage.addChild(this.rootContainer);

    const canvas = this.app.canvas as HTMLCanvasElement;
    canvas.style.display = 'block';
    canvas.style.width = `${this.logicalWidth}px`;
    canvas.style.height = `${STAGE_HEIGHT}px`;
    hostEl.appendChild(canvas);

    this.initialized = true;
  }

  setRegion(region: Region): void {
    this.region = region;
  }

  clearFailedTextures(): void {
    this.textureStore.clearFailed();
  }

  private ensureSize(fullScreen: boolean): void {
    const nextWidth = fullScreen ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD;
    if (nextWidth === this.logicalWidth) return;
    this.logicalWidth = nextWidth;
    if (this.initialized) {
      this.app.renderer.resize(nextWidth, STAGE_HEIGHT);
      const canvas = this.app.canvas as HTMLCanvasElement;
      canvas.style.width = `${nextWidth}px`;
      canvas.style.height = `${STAGE_HEIGHT}px`;
    }
  }

  render(frame: AnimatedStageFrame): void {
    if (!this.initialized || this.destroyed) return;

    this.ensureSize(frame.fullScreen);
    const stageW = this.logicalWidth;

    const bgColorInt = parseHexColorInt(frame.backCameraColor);
    if (bgColorInt !== this.lastBackCameraColor) {
      this.lastBackCameraColor = bgColorInt;
      this.app.renderer.background.color = bgColorInt;
    }

    // 1 & 2. Main camera transform + stage shake (keep full-screen overlays anchored to viewport
    // so [shake] + [fadeout white] never shifts overlays off the stage edge to reveal black bars)
    const shakeX = frame.stageShakeOffset.x;
    const shakeY = frame.stageShakeOffset.y;
    this.mainCameraContainer.pivot.set(stageW / 2, STAGE_CENTER_Y);
    this.mainCameraContainer.position.set(
      stageW / 2 - frame.camera.x + shakeX,
      STAGE_CENTER_Y + frame.camera.y + shakeY
    );
    this.mainCameraContainer.scale.set(frame.camera.scale);
    this.mainCameraContainer.rotation = (frame.camera.rotation * Math.PI) / 180;
    this.subCamerasContainer.position.set(shakeX, shakeY);
    this.overlaySlotsContainer.position.set(shakeX, shakeY);

    // 3. Main camera filters (gray / inversion / darkred / aberration / sepia + blur)
    this.updateMainCameraFilters(frame.cameraFilter, frame.blurAmount);

    // 4. Main background + dual-layer cross-fade
    this.updateBackgroundSprite(this.prevBgSprite, frame.prevBackgroundUrl, stageW, 1);
    this.updateBackgroundSprite(
      this.currBgSprite,
      frame.backgroundUrl,
      stageW,
      frame.prevBackgroundUrl ? frame.backgroundCrossFadeProgress : 1
    );

    // 5. Partition slots into main stage, overlay layer, and sub-cameras
    const mainSlotList: AnimatedSlotFrame[] = [];
    const overlaySlotList: AnimatedSlotFrame[] = [];
    const subSlotGroups = new Map<string, AnimatedSlotFrame[]>();

    for (const slot of Object.values(frame.slots)) {
      let effective = slot;
      if (slot.layerParent && frame.slots[slot.layerParent]) {
        const chain: AnimatedSlotFrame[] = [];
        const visited = new Set<string>([slot.code]);
        let parentCode: string | undefined = slot.layerParent;
        while (parentCode && !visited.has(parentCode) && frame.slots[parentCode]) {
          visited.add(parentCode);
          const p: AnimatedSlotFrame = frame.slots[parentCode];
          chain.push(p);
          parentCode = p.layerParent;
        }
        if (chain.length > 0) {
          let accX = slot.x;
          let accY = slot.y;
          let accAlpha = slot.alpha;
          let inheritedSubCamera = slot.subCameraLayer;
          let inheritedOverlay = slot.isOverlay;
          for (const ancestor of chain) {
            accX += ancestor.x;
            accY += ancestor.y;
            accAlpha *= ancestor.alpha;
            if (!inheritedSubCamera && ancestor.subCameraLayer) {
              inheritedSubCamera = ancestor.subCameraLayer;
            }
            if (!inheritedOverlay && ancestor.isOverlay) {
              inheritedOverlay = ancestor.isOverlay;
            }
          }
          const rootAncestor = chain[chain.length - 1];
          effective = {
            ...slot,
            x: accX,
            y: accY,
            alpha: accAlpha,
            depth: rootAncestor.depth + SLOT_CHILD_DEPTH_OFFSET * chain.length,
            subCameraLayer: inheritedSubCamera,
            isOverlay: inheritedOverlay,
          };
        }
      }
      if (effective.subCameraLayer && frame.subCameras[effective.subCameraLayer]) {
        const list = subSlotGroups.get(effective.subCameraLayer) ?? [];
        list.push(effective);
        subSlotGroups.set(effective.subCameraLayer, list);
      } else if (effective.isOverlay) {
        overlaySlotList.push(effective);
      } else {
        mainSlotList.push(effective);
      }
    }

    // 6. Update main-stage slots
    this.syncSlotPool(
      this.mainSlots,
      this.mainSlotsContainer,
      mainSlotList,
      stageW,
      0,
      0,
      frame
    );

    // 7. Render sub-cameras into offscreen RenderTextures and composite on stage
    this.updateSubCameras(frame, subSlotGroups, stageW);

    // 7b. Update overlay-layer slots (e.g. [overlayFadein] letterbox bars above characters & sub-cameras)
    this.syncSlotPool(
      this.overlaySlots,
      this.overlaySlotsContainer,
      overlaySlotList,
      stageW,
      0,
      0,
      frame
    );

    // 8. Picture frame overlay (FGO pictureFrame textures are 1024x1024 atlases packed at top)
    const pfTex = this.textureStore.getTexture(frame.pictureFrameUrl);
    if (pfTex) {
      this.pictureFrameSprite.visible = true;
      this.pictureFrameSprite.texture = pfTex;
      const scale = stageW / pfTex.width;
      this.pictureFrameSprite.scale.set(scale);
      this.pictureFrameSprite.position.set(stageW / 2 + shakeX, SCENE_VERTICAL_BLEED_OFFSET + shakeY);
    } else {
      this.pictureFrameSprite.visible = false;
    }

    // 9. Sepia effect overlay
    const hasSepia = frame.activeEffects.some((e) => e.toLowerCase().includes('sepia'));
    this.sepiaOverlay.visible = hasSepia;
    if (hasSepia) {
      this.sepiaOverlay.width = stageW;
      this.sepiaOverlay.height = STAGE_HEIGHT;
    }

    // 10. Tint overlay
    if (frame.tintOverlay.alpha > 0.001) {
      this.tintOverlay.visible = true;
      this.tintOverlay.width = stageW;
      this.tintOverlay.height = STAGE_HEIGHT;
      this.tintOverlay.tint = parseHexColorInt(frame.tintOverlay.color);
      this.tintOverlay.alpha = Math.min(1, frame.tintOverlay.alpha);
    } else {
      this.tintOverlay.visible = false;
    }

    // 11. Wipe / mask overlay (only redraw Graphics when wipe parameters change)
    if (frame.wipeOverlay) {
      const wipeKey = `${stageW}|${frame.wipeOverlay.style}|${frame.wipeOverlay.direction}|${frame.wipeOverlay.color}|${frame.wipeOverlay.feather}|${Math.round(frame.wipeOverlay.progress * 2000)}`;
      if (wipeKey !== this.wipeDrawKey) {
        this.wipeDrawKey = wipeKey;
        drawWipeShape(
          this.wipeOverlay,
          stageW,
          STAGE_HEIGHT,
          frame.wipeOverlay.style,
          frame.wipeOverlay.progress,
          frame.wipeOverlay.direction === 'out' ? 'cover' : 'uncover',
          parseHexColorInt(frame.wipeOverlay.color),
          frame.wipeOverlay.feather
        );
      }
      this.wipeOverlay.visible = true;
    } else {
      if (this.wipeDrawKey !== '') {
        this.wipeDrawKey = '';
        this.wipeOverlay.clear();
      }
      this.wipeOverlay.visible = false;
    }

    // 12. Fade overlay (fadeout / fadein / fadeMove)
    if (frame.fadeOverlay.alpha > 0.001) {
      this.fadeOverlay.visible = true;
      this.fadeOverlay.width = stageW;
      this.fadeOverlay.height = STAGE_HEIGHT;
      this.fadeOverlay.tint = parseHexColorInt(frame.fadeOverlay.color);
      this.fadeOverlay.alpha = Math.min(1, frame.fadeOverlay.alpha);
    } else {
      this.fadeOverlay.visible = false;
    }

    // 12b. Mask overlay (maskout / maskin — independent curtain above fade & wipe)
    if (frame.maskOverlay.alpha > 0.001) {
      this.maskOverlay.visible = true;
      this.maskOverlay.width = stageW;
      this.maskOverlay.height = STAGE_HEIGHT;
      this.maskOverlay.tint = parseHexColorInt(frame.maskOverlay.color);
      this.maskOverlay.alpha = Math.min(1, frame.maskOverlay.alpha);
    } else {
      this.maskOverlay.visible = false;
    }

    // 13. Flash overlay
    if (frame.flash && frame.flash.alpha > 0.001) {
      this.flashOverlay.visible = true;
      this.flashOverlay.width = stageW;
      this.flashOverlay.height = STAGE_HEIGHT;
      this.flashOverlay.tint = parseHexColorInt(frame.flash.color);
      this.flashOverlay.alpha = Math.min(0.95, frame.flash.alpha);
    } else {
      this.flashOverlay.visible = false;
    }

    // 14. Present frame
    this.app.renderer.render(this.app.stage);
  }

  private updateMainCameraFilters(filterName: string, blurAmount: number): void {
    const norm = filterName.toLowerCase();
    if (norm !== this.mainCameraFilterName) {
      this.mainCameraFilterName = norm;
      if (this.mainCameraNamedFilter && this.mainCameraNamedFilter !== this.aberrationFilter) {
        this.mainCameraNamedFilter.destroy();
      }
      if (norm === 'aberration') {
        if (!this.aberrationFilter) {
          this.aberrationFilter = createAberrationFilter(5);
        }
        this.mainCameraNamedFilter = this.aberrationFilter;
      } else {
        this.mainCameraNamedFilter = buildNamedColorFilter(norm);
      }
    }

    const active: Filter[] = [];
    if (this.mainCameraNamedFilter) active.push(this.mainCameraNamedFilter);
    if (blurAmount > 0.05) {
      this.mainBlurFilter.strength = blurAmount;
      active.push(this.mainBlurFilter);
    }
    this.mainCameraContainer.filters = active.length > 0 ? active : null;
  }

  private updateBackgroundSprite(
    sprite: Sprite,
    url: string | null,
    stageW: number,
    alpha: number
  ): void {
    const tex = this.textureStore.getTexture(url);
    if (!tex || alpha <= 0.001) {
      sprite.visible = false;
      return;
    }
    sprite.visible = true;
    sprite.texture = tex;
    const scale = Math.max(stageW / tex.width, SCENE_TEXTURE_HEIGHT / tex.height);
    sprite.scale.set(scale);
    sprite.position.set(stageW / 2, STAGE_CENTER_Y);
    sprite.alpha = Math.min(1, alpha);
  }

  private createSlotNode(): SlotDisplayNode {
    const container = new Container();
    const prevGroup = new Container();
    const prevBodySprite = new Sprite();
    const prevAssetFaceSprite = new Sprite();
    const prevGroupAlphaFilter = new AlphaFilter({ alpha: 1, resolution: 'inherit' });
    prevGroup.addChild(prevBodySprite, prevAssetFaceSprite);
    prevGroup.filters = [prevGroupAlphaFilter];
    prevGroup.visible = false;

    const currGroup = new Container();
    const bodySprite = new Sprite();
    const prevFaceSprite = new Sprite();
    const faceSprite = new Sprite();
    const currGroupAlphaFilter = new AlphaFilter({ alpha: 1, resolution: 'inherit' });
    currGroup.addChild(bodySprite, prevFaceSprite, faceSprite);

    const cutinMask = new Graphics();
    container.addChild(prevGroup, currGroup, cutinMask);
    return {
      container,
      prevGroup,
      prevBodySprite,
      prevAssetFaceSprite,
      prevGroupAlphaFilter,
      currGroup,
      bodySprite,
      prevFaceSprite,
      faceSprite,
      currGroupAlphaFilter,
      currGroupAlphaActive: false,
      cutinMask,
      filterKey: '',
      cachedFilters: [],
      groupAlphaFilter: new AlphaFilter({ alpha: 1, resolution: 'inherit' }),
      groupAlphaActive: false,
    };
  }

  private destroySlotNode(node: SlotDisplayNode): void {
    for (const f of node.cachedFilters) f.destroy();
    node.cachedFilters = [];
    node.prevGroupAlphaFilter.destroy();
    node.currGroupAlphaFilter.destroy();
    node.groupAlphaFilter.destroy();
    node.container.destroy({ children: true });
  }

  private syncSlotPool(
    pool: Map<string, SlotDisplayNode>,
    parent: Container,
    slots: AnimatedSlotFrame[],
    stageW: number,
    originOffsetX: number,
    originOffsetY: number,
    frame: AnimatedStageFrame
  ): void {
    const activeCodes = new Set(slots.map((s) => s.code));
    for (const [code, node] of pool.entries()) {
      if (!activeCodes.has(code)) {
        parent.removeChild(node.container);
        this.destroySlotNode(node);
        pool.delete(code);
      }
    }

    for (const slot of slots) {
      let node = pool.get(slot.code);
      if (!node) {
        node = this.createSlotNode();
        pool.set(slot.code, node);
        parent.addChild(node.container);
      }
      this.updateSlotNode(node, slot, stageW, originOffsetX, originOffsetY, frame);
    }
  }

  private updateSlotNode(
    node: SlotDisplayNode,
    slot: AnimatedSlotFrame,
    stageW: number,
    originOffsetX: number,
    originOffsetY: number,
    frame: AnimatedStageFrame
  ): void {
    if (slot.alpha <= 0.001 && !slot.cutin) {
      node.container.visible = false;
      return;
    }
    const tex = this.textureStore.getTexture(slot.assetUrl);
    if (!tex) {
      node.container.visible = false;
      return;
    }

    node.container.visible = true;
    const effectiveAlpha =
      slot.cutin && slot.cutin.direction === 'out' ? 1 : Math.max(0, Math.min(1, slot.alpha));
    // Composite CharaFigure body + face at full opacity before applying group alpha so
    // base-body expressions never bleed through semi-transparent face overlays during fades.
    const useGroupAlpha = slot.assetType === 'chara' && effectiveAlpha < 0.999;
    node.container.alpha = useGroupAlpha ? 1 : effectiveAlpha;
    if (useGroupAlpha) {
      node.groupAlphaFilter.alpha = effectiveAlpha;
    }

    const isTalking =
      frame.charaTalkOn &&
      frame.charaTalkDepthOn &&
      !slot.subCameraLayer &&
      isTalkingSlot(frame.talkingCode, slot.code);

    let zIndex =
      SLOT_Z_INDEX_BASE +
      Math.round(slot.depth * SLOT_Z_INDEX_DEPTH_STEP) +
      (isTalking ? SLOT_Z_INDEX_TALKING_BOOST : 0);

    // Reset children defaults
    node.prevGroup.visible = false;
    node.prevBodySprite.visible = false;
    node.prevAssetFaceSprite.visible = false;
    node.prevFaceSprite.visible = false;
    node.faceSprite.visible = false;
    node.bodySprite.visible = true;
    node.bodySprite.alpha = 1;
    node.bodySprite.anchor.set(0, 0);
    node.bodySprite.position.set(0, 0);
    node.bodySprite.scale.set(1, 1);
    if (node.currGroupAlphaActive) {
      node.currGroup.filters = null;
      node.currGroupAlphaActive = false;
    }

    // Brightness tint (fast GPU vertex tint, zero shader overhead)
    const tint = slot.filter === 'silhouette' ? 0xffffff : brightnessToTint(slot.brightness);
    node.bodySprite.tint = tint;
    node.prevBodySprite.tint = tint;
    node.prevAssetFaceSprite.tint = tint;
    node.faceSprite.tint = tint;
    node.prevFaceSprite.tint = tint;

    // Slot GPU filters (silhouette / communication hologram / named color filters / group alpha)
    this.updateSlotFilters(node, slot, useGroupAlpha);

    const rotZRad = -(slot.rotation * Math.PI) / 180;
    const cosX = Math.cos((slot.rotationX * Math.PI) / 180);
    const flipXSign = slot.flipX ? -1 : 1;
    const flipYSign = slot.flipY ? -1 : 1;

    let maskBoundsW = tex.width;
    let maskBoundsH = tex.height;

    if (slot.assetType === 'scene') {
      // SceneSet runs inside a CharaFigure slot whose transform pivot sits at
      // (stageW / 2 + slot.x, STAGE_CENTER_Y - slot.y) while the 626px-tall
      // background sprite is offset by SCENE_SET_CENTER_Y (-200) inside the slot,
      // so charaScale scales both the sprite and the -200 offset together.
      const coverScale = Math.max(stageW / tex.width, SCENE_TEXTURE_HEIGHT / tex.height);
      node.bodySprite.texture = tex;
      node.bodySprite.anchor.set(0.5, 0.5);
      node.bodySprite.position.set(0, SCENE_SET_CENTER_Y);
      node.bodySprite.scale.set(coverScale);
      node.container.pivot.set(0, 0);
      node.container.position.set(
        originOffsetX + stageW / 2 + slot.x,
        originOffsetY + STAGE_CENTER_Y - slot.y
      );
      node.container.scale.set(slot.scale * flipXSign, slot.scale * cosX * flipYSign);
      node.container.rotation = rotZRad;
      maskBoundsW = stageW;
      maskBoundsH = SCENE_TEXTURE_HEIGHT;
    } else if (slot.assetType === 'equip') {
      zIndex += SLOT_Z_INDEX_EQUIP_OFFSET;
      const eqScale = EQUIP_DISPLAY_WIDTH / Math.max(1, tex.width);
      const eqH = tex.height * eqScale;
      node.bodySprite.texture = tex;
      node.bodySprite.anchor.set(0.5, 0.5);
      node.bodySprite.scale.set(eqScale);
      node.container.pivot.set(0, 0);
      node.container.position.set(
        originOffsetX + stageW / 2 + slot.x,
        originOffsetY + EQUIP_DEFAULT_TOP - slot.y + eqH / 2
      );
      node.container.scale.set(slot.scale * flipXSign, slot.scale * cosX * flipYSign);
      node.container.rotation = rotZRad;
      maskBoundsW = EQUIP_DISPLAY_WIDTH;
      maskBoundsH = eqH;
    } else if (slot.assetType === 'image') {
      zIndex += SLOT_Z_INDEX_IMAGE_OFFSET;
      node.bodySprite.texture = tex;
      const isStrip = slot.imageVariant === 'vertical' || slot.imageVariant === 'horizontal';
      if (isStrip) {
        // 2048x2048 Unity atlas packed at 1:1 logical pixels in top-left
        const stripLeft =
          originOffsetX +
          (slot.imageVariant === 'vertical' ? (stageW - STAGE_WIDTH_STANDARD) / 2 : 0) +
          slot.x;
        const stripTop =
          originOffsetY + SCENE_VERTICAL_BLEED_OFFSET - (slot.y - SCENE_SET_CENTER_Y);
        node.bodySprite.anchor.set(0, 0);
        node.bodySprite.position.set(0, 0);
        node.bodySprite.scale.set(1, 1);
        node.container.pivot.set(0, 0);
        node.container.position.set(stripLeft, stripTop);
        node.container.scale.set(slot.scale * flipXSign, slot.scale * cosX * flipYSign);
        node.container.rotation = rotZRad;
      } else {
        const { scaleX: imgScaleX, scaleY: imgScaleY } = computeImageSpriteScale(
          tex.width,
          tex.height,
          slot.imageName,
          frame.fullScreen
        );
        node.bodySprite.anchor.set(0.5, 0.5);
        node.bodySprite.position.set(0, 0);
        node.bodySprite.scale.set(imgScaleX, imgScaleY);
        node.container.pivot.set(0, 0);
        node.container.position.set(
          originOffsetX + stageW / 2 + slot.x,
          originOffsetY + STAGE_CENTER_Y - slot.y
        );
        node.container.scale.set(slot.scale * flipXSign, slot.scale * cosX * flipYSign);
        node.container.rotation = rotZRad;
        maskBoundsW = tex.width * imgScaleX;
        maskBoundsH = tex.height * imgScaleY;
      }
    } else {
      // Standard CharaFigure (body + face compositing, Pivot.Top except X-axis flip)
      const svtScript =
        slot.charaGraphId && slot.charaGraphId > 0
          ? this.textureStore.getSvtScript(this.region, slot.charaGraphId)
          : undefined;
      const baseDims =
        slot.charaGraphId && slot.charaGraphId > 0
          ? this.textureStore.getCharaBaseDims(this.region, slot.charaGraphId)
          : { width: CHARA_FIGURE_DEFAULT_SIZE, height: CHARA_FIGURE_DEFAULT_SIZE };

      const figureWidth = baseDims.width;
      const figureHeight = baseDims.height;
      const offsetX = svtScript?.offsetX ?? 0;
      const offsetY = svtScript?.offsetY ?? 0;
      // FGO mstSvtScript uses scale <= 0 (e.g. Lev 98004000 has scale: 0.0) to mean default 1.0
      const svtScale = svtScript && svtScript.scale > 0 ? svtScript.scale : 1;

      const faceW =
        svtScript?.extendData?.faceSizeRect?.[0] ??
        svtScript?.extendData?.faceSize ??
        CHARA_FACE_DEFAULT_SIZE;
      const faceH =
        svtScript?.extendData?.faceSizeRect?.[1] ??
        svtScript?.extendData?.faceSize ??
        CHARA_FACE_DEFAULT_SIZE;

      const bodyClipHeight = computeCharaBodyClipHeight(faceW, faceH, figureHeight);

      // Scale factor if merged sheet width differs from base figureWidth
      const texScale = figureWidth / Math.max(1, tex.source.width);
      const srcBodyW = Math.round(figureWidth / texScale);
      const srcBodyH = Math.round(bodyClipHeight / texScale);

      node.bodySprite.texture = this.textureStore.getBodyTexture(
        slot.assetUrl,
        tex,
        srcBodyW,
        srcBodyH
      );
      node.bodySprite.scale.set(texScale);
      node.bodySprite.alpha = 1;

      // Cross-fade (charaCrossFade / charaChange): composite outgoing (prevBody + prevFace) and
      // incoming (currBody + currFace) as two flattened AlphaFilter groups so neither bleeds base face
      // and the outgoing silhouette fades smoothly 1 -> 0 without popping.
      const isCrossFading = !!slot.prevAssetUrl && slot.crossFadeProgress < 1;
      if (isCrossFading && slot.prevAssetUrl) {
        const prevTex = this.textureStore.getTexture(slot.prevAssetUrl);
        if (prevTex) {
          const prevSvt =
            slot.prevCharaGraphId && slot.prevCharaGraphId > 0
              ? this.textureStore.getSvtScript(this.region, slot.prevCharaGraphId)
              : svtScript;
          const prevDims =
            slot.prevCharaGraphId && slot.prevCharaGraphId > 0
              ? this.textureStore.getCharaBaseDims(this.region, slot.prevCharaGraphId)
              : baseDims;
          const prevFigW = prevDims.width;
          const prevFigH = prevDims.height;
          const prevOffsetX = prevSvt?.offsetX ?? 0;
          const prevOffsetY = prevSvt?.offsetY ?? 0;
          const prevSvtScale = prevSvt && prevSvt.scale > 0 ? prevSvt.scale : 1;
          const prevFaceW =
            prevSvt?.extendData?.faceSizeRect?.[0] ??
            prevSvt?.extendData?.faceSize ??
            CHARA_FACE_DEFAULT_SIZE;
          const prevFaceH =
            prevSvt?.extendData?.faceSizeRect?.[1] ??
            prevSvt?.extendData?.faceSize ??
            CHARA_FACE_DEFAULT_SIZE;
          const prevBodyClipH = computeCharaBodyClipHeight(prevFaceW, prevFaceH, prevFigH);
          const pTexScale = prevFigW / Math.max(1, prevTex.source.width);

          node.prevGroup.visible = true;
          node.prevGroup.pivot.set(prevFigW / 2 - prevOffsetX, prevOffsetY);
          node.prevGroup.position.set(figureWidth / 2 - offsetX, offsetY);
          node.prevGroup.scale.set(prevSvtScale / Math.max(0.01, svtScale));
          // Hold outgoing opaque through the first half so overlapping body pixels stay solid
          // (no mid-fade background ghosting), then fade outgoing silhouette smoothly 1 -> 0.
          node.prevGroupAlphaFilter.alpha = Math.max(
            0,
            Math.min(1, 2 * (1 - slot.crossFadeProgress))
          );

          node.prevBodySprite.visible = true;
          node.prevBodySprite.texture = this.textureStore.getBodyTexture(
            slot.prevAssetUrl,
            prevTex,
            Math.round(prevFigW / pTexScale),
            Math.round(prevBodyClipH / pTexScale)
          );
          node.prevBodySprite.scale.set(pTexScale);
          node.prevBodySprite.alpha = 1;

          if (prevSvt && slot.prevFace && slot.prevFace > 0) {
            const pf = computeCharaFaceFrame(
              slot.prevFace,
              prevFaceW,
              prevFaceH,
              prevFigH,
              pTexScale
            );
            if (pf.sy >= 0 && pf.sy < prevTex.source.height) {
              node.prevAssetFaceSprite.visible = true;
              node.prevAssetFaceSprite.texture = this.textureStore.getSubTexture(
                slot.prevAssetUrl,
                prevTex,
                pf.sx,
                pf.sy,
                pf.sw,
                pf.sh
              );
              node.prevAssetFaceSprite.position.set(prevSvt.faceX, prevSvt.faceY);
              node.prevAssetFaceSprite.scale.set(pTexScale);
              node.prevAssetFaceSprite.alpha = 1;
            }
          }
        }
        node.currGroupAlphaFilter.alpha = Math.max(0, Math.min(1, slot.crossFadeProgress));
        node.currGroup.filters = [node.currGroupAlphaFilter];
        node.currGroupAlphaActive = true;
      }

      if (svtScript && slot.prevFaceOnly && slot.prevFaceOnly > 0 && slot.faceFadeProgress < 1) {
        const pf = computeCharaFaceFrame(slot.prevFaceOnly, faceW, faceH, figureHeight, texScale);
        if (pf.sy >= 0 && pf.sy < tex.source.height) {
          node.prevFaceSprite.visible = true;
          node.prevFaceSprite.texture = this.textureStore.getSubTexture(
            slot.assetUrl,
            tex,
            pf.sx,
            pf.sy,
            pf.sw,
            pf.sh
          );
          node.prevFaceSprite.position.set(svtScript.faceX, svtScript.faceY);
          node.prevFaceSprite.scale.set(texScale);
          node.prevFaceSprite.alpha = 1;
        }
      }

      if (svtScript && slot.face > 0) {
        const cf = computeCharaFaceFrame(slot.face, faceW, faceH, figureHeight, texScale);
        if (cf.sy >= 0 && cf.sy < tex.source.height) {
          node.faceSprite.visible = true;
          node.faceSprite.texture = this.textureStore.getSubTexture(
            slot.assetUrl,
            tex,
            cf.sx,
            cf.sy,
            cf.sw,
            cf.sh
          );
          node.faceSprite.position.set(svtScript.faceX, svtScript.faceY);
          node.faceSprite.scale.set(texScale);
          node.faceSprite.alpha = slot.prevFaceOnly ? slot.faceFadeProgress : 1;
        }
      }

      const totalScale = slot.scale * svtScale;
      const useCenterYPivot = Math.abs(slot.rotationX) > 0.01 || slot.flipY;
      const isZRotated = Math.abs(slot.rotation) > 0.01;
      // FGO Unity's ScriptCharaData root transform (target of charaScale & charaRoll) sits at
      // stage-top + (slot.x, slot.y), while UIStandFigureR sits inside it at (offsetX, offsetY).
      // Only charaRollAxis Z rotates around figure center (figureHeight / 2); vertical flip and
      // charaRollAxis X pivot around the stage vertical center in local texture coordinates.
      const pivotY = useCenterYPivot
        ? offsetY + (STAGE_CENTER_Y + slot.y) / Math.max(0.01, totalScale)
        : isZRotated && slot.rotationPivot === 'center'
          ? figureHeight / 2
          : offsetY;

      node.container.pivot.set(figureWidth / 2 - offsetX, pivotY);
      node.container.position.set(
        originOffsetX + stageW / 2 + slot.x,
        originOffsetY - slot.y + totalScale * (pivotY - offsetY)
      );
      node.container.scale.set(totalScale * flipXSign, totalScale * cosX * flipYSign);
      node.container.rotation = rotZRad;

      maskBoundsW = figureWidth;
      maskBoundsH = bodyClipHeight;
    }

    node.container.zIndex = zIndex;

    // Cut-in / cut-out directional mask
    if (slot.cutin) {
      node.cutinMask.visible = true;
      const isCenteredAnchor =
        slot.assetType === 'scene' ||
        slot.assetType === 'equip' ||
        (slot.assetType === 'image' &&
          slot.imageVariant !== 'vertical' &&
          slot.imageVariant !== 'horizontal');
      node.cutinMask.position.set(
        isCenteredAnchor ? -maskBoundsW / 2 : 0,
        slot.assetType === 'scene'
          ? SCENE_SET_CENTER_Y - maskBoundsH / 2
          : isCenteredAnchor
            ? -maskBoundsH / 2
            : 0
      );
      drawWipeShape(
        node.cutinMask,
        maskBoundsW,
        maskBoundsH,
        slot.cutin.style,
        slot.cutin.progress,
        slot.cutin.direction === 'in' ? 'reveal' : 'hide',
        0xffffff
      );
      node.container.mask = node.cutinMask;
    } else if (node.container.mask) {
      node.container.mask = null;
      node.cutinMask.clear();
      node.cutinMask.visible = false;
    }
  }

  private updateSlotFilters(
    node: SlotDisplayNode,
    slot: AnimatedSlotFrame,
    useGroupAlpha: boolean
  ): void {
    const isComm = slot.activeEffects.includes('communication');
    const key = `${slot.filter}|${slot.filterColor ?? ''}|${isComm ? '1' : '0'}`;
    const keyChanged = key !== node.filterKey;
    const alphaChanged = useGroupAlpha !== node.groupAlphaActive;
    if (!keyChanged && !alphaChanged) return;

    if (keyChanged) {
      for (const f of node.cachedFilters) f.destroy();
      node.cachedFilters = [];
      node.filterKey = key;

      if (slot.filter === 'silhouette') {
        node.cachedFilters.push(createSilhouetteFilter(slot.filterColor));
      } else {
        const named = buildNamedColorFilter(slot.filter);
        if (named) node.cachedFilters.push(named);
      }

      if (isComm) {
        node.cachedFilters.push(createHologramFilter());
      }
    }

    node.groupAlphaActive = useGroupAlpha;
    const combined = useGroupAlpha
      ? [...node.cachedFilters, node.groupAlphaFilter]
      : node.cachedFilters;
    node.container.filters = combined.length > 0 ? combined : null;
  }

  private updateSubCameras(
    frame: AnimatedStageFrame,
    subSlotGroups: Map<string, AnimatedSlotFrame[]>,
    stageW: number
  ): void {
    const activeIds = new Set(Object.keys(frame.subCameras));
    for (const [id, node] of this.subCameras.entries()) {
      if (!activeIds.has(id)) {
        this.subCamerasContainer.removeChild(node.outputSprite);
        this.destroySubCameraNode(node);
        this.subCameras.delete(id);
      }
    }

    for (const sub of Object.values(frame.subCameras)) {
      const slots = subSlotGroups.get(sub.id) ?? [];
      let node = this.subCameras.get(sub.id);
      const desiredRtWidth = stageW;

      if (!node) {
        node = this.createSubCameraNode(sub.id, desiredRtWidth);
        this.subCameras.set(sub.id, node);
        this.subCamerasContainer.addChild(node.outputSprite);
      } else if (node.rtWidth !== desiredRtWidth) {
        node.rtWidth = desiredRtWidth;
        node.renderTexture.resize(desiredRtWidth, SUB_CAMERA_RT_HEIGHT, 1);
      }

      if (sub.alpha <= 0.001 || slots.length === 0) {
        node.outputSprite.visible = false;
        continue;
      }

      this.renderSubCamera(node, sub, slots, stageW, frame);
    }
  }

  private createSubCameraNode(id: string, rtWidth: number): SubCameraDisplayNode {
    const renderTexture = RenderTexture.create({
      width: rtWidth,
      height: SUB_CAMERA_RT_HEIGHT,
      resolution: 1,
    });
    const sceneRoot = new Container();
    const cameraPivot = new Container();
    const slotsContainer = new Container();
    slotsContainer.sortableChildren = true;
    cameraPivot.addChild(slotsContainer);
    sceneRoot.addChild(cameraPivot);

    const outputSprite = new Sprite(renderTexture);
    outputSprite.anchor.set(0.5, 0.5);

    return {
      id,
      rtWidth,
      renderTexture,
      sceneRoot,
      cameraPivot,
      slotsContainer,
      slots: new Map(),
      outputSprite,
      maskFilterHandle: null,
      colorFilterName: 'normal',
      colorFilter: null,
      blurFilter: createManagedBlurFilter(false),
    };
  }

  private destroySubCameraNode(node: SubCameraDisplayNode): void {
    for (const slotNode of node.slots.values()) {
      this.destroySlotNode(slotNode);
    }
    node.slots.clear();
    node.maskFilterHandle?.filter.destroy();
    node.colorFilter?.destroy();
    node.blurFilter.destroy();
    node.sceneRoot.destroy({ children: true });
    node.outputSprite.destroy();
    node.renderTexture.destroy(true);
  }

  private renderSubCamera(
    node: SubCameraDisplayNode,
    sub: AnimatedSubCameraFrame,
    slots: AnimatedSlotFrame[],
    stageW: number,
    frame: AnimatedStageFrame
  ): void {
    const rtW = node.rtWidth;
    const originOffsetX = (rtW - stageW) / 2;
    const originOffsetY = SUB_CAMERA_RT_HEIGHT / 2 - STAGE_CENTER_Y; // +224px

    // Populate sub-camera's own slots in identical stage coordinates shifted into the 1024-tall RT
    this.syncSlotPool(
      node.slots,
      node.slotsContainer,
      slots,
      stageW,
      originOffsetX,
      originOffsetY,
      frame
    );

    // Apply sub-camera pan / zoom inside RT (subCameraRoll rotates the masked output quad on stage)
    node.cameraPivot.pivot.set(rtW / 2, SUB_CAMERA_RT_HEIGHT / 2);
    node.cameraPivot.position.set(
      rtW / 2 - sub.cameraX,
      SUB_CAMERA_RT_HEIGHT / 2 + sub.cameraY
    );
    node.cameraPivot.scale.set(sub.cameraScale);
    node.cameraPivot.rotation = 0;

    // Render offscreen into RenderTexture (transparent clear)
    this.app.renderer.render({
      container: node.sceneRoot,
      target: node.renderTexture,
      clear: true,
      clearColor: [0, 0, 0, 0],
    });

    // Composite onto main stage: subCameraRoll rotates the output quad + mask around stage center
    const rollRad = -(sub.cameraRotation * Math.PI) / 180;
    const cosR = Math.cos(rollRad);
    const sinR = Math.sin(rollRad);
    const localX = sub.x;
    const localY = -sub.y;
    const centerX = stageW / 2 + localX * cosR - localY * sinR;
    const centerY = STAGE_CENTER_Y + localX * sinR + localY * cosR;
    const dispScaleX = sub.scale * sub.stretchX;
    const dispScaleY = sub.scale * sub.stretchY;
    const dispW = rtW * dispScaleX;
    const dispH = SUB_CAMERA_RT_HEIGHT * dispScaleY;

    node.outputSprite.visible = true;
    node.outputSprite.position.set(centerX, centerY);
    node.outputSprite.scale.set(dispScaleX, dispScaleY);
    node.outputSprite.rotation = rollRad;
    node.outputSprite.alpha = Math.max(0, Math.min(1, sub.alpha));
    node.outputSprite.zIndex = SLOT_Z_INDEX_BASE + Math.round(sub.depth * SLOT_Z_INDEX_DEPTH_STEP);

    // Sub-camera color filter (e.g. maskEdge&gray) runs BEFORE maskEdge so the border keeps its pure color
    const subFilterNorm = (sub.filter || 'normal').toLowerCase();
    if (subFilterNorm !== node.colorFilterName) {
      node.colorFilterName = subFilterNorm;
      node.colorFilter?.destroy();
      node.colorFilter =
        subFilterNorm === 'aberration'
          ? createAberrationFilter(5)
          : buildNamedColorFilter(subFilterNorm);
    }

    const filters: Filter[] = [];
    if (node.colorFilter) {
      filters.push(node.colorFilter);
    }
    if (sub.maskUrl) {
      const maskTex: Texture | null = this.textureStore.getTexture(sub.maskUrl);
      if (maskTex) {
        if (!node.maskFilterHandle) {
          node.maskFilterHandle = createSubCameraMaskEdgeFilter(
            maskTex,
            sub.edgeWidth,
            sub.edgeColor,
            node.outputSprite
          );
        }
        node.maskFilterHandle.update(
          maskTex,
          centerX,
          centerY,
          dispW,
          dispH,
          sub.edgeWidth,
          sub.edgeColor,
          sub.alpha,
          rollRad
        );
        filters.push(node.maskFilterHandle.filter);
      } else {
        // Hide unmasked flash while mask texture is still decoding
        node.outputSprite.visible = false;
      }
    }

    if (sub.blurAmount > 0.05) {
      node.blurFilter.strength = sub.blurAmount;
      filters.push(node.blurFilter);
    }

    node.outputSprite.filters = filters.length > 0 ? filters : null;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    for (const node of this.mainSlots.values()) {
      this.destroySlotNode(node);
    }
    this.mainSlots.clear();

    for (const node of this.overlaySlots.values()) {
      this.destroySlotNode(node);
    }
    this.overlaySlots.clear();

    for (const sub of this.subCameras.values()) {
      this.destroySubCameraNode(sub);
    }
    this.subCameras.clear();

    this.mainBlurFilter.destroy();
    if (this.mainCameraNamedFilter && this.mainCameraNamedFilter !== this.aberrationFilter) {
      this.mainCameraNamedFilter.destroy();
    }
    this.aberrationFilter?.destroy();
    this.textureStore.destroy();

    if (this.initialized) {
      this.app.destroy(true, { children: true });
      this.initialized = false;
    }
  }
}
