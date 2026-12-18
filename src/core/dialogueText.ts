import { HEX6_RE, HEX8_RE } from './color.ts'

export type DialogueFontSize =
  | 'x-small'
  | 'small'
  | 'normal'
  | 'large'
  | 'x-large'

export type DialogueVerticalAlign = 'top' | 'middle' | 'bottom'

export type DialogueTextAlign = 'left' | 'center' | 'right'

export interface ParsedFontSizeDirective {
  fontSize: DialogueFontSize
  verticalAlign?: DialogueVerticalAlign
}

export type DialogueToken =
  | {
      kind: 'char'
      text: string
      color?: string
      fontSize: DialogueFontSize
      verticalAlign?: DialogueVerticalAlign
      textAlign?: DialogueTextAlign
      speedCps?: number
      emphasis?: boolean
    }
  | {
      kind: 'ruby'
      base: string
      ruby: string
      color?: string
      fontSize: DialogueFontSize
      verticalAlign?: DialogueVerticalAlign
      textAlign?: DialogueTextAlign
      speedCps?: number
    }
  | {
      kind: 'image'
      name: string
      ruby?: string
      scale?: number
      offsetX?: number
      offsetY?: number
      color?: string
      fontSize: DialogueFontSize
      verticalAlign?: DialogueVerticalAlign
      textAlign?: DialogueTextAlign
      speedCps?: number
    }
  | {
      kind: 'br'
    }

export interface DialogueParseOptions {
  playerName?: string
  gender?: 'male' | 'female'
  isRouteSelected?: (questId: string, routeId: string) => boolean
}

const DEFAULT_PLAYER_NAME = '藤丸'
const STANDALONE_DIALOGUE_DIRECTIVE_LINE_RE =
  /^(?:\[(?:[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|-|align(?:\s+(?:left|center|right|-))?|(?:s|speed)(?:\s+[^[\]]+)?|servantName(?:\s+[^[\]]+)?|tRoute(?:\s+[^[\]]+)?|tRaidShortName(?:\s+[^[\]]+)?|scrollStop)\]\s*)+$/
const LINE_TYPO_CMD_RE = /^line(\d+)$/
const SPEAKER_SLOT_PREFIX_RE = /^[A-Za-z0-9?Ā]+：/
const SPEAKER_SPOT_SUFFIX_RE = /=spot\[[^[\]]+\]$/i

/**
 * Joins raw dialogue lines collected before `[k]`, attaching standalone
 * `[RRGGBB]` / `[RRGGBBAA]` / `[-]` color-directive lines and standalone
 * `[s ...]` / `[speed ...]` text-speed directive lines directly onto the
 * following line without inserting a spurious `\n` (`<br />`).
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - Standalone `[RRGGBB]` lines: 8 scripts, 20 hits across `02*`, `05*`, `94*`
 *   (e.g. `JP/0200021640:L59` `[c3b1c6]`, `JP/0500015121:L551` `[FF4040]`,
 *   `JP/9407271110:L221` `[ff0000]`, `JP/9413890321:L99` `[FF1E32]`).
 * - Standalone `[s ...]` lines: 538 hits across `02*`, `03*`, `04*`, `91*`, `94*`
 *   (e.g. `JP/0200040210:L39` `[s 255]`, `JP/0300040630:L740` `[s 4]`,
 *   `JP/0300050310:L21` `[s 1000]`, `JP/0400052811:L612` `[s 0]`).
 * - `[FFFFFF]`/`[ffffff]` color spans: 934 scripts, 1,445 hits (first appearance
 *   `JP/0100040310:L588` `[FFFFFF]??[-]`).
 * - 8-digit `[RRGGBBAA]` color span: `JP/9400610111:L294` `[FFFFFFFF]？[-]`.
 * - Speaker `[RRGGBB]` spans: 2,127 hits (e.g. `JP/0100000010:L15` `＠[51d4ff]アナウンス[-]`).
 */
export function joinDialogueLines(lines: readonly string[]): string {
  let out = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (i > 0) {
      const prev = lines[i - 1]
      if (!STANDALONE_DIALOGUE_DIRECTIVE_LINE_RE.test(prev.trim())) {
        out += '\n'
      }
    }
    out += line
  }
  return out
}

