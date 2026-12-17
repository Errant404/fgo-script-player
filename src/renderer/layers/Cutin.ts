import {
  Filter,
  GlProgram,
  type Sprite,
} from 'pixi.js'
import type {
  CharacterCutState,
  StageCharacterCutinOptions,
  StageCharacterCutoutOptions,
  WaitHandle,
} from '../../core/types.ts'
import { lerp, resolvedWaitHandle, Tween } from '../Tween.ts'
import type { StageLayer } from '../StageLayer.ts'
import { resolveWipePatternId } from './Wipe.ts'

const CUTIN_VERTEX = `
  in vec2 aPosition;
  out vec2 vTextureCoord;
  out vec2 vLocalUV;

  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;

  void main(void) {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
    vLocalUV = aPosition;
  }
`

// PixiJS v8 GLSL ES 3.00 fragment shader for per-slot directional/radial cut-in
// wipe masks. Reuses pattern IDs from `Wipe.ts` (`resolveWipePatternId`) so
// `[charaCutin]` / `[charaCutout]` share the exact same 28-pattern taxonomy.
const CUTIN_FRAGMENT = `
  in vec2 vTextureCoord;
  in vec2 vLocalUV;
  out vec4 finalColor;

  uniform sampler2D uTexture;
  uniform float uPattern;
  uniform float uProgress;
  uniform float uSoftness;

  void main() {
    vec4 color = texture(uTexture, vTextureCoord);
    if (uProgress <= 0.0) {
      finalColor = vec4(0.0);
      return;
    }
    if (uProgress >= 1.0) {
      finalColor = color;
      return;
    }

    vec2 uv = clamp(vLocalUV, 0.0, 1.0);

    int pat = int(uPattern + 0.5);
    float m = uv.x;

    if (pat == 1) {
      // circleIn: radial reveal from center outward
      m = clamp(length((uv - 0.5) * 2.0) / 1.41421356, 0.0, 1.0);
    } else if (pat == 3) {
      // downToUp: bottom-to-top reveal
      m = 1.0 - uv.y;
    } else if (pat == 4) {
      // upToDown: top-to-bottom reveal
      m = uv.y;
    } else if (pat == 5) {
      // rightToLeft / windRight: right-to-left reveal
      m = 1.0 - uv.x;
    } else if (pat == 6) {
      // leftToRight: left-to-right reveal
      m = uv.x;
    } else if (pat == 8) {
      // verBlind: 8 vertical Venetian blind slats
      m = fract(uv.x * 8.0);
    } else if (pat == 9) {
      // cutVer: horizontal split from center outward
      m = abs(uv.x - 0.5) * 2.0;
    } else if (pat == 24) {
      // leftUpToRightDown: diagonal top-left to bottom-right
      m = (uv.x + uv.y) * 0.5;
    } else if (pat == 25) {
      // leftDownToRightUp: diagonal bottom-left to top-right
      m = (uv.x + (1.0 - uv.y)) * 0.5;
    } else if (pat == 26) {
      // rightUpToLeftDown: diagonal top-right to bottom-left
      m = ((1.0 - uv.x) + uv.y) * 0.5;
    } else if (pat == 27) {
      // rightDownToLeftUp: diagonal bottom-right to top-left
      m = ((1.0 - uv.x) + (1.0 - uv.y)) * 0.5;
    }

    float s = clamp(uSoftness, 0.002, 0.5);
    float threshold = uProgress * (1.0 + s);
    float maskAlpha = 1.0 - smoothstep(threshold - s, threshold, m);
    finalColor = color * maskAlpha;
  }
`

interface ActiveCutinEntry {
  slot: string
  sprite: Sprite | null
  pattern: string
  patternId: number
  range: number
  mode: 'in' | 'out' | null
  progress: number
  tween: Tween | null
  filter: Filter | null
}

function attachFilter(sprite: Sprite, filter: Filter): void {
  const existing = (sprite.filters ?? []).filter((f) => f !== filter)
  sprite.filters = [...existing, filter]
}

function detachFilter(sprite: Sprite | null, filter: Filter | null): void {
  if (!sprite || !filter || !sprite.filters) return
  const remaining = sprite.filters.filter((f) => f !== filter)
  sprite.filters = remaining.length > 0 ? remaining : null
}

function createCutinFilter(
  patternId: number,
  progress: number,
  range: number,
): Filter | null {
  try {
    const glProgram = GlProgram.from({
      vertex: CUTIN_VERTEX,
      fragment: CUTIN_FRAGMENT,
      name: 'chara-cutin-wipe-filter',
    })
    return new Filter({
      glProgram,
      resources: {
        cutinUniforms: {
          uPattern: { value: patternId, type: 'f32' },
          uProgress: { value: progress, type: 'f32' },
          uSoftness: { value: Math.max(0.002, Math.min(0.5, range * 0.5)), type: 'f32' },
        },
      },
    })
  } catch {
    // Headless unit-test environments without WebGL2 fall back cleanly to alpha/state tracking.
    return null
  }
}

function updateCutinFilterUniforms(
  filter: Filter | null,
  patternId: number,
  progress: number,
  range: number,
): void {
  if (!filter) return
  const uniforms = (
    filter.resources as {
      cutinUniforms?: {
        uniforms: { uPattern: number; uProgress: number; uSoftness: number }
      }
    }
  ).cutinUniforms?.uniforms
  if (!uniforms) return
  uniforms.uPattern = patternId
  uniforms.uProgress = progress
  uniforms.uSoftness = Math.max(0.002, Math.min(0.5, range * 0.5))
}

/**
 * Dedicated `StageLayer` managing per-slot `[charaCutin]`, `[charaCutout]`,
 * and `[charaCutStop]` wipe-mask animations on slots owned by `CharacterLayer`.
 */
