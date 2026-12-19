/**
 * Canonical FGO Unity `ScriptCharaData` horizontal slot X offsets in 1024x576
 * logical stage coordinates (origin at stage horizontal center `x = 0`, `+X` right).
 *
 * - `0` = `-256` (left, `-1024 / 4`)
 * - `1` = `0`    (center)
 * - `2` = `+256` (right, `+1024 / 4`)
 * - `3` = `-438` (outer-left for 5-character symmetric lineups `3 / 0 / 1 / 2 / 5`)
 * - `4` = `-512` (left stage edge, `-1024 / 2`)
 * - `5` = `+438` (outer-right for 5-character symmetric lineups `3 / 0 / 1 / 2 / 5`)
 * - `6` = `+512` (right stage edge, `+1024 / 2`)
 */
export const POSITION_LIST: Readonly<Record<number, number>> = {
  0: -256,
  1: 0,
  2: 256,
  3: -438,
  4: -512,
  5: 438,
  6: 512,
}

export function resolvePositionIndexX(index: number): number | undefined {
  if (!Number.isInteger(index)) return undefined
  return POSITION_LIST[index]
}