/**
 * Parses the dash count `N` for the `[line N]` inline/standalone dialogue tag.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 7,355 / 8,897 JP scripts (82.7%), 49,233 total occurrences
 *   (49,179 inline across dialogue & 2,645 choice lines + 54 standalone dialogue lines;
 *   237 occurrences inside `[RRGGBB]...[-]` color spans; 0 in speaker lines).
 * - **Case & Arity**: 100% lowercase `line`, 100% 1-argument positive integer `N`
 *   ranging from `1` to `28` (`3` x42,787, `2` x3,623, `6` x1,663, `4` x557, `9` x161,
 *   up to `28`). No artificial upper clamp is applied.
 * - **Edge cases**: Omitted arg defaults to `1`; `<= 0` yields `0` characters;
 *   fractional values floor cleanly via `Math.floor`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L16` — `[51d4ff][line 3]塩基配列[-]` (colored inline `[line 3]`)
 * - `JP/0100000110:L36,L40` — `[line 3]マスター。` & `………………、[line 6]` (Part 1 Fuyuki)
 * - `JP/0100010510:L55` — standalone `[line 4]` under `＠ジャンヌ` (Part 1 Orleans)
 * - `JP/0300020510:L2285` — standalone `[line 16]` under `＠？？？` (Part 2 LB2)
 * - `JP/0400020110:L38` — `[line 3]失礼。` (Ordeal Call I)
 */
export interface ParsedImageDirective {
  name: string
  ruby?: string
  scale?: number
  offsetX?: number
  offsetY?: number
}

/**
 * Parses the body of an inline/standalone `[image ...]` dialogue glyph tag.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 245 / 8,897 JP scripts (2.8%), 869 total occurrences
 *   (798 inline inside dialogue/choice text + 71 standalone dialogue lines).
 * - **Case**: Strictly lowercase `image` across all 869 hits.
 * - **Parameter Forms**:
 *   - 1-arg `[image <name>]`: 849 hits (e.g. `JP/0100021040:L187` `[image berserker_language_1]。`).
 *   - Ruby form `[image <name>:<rubyText>]`: e.g. `JP/0300080820:L101`
 *     `[image npc_language_5:！ オベロン様だ、オベロン様だ！]` (spaces inside `<rubyText>` preserved).
 *   - Scaled/offset form `[image <name> <scale> <x,y>]`: e.g. `JP/0300081170:L90`
 *     `？2：[image talk_language_2 1.6 0,-8]`.
 * - **Asset URL**: `https://static.atlasacademy.io/${region}/Marks/${name}.png`.
 */
export function parseImageDirective(rawBody: string): ParsedImageDirective | null {
  const body = rawBody.trim()
  if (!body) return null

  const firstSpace = body.search(/\s/)
  const firstToken = firstSpace === -1 ? body : body.slice(0, firstSpace)
  const colonIdx = firstToken.indexOf(':')
  if (colonIdx > 0) {
    const name = body.slice(0, colonIdx).trim()
    const ruby = body.slice(colonIdx + 1)
    if (!name) return null
    return {
      name,
      ...(ruby.length > 0 ? { ruby } : {}),
    }
  }

  const parts = body.split(/\s+/)
  const name = parts[0]?.trim()
  if (!name) return null

  let scale: number | undefined
  let offsetX: number | undefined
  let offsetY: number | undefined

  if (parts[1] !== undefined) {
    const parsedScale = Number.parseFloat(parts[1])
    if (Number.isFinite(parsedScale) && parsedScale > 0) {
      scale = parsedScale
    }
  }

  if (parts[2] !== undefined && parts[2].includes(',')) {
    const [rawX, rawY] = parts[2].split(',')
    const px = Number.parseFloat(rawX ?? '')
    const py = Number.parseFloat(rawY ?? '')
    if (Number.isFinite(px)) offsetX = px
    if (Number.isFinite(py)) offsetY = py
  }

  return {
    name,
    ...(scale !== undefined ? { scale } : {}),
    ...(offsetX !== undefined ? { offsetX } : {}),
    ...(offsetY !== undefined ? { offsetY } : {}),
  }
}

export function parseLineCount(rawArg: string | undefined): number {
  if (rawArg === undefined || rawArg.trim() === '') {
    return 1
  }
  const parsed = Number.parseFloat(rawArg)
  if (!Number.isFinite(parsed)) {
    return 1
  }
  if (parsed <= 0) {
    return 0
  }
  return Math.floor(parsed)
}

