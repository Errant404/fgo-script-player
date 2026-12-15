import { useEffect, useRef, useState } from 'react';
import type { Region } from '../types/atlas';
import type { StageState } from '../engine/types';
import {
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../engine/constants';
import { StageTimeline } from '../engine/timeline';
import { PixiStageRenderer } from '../renderer/PixiStageRenderer';

interface StageProps {
  region: Region;
  scriptKey: string;
  state: StageState;
  snapNonce: number;
  onStageClick: () => void;
  onSkipMovie: () => void;
  onScaleChange?: (scale: number, logicalWidth: number) => void;
  skipMovieLabel: string;
  movieNoteLabel: string;
}

export function Stage({
  region,
  scriptKey,
  state,
  snapNonce,
  onStageClick,
  onSkipMovie,
  onScaleChange,
  skipMovieLabel,
  movieNoteLabel,
}: StageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  const logicalWidth = state.fullScreen ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD;

  // Responsive stage scaling (supports CSS rotate(90deg) forced mobile landscape)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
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

  // Persistent pure-TS Timeline + PixiJS v8 WebGL2 Renderer
  const timelineRef = useRef<StageTimeline | null>(null);
  if (!timelineRef.current) {
    timelineRef.current = new StageTimeline();
  }
  const rendererRef = useRef<PixiStageRenderer | null>(null);
  const lastSnapNonceRef = useRef(snapNonce);
  const lastScriptKeyRef = useRef(scriptKey);

  // Sync StageState changes into StageTimeline
  useEffect(() => {
    const timeline = timelineRef.current!;
    const scriptChanged = scriptKey !== lastScriptKeyRef.current;
    if (scriptChanged) {
      lastScriptKeyRef.current = scriptKey;
      timeline.reset();
    }
    const instant = snapNonce !== lastSnapNonceRef.current;
    lastSnapNonceRef.current = snapNonce;
    timeline.syncState(state, instant);
    rendererRef.current?.render(timeline.getFrame());
  }, [scriptKey, state, snapNonce]);

  // Keep renderer region & 4K display scale in sync
  useEffect(() => {
    rendererRef.current?.setRegion(region);
  }, [region]);

  useEffect(() => {
    rendererRef.current?.setDisplayScale(scale);
  }, [scale]);

  // Mount PixiStageRenderer once and drive 60fps requestAnimationFrame loop
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    let rafId = 0;
    let lastTs = performance.now();

    const renderer = new PixiStageRenderer();
    renderer.setRegion(region);
    renderer.setDisplayScale(scale);
    rendererRef.current = renderer;

    const tickLoop = (now: number) => {
      if (cancelled) return;
      const dtMs = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const frame = timelineRef.current!.tick(dtMs);
      renderer.render(frame);
      rafId = window.requestAnimationFrame(tickLoop);
    };

    renderer.init(host).then(() => {
      if (cancelled) return;
      lastTs = performance.now();
      renderer.render(timelineRef.current!.getFrame());
      rafId = window.requestAnimationFrame(tickLoop);
    });

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      rendererRef.current = null;
      renderer.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      className="stage-outer"
      onClick={onStageClick}
      role="presentation"
    >
      <div
        className="stage-canvas"
        style={{
          width: logicalWidth,
          height: STAGE_HEIGHT,
          transform: `scale(${scale})`,
        }}
      >
        <div ref={canvasHostRef} className="stage-pixi-host" />

        {/* Movie Overlay (HTML5 <video>) */}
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
