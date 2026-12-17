/**
 * Uniform lifecycle contract implemented by PixiJS stage layers and
 * controllers orchestrated by `PixiStage`.
 */
export interface StageLayer {
  update?(dtSec: number): void
  resize?(width: number, height: number): void
  clear(): void
  destroy(): void
}