/**
 * Parses `[servantName <svtId>:<maskedName>:<trueName>]` True Name Reveal macro.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 56 / 8,897 JP scripts, 560 total occurrences (3 standalone
 *   dialogue lines at `JP/9403010121:L253`, `JP/9403010210:L368`,
 *   `JP/9403010610:L318` + 557 inline dialogue & speaker occurrences across
 *   `91*` and `94*`).
 * - **Format**: 100% 3-part colon-delimited `<svtId>:<maskedName>:<trueName>`
 *   (e.g. `[servantName 602900:パライソ:千代女]`,
 *   `[servantName 202100:アーチャー・インフェルノ:巴御前]`,
 *   `[servantName 402500:レジライ:コロンブス]`).
 * - Resolves to `<trueName>` (falling back to `<maskedName>` if empty).
 */
export function parseServantNameDirective(rawBody: string): string {
  const body = rawBody.trim()
  if (!body) return ''
  const parts = body.split(':')
  if (parts.length >= 3) {
    const trueName = parts.slice(2).join(':').trim()
    if (trueName) return trueName
    return (parts[1] ?? '').trim()
  }
  if (parts.length === 2) {
    return (parts[1] ?? '').trim()
  }
  return body
}

/**
 * Parses `[tRoute <questId> <routeId1> <text1>,<routeId2> <text2>,<fallback>]`
 * route-conditional inline text/speaker macro (32 hits in `JP/9408790260` &
 * `JP/9408790261`, e.g. `[tRoute 94087902 10 玉藻の前,11 タマモちゃんサマー,玉藻の前]`).
 */
export function parseTRouteDirective(
  rawBody: string,
  isRouteSelected?: (questId: string, routeId: string) => boolean,
): string {
  const body = rawBody.trim()
  if (!body) return ''
  const firstSpace = body.search(/\s/)
  if (firstSpace === -1) return ''
  const questId = body.slice(0, firstSpace).trim()
  const branchesRaw = body.slice(firstSpace + 1).trim()
  if (!questId || !branchesRaw) return ''

  let fallback = ''
  let firstBranchText = ''
  for (const rawEntry of branchesRaw.split(',')) {
    const entry = rawEntry.trim()
    if (!entry) continue
    const sp = entry.search(/\s/)
    if (sp === -1) {
      fallback = entry
      continue
    }
    const routeId = entry.slice(0, sp).trim()
    const text = entry.slice(sp + 1).trim()
    if (!firstBranchText) firstBranchText = text
    if (isRouteSelected?.(questId, routeId)) {
      return text
    }
  }
  return fallback || firstBranchText
}

/**
 * Parses `[tRaidShortName <questId> <raidIdx>]` raid short-name macro
 * (3 hits in `JP/0400070630:L51`, `JP/0400070640:L57`, `JP/0400070650:L58`).
 */
export function parseTRaidShortNameDirective(rawBody: string): string {
  const parts = rawBody.trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return ''
  const idx = parts[1] ?? ''
  return idx ? `標的${idx}` : ''
}

