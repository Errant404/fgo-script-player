import type { Filter, Sprite } from 'pixi.js'

/**
 * Attaches a PixiJS v8 `Filter` to `sprite.filters` without duplicating it
 * or disturbing other active filters on the same sprite.
 */
export function attachFilter(sprite: Sprite, filter: Filter): void {
  const existing = (sprite.filters ?? []).filter((f) => f !== filter)
  sprite.filters = [...existing, filter]
}

/**
 * Detaches a PixiJS v8 `Filter` from `sprite.filters`, resetting `filters` to
 * `null` when no filters remain.
 */
export function detachFilter(
  sprite: Sprite | null,
  filter: Filter | null,
): void {
  if (!sprite || !filter || !sprite.filters) return
  const remaining = sprite.filters.filter((f) => f !== filter)
  sprite.filters = remaining.length > 0 ? remaining : null
}