export class CutinLayer implements StageLayer {
  private readonly entries = new Map<string, ActiveCutinEntry>()
  private readonly getSlotSprite: (slot: string) => Sprite | null
  private readonly hideSlotImmediate: (slot: string) => void

  constructor(
    getSlotSprite: (slot: string) => Sprite | null,
    hideSlotImmediate: (slot: string) => void,
  ) {
    this.getSlotSprite = getSlotSprite
    this.hideSlotImmediate = hideSlotImmediate
  }

  startCutin(options: StageCharacterCutinOptions): WaitHandle {
    const { slot, pattern, durationSec, range, instant = false } = options
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )
    const safeRange = Math.max(0, Number.isFinite(range) ? range : 0)
    const patternId = resolveWipePatternId(pattern)

    this.cancelEntryTween(slot)

    const sprite = this.getSlotSprite(slot)
    if (sprite) {
      sprite.visible = true
      sprite.alpha = 1
    }

    const entry: ActiveCutinEntry = this.entries.get(slot) ?? {
      slot,
      sprite,
      pattern,
      patternId,
      range: safeRange,
      mode: null,
      progress: 1,
      tween: null,
      filter: null,
    }
    entry.sprite = sprite
    entry.pattern = pattern
    entry.patternId = patternId
    entry.range = safeRange
    this.entries.set(slot, entry)

    if (instant || safeDuration <= 0) {
      this.detachAndDestroyFilter(entry)
      entry.mode = null
      entry.progress = 1
      return resolvedWaitHandle()
    }

    if (sprite) {
      if (!entry.filter) {
        entry.filter = createCutinFilter(patternId, 0, safeRange)
      }
      if (entry.filter) {
        updateCutinFilterUniforms(entry.filter, patternId, 0, safeRange)
        attachFilter(sprite, entry.filter)
      }
    }

    entry.mode = 'in'
    entry.progress = 0

    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        const progress = lerp(0, 1, t)
        entry.progress = progress
        updateCutinFilterUniforms(entry.filter, patternId, progress, safeRange)
      },
      onComplete: () => {
        if (entry.tween === tween) {
          entry.tween = null
        }
        entry.mode = null
        entry.progress = 1
        this.detachAndDestroyFilter(entry)
      },
    })
    entry.tween = tween
    return tween.toWaitHandle()
  }

  startCutout(options: StageCharacterCutoutOptions): WaitHandle {
    const { slot, durationSec, instant = false } = options
    const safeDuration = Math.max(
      0,
      Number.isFinite(durationSec) ? durationSec : 0,
    )

    const existing = this.entries.get(slot)
    const pattern = existing?.pattern ?? 'leftToRight'
    const patternId = existing?.patternId ?? resolveWipePatternId(pattern)
    const range = existing?.range ?? 0

    this.cancelEntryTween(slot)

    const sprite = this.getSlotSprite(slot)
    const entry: ActiveCutinEntry = existing ?? {
      slot,
      sprite,
      pattern,
      patternId,
      range,
      mode: null,
      progress: 0,
      tween: null,
      filter: null,
    }
    entry.sprite = sprite
    this.entries.set(slot, entry)

    if (instant || safeDuration <= 0 || !sprite) {
      this.detachAndDestroyFilter(entry)
      entry.mode = null
      entry.progress = 0
      this.hideSlotImmediate(slot)
      return resolvedWaitHandle()
    }

    if (!entry.filter) {
      entry.filter = createCutinFilter(patternId, 1, range)
    }
    if (entry.filter) {
      updateCutinFilterUniforms(entry.filter, patternId, 1, range)
      attachFilter(sprite, entry.filter)
    }

    entry.mode = 'out'
    entry.progress = 1

    const tween = new Tween({
      durationSec: safeDuration,
      onUpdate: (t) => {
        const progress = lerp(1, 0, t)
        entry.progress = progress
        updateCutinFilterUniforms(entry.filter, patternId, progress, range)
      },
      onComplete: () => {
        if (entry.tween === tween) {
          entry.tween = null
        }
        entry.mode = null
        entry.progress = 0
        this.detachAndDestroyFilter(entry)
        this.hideSlotImmediate(slot)
      },
    })
    entry.tween = tween
    return tween.toWaitHandle()
  }

  stop(slot: string): void {
    const entry = this.entries.get(slot)
    if (!entry) return
    const wasOut = entry.mode === 'out'
    if (entry.tween) {
      entry.tween.cancel()
      entry.tween = null
    }
    entry.mode = null
    this.detachAndDestroyFilter(entry)
    if (wasOut) {
      entry.progress = 0
      this.hideSlotImmediate(slot)
    } else {
      entry.progress = 1
    }
  }

  getState(slot: string): CharacterCutState | null {
    const entry = this.entries.get(slot)
    if (!entry) return null
    return {
      active: entry.tween?.isActive ?? false,
      mode: entry.mode,
      pattern: entry.pattern,
      progress: entry.progress,
      range: entry.range,
    }
  }

  update(dtSec: number): void {
    for (const entry of this.entries.values()) {
      entry.tween?.step(dtSec)
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      if (entry.tween) {
        entry.tween.cancel()
        entry.tween = null
      }
      this.detachAndDestroyFilter(entry)
    }
    this.entries.clear()
  }

  destroy(): void {
    this.clear()
  }

  private cancelEntryTween(slot: string): void {
    const entry = this.entries.get(slot)
    if (!entry) return
    if (entry.tween) {
      entry.tween.cancel()
      entry.tween = null
    }
  }

  private detachAndDestroyFilter(entry: ActiveCutinEntry): void {
    if (entry.filter) {
      detachFilter(entry.sprite, entry.filter)
      entry.filter.destroy()
      entry.filter = null
    }
  }
}