/**
 * Parses `[fontSize <size> [align]]`, `[font <size> [align]]`, and `[f <size> [align]]` inline dialogue tags.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 119 / 8,897 JP scripts (1.3%), 199 total occurrences
 *   (100% inline inside dialogue lines, 0 standalone; 100% exact case `fontSize`).
 * - **Eras**: Part 1 (`01*`: 10 scripts), Part 2 Finale (`05*`: 1),
 *   Interludes (`91*`: 24), Events (`94*`: 84).
 * - **Arities**:
 *   - 1-arg `[fontSize <size>]` (191 hits): `large` (114), `x-large` (51),
 *     `-` (15, reset to `medium`/`normal`), `small` (13), `medium` (4), `x-small` (2).
 *   - 2-arg `[fontSize <size> <align>]` (8 hits): optional vertical alignment
 *     `center` (`middle`, 7 hits) or `bottom` (`bottom`, 1 hit), e.g.
 *     `JP/9404011911:L176` (`[fontSize small bottom]`),
 *     `JP/9406040941:L229` (`[fontSize x-small center]`),
 *     `JP/9414020130:L1042` (`[fontSize medium center]` / `[fontSize large center]`).
 * - **Scope & Resets**: Active within the current dialogue block until reset by
 *   `[fontSize -]`, `[f -]` (e.g. `JP/9406040941:L229`), bare `[-]` when no color
 *   span is open (`JP/9110260130:L164`), or implicitly at `[k]`.
 *
 * ## JP Corpus Specification — `[f]` (8,897 JP scripts scanned)
 * - **Coverage**: 1,575 / 8,897 JP scripts (17.7%), 3,899 lowercase `[f]` occurrences
 *   across all 7 eras (`01*` x107, `02*` x360, `03*` x747, `04*` x155, `05*` x5,
 *   `91*` x375, `94*` x2,150; 100% inline inside dialogue lines, 0 standalone).
 *   (Excludes 16 unrelated uppercase `=spot[F]` speaker spotlight directives.)
 * - **Forms (10 distinct lowercase forms)**:
 *   - 1-arg: `[f large]` (2,238), `[f small]` (804), `[f -]` (606, reset),
 *     `[f x-large]` (162), `[f medium]` (55), `[f x-small]` (26).
 *   - 2-arg with vertical align: `[f x-small bottom]` (3, e.g. `JP/9409950730:L188`
 *     `C12H22O11` subscripts), `[f small center]` (2, e.g. `JP/0400069120:L2705`),
 *     `[f x-small center]` (1, `JP/0300130010:L680`).
 *   - 0-arg reset: bare `[f]` (2, `JP/9125020110:L959`, `JP/9407270110:L2353`) —
 *     resets font size & vertical alignment back to `normal`, identical to `[f -]`.
 *
 * ## JP Corpus Specification — `[font]` (8,897 JP scripts scanned)
 * - **Coverage**: 79 / 8,897 JP scripts, 134 total occurrences (100% inline inside
 *   dialogue lines, 0 standalone; 100% lowercase `font`) across 4 eras
 *   (`01*` x4, `02*` x6, `91*` x16, `94*` x53).
 * - **Forms (all 4 corpus-observed forms)**:
 *   - `[font large]` (114 hits, e.g. `JP/0100080310:L488`, `JP/0200011720:L270`)
 *   - `[font x-large]` (10 hits, e.g. `JP/0100080310:L577`, `JP/9400910610:L24`)
 *   - `[font small]` (9 hits, e.g. `JP/0100080510:L904`)
 *   - `[font x-small center]` (1 hit, `JP/9415811010:L528` — 2-arg vertical alignment `middle`)
 * - Reuses the W3C CSS Fonts Level 4 §3.5 scale ratios (`0.75em`/`0.89em`/`1em`/`1.2em`/`1.5em`)
 *   and supports `[font -]` / `[font medium]` / bare `[font]` resets identically to `[f]`/`[fontSize]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060420:L146` — `[f small]  [f -]` (Part 1 Camelot, first `[f]` in FGO)
 * - `JP/0100061951:L345` — `[f x-large][line 2][#流星一条:ステラ]！[-]` (Part 1 Camelot, Arash NP)
 * - `JP/0200010511:L314` — `[f x-large]は？` (Part 1.5 Shinjuku)
 * - `JP/0300080410:L521` — `[f x-small]……あのぅ……` (Part 2 LB6)
 * - `JP/0300130010:L680` — `オルテナウス[f x-small center]突貫[f -]スライダーモード` (Part 2 LB7)
 * - `JP/0400069120:L2705` — `[FFD14C][f small center]←new！[f -][-]` (Ordeal Call)
 * - `JP/9409950730:L188` — `Ｃ[f x-small bottom]12[f -]Ｈ[f x-small bottom]22[f -]Ｏ[f x-small bottom]11[f -]` (Event)
 * - `JP/0100020220:L123` — `[fontSize x-large]す べ て を[fontSize -]` (Part 1 Septem)
 * - `JP/0100041330:L36` — `[fontSize x-large][#黄金衝撃:ゴールデンスパーク]！` (Part 1 London, with ruby)
 * - `JP/0500010130:L1340,L1375` — `[fontSize large]本当に！` / `[fontSize x-large]だ！！` (Part 2 Finale)
 * - `JP/9110260130:L164` — `[fontSize x-large]……粛正と、死を……！！[-]` (Interlude, bare `[-]` reset)
 * - `JP/9404011911:L176` — `あぁぁぁぁ[fontSize small bottom]あぁぁぁぁぁ……。[fontSize -]` (Event, 2-arg align)
 */
