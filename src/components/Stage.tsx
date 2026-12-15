import { useCallback, useEffect, useRef, useState } from 'react';
import type { Region } from '../types/atlas';
import type { StageState } from '../engine/types';
import {
  getWipeClipPaths,
  resolveCameraFilterCss,
  resolveEasing,
  SLOT_CHILD_DEPTH_OFFSET,
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
  startShakeAnimation,
} from '../engine/constants';
import { CharacterSprite } from './CharacterSprite';
import { useCachedAssetUrl } from '../hooks/useCachedAssetUrl';

interface StageProps {
  region: Region;
  state: StageState;
  onStageClick: () => void;
  onSkipMovie: () => void;
  onScaleChange?: (scale: number, logicalWidth: number) => void;
  skipMovieLabel: string;
  movieNoteLabel: string;
}

export function Stage({
  region,
  state,
  onStageClick,
  onSkipMovie,
  onScaleChange,
  skipMovieLabel,
  movieNoteLabel,
}: StageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  const logicalWidth = state.fullScreen ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
      // Use clientWidth/clientHeight (layout dimensions) so CSS rotate(90deg) forced landscape works accurately
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        const nextScale = Math.min(w / logicalWidth, h / STAGE_HEIGHT);
        setScale(nextScale);
        onScaleChange?.(nextScale, logicalWidth);
      }
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [logicalWidth, onScaleChange]);

  const [bgFallback, setBgFallback] = useState(false);

  useEffect(() => {
    setBgFallback(false);
  }, [state.backgroundUrl]);

  const resolvedBgUrl =
    state.backgroundUrl && bgFallback && state.backgroundUrl.includes('_1344_626.png')
      ? state.backgroundUrl.replace('_1344_626.png', '.png')
      : state.backgroundUrl;

  const handleBgError = useCallback(() => {
    if (!bgFallback && state.backgroundUrl?.includes('_1344_626.png')) {
      setBgFallback(true);
    }
  }, [bgFallback, state.backgroundUrl]);

  const cachedBgUrl = useCachedAssetUrl(resolvedBgUrl, handleBgError);
  const cachedPictureFrameUrl = useCachedAssetUrl(state.pictureFrameUrl);

  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const stageCanvasRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const wipeRef = useRef<HTMLDivElement | null>(null);
  const lastBgUrlRef = useRef<string | null>(null);
  const [prevBgUrl, setPrevBgUrl] = useState<string | null>(null);

  // WAAPI directional/shape wipe overlay (wipein/wipeout/wipeFilter/maskin/maskout)
  const wipeNonce = state.wipeOverlay?.nonce ?? 0;
  const wipeSpecRef = useRef(state.wipeOverlay);
  wipeSpecRef.current = state.wipeOverlay;
  useEffect(() => {
    const spec = wipeSpecRef.current;
    const el = wipeRef.current;
    if (!wipeNonce || !spec || !el || typeof el.animate !== 'function') return;
    const [fromClip, toClip] = getWipeClipPaths(
      spec.style,
      spec.direction === 'out' ? 'cover' : 'uncover'
    );
    const durMs = Math.max(0, Math.round(spec.durationSec * 1000));
    if (durMs === 0) {
      el.style.clipPath = toClip;
      return;
    }
    const anim = el.animate([{ clipPath: fromClip }, { clipPath: toClip }], {
      duration: durMs,
      easing: 'ease-in-out',
      fill: 'forwards',
    });
    return () => anim.cancel();
  }, [wipeNonce]);

  // WAAPI parameterized stage shake (supports shakeStop cancellation)
  const stageShakeNonce = state.stageShake?.nonce ?? 0;
  const stageShakeRef = useRef(state.stageShake);
  stageShakeRef.current = state.stageShake;
  useEffect(() => {
    const spec = stageShakeRef.current;
    const el = stageCanvasRef.current;
    if (!stageShakeNonce || !spec || !el) return;
    const anim = startShakeAnimation(el, spec);
    return () => anim?.cancel();
  }, [stageShakeNonce]);

  // WAAPI parameterized flash (supports once/loop + flashout/flashOff cancellation)
  const flashNonce = state.flash?.nonce ?? 0;
  const flashSpecRef = useRef(state.flash);
  flashSpecRef.current = state.flash;
  useEffect(() => {
    const spec = flashSpecRef.current;
    const el = flashRef.current;
    if (!flashNonce || !spec || !el || typeof el.animate !== 'function') return;
    const totalSec = Math.max(0.05, spec.inSec + spec.outSec);
    const peakOffset = spec.inSec > 0 ? Math.min(0.95, Math.max(0.05, spec.inSec / totalSec)) : 0.15;
    const anim = el.animate(
      [
        { opacity: 0, offset: 0 },
        { opacity: 0.92, offset: peakOffset },
        { opacity: 0, offset: 1 },
      ],
      {
        duration: Math.round(totalSec * 1000),
        iterations: spec.mode === 'loop' ? Infinity : 1,
        easing: 'ease-in-out',
      }
    );
    return () => anim.cancel();
  }, [flashNonce]);

  useEffect(() => {
    const prev = lastBgUrlRef.current;
    lastBgUrlRef.current = cachedBgUrl;
    if (!cachedBgUrl || !prev || prev === cachedBgUrl || state.backgroundCrossFadeSec <= 0) {
      setPrevBgUrl(null);
      return;
    }
    setPrevBgUrl(prev);
    const el = bgImgRef.current;
    if (!el || typeof el.animate !== 'function') {
      const t = window.setTimeout(() => setPrevBgUrl(null), state.backgroundCrossFadeSec * 1000);
      return () => window.clearTimeout(t);
    }
    const anim = el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: Math.round(state.backgroundCrossFadeSec * 1000),
      easing: 'ease',
    });
    anim.onfinish = () => setPrevBgUrl(null);
    return () => anim.cancel();
  }, [cachedBgUrl, state.backgroundCrossFadeSec]);

  const cameraFilters: string[] = [];
  const camFilterCss = resolveCameraFilterCss(state.cameraFilter);
  if (camFilterCss) cameraFilters.push(camFilterCss);
  if (state.blurAmount > 0) cameraFilters.push(`blur(${state.blurAmount}px)`);

  const hasSepia = state.activeEffects.some((e) => e.includes('sepia'));

  const characterList = Object.values(state.characters)
    .filter((slot) => !slot.subCameraLayer)
    .map((slot) => {
    if (slot.layerParent && state.characters[slot.layerParent]) {
      const parent = state.characters[slot.layerParent];
      return {
        ...slot,
        x: parent.x + slot.x,
        y: parent.y + slot.y,
        visible: slot.visible && parent.visible,
        alpha: slot.alpha * parent.alpha,
        depth: parent.depth + SLOT_CHILD_DEPTH_OFFSET,
      };
    }
    return slot;
  });

  return (
    <div
      ref={containerRef}
      className="stage-outer"
      onClick={onStageClick}
      role="presentation"
    >
      <div
        ref={stageCanvasRef}
        className="stage-canvas"
        style={{
          width: logicalWidth,
          height: STAGE_HEIGHT,
          transform: `scale(${scale})`,
        }}
      >
        {/* SVG RGB chromatic aberration filter for [cameraFilter aberration] */}
        <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
          <defs>
            <filter id="fgo-aberration" colorInterpolationFilters="sRGB">
              <feColorMatrix
                in="SourceGraphic"
                type="matrix"
                values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                result="red"
              />
              <feOffset in="red" dx="5" dy="0" result="redShift" />
              <feColorMatrix
                in="SourceGraphic"
                type="matrix"
                values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
                result="green"
              />
              <feColorMatrix
                in="SourceGraphic"
                type="matrix"
                values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
                result="blue"
              />
              <feOffset in="blue" dx="-5" dy="0" result="blueShift" />
              <feBlend in="redShift" in2="green" mode="screen" result="rg" />
              <feBlend in="rg" in2="blueShift" mode="screen" />
            </filter>
          </defs>
        </svg>
        {/* Camera transform wrapper */}
        <div
          className="stage-camera"
          style={{
            width: logicalWidth,
            height: STAGE_HEIGHT,
            transform: `translate(${-state.camera.x}px, ${state.camera.y}px) scale(${state.camera.scale})`,
            transition: `transform ${state.camera.durationSec}s ${resolveEasing(state.camera.easing)}, filter ${state.blurTransitionSec}s ease`,
            filter: cameraFilters.length > 0 ? cameraFilters.join(' ') : 'none',
          }}
        >
          {/* Previous Background (during cross-fade) */}
          {prevBgUrl && (
            <img
              className="stage-background"
              src={prevBgUrl}
              alt=""
              draggable={false}
            />
          )}

          {/* Background */}
          {cachedBgUrl && (
            <img
              ref={bgImgRef}
              className="stage-background"
              src={cachedBgUrl}
              alt=""
              draggable={false}
              onError={handleBgError}
            />
          )}

          {/* Characters / Images / Equips / SceneSets */}
          {characterList.map((slot) => {
            const isTalking =
              state.charaTalkOn &&
              state.talkingCode !== null &&
              slot.code === state.talkingCode;
            const dimmed =
              state.charaTalkOn &&
              state.talkingCode !== null &&
              slot.code !== state.talkingCode &&
              slot.assetType === 'chara';

            return (
              <CharacterSprite
                key={slot.code}
                region={region}
                slot={slot}
                stageWidth={logicalWidth}
                dimmed={dimmed}
                isTalking={isTalking && state.charaTalkDepthOn}
                cameraFilter={state.cameraFilter}
              />
            );
          })}
        </div>

        {/* Picture Frame */}
        {cachedPictureFrameUrl && (
          <div
            className="stage-picture-frame"
            style={{ backgroundImage: `url("${cachedPictureFrameUrl}")` }}
          />
        )}

        {/* Sepia effect overlay */}
        {hasSepia && <div className="stage-sepia-overlay" />}

        {/* Tint Overlay */}
        {state.tintOverlay.alpha > 0 && (
          <div
            className="stage-overlay"
            style={{
              backgroundColor: state.tintOverlay.color,
              opacity: state.tintOverlay.alpha,
              transition: `opacity ${state.tintOverlay.durationSec}s ease`,
            }}
          />
        )}

        {/* Wipe / Mask Overlay */}
        {state.wipeOverlay && (
          <div
            ref={wipeRef}
            className="stage-overlay stage-wipe-overlay"
            style={{
              backgroundColor: state.wipeOverlay.color,
              opacity: 1,
              clipPath:
                state.wipeOverlay.direction === 'out'
                  ? 'inset(0% 0% 0% 0%)'
                  : 'inset(0% 0% 0% 100%)',
            }}
          />
        )}

        {/* Fade Overlay */}
        <div
          className="stage-overlay"
          style={{
            backgroundColor: state.fadeOverlay.color,
            opacity: state.fadeOverlay.alpha,
            transition: `opacity ${state.fadeOverlay.durationSec}s ease`,
          }}
        />

        {/* Flash Effect */}
        {state.flash && (
          <div
            ref={flashRef}
            className="stage-flash"
            style={{ backgroundColor: state.flash.color, opacity: 0 }}
          />
        )}

        {/* Movie Overlay */}
        {state.movie && (
          <div
            className="stage-movie-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <video
              src={state.movie.movieUrl}
              controls
              autoPlay
              playsInline
              onEnded={onSkipMovie}
            />
            <div className="stage-movie-bar">
              <span>
                {movieNoteLabel}: {state.movie.movieName}
              </span>
              <button type="button" onClick={onSkipMovie}>
                {skipMovieLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
