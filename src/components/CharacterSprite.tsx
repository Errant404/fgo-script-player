import { useEffect, useRef, useState } from 'react';
import type { Region, SvtScript } from '../types/atlas';
import type { CharacterSlotState } from '../engine/types';
import {
  fetchSvtScripts,
  getCachedSvtScript,
  getCharaFigureBaseUrl,
} from '../services/atlasApi';
import {
  CHARA_FACE_DEFAULT_SIZE,
  CHARA_FACE_PAGE_SIZE,
  CHARA_FIGURE_DEFAULT_SIZE,
  DIMMED_CHARACTER_BRIGHTNESS,
  EQUIP_DEFAULT_TOP,
  EQUIP_DISPLAY_WIDTH,
  FILTER_TRANSITION_SEC,
  SCENE_SET_CENTER_Y,
  SCENE_TEXTURE_HEIGHT,
  SCENE_VERTICAL_BLEED_OFFSET,
  SLOT_Z_INDEX_BASE,
  SLOT_Z_INDEX_DEPTH_STEP,
  SLOT_Z_INDEX_EQUIP_OFFSET,
  SLOT_Z_INDEX_IMAGE_OFFSET,
  SLOT_Z_INDEX_TALKING_BOOST,
  STAGE_CENTER_Y,
} from '../engine/constants';
import { resourceCache } from '../services/cache';
import { useCachedAssetUrl } from '../hooks/useCachedAssetUrl';

interface CharacterSpriteProps {
  region: Region;
  slot: CharacterSlotState;
  stageWidth: number;
  dimmed: boolean;
  isTalking: boolean;
  cameraFilter: string;
}