export function parseFontSizeDirective(args: string[]): ParsedFontSizeDirective {
  const rawSize = (args[0] ?? '').trim().toLowerCase()
  const rawAlign = (args[1] ?? '').trim().toLowerCase()

  let fontSize: DialogueFontSize = 'normal'
  switch (rawSize) {
    case 'x-small':
      fontSize = 'x-small'
      break
    case 'small':
      fontSize = 'small'
      break
    case 'large':
    case 'big':
      fontSize = 'large'
      break
    case 'x-large':
      fontSize = 'x-large'
      break
    case 'medium':
    case 'default':
    case '-':
    case '':
      fontSize = 'normal'
      break
    default:
      fontSize = 'normal'
      break
  }

  let verticalAlign: DialogueVerticalAlign | undefined
  if (rawSize !== '-' && rawSize !== 'default') {
    if (rawAlign === 'center' || rawAlign === 'middle') {
      verticalAlign = 'middle'
    } else if (rawAlign === 'bottom') {
      verticalAlign = 'bottom'
    } else if (rawAlign === 'top') {
      verticalAlign = 'top'
    }
  }

  return verticalAlign ? { fontSize, verticalAlign } : { fontSize }
}

export interface ParsedSpeedDirective {
  valid: boolean
  speedCps?: number
}

/**
 * Parses `[s <cps>]`, `[s 0]`, `[s -]`, and `[speed ...]` dialogue typewriter
 * speed directives.
 *
 * ## JP Corpus Specification — `[s]` (8,897 JP scripts scanned)
 * - **Coverage**: 98 / 8,897 JP scripts (1.1%), 929 lowercase `[s ...]`
 *   occurrences (538 standalone dialogue lines + 391 inline inside dialogue
 *   lines) across 6 eras (`01*` x1, `02*` x11, `03*` x5, `04*` x2, `91*` x9,
 *   `94*` x70). Excludes 3 unrelated uppercase `=spot[S]` speaker spotlight
 *   tags (e.g. `JP/9413931510:L325` `＠蛇竜人=spot[S]`).
 * - **Parameter Forms (all 18 observed values)**:
 *   - `[s 0]` (743 hits: 461 standalone + 282 inline) — instant reveal
 *     (`0` delay per character, represented as `Number.POSITIVE_INFINITY` CPS).
 *   - `[s <cps>]` (177 hits: 77 standalone + 100 inline) — explicit typewriter
 *     rate in characters/second (`4`, `6`, `8`, `10`, `12`, `15`, `16` x82,
 *     `32`, `45`, `48`, `150`, `255` x40, `256`, `355`, `1000` x37, `1024`).
 *   - `[s -]` (9 hits, all inline) / bare `[s]` / `[s default]` — resets
 *     typewriter speed back to the default rate (`speedCps: undefined`).
 * - **Classic Real JP Script Examples (`[s]`)**:
 *   - `JP/0100072050:L63` — `ここまで来れば[line 3][wt 0.4][charaFace D 2][s 150]伏せなさい、マシュ！` (Part 1 Babylonia)
 *   - `JP/0200040210:L39-L40` — standalone `[s 255]` + `[s 16]【翌日】` (Part 1.5 Salem)
 *   - `JP/0300040630:L740-L741` — standalone `[s 4]` + `……………………[s 256]……ホームズさん！` (Part 2 LB4)
 *   - `JP/0300050310:L21-L22` — standalone `[s 1000]` + `[s 16][line 3]ノーチラス試験運転から５日後[line 3]` (Part 2 LB5.1)
 *   - `JP/0400052811:L612-L613` — standalone `[s 0]` + `[r][s 0]` instant reveal (Ordeal Call)
 *   - `JP/9160370210:L30` — `[FFFFFF][s 0][align center]...[s 12]...` (Interlude)
 *   - `JP/9400610720:L33` — `[f large][s 6]絶対[messageShake 0.075 3 3 0.6]に！ [s -]盗られないよう！` (Event)
 *
 * ## JP Corpus Specification — `[speed]` (8,897 JP scripts scanned)
 * - **Coverage**: 47 / 8,897 JP scripts (0.5%), 350 lowercase `[speed ...]`
 *   occurrences (347 inline inside dialogue lines + 3 standalone dialogue lines
 *   in `JP/9400583110:L95,L99,L103`), 100% 1-argument form across 4 eras
 *   (`03*` x6, `04*` x2, `91*` x4, `94*` x35).
 * - **Parameter Forms (all 12 observed values)**:
 *   - `[speed -]` (144 hits, all inline) — resets typewriter speed back to the
 *     default rate (`speedCps: undefined`).
 *   - `[speed <cps>]` (206 hits: 203 inline + 3 standalone) — explicit
 *     characters/second rate (`32` x126, `10` x45, `100` x10, `70` x10, `12` x4,
 *     `300` x3, `8` x2, `4` x2, `30` x2, `10000` x1, `16` x1).
 * - **Classic Real JP Script Examples (`[speed]`)**:
 *   - `JP/0300011720:L445` — `[f small]ヤツはアマデウス……[speed -][r][speed 32][f small]ヤツだけがアマデウス……[speed -]` (Part 2 LB1, paired with `[messageSpeedForcedNormal on/off]`)
 *   - `JP/0400011440:L166` — `[speed 32]...[speed -]` (Ordeal Call)
 *   - `JP/9120200210:L440` — `[speed 300]いいえ？[r][speed 100]ここで合っているわよ？（ニッコリ）[s -]` (Interlude)
 *   - `JP/9400583110:L95,L99,L103` — standalone `[speed 100]` lines before dialogue (Event)
 *   - `JP/9404190511:L402` — `[speed 10000]` ultra-fast reveal (Event)
 */
