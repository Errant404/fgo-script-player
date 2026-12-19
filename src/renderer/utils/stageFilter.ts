import type { Container, Filter } from 'pixi.js'

/**
 * Attaches a PixiJS v8 `Filter` to `target.filters` without duplicating it
 * or disturbing other active filters on the same display object.
 */
export function attachFilter(target: Container, filter: Filter): void {
  const existing = (target.filters ?? []).filter((f) => f !== filter)
  target.filters = [...existing, filter]
}

/**
 * Detaches a PixiJS v8 `Filter` from `target.filters`, resetting `filters` to
 * `null` when no filters remain.
 */
export function detachFilter(
  target: Container | null,
  filter: Filter | null,
): void {
  if (!target || !filter || !target.filters) return
  const remaining = target.filters.filter((f) => f !== filter)
  target.filters = remaining.length > 0 ? remaining : null
}
