import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaFaceArgs {
  slot: string
  face: number
}

const NON_NEGATIVE_INT_RE = /^\d+$/

/**
 * Parses `[charaFace <slot> <faceId>]` arguments.
 *
 * Returns `null` when required arguments are missing or `<faceId>` is not a
 * non-negative integer.
 */
export function parseCharaFaceArgs(args: string[]): ParsedCharaFaceArgs | null {
  if (args.length < 2) {
    return null
  }
  const slot = args[0]
  const rawFace = args[1]
  if (!slot || !rawFace || !NON_NEGATIVE_INT_RE.test(rawFace)) {
    return null
  }
  const face = Number.parseInt(rawFace, 10)
  if (!Number.isSafeInteger(face) || face < 0) {
    return null
  }
  return { slot, face }
}

/**
 * Command: `[charaFace]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,821 / 8,897 JP scripts (99.1%), 412,606 total occurrences
 *   (407,498 standalone + 5,108 inline inside dialogue lines).
 * - **Syntax**: Strictly 2 arguments (`[charaFace <slot> <faceId>]`) in 100%
 *   of occurrences (0 single-arg, 0 three-arg forms).
 * - **`<slot>`**: Exact string key matching a slot registered by `[charaSet]`
 *   (31 distinct keys across the corpus: `A`–`Z`, `?`, `Ā`, `C195`, plus rare
 *   script typos such as `2` in `JP/0100040850:L60` and `L66`).
 * - **`<faceId>`**: Strictly 0-indexed non-negative integers in 100% of hits
 *   (0 non-integer values), ranging from `0` (default neutral expression,
 *   113,927 hits) up to `70` (`JP/9406050120:L298`).
 * - **Inline occurrences**: 5,108 hits embedded mid-dialogue to switch
 *   expressions between clauses (e.g. `JP/0100050121:L51`, `JP/9406050120:L298`,
 *   `JP/9408880220:L455`).
 *
 * ## Semantics
 * - Updates `state.characters[slot].face = face` while preserving all other
 *   slot fields (`charaGraphId`, `basePosition`, `baseName`, `visible`, `alpha`,
 *   `depth`, `scale`) and leaving all other slots untouched.
 * - May be invoked before `[charaFadein]` (pre-setting the expression for a
 *   hidden slot without triggering eager texture loads) or after `[charaFadein]`
 *   (updating the active expression on `PixiStage` via `setCharacterFace`).
 * - Calling `[charaFace]` on an unregistered slot (e.g. typo `JP/0100040850:L60`)
 *   records a non-fatal gap and does not create a ghost slot entry.
 * - Deterministic rollback and `?step=N` seek replay `[charaSet]` and
 *   `[charaFace]` in order, restoring the exact historical expression per slot.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L12` (Part 1 Fuyuki — `[charaFace C 0]` pre-set before `[charaFadein C 0]`)
 * - `JP/0100040850:L60,L66` (Part 1 London — unknown slot typo `[charaFace 2 0]` / `[charaFace 2 4]`)
 * - `JP/0200010110:L22` (Part 1.5 Shinjuku — `[charaFace A 7]`)
 * - `JP/0300000110:L88` (Part 2 Lostbelt Prologue — `[charaFace B 0]`)
 * - `JP/0400000110:L78` (Ordeal Call Prologue — `[charaFace C 0]`)
 * - `JP/9406050120:L298` (Event — inline `[charaFace B 70]` mid-dialogue, highest face ID in JP corpus)
 */
export const charaFaceCommand = registerCommand({
  name: 'charaFace',
  description: 'Sets the 0-indexed facial expression ID for a registered character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaFaceArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaFace',
        raw,
        'Expected 2 arguments: <slot> <non-negative integer faceId>',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaFace',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...existing,
      face: parsed.face,
    })
    ctx.stage?.setCharacterFace?.(parsed.slot, parsed.face)
  },
})