export function parseSpeedDirective(
  rawArg: string | undefined,
): ParsedSpeedDirective {
  const arg = (rawArg ?? '-').trim().toLowerCase()
  if (arg === '' || arg === '-' || arg === 'default') {
    return { valid: true, speedCps: undefined }
  }
  const parsed = Number.parseFloat(arg)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { valid: false }
  }
  if (parsed === 0) {
    return { valid: true, speedCps: Number.POSITIVE_INFINITY }
  }
  return { valid: true, speedCps: parsed }
}

/**
 * Advances typewriter reveal progress across heterogeneous per-unit speeds
 * (`[s 0]` instant `Infinity` CPS, slow `[s 4]`/`[s 6]`/`[s 16]`, fast
 * `[s 255]`/`[s 1000]`, and default rate) using an exact per-unit time budget
 * so fast-to-slow transitions never overshoot into slower text.
 */
export function advanceTypewriterReveal(
  unitSpeeds: readonly number[],
  currentCount: number,
  fracUnit: number,
  dtSec: number,
  defaultCps: number,
): { count: number; fracUnit: number } {
  const total = unitSpeeds.length
  let count = Math.max(0, Math.min(total, currentCount))
  let frac = Math.max(0, Math.min(1, fracUnit))
  let remainingDt = Math.max(0, dtSec)

  while (count < total) {
    const rawSpeed = unitSpeeds[count]
    if (rawSpeed === Number.POSITIVE_INFINITY) {
      count += 1
      frac = 0
      continue
    }

    const cps =
      Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : defaultCps
    const neededSec = (1 - frac) / cps
    if (remainingDt >= neededSec) {
      remainingDt -= neededSec
      count += 1
      frac = 0
    } else {
      frac += remainingDt * cps
      remainingDt = 0
      break
    }
  }

  return { count, fracUnit: frac }
}

/**
 * Parses `[align <left|center|right|->]`, or bare `[align]` reset, for dialogue text alignment.
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 249 / 8,897 JP scripts (2.8%), 1,394 total occurrences
 *   (1,392 inline + 2 standalone lines at `JP/0400070720:L1229` & `JP/9407270311:L274`)
 *   across 5 eras (`03*` x30, `04*` x17, `05*` x1, `91*` x11, `94*` x190).
 * - **Case**: 100% lowercase `align`.
 * - **Forms (all 3 corpus-observed forms)**:
 *   - `[align]` (674 hits) — reset alignment back to `left` (closing tag).
 *   - `[align center]` (663 hits) — center-align the current dialogue line.
 *   - `[align right]` (57 hits) — right-align the current dialogue line.
 *   - Also accepts `[align left]` / `[align -]` as explicit reset to `left`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300060110:L483` — `[align center][f large]『 畏れよ 』[align]` (Part 2 LB5.2 Olympus, first appearance)
 * - `JP/0400070720:L1229` — standalone `[align center]` before centered confirmation lines (Ordeal Call)
 * - `JP/0500010530` / `05*` — Part 2 Finale centered dialogue
 * - `JP/9110390110` / `91*` — Interlude centered/right-aligned dialogue
 * - `JP/9407270311:L274` — standalone `[align center]` (Event)
 */