export function CharacterSprite({
  region,
  slot,
  stageWidth,
  dimmed,
  isTalking,
  cameraFilter,
}: CharacterSpriteProps) {
  const charaGraphId = slot.charaGraphId;
  const [svtScript, setSvtScript] = useState<SvtScript | undefined>(() =>
    charaGraphId ? getCachedSvtScript(region, charaGraphId) : undefined
  );
  const [baseDims, setBaseDims] = useState<{ width: number; height: number }>({
    width: CHARA_FIGURE_DEFAULT_SIZE,
    height: CHARA_FIGURE_DEFAULT_SIZE,
  });

  useEffect(() => {
    let cancelled = false;
    if (slot.assetType !== 'chara' || !charaGraphId) return;

    const cached = getCachedSvtScript(region, charaGraphId);
    if (cached) {
      setSvtScript(cached);
    } else {
      fetchSvtScripts(region, [charaGraphId]).then((map) => {
        if (!cancelled) {
          setSvtScript(map.get(charaGraphId));
        }
      });
    }

    const baseUrl = getCharaFigureBaseUrl(region, charaGraphId);
    resourceCache.getImageDimensions(baseUrl).then((dims) => {
      if (!cancelled) setBaseDims(dims);
    });

    return () => {
      cancelled = true;
    };
  }, [region, slot.assetType, charaGraphId]);

  const cachedAssetUrl = useCachedAssetUrl(slot.assetUrl);

  // Cross-fade tracking for charaChange / charaCrossFade and charaFaceFade
  const bodyLayerRef = useRef<HTMLDivElement | null>(null);
  const faceLayerRef = useRef<HTMLDivElement | null>(null);
  const lastAssetRef = useRef<string | null>(null);
  const lastFaceRef = useRef<number>(slot.face);
  const [prevAssetUrl, setPrevAssetUrl] = useState<string | null>(null);
  const [prevFace, setPrevFace] = useState<number | null>(null);

  useEffect(() => {
    const prev = lastAssetRef.current;
    lastAssetRef.current = cachedAssetUrl;
    if (
      slot.assetType !== 'chara' ||
      !cachedAssetUrl ||
      !prev ||
      prev === cachedAssetUrl ||
      slot.crossFadeSec <= 0
    ) {
      setPrevAssetUrl(null);
      return;
    }
    setPrevAssetUrl(prev);
    const bodyEl = bodyLayerRef.current;
    const durMs = Math.round(slot.crossFadeSec * 1000);
    if (!bodyEl || typeof bodyEl.animate !== 'function') {
      const t = window.setTimeout(() => setPrevAssetUrl(null), durMs);
      return () => window.clearTimeout(t);
    }
    const anim = bodyEl.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: durMs,
      easing: 'ease',
    });
    anim.onfinish = () => setPrevAssetUrl(null);
    return () => anim.cancel();
  }, [cachedAssetUrl, slot.assetType, slot.crossFadeSec]);

  useEffect(() => {
    const prev = lastFaceRef.current;
    lastFaceRef.current = slot.face;
    if (
      slot.assetType !== 'chara' ||
      prev === slot.face ||
      prev <= 0 ||
      slot.face <= 0 ||
      slot.faceTransitionSec <= 0
    ) {
      setPrevFace(null);
      return;
    }
    setPrevFace(prev);
    const faceEl = faceLayerRef.current;
    const durMs = Math.round(slot.faceTransitionSec * 1000);
    if (!faceEl || typeof faceEl.animate !== 'function') {
      const t = window.setTimeout(() => setPrevFace(null), durMs);
      return () => window.clearTimeout(t);
    }
    const anim = faceEl.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: durMs,
      easing: 'ease',
    });
    anim.onfinish = () => setPrevFace(null);
    return () => anim.cancel();
  }, [slot.face, slot.assetType, slot.faceTransitionSec]);

  if (!slot.assetUrl || !cachedAssetUrl) return null;

  const filters: string[] = [];
  if (slot.filter === 'silhouette') {
    filters.push('brightness(0)');
  } else if (dimmed) {
    filters.push(`brightness(${DIMMED_CHARACTER_BRIGHTNESS})`);
  }
  if (cameraFilter === 'gray') {
    filters.push('grayscale(1)');
  }
  const filterCss = filters.length > 0 ? filters.join(' ') : 'none';

  const zIndex =
    SLOT_Z_INDEX_BASE +
    Math.round(slot.depth * SLOT_Z_INDEX_DEPTH_STEP) +
    (isTalking ? SLOT_Z_INDEX_TALKING_BOOST : 0);
  const opacity = slot.visible ? slot.alpha : 0;
  const moveDuration = `${Math.max(0, slot.transitionSec)}s`;
  const opacityDuration = `${Math.max(0, slot.opacityTransitionSec)}s`;

  // Handle Equip (Craft Essence / CharaGraph)
  if (slot.assetType === 'equip') {
    const left = (stageWidth - EQUIP_DISPLAY_WIDTH) / 2 + slot.x;
    const top = EQUIP_DEFAULT_TOP - slot.y;
    return (
      <div
        className="stage-slot stage-slot-equip"
        style={{
          left,
          top,
          width: EQUIP_DISPLAY_WIDTH,
          opacity,
          zIndex: zIndex + SLOT_Z_INDEX_EQUIP_OFFSET,
          transform: `scale(${slot.scale}) rotate(${slot.rotation}deg)`,
          transition: `opacity ${opacityDuration} ease, left ${moveDuration} ease, top ${moveDuration} ease, transform ${moveDuration} ease`,
          filter: filterCss,
        }}
      >
        <img src={cachedAssetUrl} alt={slot.baseName} draggable={false} />
      </div>
    );
  }

  // Handle SceneSet (background used as slot; Unity pivot is bottom-center with SCENE_SET_CENTER_Y baseline)
  if (slot.assetType === 'scene') {
    const top = SCENE_VERTICAL_BLEED_OFFSET - (slot.y - SCENE_SET_CENTER_Y);
    return (
      <div
        className="stage-slot stage-slot-scene"
        style={{
          left: slot.x,
          top,
          width: stageWidth,
          height: SCENE_TEXTURE_HEIGHT,
          opacity,
          zIndex: Math.max(1, zIndex),
          transformOrigin: 'center center',
          transform: `scale(${slot.scale})`,
          transition: `opacity ${opacityDuration} ease, left ${moveDuration} ease, top ${moveDuration} ease, transform ${moveDuration} ease`,
          filter: filterCss,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      />
    );
  }

  // Handle ImageSet / VerticalImageSet / HorizontalImageSet
  if (slot.assetType === 'image') {
    return (
      <div
        className="stage-slot stage-slot-image"
        style={{
          left: stageWidth / 2 + slot.x,
          top: STAGE_CENTER_Y - slot.y,
          opacity,
          zIndex: zIndex + SLOT_Z_INDEX_IMAGE_OFFSET,
          transform: `translate(-50%, -50%) scale(${slot.scale * (slot.flipX ? -1 : 1)}, ${slot.scale}) rotate(${slot.rotation}deg)`,
          transition: `opacity ${opacityDuration} ease, left ${moveDuration} ease, top ${moveDuration} ease, transform ${moveDuration} ease`,
          filter: filterCss,
        }}
      >
        <img src={cachedAssetUrl} alt={slot.baseName} draggable={false} />
      </div>
    );
  }

  // Standard CharaFigure (Body + Face compositing)
  const figureWidth = baseDims.width;
  const figureHeight = baseDims.height;
  const offsetX = svtScript?.offsetX ?? 0;
  const offsetY = svtScript?.offsetY ?? 0;
  const svtScale = svtScript?.scale ?? 1;

  const faceW =
    svtScript?.extendData?.faceSizeRect?.[0] ??
    svtScript?.extendData?.faceSize ??
    CHARA_FACE_DEFAULT_SIZE;
  const faceH =
    svtScript?.extendData?.faceSizeRect?.[1] ??
    svtScript?.extendData?.faceSize ??
    CHARA_FACE_DEFAULT_SIZE;

  // Clip body height when bottom face row is packed inside the default 1024x1024 base sheet
  const bodyClipHeight =
    faceH === CHARA_FACE_DEFAULT_SIZE && figureHeight === CHARA_FIGURE_DEFAULT_SIZE
      ? CHARA_FIGURE_DEFAULT_SIZE - CHARA_FACE_DEFAULT_SIZE
      : figureHeight;

  const left = (stageWidth - figureWidth) / 2 + offsetX + slot.x;
  const top = -offsetY - slot.y;

  const computeFaceBgPos = (faceNum: number) => {
    const faceIdx = faceNum - 1;
    const perRow = Math.max(1, Math.floor(CHARA_FACE_PAGE_SIZE / faceW));
    const col = faceIdx % perRow;
    const row = Math.floor(faceIdx / perRow);
    const page = Math.floor(row / perRow);
    const rowInPage = row % perRow;
    const srcX = col * faceW;
    const srcY =
      faceH === CHARA_FACE_DEFAULT_SIZE && figureHeight === CHARA_FIGURE_DEFAULT_SIZE
        ? CHARA_FIGURE_DEFAULT_SIZE - CHARA_FACE_DEFAULT_SIZE + CHARA_FACE_DEFAULT_SIZE * row
        : figureHeight + CHARA_FACE_PAGE_SIZE * page + rowInPage * faceH;
    return `${-srcX}px ${-srcY}px`;
  };

  let prevFaceNode = null;
  if (prevFace && prevFace > 0 && svtScript) {
    prevFaceNode = (
      <div
        className="chara-face-layer"
        style={{
          left: svtScript.faceX,
          top: svtScript.faceY,
          width: faceW,
          height: faceH,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundPosition: computeFaceBgPos(prevFace),
          backgroundSize: `${figureWidth}px auto`,
        }}
      />
    );
  }

  let faceNode = null;
  if (slot.face > 0 && svtScript) {
    faceNode = (
      <div
        ref={faceLayerRef}
        className="chara-face-layer"
        style={{
          left: svtScript.faceX,
          top: svtScript.faceY,
          width: faceW,
          height: faceH,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundPosition: computeFaceBgPos(slot.face),
          backgroundSize: `${figureWidth}px auto`,
        }}
      />
    );
  }

  const totalScale = slot.scale * svtScale;
  const scaleX = slot.flipX ? -totalScale : totalScale;

  return (
    <div
      key={slot.shakeNonce > 0 ? `${slot.code}-shake-${slot.shakeNonce}` : slot.code}
      className={`stage-slot stage-slot-chara ${slot.shakeNonce > 0 ? 'anim-shake' : ''}`}
      style={{
        left,
        top,
        width: figureWidth,
        height: bodyClipHeight,
        opacity,
        zIndex,
        transformOrigin: 'center top',
        transform: `scale(${scaleX}, ${totalScale}) rotate(${slot.rotation}deg)`,
        transition: `opacity ${opacityDuration} ease, left ${moveDuration} ease, top ${moveDuration} ease, transform ${moveDuration} ease, filter ${FILTER_TRANSITION_SEC}s ease`,
        filter: filterCss,
      }}
    >
      {prevAssetUrl && (
        <div
          className="chara-body-layer"
          style={{
            width: figureWidth,
            height: bodyClipHeight,
            backgroundImage: `url("${prevAssetUrl}")`,
            backgroundPosition: '0 0',
            backgroundSize: `${figureWidth}px auto`,
          }}
        />
      )}
      <div
        ref={bodyLayerRef}
        className="chara-body-layer"
        style={{
          width: figureWidth,
          height: bodyClipHeight,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundPosition: '0 0',
          backgroundSize: `${figureWidth}px auto`,
        }}
      />
      {prevFaceNode}
      {faceNode}
    </div>
  );
}
