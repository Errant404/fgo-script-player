import type { CommandGapDeclaration } from '../../core/registry.ts'
import { isKnownWipePattern } from '../../renderer/layers/Wipe.ts'
import { classifyEffectFamily } from '../../renderer/utils/effectTaxonomy.ts'
import { parseBlurArgs } from '../blur.ts'

/** Shared static/runtime gap classifier for procedural `Effect/Talk/*` commands. */
export function inspectProceduralEffectGap(
  rawName: string | undefined,
  isCharacterBound = false,
  paused = false,
): CommandGapDeclaration | null {
  const name = rawName?.trim()
  if (!name) return null
  const { family } = classifyEffectFamily(name)
  const scope = isCharacterBound ? 'character-anchored ' : ''
  const mode = paused ? ' (paused)' : ''
  return {
    level: 'degraded',
    reason: `Degraded: ${scope}effect "${name}" (family: ${family})${mode} uses procedural PixiJS approximation instead of Unity Effect/Talk prefab`,
  }
}

/** Shared static/runtime gap classifier for procedural GLSL wipe commands. */
export function inspectWipeGap(
  rawPattern: string | undefined,
): CommandGapDeclaration | null {
  const pattern = rawPattern?.trim()
  if (!pattern) return null
  if (!isKnownWipePattern(pattern)) {
    return {
      level: 'unimplemented',
      reason: `Unimplemented: unknown wipe pattern "${pattern}" falls back to default wipe shader`,
    }
  }
  return {
    level: 'degraded',
    reason: `Degraded: wipe pattern "${pattern}" uses procedural GLSL shader instead of Unity Wipe/${pattern} texture`,
  }
}

/** Shared static/runtime gap classifier for uniform PixiJS `BlurFilter` commands. */
export function inspectBlurGap(
  blurArgs: string[],
  commandLabel = 'blur',
): CommandGapDeclaration | null {
  const parsed = parseBlurArgs(blurArgs)
  if (!parsed) return null
  return {
    level: 'degraded',
    reason: `Degraded: [${commandLabel} ${parsed.type}] approximates camera DOF/radial blur with uniform PixiJS BlurFilter`,
  }
}