export function parseAlignDirective(args: string[]): DialogueTextAlign {
  const raw = (args[0] ?? '').trim().toLowerCase()
  if (raw === 'center') return 'center'
  if (raw === 'right') return 'right'
  return 'left'
}

/**
 * Parses an FGO dialogue string (or speaker string) into renderable
 * typewriter units, handling `[r]`, `[#kanji:ruby]` (furigana), `[#text]`
 * (single-part bouten / emphasis dots: 3,923 / 8,897 JP scripts, 11,980 hits,
 * e.g. `JP/0400020660:L50` `[8F8CD8][line 3][#自分は]、[#何者か]。[-]`),
 * `[RRGGBB]...[-]`, `[line N]`, `[%1]`, `[&male:female]`,
 * `[fontSize x-small|small|medium|large|x-large|- [bottom|center]]`,
 * `[font ...]`, `[f ...]`, and `[s N]` / `[speed N]`.
 *
 * Unknown bracketed command tags (such as unimplemented inline commands)
 * are omitted from the visible display output.
 */
export function parseDialogueTokens(
  rawText: string,
  options?: DialogueParseOptions,
): DialogueToken[] {
  const playerName = options?.playerName ?? DEFAULT_PLAYER_NAME
  const gender = options?.gender ?? 'male'

  const tokens: DialogueToken[] = []
  let activeColor: string | undefined
  let fontSize: DialogueFontSize = 'normal'
  let verticalAlign: DialogueVerticalAlign | undefined
  let textAlign: DialogueTextAlign = 'left'
  let speedCps: number | undefined

  const pushText = (str: string, emphasis = false) => {
    const color = activeColor
    for (const ch of str) {
      if (ch === '\n') {
        tokens.push({ kind: 'br' })
      } else {
        tokens.push({
          kind: 'char',
          text: ch,
          color,
          fontSize,
          ...(verticalAlign ? { verticalAlign } : {}),
          ...(textAlign !== 'left' ? { textAlign } : {}),
          speedCps,
          ...(emphasis ? { emphasis: true } : {}),
        })
      }
    }
  }

  let idx = 0
  while (idx < rawText.length) {
    const open = rawText.indexOf('[', idx)
    if (open === -1) {
      pushText(rawText.slice(idx))
      break
    }

    if (open > idx) {
      pushText(rawText.slice(idx, open))
    }

    const close = rawText.indexOf(']', open + 1)
    if (close === -1) {
      pushText(rawText.slice(open))
      break
    }

    const inner = rawText.slice(open + 1, close)
    idx = close + 1

    if (inner === 'r') {
      tokens.push({ kind: 'br' })
      continue
    }

    if (inner === '-') {
      if (activeColor !== undefined) {
        activeColor = undefined
      } else if (fontSize !== 'normal' || verticalAlign !== undefined) {
        fontSize = 'normal'
        verticalAlign = undefined
      }
      continue
    }

    if (HEX6_RE.test(inner) || HEX8_RE.test(inner)) {
      activeColor = `#${inner}`
      continue
    }

    if (inner.startsWith('#')) {
      const colonIdx = inner.indexOf(':')
      if (colonIdx !== -1) {
        const base = inner.slice(1, colonIdx)
        const ruby = inner.slice(colonIdx + 1)
        const color = activeColor
        tokens.push({
          kind: 'ruby',
          base,
          ruby,
          color,
          fontSize,
          ...(verticalAlign ? { verticalAlign } : {}),
          ...(textAlign !== 'left' ? { textAlign } : {}),
          speedCps,
        })
        continue
      }
      // Single-part `[#text]` without `:` is FGO bouten (傍点 / emphasis dots).
      const emphasized = inner.slice(1)
      if (emphasized.length > 0) {
        pushText(emphasized, true)
      }
      continue
    }

    if (inner.startsWith('&')) {
      const colonIdx = inner.indexOf(':')
      if (colonIdx !== -1) {
        const maleText = inner.slice(1, colonIdx)
        const femaleText = inner.slice(colonIdx + 1)
        pushText(gender === 'female' ? femaleText : maleText)
        continue
      }
    }

    if (inner === '%1') {
      pushText(playerName)
      continue
    }

    // Dynamic count placeholder observed in JP/0300132330:L964 (`[%5]騎による総力戦。`).
    if (inner === '%5') {
      pushText('？')
      continue
    }

    const parts = inner.trim().split(/\s+/)
    const cmd = parts[0]

    if (cmd === 'line') {
      const count = parseLineCount(parts[1])
      if (count > 0) {
        pushText('─'.repeat(count))
      }
      continue
    }

    const lineTypoMatch = cmd ? LINE_TYPO_CMD_RE.exec(cmd) : null
    if (lineTypoMatch) {
      const count = parseLineCount(lineTypoMatch[1])
      if (count > 0) {
        pushText('─'.repeat(count))
      }
      continue
    }

    if (cmd === 'servantName') {
      const resolved = parseServantNameDirective(
        inner.trim().slice('servantName'.length),
      )
      if (resolved) {
        pushText(resolved)
      }
      continue
    }

    if (cmd === 'tRoute') {
      const resolved = parseTRouteDirective(
        inner.trim().slice('tRoute'.length),
        options?.isRouteSelected,
      )
      if (resolved) {
        pushText(resolved)
      }
      continue
    }

    if (cmd === 'tRaidShortName') {
      const resolved = parseTRaidShortNameDirective(
        inner.trim().slice('tRaidShortName'.length),
      )
      if (resolved) {
        pushText(resolved)
      }
      continue
    }

    if (cmd === 'scrollStop') {
      continue
    }

    if (cmd === 'image' || cmd === 'i') {
      const parsed = parseImageDirective(inner.trim().slice(cmd.length))
      if (parsed) {
        const color = activeColor
        tokens.push({
          kind: 'image',
          name: parsed.name,
          ...(parsed.ruby !== undefined ? { ruby: parsed.ruby } : {}),
          ...(parsed.scale !== undefined ? { scale: parsed.scale } : {}),
          ...(parsed.offsetX !== undefined ? { offsetX: parsed.offsetX } : {}),
          ...(parsed.offsetY !== undefined ? { offsetY: parsed.offsetY } : {}),
          color,
          fontSize,
          verticalAlign,
          ...(textAlign !== 'left' ? { textAlign } : {}),
          speedCps,
        })
      }
      continue
    }

    if (cmd === 'f' || cmd === 'font' || cmd === 'fontSize') {
      const parsed = parseFontSizeDirective(parts.slice(1))
      fontSize = parsed.fontSize
      verticalAlign = parsed.verticalAlign
      continue
    }

    if (cmd === 'align') {
      textAlign = parseAlignDirective(parts.slice(1))
      continue
    }

    if (cmd === 's' || cmd === 'speed') {
      const parsed = parseSpeedDirective(parts[1])
      if (parsed.valid) {
        speedCps = parsed.speedCps
      }
      continue
    }

    // Any other bracketed tag (e.g. unimplemented inline command) is omitted from display.
  }

  return tokens
}

