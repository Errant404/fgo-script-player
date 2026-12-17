import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, ImageSource, Matrix, Sprite, Texture } from 'pixi.js';

// Minimal DOM stub for PixiJS v8 GlProgram precision probe in Node vitest environment
if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    createElement: () => ({
      width: 1,
      height: 1,
      style: {},
      getContext: () => null,
    }),
  };
}

import {
  PixiStageRenderer,
  computeCharaBodyClipHeight,
  computeCharaFaceFrame,
  computeImageSpriteScale,
  usesCharaBottomFaceStrip,
} from '../PixiStageRenderer';
import {
  buildNamedColorFilter,
  createAberrationFilter,
  createHologramFilter,
  createManagedBlurFilter,
  createSilhouetteFilter,
  createSubCameraMaskEdgeFilter,
} from '../filters';
import { PixiTextureStore } from '../textureStore';
import { resourceCache } from '../../services/cache';
import * as atlasApi from '../../services/atlasApi';
import type { AnimatedSlotFrame, AnimatedStageFrame, AnimatedSubCameraFrame } from '../../engine/timeline';
import type { SvtScript } from '../../types/atlas';
import { STAGE_CENTER_Y, STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../../engine/constants';

function makeMockTexture(width: number, height: number): Texture {
  const source = new ImageSource({
    resource: { width, height } as unknown as HTMLCanvasElement,
    width,
    height,
  });
  return new Texture({ source });
}

function makeBaseSlot(overrides: Partial<AnimatedSlotFrame> = {}): AnimatedSlotFrame {
  return {
    code: 'A',
    assetType: 'chara',
    assetUrl: 'https://static.atlasacademy.io/JP/CharaFigure/100100/100100_merged.png',
    charaGraphId: 100100,
    face: 1,
    x: 0,
    y: 0,
    scale: 1,
    alpha: 1,
    brightness: 1,
    rotation: 0,
    rotationPivot: 'slot',
    rotationX: 0,
    flipX: false,
    flipY: false,
    depth: 0,
    filter: 'normal',
    activeEffects: [],
    crossFadeProgress: 1,
    faceFadeProgress: 1,
    cutin: null,
    isOverlay: false,
    ...overrides,
  };
}

function makeBaseFrame(overrides: Partial<AnimatedStageFrame> = {}): AnimatedStageFrame {
  return {
    fullScreen: false,
    backgroundUrl: null,
    prevBackgroundUrl: null,
    backgroundCrossFadeProgress: 1,
    camera: { x: 0, y: 0, scale: 1, rotation: 0 },
    cameraFilter: 'normal',
    backCameraColor: '#000000',
    blurAmount: 0,
    stageShakeOffset: { x: 0, y: 0 },
    messageShakeOffset: { x: 0, y: 0 },
    pictureFrameUrl: null,
    activeEffects: [],
    tintOverlay: { color: '#000000', alpha: 0 },
    fadeOverlay: { color: '#000000', alpha: 0 },
    maskOverlay: { color: '#000000', alpha: 0 },
    wipeOverlay: null,
    flash: null,
    slots: {},
    subCameras: {},
    talkingCode: null,
    charaTalkOn: false,
    charaTalkDepthOn: false,
    ...overrides,
  };
}

interface RendererHarness {
  renderer: PixiStageRenderer;
  textureMap: Map<string, Texture>;
  svtScriptMap: Map<number, SvtScript>;
  baseDimsMap: Map<number, { width: number; height: number }>;
  getBodyCalls: Array<{ url: string; w: number; h: number }>;
  getSubCalls: Array<{ url: string; x: number; y: number; w: number; h: number }>;
  internal: Record<string, any>;
}

function createRendererHarness(): RendererHarness {
  const renderer = new PixiStageRenderer();
  const internal = renderer as unknown as Record<string, any>;

  const textureMap = new Map<string, Texture>();
  const svtScriptMap = new Map<number, SvtScript>();
  const baseDimsMap = new Map<number, { width: number; height: number }>();
  const getBodyCalls: Array<{ url: string; w: number; h: number }> = [];
  const getSubCalls: Array<{ url: string; x: number; y: number; w: number; h: number }> = [];

  internal.initialized = true;
  internal.app = {
    renderer: {
      resize: vi.fn(),
      render: vi.fn(),
      background: { color: 0 },
    },
    stage: new Container(),
    canvas: { style: {} },
    destroy: vi.fn(),
  };

  internal.textureStore = {
    getTexture: (url: string | null | undefined) => (url ? textureMap.get(url) ?? null : null),
    getSvtScript: (_region: string, id: number) => svtScriptMap.get(id),
    getCharaBaseDims: (_region: string, id: number) =>
      baseDimsMap.get(id) ?? { width: 1024, height: 1024 },
    getBodyTexture: (url: string, parentTex: Texture, w: number, h: number) => {
      getBodyCalls.push({ url, w, h });
      return parentTex;
    },
    getSubTexture: (
      url: string,
      parentTex: Texture,
      x: number,
      y: number,
      w: number,
      h: number
    ) => {
      getSubCalls.push({ url, x, y, w, h });
      return parentTex;
    },
    clearFailed: vi.fn(),
    destroy: vi.fn(),
  };

  return {
    renderer,
    textureMap,
    svtScriptMap,
    baseDimsMap,
    getBodyCalls,
    getSubCalls,
    internal,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PixiJS v8 Renderer Audit Fixes', () => {
  describe('P0 #2: wipeFilter organic/vignette styles do not draw a left 50% black wall', () => {
    it('renders wipeFilter moya/moza/noiseUzumaki/sazanami symmetrically (not a left-half wall)', () => {
      for (const style of ['moya', 'moza', 'noiseUzumaki', 'sazanami']) {
        const { renderer, internal } = createRendererHarness();
        renderer.render(
          makeBaseFrame({
            wipeOverlay: {
              direction: 'out',
              style,
              color: '#000000',
              progress: 0.5,
              feather: 1,
            },
          })
        );

        const bounds = internal.wipeOverlay.getLocalBounds();
        // A left-to-right 50% wall only spans x in [0, 512] instead of spanning the full stage width (1024).
        expect(bounds.maxX, `${style} should not fall through to left-half wall`).toBeGreaterThan(
          STAGE_WIDTH_STANDARD * 0.9
        );
      }
    });
  });

  describe('P0 #5: CharaFigure face slicing for non-square faceSizeRect, [W,256], and trimmed sheets', () => {
    it('uses rowsPerPage (floor(1024 / fH)) for [750, 422] (1098305800) and renders trimmed bottom row', () => {
      const h = createRendererHarness();
      const url = 'https://static.atlasacademy.io/JP/CharaFigure/1098305800/1098305800_merged.png';
      // Real JP asset: 1024x4932, faceSizeRect [750, 422] -> perRow=1, rowsPerPage=2
      h.textureMap.set(url, makeMockTexture(1024, 4932));
      h.svtScriptMap.set(1098305800, {
        id: 1098305800,
        form: 0,
        faceX: 100,
        faceY: 50,
        offsetX: 0,
        offsetY: 120,
        scale: 1,
        extendData: { faceSizeRect: [750, 422] },
      } as unknown as SvtScript);

      // Face #2 (faceIdx=1, row=1, page=0, rowInPage=1) -> sy = 1024 + 422 = 1446
      h.renderer.render(
        makeBaseFrame({
          slots: {
            L: makeBaseSlot({ code: 'L', assetUrl: url, charaGraphId: 1098305800, face: 2 }),
          },
        })
      );
      const node = h.internal.mainSlots.get('L');
      expect(node.faceSprite.visible).toBe(true);
      expect(h.getSubCalls.at(-1)).toMatchObject({ x: 0, y: 1446, w: 750, h: 422 });

      // Face #8 (faceIdx=7, row=7, page=3, rowInPage=1) -> sy = 1024 + 3*1024 + 422 = 4518
      // Note 4518 + 422 = 4940 > 4932 (trimmed transparent bottom), so must still render!
      h.getSubCalls.length = 0;
      h.renderer.render(
        makeBaseFrame({
          slots: {
            L: makeBaseSlot({ code: 'L', assetUrl: url, charaGraphId: 1098305800, face: 8 }),
          },
        })
      );
      expect(node.faceSprite.visible).toBe(true);
      expect(h.getSubCalls.at(-1)).toMatchObject({ x: 0, y: 4518, w: 750, h: 422 });
    });

    it('uses rowsPerPage for [300, 400] (1098296900) so Face #7 lands on page 1 (y=2048) even when bottom is trimmed to 2439', () => {
      const h = createRendererHarness();
      const url = 'https://static.atlasacademy.io/JP/CharaFigure/1098296900/1098296900_merged.png';
      // Real JP asset: 1024x2439, faceSizeRect [300, 400] -> perRow=3, rowsPerPage=2
      h.textureMap.set(url, makeMockTexture(1024, 2439));
      h.svtScriptMap.set(1098296900, {
        id: 1098296900,
        form: 0,
        faceX: 120,
        faceY: 80,
        offsetX: 0,
        offsetY: 100,
        scale: 1,
        extendData: { faceSizeRect: [300, 400] },
      } as unknown as SvtScript);

      // Face #7 (faceIdx=6, col=0, row=2, page=floor(2/2)=1, rowInPage=0) -> sy = 1024 + 1024 = 2048
      h.renderer.render(
        makeBaseFrame({
          slots: {
            E: makeBaseSlot({ code: 'E', assetUrl: url, charaGraphId: 1098296900, face: 7 }),
          },
        })
      );
      const node = h.internal.mainSlots.get('E');
      expect(node.faceSprite.visible).toBe(true);
      expect(h.getSubCalls.at(-1)).toMatchObject({ x: 0, y: 2048, w: 300, h: 400 });
    });

    it('requires faceW === 256 for the y=768 bottom-strip branch so [280, 256] (1098297000) keeps full 1024 body and slices faces starting at y=1024', () => {
      const h = createRendererHarness();
      const url = 'https://static.atlasacademy.io/JP/CharaFigure/1098297000/1098297000_merged.png';
      // Real JP asset: 1024x2048, faceSizeRect [280, 256]
      h.textureMap.set(url, makeMockTexture(1024, 2048));
      h.svtScriptMap.set(1098297000, {
        id: 1098297000,
        form: 0,
        faceX: 360,
        faceY: 120,
        offsetX: 0,
        offsetY: 120,
        scale: 1,
        extendData: { faceSizeRect: [280, 256] },
      } as unknown as SvtScript);

      h.renderer.render(
        makeBaseFrame({
          slots: {
            C: makeBaseSlot({ code: 'C', assetUrl: url, charaGraphId: 1098297000, face: 1 }),
          },
        })
      );

      expect(h.getBodyCalls.at(-1)).toMatchObject({ w: 1024, h: 1024 });
      expect(h.getSubCalls.at(-1)).toMatchObject({ x: 0, y: 1024, w: 280, h: 256 });
    });

    it('preserves standard [256, 256] bottom-strip layout at y=768 via exported pure helpers', () => {
      expect(usesCharaBottomFaceStrip(256, 256, 1024)).toBe(true);
      expect(computeCharaBodyClipHeight(256, 256, 1024)).toBe(768);
      expect(computeCharaFaceFrame(1, 256, 256, 1024, 1)).toEqual({
        sx: 0,
        sy: 768,
        sw: 256,
        sh: 256,
      });
      expect(computeCharaFaceFrame(5, 256, 256, 1024, 1)).toEqual({
        sx: 0,
        sy: 1024,
        sw: 256,
        sh: 256,
      });
      expect(usesCharaBottomFaceStrip(280, 256, 1024)).toBe(false);
      expect(computeCharaBodyClipHeight(280, 256, 1024)).toBe(1024);
    });
  });

  describe('P0 #6: SubCameraMaskEdge uses PixiJS v8 Filter subclass with calculateSpriteMatrix', () => {
    it('computes uMaskMatrix inside apply() via filterManager.calculateSpriteMatrix instead of reading uOutputFrame.xy', () => {
      const maskTex = makeMockTexture(1024, 1024);
      const outputSprite = new Sprite(makeMockTexture(1024, 1024));
      outputSprite.anchor.set(0.5, 0.5);

      const handle = createSubCameraMaskEdgeFilter(maskTex, 4, 'rgba(255,255,255,1)', outputSprite);
      const fragSrc: string = (handle.filter as any).glProgram?.fragment ?? '';
      expect(fragSrc).not.toContain('uOutputFrame.xy');
      expect(fragSrc).toContain('uMaskMatrix');

      const calcSpy = vi.fn((mat: Matrix) => mat.identity());
      const applySpy = vi.fn();
      const mockFilterManager = {
        calculateSpriteMatrix: calcSpy,
        applyFilter: applySpy,
      };

      (handle.filter as any).apply(mockFilterManager, {}, {}, false);
      expect(calcSpy).toHaveBeenCalledTimes(1);
      expect(applySpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('P1 #17: CharaFigure vertical pivot & position math (charaFlip V/F, charaRollAxis X/Z)', () => {
    it('keeps stage-center fixed on charaFlip V instead of throwing the servant upward by 2*offsetY', () => {
      const h = createRendererHarness();
      const url = 'https://static.atlasacademy.io/JP/CharaFigure/8001001/8001001_merged.png';
      h.textureMap.set(url, makeMockTexture(1024, 1024));
      const offsetY = 160;
      h.svtScriptMap.set(8001001, {
        id: 8001001,
        form: 0,
        faceX: 384,
        faceY: 160,
        offsetX: 0,
        offsetY,
        scale: 1,
      } as unknown as SvtScript);

      // Render normal upright first
      h.renderer.render(
        makeBaseFrame({
          slots: {
            A: makeBaseSlot({ code: 'A', assetUrl: url, charaGraphId: 8001001, flipY: false }),
          },
        })
      );
      const node = h.internal.mainSlots.get('A');
      const localStageCenterY = offsetY + STAGE_CENTER_Y;
      const uprightScreenY =
        node.container.position.y + node.container.scale.y * (localStageCenterY - node.container.pivot.y);
      expect(uprightScreenY).toBeCloseTo(STAGE_CENTER_Y, 3);

      // Render vertically flipped (flipY = true)
      h.renderer.render(
        makeBaseFrame({
          slots: {
            A: makeBaseSlot({ code: 'A', assetUrl: url, charaGraphId: 8001001, flipY: true }),
          },
        })
      );
      const flippedScreenY =
        node.container.position.y + node.container.scale.y * (localStageCenterY - node.container.pivot.y);
      // Stage center pixel MUST remain at STAGE_CENTER_Y (288), not -32!
      expect(flippedScreenY).toBeCloseTo(STAGE_CENTER_Y, 3);

      // Stage top pixel (local y = offsetY) flips cleanly to stage bottom (STAGE_HEIGHT = 576)
      const flippedTopScreenY =
        node.container.position.y + node.container.scale.y * (offsetY - node.container.pivot.y);
      expect(flippedTopScreenY).toBeCloseTo(STAGE_HEIGHT, 3);
    });

    it('produces zero frame-1 vertical teleport when scaled charaRollAxis Z starts rotating', () => {
      const h = createRendererHarness();
      const url = 'https://static.atlasacademy.io/JP/CharaFigure/8001001/8001001_merged.png';
      h.textureMap.set(url, makeMockTexture(1024, 1024));
      const offsetY = 160;
      h.svtScriptMap.set(8001001, {
        id: 8001001,
        form: 0,
        faceX: 384,
        faceY: 160,
        offsetX: 0,
        offsetY,
        scale: 0.9,
      } as unknown as SvtScript);

      // Frame 0: rotation = 0, scale = 1.5
      h.renderer.render(
        makeBaseFrame({
          slots: {
            A: makeBaseSlot({
              code: 'A',
              assetUrl: url,
              charaGraphId: 8001001,
              scale: 1.5,
              rotation: 0,
              rotationPivot: 'center',
            }),
          },
        })
      );
      const node = h.internal.mainSlots.get('A');
      const yAt0 =
        node.container.position.y + node.container.scale.y * (offsetY - node.container.pivot.y);

      // Frame 1: rotation = 0.02 deg (switches pivotY from offsetY to figureHeight/2)
      h.renderer.render(
        makeBaseFrame({
          slots: {
            A: makeBaseSlot({
              code: 'A',
              assetUrl: url,
              charaGraphId: 8001001,
              scale: 1.5,
              rotation: 0.02,
              rotationPivot: 'center',
            }),
          },
        })
      );
      const yAtTinyRot =
        node.container.position.y + node.container.scale.y * (offsetY - node.container.pivot.y);

      expect(Math.abs(yAtTinyRot - yAt0)).toBeLessThan(0.5);
    });
  });

  describe('P1 #18: sceneSet zIndex occlusion & multi-hop layerParent container inheritance', () => {
    it('does not clamp sceneSet zIndex to 1 above charaDepth -1 or its own charaLayer children', () => {
      const h = createRendererHarness();
      const bgUrl = 'https://static.atlasacademy.io/JP/Back/back10000.png';
      const charaUrl = 'https://static.atlasacademy.io/JP/CharaFigure/8001001/8001001_merged.png';
      h.textureMap.set(bgUrl, makeMockTexture(1024, 626));
      h.textureMap.set(charaUrl, makeMockTexture(1024, 1024));

      h.renderer.render(
        makeBaseFrame({
          slots: {
            S1: makeBaseSlot({ code: 'S1', assetType: 'scene', assetUrl: bgUrl, depth: -5 }),
            S2: makeBaseSlot({ code: 'S2', assetType: 'scene', assetUrl: bgUrl, depth: -2 }),
            A: makeBaseSlot({ code: 'A', assetType: 'chara', assetUrl: charaUrl, depth: -1 }),
            CHILD: makeBaseSlot({
              code: 'CHILD',
              assetType: 'chara',
              assetUrl: charaUrl,
              layerParent: 'S1',
              depth: 0,
            }),
          },
        })
      );

      const s1Z = h.internal.mainSlots.get('S1').container.zIndex;
      const s2Z = h.internal.mainSlots.get('S2').container.zIndex;
      const aZ = h.internal.mainSlots.get('A').container.zIndex;
      const childZ = h.internal.mainSlots.get('CHILD').container.zIndex;

      expect(s1Z).toBeLessThan(s2Z);
      expect(s1Z).toBeLessThan(aZ);
      expect(s1Z).toBeLessThan(childZ);
    });

    it('resolves multi-hop layerParent chains, inherits subCameraLayer/isOverlay, and guards cycles', () => {
      const h = createRendererHarness();
      const charaUrl = 'https://static.atlasacademy.io/JP/CharaFigure/8001001/8001001_merged.png';
      h.textureMap.set(charaUrl, makeMockTexture(1024, 1024));

      const subCam: AnimatedSubCameraFrame = {
        id: '#A',
        alpha: 1,
        x: 0,
        y: 0,
        scale: 1,
        stretchX: 1,
        stretchY: 1,
        depth: 0,
        cameraX: 0,
        cameraY: 0,
        cameraScale: 1,
        cameraRotation: 0,
        blurAmount: 0,
        edgeWidth: 0,
        edgeColor: 'rgba(0,0,0,0)',
        filter: 'normal',
      };

      h.renderer.render(
        makeBaseFrame({
          subCameras: { '#A': subCam },
          slots: {
            ROOT: makeBaseSlot({
              code: 'ROOT',
              assetUrl: charaUrl,
              x: 100,
              y: 20,
              alpha: 0.5,
              subCameraLayer: '#A',
            }),
            MID: makeBaseSlot({
              code: 'MID',
              assetUrl: charaUrl,
              x: 30,
              y: 10,
              alpha: 0.8,
              layerParent: 'ROOT',
            }),
            LEAF: makeBaseSlot({
              code: 'LEAF',
              assetUrl: charaUrl,
              x: 5,
              y: 5,
              alpha: 1,
              layerParent: 'MID',
            }),
            OV_ROOT: makeBaseSlot({
              code: 'OV_ROOT',
              assetUrl: charaUrl,
              isOverlay: true,
            }),
            OV_CHILD: makeBaseSlot({
              code: 'OV_CHILD',
              assetUrl: charaUrl,
              layerParent: 'OV_ROOT',
            }),
            CYC1: makeBaseSlot({ code: 'CYC1', assetUrl: charaUrl, layerParent: 'CYC2' }),
            CYC2: makeBaseSlot({ code: 'CYC2', assetUrl: charaUrl, layerParent: 'CYC1' }),
          },
        })
      );

      // LEAF must inherit #A subCameraLayer (NOT leak into mainSlots)
      expect(h.internal.mainSlots.has('LEAF')).toBe(false);
      expect(h.internal.subCameras.get('#A').slots.has('LEAF')).toBe(true);
      // Accumulated x = 100 + 30 + 5 = 135 -> container.position.x = 512 + 135 = 647
      const leafNode = h.internal.subCameras.get('#A').slots.get('LEAF');
      expect(leafNode.container.position.x).toBeCloseTo(STAGE_WIDTH_STANDARD / 2 + 135, 3);

      // OV_CHILD must inherit isOverlay -> routed to overlaySlots
      expect(h.internal.mainSlots.has('OV_CHILD')).toBe(false);
      expect(h.internal.overlaySlots.has('OV_CHILD')).toBe(true);
    });
  });

  describe('P1 #19: flashOverlay renders above fadeOverlay, wipeOverlay, and maskOverlay', () => {
    it('places flashOverlay after fadeOverlay, wipeOverlay, and maskOverlay in rootContainer', () => {
      const { internal } = createRendererHarness();
      const children: unknown[] = internal.rootContainer.children;
      const flashIdx = children.indexOf(internal.flashOverlay);
      const fadeIdx = children.indexOf(internal.fadeOverlay);
      const wipeIdx = children.indexOf(internal.wipeOverlay);
      const maskIdx = children.indexOf(internal.maskOverlay);

      expect(flashIdx).toBeGreaterThan(fadeIdx);
      expect(flashIdx).toBeGreaterThan(wipeIdx);
      expect(flashIdx).toBeGreaterThan(maskIdx);
    });
  });

  describe('P1 #20: charaCrossFade prevGroup stays aligned when svtScale !== 1 or prevSvtScale !== 1', () => {
    it('places outgoing prevGroup anchor at exact standalone screen coordinates', () => {
      const h = createRendererHarness();
      const prevUrl = 'https://static.atlasacademy.io/JP/CharaFigure/98004000/98004000_merged.png';
      const currUrl = 'https://static.atlasacademy.io/JP/CharaFigure/8001001/8001001_merged.png';
      h.textureMap.set(prevUrl, makeMockTexture(1024, 1024));
      h.textureMap.set(currUrl, makeMockTexture(1024, 1024));

      const prevOffsetX = 24;
      const prevOffsetY = 138;
      const prevSvtScale = 0.95;
      const currOffsetX = -16;
      const currOffsetY = 90;
      const currSvtScale = 1.2;

      h.svtScriptMap.set(98004000, {
        id: 98004000,
        form: 0,
        faceX: 384,
        faceY: 160,
        offsetX: prevOffsetX,
        offsetY: prevOffsetY,
        scale: prevSvtScale,
      } as unknown as SvtScript);
      h.svtScriptMap.set(8001001, {
        id: 8001001,
        form: 0,
        faceX: 384,
        faceY: 160,
        offsetX: currOffsetX,
        offsetY: currOffsetY,
        scale: currSvtScale,
      } as unknown as SvtScript);

      const slotScale = 1.1;
      const slotX = 40;
      const slotY = 25;

      // Render crossfade from 98004000 -> 8001001
      h.renderer.render(
        makeBaseFrame({
          slots: {
            A: makeBaseSlot({
              code: 'A',
              assetUrl: currUrl,
              charaGraphId: 8001001,
              prevAssetUrl: prevUrl,
              prevCharaGraphId: 98004000,
              prevFace: 1,
              crossFadeProgress: 0.4,
              scale: slotScale,
              x: slotX,
              y: slotY,
            }),
          },
        })
      );

      const node = h.internal.mainSlots.get('A');
      const c = node.container;
      const pg = node.prevGroup;

      // Map a local point (lx, ly) inside prevGroup to stage coordinates:
      const toStage = (lx: number, ly: number) => {
        const inContainerX = pg.position.x + pg.scale.x * (lx - pg.pivot.x);
        const inContainerY = pg.position.y + pg.scale.y * (ly - pg.pivot.y);
        return {
          x: c.position.x + c.scale.x * (inContainerX - c.pivot.x),
          y: c.position.y + c.scale.y * (inContainerY - c.pivot.y),
        };
      };

      // The anchor point (prevFigW/2 - prevOffsetX, prevOffsetY) MUST land at (stageW/2 + slotX, -slotY)
      const anchorStage = toStage(1024 / 2 - prevOffsetX, prevOffsetY);
      expect(anchorStage.x).toBeCloseTo(STAGE_WIDTH_STANDARD / 2 + slotX, 3);
      expect(anchorStage.y).toBeCloseTo(-slotY, 3);

      // And a point +100px away in prev local space must scale by slotScale * prevSvtScale
      const shiftedStage = toStage(1024 / 2 - prevOffsetX + 100, prevOffsetY + 100);
      expect(shiftedStage.x - anchorStage.x).toBeCloseTo(100 * slotScale * prevSvtScale, 3);
      expect(shiftedStage.y - anchorStage.y).toBeCloseTo(100 * slotScale * prevSvtScale, 3);
    });
  });

  describe('P1 #21: PixiTextureStore lifecycle, dedupe, clearFailed, and svtScript backoff', () => {
    it('does not leak GPU textures on sync/async getTexture + ensureTexture race', async () => {
      const store = new PixiTextureStore();
      const url = 'https://example.test/chara_race.png';

      let resolveAsset!: (val: string) => void;
      const assetPromise = new Promise<string>((r) => {
        resolveAsset = r;
      });
      vi.spyOn(resourceCache, 'resolveAssetUrl').mockReturnValue(assetPromise);

      const decodedImg = { complete: true, naturalWidth: 1024, naturalHeight: 1024, width: 1024, height: 1024 } as HTMLImageElement;
      const getDecodedSpy = vi.spyOn(resourceCache, 'getDecodedImage').mockReturnValueOnce(undefined);

      // Stub global Image so loadUrlIntoTexture resolves cleanly in Node
      const origImage = globalThis.Image;
      class FakeImage {
        crossOrigin = '';
        width = 1024;
        height = 1024;
        naturalWidth = 1024;
        naturalHeight = 1024;
        complete = true;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      (globalThis as any).Image = FakeImage;

      try {
        // Kick off async ensureTexture via getTexture miss
        expect(store.getTexture(url)).toBeNull();

        // Next frame: sync decoded image becomes available before async finishes
        getDecodedSpy.mockReturnValue(decodedImg);
        const syncTex = store.getTexture(url);
        expect(syncTex).not.toBeNull();
        const syncDestroySpy = vi.spyOn(syncTex!, 'destroy');

        // Now async load resolves
        resolveAsset('blob:fake-race');
        const asyncTex = await store.ensureTexture(url);
        await new Promise((r) => setTimeout(r, 10));

        // Either asyncTex reuses syncTex (same instance, zero leaks) OR the replaced texture was destroyed
        const reusedSync = asyncTex === syncTex && store.getTexture(url) === syncTex;
        expect(reusedSync || syncDestroySpy.mock.calls.length > 0).toBe(true);
      } finally {
        (globalThis as any).Image = origImage;
        store.destroy();
      }
    });

    it('destroys textures created by in-flight ensureTexture resolving after destroy()', async () => {
      const store = new PixiTextureStore();
      const url = 'https://example.test/post_destroy.png';

      let resolveAsset!: (val: string) => void;
      const assetPromise = new Promise<string>((r) => {
        resolveAsset = r;
      });
      vi.spyOn(resourceCache, 'resolveAssetUrl').mockReturnValue(assetPromise);

      const origImage = globalThis.Image;
      class FakeImage {
        crossOrigin = '';
        width = 512;
        height = 512;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      (globalThis as any).Image = FakeImage;

      try {
        const p = store.ensureTexture(url);
        store.destroy();
        resolveAsset('blob:after-destroy');
        const res = await p;
        expect(res).toBeNull();
        expect((store as any).textures.size).toBe(0);
      } finally {
        (globalThis as any).Image = origImage;
      }
    });

    it('exposes clearFailed() to reset permanently failed URLs', async () => {
      const store = new PixiTextureStore();
      const url = 'https://example.test/transient_fail.png';
      const resolveSpy = vi
        .spyOn(resourceCache, 'resolveAssetUrl')
        .mockRejectedValueOnce(new Error('network blip'));

      expect(await store.ensureTexture(url)).toBeNull();
      // While failed, ensureTexture returns null without retrying
      expect(await store.ensureTexture(url)).toBeNull();
      expect(resolveSpy).toHaveBeenCalledTimes(1);

      expect(typeof (store as any).clearFailed).toBe('function');
      (store as any).clearFailed();

      resolveSpy.mockRejectedValueOnce(new Error('second attempt'));
      await store.ensureTexture(url);
      expect(resolveSpy).toHaveBeenCalledTimes(2);
      store.destroy();
    });

    it('does not re-fetch svtScript every frame when negative-cached (null) or on fetch error', async () => {
      const store = new PixiTextureStore();
      const getCachedSpy = vi
        .spyOn(atlasApi, 'getCachedSvtScript')
        .mockReturnValue(null as unknown as SvtScript | undefined);
      const fetchSpy = vi
        .spyOn(atlasApi, 'fetchSvtScripts')
        .mockResolvedValue(new Map());

      expect(store.getSvtScript('JP', 99999999)).toBeUndefined();
      expect(store.getSvtScript('JP', 99999999)).toBeUndefined();
      // Negative-cached null must NOT trigger fetchSvtScripts at all
      expect(fetchSpy).not.toHaveBeenCalled();

      // Now test error backoff when getCachedSvtScript returns undefined and fetch fails
      getCachedSpy.mockReturnValue(undefined);
      fetchSpy.mockRejectedValue(new Error('500'));
      store.getSvtScript('JP', 88888888);
      await new Promise((r) => setTimeout(r, 10));
      // Immediately calling again on next frame must be throttled by cooldown
      store.getSvtScript('JP', 88888888);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      store.destroy();
    });
  });

  describe('P2: Filter HiDPI resolution, blur repeatEdgePixels, and shader edge/premul fixes', () => {
    it('sets resolution: "inherit" on all created filters and repeatEdgePixels=true on mainBlurFilter only', () => {
      const maskTex = makeMockTexture(1024, 1024);
      const ab = createAberrationFilter(5);
      const sil = createSilhouetteFilter('000000ff');
      const holo = createHologramFilter();
      const gray = buildNamedColorFilter('gray')!;
      const maskHandle = createSubCameraMaskEdgeFilter(maskTex, 3, 'rgba(255,255,255,1)');
      const blur = createManagedBlurFilter();

      expect(ab.resolution).toBe('inherit');
      expect(sil.resolution).toBe('inherit');
      expect(holo.resolution).toBe('inherit');
      expect(gray.resolution).toBe('inherit');
      expect(maskHandle.filter.resolution).toBe('inherit');
      expect(blur.resolution).toBe('inherit');

      const { internal } = createRendererHarness();
      expect(internal.mainBlurFilter.repeatEdgePixels).toBe(true);
      const subNode = internal.createSubCameraNode('#A', 1024);
      expect(subNode.blurFilter.repeatEdgePixels).toBe(false);
      const slotNode = internal.createSlotNode();
      expect(slotNode.prevGroupAlphaFilter.resolution).toBe('inherit');
      expect(slotNode.currGroupAlphaFilter.resolution).toBe('inherit');
      expect(slotNode.groupAlphaFilter.resolution).toBe('inherit');
    });

    it('clamps ABERRATION_FRAG UVs to uInputClamp with valid premul alpha and fixes SUB_CAMERA_MASK_EDGE_FRAG premul blending', () => {
      const ab = createAberrationFilter(5);
      const abFrag: string = (ab as any).glProgram?.fragment ?? '';
      expect(abFrag).toContain('uInputClamp');
      expect(abFrag).toContain('max(max(r.a, g.a), b.a)');

      const maskTex = makeMockTexture(1024, 1024);
      const maskHandle = createSubCameraMaskEdgeFilter(maskTex, 4, 'rgba(255,255,255,1)');
      const maskFrag: string = (maskHandle.filter as any).glProgram?.fragment ?? '';
      // Must NOT use the broken `mix(srcStraight, uEdgeColor.rgb, ea)` * outA path that squares ea on transparent pixels
      expect(maskFrag).not.toContain('mix(srcStraight');
    });
  });

  describe('Image slot scaling & depth ordering', () => {
    it('applies IMAGE_FULLSCREEN_LOGICAL_SIZE metadata for back10000/back10001 only in fullScreen mode', () => {
      expect(computeImageSpriteScale(1024, 1024, 'back10000', true)).toEqual({
        scaleX: 1344 / 1024,
        scaleY: 1,
      });

      expect(computeImageSpriteScale(1024, 1024, 'back10001', true)).toEqual({
        scaleX: 1344 / 1024,
        scaleY: 1,
      });

      // Non-fullscreen stays 1:1
      expect(computeImageSpriteScale(1024, 1024, 'back10000', false)).toEqual({
        scaleX: 1,
        scaleY: 1,
      });

      // back10000_fs is not in the curtain override map (scripts already scale it 1.5x)
      expect(computeImageSpriteScale(1024, 1024, 'back10000_fs', true)).toEqual({
        scaleX: 1,
        scaleY: 1,
      });
    });

    it('normalizes 2048x2048 non-strip HD Image/ textures onto the 1024x1024 logical quad', () => {
      expect(computeImageSpriteScale(2048, 2048, 'cut646_frame', true)).toEqual({
        scaleX: 0.5,
        scaleY: 0.5,
      });

      expect(computeImageSpriteScale(1024, 1024, 'black_fade_re', true)).toEqual({
        scaleX: 1,
        scaleY: 1,
      });
    });

    it('applies computed image scale in PixiStageRenderer and respects explicit charaDepth between image and chara slots', () => {
      const { renderer, textureMap, internal } = createRendererHarness();
      const backUrl = 'https://static.atlasacademy.io/CN/Image/back10000/back10000.png';
      const hdFrameUrl = 'https://static.atlasacademy.io/JP/Image/cut646_frame/cut646_frame.png';
      const stripUrl = 'https://static.atlasacademy.io/JP/Image/cut_strip/cut_strip.png';
      const charaUrl = 'https://static.atlasacademy.io/JP/CharaFigure/100100/100100_merged.png';
      textureMap.set(backUrl, makeMockTexture(1024, 1024));
      textureMap.set(hdFrameUrl, makeMockTexture(2048, 2048));
      textureMap.set(stripUrl, makeMockTexture(2048, 2048));
      textureMap.set(charaUrl, makeMockTexture(1024, 1024));

      const frame = makeBaseFrame({
        fullScreen: true,
        slots: {
          U: makeBaseSlot({
            code: 'U',
            assetType: 'image',
            imageName: 'back10000',
            assetUrl: backUrl,
            imageVariant: 'normal',
            scale: 1.02,
            y: 730,
            isOverlay: true,
          }),
          X: makeBaseSlot({
            code: 'X',
            assetType: 'image',
            imageName: 'cut646_frame',
            assetUrl: hdFrameUrl,
            imageVariant: 'normal',
            scale: 1.32,
            y: -345,
            depth: 1,
          }),
          A: makeBaseSlot({
            code: 'A',
            assetType: 'chara',
            assetUrl: charaUrl,
            depth: 2,
          }),
          S: makeBaseSlot({
            code: 'S',
            assetType: 'image',
            imageName: 'cut_strip',
            assetUrl: stripUrl,
            imageVariant: 'vertical',
            scale: 1,
          }),
        },
      });

      renderer.render(frame);

      const overlayPool = internal.overlaySlots as Map<string, any>;
      const mainPool = internal.mainSlots as Map<string, any>;
      expect(overlayPool.get('U').bodySprite.scale.x).toBeCloseTo(1344 / 1024, 5);
      expect(overlayPool.get('U').bodySprite.scale.y).toBeCloseTo(1, 5);
      expect(mainPool.get('X').bodySprite.scale.x).toBeCloseTo(0.5, 5);
      expect(mainPool.get('X').bodySprite.scale.y).toBeCloseTo(0.5, 5);
      expect(mainPool.get('S').bodySprite.scale.x).toBeCloseTo(1, 5);
      expect(mainPool.get('S').bodySprite.scale.y).toBeCloseTo(1, 5);
      // Explicit charaDepth: image depth 1 MUST render behind chara depth 2
      expect(mainPool.get('X').container.zIndex).toBeLessThan(mainPool.get('A').container.zIndex);
    });
  });
});
