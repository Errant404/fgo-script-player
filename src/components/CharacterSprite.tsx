import { useEffect, useState } from 'react';
import type { Region, SvtScript } from '../types/atlas';
import type { CharacterSlotState } from '../engine/types';
import {
  fetchSvtScripts,
  getCachedSvtScript,
  getCharaFigureBaseUrl,
} from '../services/atlasApi';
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
    width: 1024,
    height: 1024,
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

  if (!slot.assetUrl || !cachedAssetUrl) return null;

  const filters: string[] = [];
  if (slot.filter === 'silhouette') {
    filters.push('brightness(0)');
  } else if (dimmed) {
    filters.push('brightness(0.62)');
  }
  if (cameraFilter === 'gray') {
    filters.push('grayscale(1)');
  }
  const filterCss = filters.length > 0 ? filters.join(' ') : 'none';

  const zIndex = 10 + Math.round(slot.depth * 10) + (isTalking ? 2 : 0);
  const opacity = slot.visible ? slot.alpha : 0;
  const transitionDuration = `${Math.max(0, Math.min(slot.transitionSec, 20))}s`;

  // Handle Equip (Craft Essence / CharaGraph)
  if (slot.assetType === 'equip') {
    const equipWidth = 280;
    const left = (stageWidth - equipWidth) / 2 + slot.x;
    const top = 60 - slot.y;
    return (
      <div
        className="stage-slot stage-slot-equip"
        style={{
          left,
          top,
          width: equipWidth,
          opacity,
          zIndex: zIndex + 20,
          transform: `scale(${slot.scale}) rotate(${slot.rotation}deg)`,
          transition: `opacity ${transitionDuration} ease, left ${transitionDuration} ease, top ${transitionDuration} ease, transform ${transitionDuration} ease`,
          filter: filterCss,
        }}
      >
        <img src={cachedAssetUrl} alt={slot.baseName} draggable={false} />
      </div>
    );
  }

  // Handle SceneSet (background used as slot; Unity pivot is bottom-center with y=-200 baseline)
  if (slot.assetType === 'scene') {
    return (
      <div
        className="stage-slot stage-slot-scene"
        style={{
          left: slot.x,
          top: -225 - slot.y,
          width: stageWidth,
          height: 626,
          opacity,
          zIndex: Math.max(1, zIndex),
          transformOrigin: 'center bottom',
          transform: `scale(${slot.scale})`,
          transition: `opacity ${transitionDuration} ease, left ${transitionDuration} ease, top ${transitionDuration} ease, transform ${transitionDuration} ease`,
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
          top: 288 - slot.y,
          opacity,
          zIndex: zIndex + 15,
          transform: `translate(-50%, -50%) scale(${slot.scale * (slot.flipX ? -1 : 1)}, ${slot.scale}) rotate(${slot.rotation}deg)`,
          transition: `opacity ${transitionDuration} ease, left ${transitionDuration} ease, top ${transitionDuration} ease, transform ${transitionDuration} ease`,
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

  const defaultFaceSize = 256;
  const defaultFigureHeight = 1024;
  const faceW =
    svtScript?.extendData?.faceSizeRect?.[0] ??
    svtScript?.extendData?.faceSize ??
    defaultFaceSize;
  const faceH =
    svtScript?.extendData?.faceSizeRect?.[1] ??
    svtScript?.extendData?.faceSize ??
    defaultFaceSize;

  // Clip body height to 768 when bottom 256px of 1024x1024 base contains the first face row
  const bodyClipHeight =
    faceH === defaultFaceSize && figureHeight === defaultFigureHeight
      ? defaultFigureHeight - defaultFaceSize
      : figureHeight;

  const left = (stageWidth - figureWidth) / 2 + offsetX + slot.x;
  const top = -offsetY - slot.y;

  let faceNode = null;
  if (slot.face > 0 && svtScript) {
    const faceIdx = slot.face - 1;
    const facePageW = 1024;
    const facePageH = 1024;
    const perRow = Math.max(1, Math.floor(facePageW / faceW));
    const col = faceIdx % perRow;
    const row = Math.floor(faceIdx / perRow);
    const page = Math.floor(row / perRow);
    const rowInPage = row % perRow;
    const srcX = col * faceW;
    const srcY =
      faceH === defaultFaceSize && figureHeight === defaultFigureHeight
        ? defaultFigureHeight - defaultFaceSize + defaultFaceSize * row
        : figureHeight + facePageH * page + rowInPage * faceH;

    faceNode = (
      <div
        className="chara-face-layer"
        style={{
          left: svtScript.faceX,
          top: svtScript.faceY,
          width: faceW,
          height: faceH,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundPosition: `${-srcX}px ${-srcY}px`,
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
        transformOrigin: 'center 288px',
        transform: `scale(${scaleX}, ${totalScale}) rotate(${slot.rotation}deg)`,
        transition: `opacity ${transitionDuration} ease, left ${transitionDuration} ease, top ${transitionDuration} ease, transform ${transitionDuration} ease, filter 0.15s ease`,
        filter: filterCss,
      }}
    >
      <div
        className="chara-body-layer"
        style={{
          width: figureWidth,
          height: bodyClipHeight,
          backgroundImage: `url("${cachedAssetUrl}")`,
          backgroundPosition: '0 0',
          backgroundSize: `${figureWidth}px auto`,
        }}
      />
      {faceNode}
    </div>
  );
}