/**
 * Normalizes a raw speaker string (after leading `＠` is removed) by stripping
 * slot prefixes like `A：？？？` -> `？？？`, then parses inline formatting tags.
 */
export function parseSpeakerTokens(
  rawSpeaker: string,
  options?: DialogueParseOptions,
): DialogueToken[] {
  const trimmed = rawSpeaker.trim()
  if (!trimmed) return []
  const displaySpeaker = trimmed
    .replace(SPEAKER_SLOT_PREFIX_RE, '')
    .replace(SPEAKER_SPOT_SUFFIX_RE, '')
  return parseDialogueTokens(displaySpeaker, options)
}

/**
 * Counts the number of visible revealable units (characters + ruby atoms)
 * in a parsed token list, excluding `<br />` breaks.
 */
export function countRevealUnits(tokens: readonly DialogueToken[]): number {
  let count = 0
  for (const token of tokens) {
    if (token.kind !== 'br') {
      count += 1
    }
  }
  return count
}

/**
 * Returns the plain text representation of parsed tokens (useful for tests
 * and telemetry).
 */
export function tokensToPlainText(tokens: readonly DialogueToken[]): string {
  let out = ''
  for (const token of tokens) {
    if (token.kind === 'br') {
      out += '\n'
    } else if (token.kind === 'ruby') {
      out += token.base
    } else if (token.kind === 'image') {
      out += token.ruby ?? token.name
    } else {
      out += token.text
    }
  }
  return out
}
