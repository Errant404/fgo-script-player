import { isValidElement, type CSSProperties } from 'react'
import { describe, expect, it } from 'vitest'
import '../commands/index.ts'
import {
  DIALOGUE_FONT_SIZE_EM,
  renderDialogueTokens,
} from '../components/utils/dialogueRender.tsx'
import { AudioEngine } from './audio.ts'
import {
  advanceTypewriterReveal,
  countRevealUnits,
  joinDialogueLines,
  parseDialogueTokens,
  parseFontSizeDirective,
  parseImageDirective,
  parseLineCount,
  parseSpeakerTokens,
  parseSpeedDirective,
  tokensToPlainText,
} from './dialogueText.ts'
import { AssetLoader, getMarkImageUrl } from './loader.ts'
import { parseScript } from './parser.ts'
import { ScriptRuntime } from './runtime.ts'

describe('[line] dialogue tag', () => {
  it('parses integer, fractional, zero, negative, omitted, and large N without artificial clamps', () => {
    expect(parseLineCount(undefined)).toBe(1)
    expect(parseLineCount('')).toBe(1)
    expect(parseLineCount('3')).toBe(3)
    expect(parseLineCount('16')).toBe(16)
    expect(parseLineCount('28')).toBe(28)
    expect(parseLineCount('80')).toBe(80)
    expect(parseLineCount('3.9')).toBe(3)
    expect(parseLineCount('0')).toBe(0)
    expect(parseLineCount('-4')).toBe(0)
    expect(parseLineCount('abc')).toBe(1)
  })

  it('expands inline [line N] and preserves active color and font size', () => {
    const tokens = parseDialogueTokens('[51d4ff][line 3]塩基配列[-][f large][line 2][f -]')
    expect(tokensToPlainText(tokens)).toBe('───塩基配列──')
    expect(tokens[0]).toMatchObject({ kind: 'char', text: '─', color: '#51d4ff', fontSize: 'normal' })
    expect(tokens[2]).toMatchObject({ kind: 'char', text: '─', color: '#51d4ff', fontSize: 'normal' })
    expect(tokens[7]).toMatchObject({ kind: 'char', text: '─', color: undefined, fontSize: 'large' })
  })

  it('handles zero-length [line 0] cleanly by emitting zero dashes', () => {
    const tokens = parseDialogueTokens('前[line 0]後')
    expect(tokensToPlainText(tokens)).toBe('前後')
  })

  it('treats standalone [line N] lines as dialogue text with zero gaps and preserves history', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠ジャンヌ',
      '[line 4]',
      '[k]',
      '＠？？？',
      '[line 16]',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100010510'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseDialogueTokens(s1.dialogue.rawText))).toBe('────')
    expect(s1.history).toHaveLength(1)
    expect(tokensToPlainText(parseDialogueTokens(s1.history[0].rawText))).toBe('────')

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseDialogueTokens(s2.dialogue.rawText))).toBe('─'.repeat(16))
    expect(s2.history).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})

describe('[#text] single-part emphasis (bouten) and [#base:ruby] tags', () => {
  it('preserves text and marks emphasis for single-part [#text] tags inside color spans', () => {
    const tokens = parseDialogueTokens('[8F8CD8][line 3][#自分は]、[#何者か]。[-]')
    expect(tokensToPlainText(tokens)).toBe('───自分は、何者か。')

    const emphasized = tokens
      .filter((t) => t.kind === 'char' && t.emphasis)
      .map((t) => (t.kind === 'char' ? t.text : ''))
      .join('')
    expect(emphasized).toBe('自分は何者か')

    const firstEmph = tokens.find((t) => t.kind === 'char' && t.emphasis)
    expect(firstEmph).toMatchObject({
      kind: 'char',
      text: '自',
      color: '#8F8CD8',
      emphasis: true,
    })
  })

  it('handles mixed [#text] bouten and [#base:ruby] furigana in the same line', () => {
    const tokens = parseDialogueTokens(
      'いけませんわ[#王様]。[r]そして[#臓:はらわた]を戴きたいのだもの。',
    )
    expect(tokensToPlainText(tokens)).toBe(
      'いけませんわ王様。\nそして臓を戴きたいのだもの。',
    )
    expect(
      tokens.some((t) => t.kind === 'char' && t.text === '王' && t.emphasis === true),
    ).toBe(true)
    expect(
      tokens.some((t) => t.kind === 'ruby' && t.base === '臓' && t.ruby === 'はらわた'),
    ).toBe(true)
  })

  it('handles empty [#] and trailing-colon [#君:] edge cases cleanly', () => {
    expect(tokensToPlainText(parseDialogueTokens('前[#]後'))).toBe('前後')
    const trailing = parseDialogueTokens('[#君:]')
    expect(tokensToPlainText(trailing)).toBe('君')
    expect(trailing[0]).toMatchObject({ kind: 'ruby', base: '君', ruby: '' })
  })
})

describe('[fontSize] inline dialogue tag', () => {
  it('parses all W3C CSS Fonts Level 4 size keywords, resets, and optional vertical alignment', () => {
    expect(parseFontSizeDirective(['x-small'])).toEqual({ fontSize: 'x-small' })
    expect(parseFontSizeDirective(['small'])).toEqual({ fontSize: 'small' })
    expect(parseFontSizeDirective(['medium'])).toEqual({ fontSize: 'normal' })
    expect(parseFontSizeDirective(['large'])).toEqual({ fontSize: 'large' })
    expect(parseFontSizeDirective(['x-large'])).toEqual({ fontSize: 'x-large' })
    expect(parseFontSizeDirective(['-'])).toEqual({ fontSize: 'normal' })
    expect(parseFontSizeDirective(['default'])).toEqual({ fontSize: 'normal' })
    expect(parseFontSizeDirective(['small', 'bottom'])).toEqual({
      fontSize: 'small',
      verticalAlign: 'bottom',
    })
    expect(parseFontSizeDirective(['x-small', 'center'])).toEqual({
      fontSize: 'x-small',
      verticalAlign: 'middle',
    })
    expect(parseFontSizeDirective(['large', 'center'])).toEqual({
      fontSize: 'large',
      verticalAlign: 'middle',
    })
  })

  it('applies [fontSize] spans, resets via [fontSize -] / [f -] / bare [-], and preserves ruby', () => {
    const t1 = parseDialogueTokens('[fontSize x-large]す　べ　て　を[fontSize -]通常')
    expect(tokensToPlainText(t1)).toBe('す　べ　て　を通常')
    expect(t1[0]).toMatchObject({ kind: 'char', text: 'す', fontSize: 'x-large' })
    expect(t1[7]).toMatchObject({ kind: 'char', text: '通', fontSize: 'normal' })

    // Cross-tag reset: `[fontSize x-small center]...[f -]` (`JP/9406040941:L229`)
    const t2 = parseDialogueTokens('前[fontSize x-small center]マスター[f -]後')
    expect(tokensToPlainText(t2)).toBe('前マスター後')
    expect(t2[1]).toMatchObject({
      kind: 'char',
      text: 'マ',
      fontSize: 'x-small',
      verticalAlign: 'middle',
    })
    expect(t2[5]).toMatchObject({ kind: 'char', text: '後', fontSize: 'normal' })
    expect(t2[5].kind === 'char' ? t2[5].verticalAlign : undefined).toBeUndefined()

    // Bare `[-]` resets `[fontSize]` when no color span is open (`JP/9110260130:L164`)
    const t3 = parseDialogueTokens('[fontSize x-large]死を[-]通常')
    expect(t3[0]).toMatchObject({ kind: 'char', text: '死', fontSize: 'x-large' })
    expect(t3[2]).toMatchObject({ kind: 'char', text: '通', fontSize: 'normal' })

    // Combined `[fontSize x-large][#黄金衝撃:ゴールデンスパーク]！` (`JP/0100041330:L36`)
    const t4 = parseDialogueTokens('[fontSize x-large][#黄金衝撃:ゴールデンスパーク]！')
    expect(t4[0]).toMatchObject({
      kind: 'ruby',
      base: '黄金衝撃',
      ruby: 'ゴールデンスパーク',
      fontSize: 'x-large',
    })
  })

  it('renders W3C CSS Fonts Level 4 §3.5 em ratios and vertical alignment via renderDialogueTokens', () => {
    expect(DIALOGUE_FONT_SIZE_EM).toEqual({
      'x-small': '0.75em',
      small: '0.89em',
      normal: undefined,
      large: '1.2em',
      'x-large': '1.5em',
    })

    const tokens = parseDialogueTokens(
      '[fontSize x-large]大[fontSize small bottom]小[fontSize -]並',
    )
    const nodes = renderDialogueTokens(tokens, 10)
    expect(nodes).toHaveLength(3)
    expect(isValidElement<{ style?: CSSProperties }>(nodes[0])).toBe(true)
    expect(isValidElement<{ style?: CSSProperties }>(nodes[1])).toBe(true)
    if (isValidElement<{ style?: CSSProperties }>(nodes[0])) {
      expect(nodes[0].props.style?.fontSize).toBe('1.5em')
    }
    if (isValidElement<{ style?: CSSProperties }>(nodes[1])) {
      expect(nodes[1].props.style?.fontSize).toBe('0.89em')
      expect(nodes[1].props.style?.verticalAlign).toBe('bottom')
    }
    expect(nodes[2]).toBe('並')
  })

  it('resets fontSize cleanly across [k] boundaries and records zero gaps in ScriptRuntime', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠ネロ',
      '[fontSize x-large]す　べ　て　を[fontSize -]',
      '[k]',
      '＠ネロ',
      '通常サイズに戻る。',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100020220'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.dialogue.rawText).toContain('[fontSize x-large]')
    const s1Tokens = parseDialogueTokens(s1.dialogue.rawText)
    expect(s1Tokens[0]).toMatchObject({ kind: 'char', fontSize: 'x-large' })

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    const s2Tokens = parseDialogueTokens(s2.dialogue.rawText)
    expect(s2Tokens[0]).toMatchObject({ kind: 'char', fontSize: 'normal' })

    const rb1 = await runtime.prevStep()
    expect(parseDialogueTokens(rb1.dialogue.rawText)[0]).toMatchObject({
      kind: 'char',
      fontSize: 'x-large',
    })

    runtime.dispose()
    audio.dispose()
  })

  it('parses [image] dialogue glyph forms (1-arg, :ruby with spaces, scale+offset) and Marks CDN URLs', () => {
    expect(parseImageDirective('berserker_language_1')).toEqual({
      name: 'berserker_language_1',
    })
    expect(
      parseImageDirective('npc_language_5:！　オベロン様だ、オベロン様だ！'),
    ).toEqual({
      name: 'npc_language_5',
      ruby: '！　オベロン様だ、オベロン様だ！',
    })
    expect(parseImageDirective('talk_language_2 1.6 0,-8')).toEqual({
      name: 'talk_language_2',
      scale: 1.6,
      offsetX: 0,
      offsetY: -8,
    })
    expect(parseImageDirective('   ')).toBeNull()

    expect(getMarkImageUrl('JP', 'berserker_language_1')).toBe(
      'https://static.atlasacademy.io/JP/Marks/berserker_language_1.png',
    )
    expect(getMarkImageUrl('NA', 'npc_language_5')).toBe(
      'https://static.atlasacademy.io/NA/Marks/npc_language_5.png',
    )
  })

  it('renders [image] tokens as inline <img> and <ruby><img><rt> and records zero gaps in ScriptRuntime', async () => {
    const tokens = parseDialogueTokens(
      '[image berserker_language_1]。[image npc_language_5:オベロン様だ！]',
    )
    expect(tokens.map((t) => t.kind)).toEqual(['image', 'char', 'image'])
    expect(countRevealUnits(tokens)).toBe(3)

    const nodes = renderDialogueTokens(tokens, 3, { region: 'JP' })
    expect(nodes).toHaveLength(3)
    expect(isValidElement<{ src?: string }>(nodes[0])).toBe(true)
    if (isValidElement<{ src?: string }>(nodes[0])) {
      expect(nodes[0].type).toBe('img')
      expect(nodes[0].props.src).toBe(
        'https://static.atlasacademy.io/JP/Marks/berserker_language_1.png',
      )
    }
    expect(nodes[1]).toBe('。')
    expect(isValidElement(nodes[2])).toBe(true)
    if (isValidElement(nodes[2])) {
      expect(nodes[2].type).toBe('ruby')
    }

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)
    const sample = [
      '＠ダレイオス三世',
      '[image berserker_language_3]',
      '[k]',
      '＠ダレイオス三世',
      '[image berserker_language_2][line 2]ッ！！',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100021140'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(parseDialogueTokens(s1.dialogue.rawText)[0]).toMatchObject({
      kind: 'image',
      name: 'berserker_language_3',
    })

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(parseDialogueTokens(s2.dialogue.rawText)[0]).toMatchObject({
      kind: 'image',
      name: 'berserker_language_2',
    })

    runtime.dispose()
    audio.dispose()
  })
})

describe('standalone and inline hex-color dialogue lines', () => {
  it('joins standalone [RRGGBB] lines onto the following dialogue without inserting a leading break', async () => {
    expect(joinDialogueLines(['[ff0000]', 'エラー。[-]　私は'])).toBe(
      '[ff0000]エラー。[-]　私は',
    )
    expect(joinDialogueLines(['一行目', '二行目'])).toBe('一行目\n二行目')

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠魔神フェニクス',
      '[c3b1c6]',
      '言の[8a7ab0]葉[-]。',
      '[k]',
      '＠ジキル',
      '[FFFFFF]??[-]',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200021640'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    const t1 = parseDialogueTokens(s1.dialogue.rawText)
    // No leading br from standalone [c3b1c6] line
    expect(t1[0]).toMatchObject({ kind: 'char', text: '言', color: '#c3b1c6' })
    expect(t1[2]).toMatchObject({ kind: 'char', text: '葉', color: '#8a7ab0' })
    // Single [-] cleanly resets color even after multiple sequential [RRGGBB] overrides
    expect(t1[3]).toMatchObject({ kind: 'char', text: '。', color: undefined })

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    const t2 = parseDialogueTokens(s2.dialogue.rawText)
    expect(t2[0]).toMatchObject({ kind: 'char', text: '?', color: '#FFFFFF' })
    expect(t2[1]).toMatchObject({ kind: 'char', text: '?', color: '#FFFFFF' })

    // Rollback restores standalone hex-colored dialogue cleanly
    const rb = await runtime.prevStep()
    expect(parseDialogueTokens(rb.dialogue.rawText)[0]).toMatchObject({
      kind: 'char',
      text: '言',
      color: '#c3b1c6',
    })

    runtime.dispose()
    audio.dispose()
  })

  it('supports 8-digit [RRGGBBAA] hex color tags without gaps', () => {
    const tokens = parseDialogueTokens('[FFFFFFFF]？[-]')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      kind: 'char',
      text: '？',
      color: '#FFFFFFFF',
    })
  })
})

describe('[f] inline dialogue font-size tag', () => {
  it('handles all 10 JP-corpus [f] forms including bare [f] reset and 2-arg vertical alignment', () => {
    // Arash Stella: `[f x-large][line 2][#流星一条:ステラ]！[-]` (`JP/0100061951:L345`)
    const stella = parseDialogueTokens('[f x-large][line 2][#流星一条:ステラ]！[-]')
    expect(tokensToPlainText(stella)).toBe('──流星一条！')
    expect(stella[0]).toMatchObject({ kind: 'char', text: '─', fontSize: 'x-large' })
    expect(stella[2]).toMatchObject({
      kind: 'ruby',
      base: '流星一条',
      ruby: 'ステラ',
      fontSize: 'x-large',
    })
    expect(stella[3]).toMatchObject({ kind: 'char', text: '！', fontSize: 'x-large' })

    // Bare `[f]` reset (`JP/9407270110:L2353`)
    const bareReset = parseDialogueTokens('あんた [f large]おちゃん[f] だろ？')
    expect(tokensToPlainText(bareReset)).toBe('あんた おちゃん だろ？')
    expect(bareReset[4]).toMatchObject({ kind: 'char', text: 'お', fontSize: 'large' })
    expect(bareReset[9]).toMatchObject({ kind: 'char', text: 'だ', fontSize: 'normal' })

    // Subscript chemical formula `[f x-small bottom]12[f -]` (`JP/9409950730:L188`)
    const chem = parseDialogueTokens('Ｃ[f x-small bottom]12[f -]Ｈ[f x-small bottom]22[f -]')
    expect(tokensToPlainText(chem)).toBe('Ｃ12Ｈ22')
    expect(chem[1]).toMatchObject({
      kind: 'char',
      text: '1',
      fontSize: 'x-small',
      verticalAlign: 'bottom',
    })
    expect(chem[3]).toMatchObject({ kind: 'char', text: 'Ｈ', fontSize: 'normal' })
    expect(chem[3].kind === 'char' ? chem[3].verticalAlign : undefined).toBeUndefined()

    // Colored centered small annotation (`JP/0400069120:L2705`)
    const centered = parseDialogueTokens('[FFD14C][f small center]←new！[f -][-]')
    expect(centered[0]).toMatchObject({
      kind: 'char',
      text: '←',
      color: '#FFD14C',
      fontSize: 'small',
      verticalAlign: 'middle',
    })

    // `[f medium]` normalizes to `'normal'`
    const med = parseDialogueTokens('[f large]大[f medium]中')
    expect(med[0]).toMatchObject({ kind: 'char', text: '大', fontSize: 'large' })
    expect(med[1]).toMatchObject({ kind: 'char', text: '中', fontSize: 'normal' })
  })

  it('renders [f] font-size spans with W3C em ratios and zero ScriptRuntime gaps across rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠アーラシュ',
      '[f x-large][line 2][#流星一条:ステラ]！[-]',
      '[k]',
      '＠マシュ',
      '[f x-small]……あのぅ……',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100061951'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    const nodes1 = renderDialogueTokens(parseDialogueTokens(s1.dialogue.rawText), 20)
    expect(isValidElement<{ style?: CSSProperties }>(nodes1[0])).toBe(true)
    if (isValidElement<{ style?: CSSProperties }>(nodes1[0])) {
      expect(nodes1[0].props.style?.fontSize).toBe('1.5em')
    }

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    const nodes2 = renderDialogueTokens(parseDialogueTokens(s2.dialogue.rawText), 20)
    if (isValidElement<{ style?: CSSProperties }>(nodes2[0])) {
      expect(nodes2[0].props.style?.fontSize).toBe('0.75em')
    }

    const rb1 = await runtime.prevStep()
    expect(parseDialogueTokens(rb1.dialogue.rawText)[0]).toMatchObject({
      kind: 'char',
      fontSize: 'x-large',
    })

    runtime.dispose()
    audio.dispose()
  })
})


describe('[font] inline dialogue font-size tag', () => {
  it('parses all 4 JP-corpus [font] forms (large, x-large, small, x-small center) plus resets without leaking tags', () => {
    const largeTokens = parseDialogueTokens('[font large]運命と受け入れていただきたい！')
    expect(largeTokens.every((t) => t.kind === 'char' && t.fontSize === 'large')).toBe(true)
    expect(largeTokens.map((t) => (t.kind === 'char' ? t.text : '')).join('')).toBe(
      '運命と受け入れていただきたい！',
    )

    const xLargeRuby = parseDialogueTokens('[font x-large][line 3][#私:ローマ]である。')
    expect(xLargeRuby.filter((t) => t.kind === 'ruby')).toEqual([
      expect.objectContaining({ base: '私', ruby: 'ローマ', fontSize: 'x-large' }),
    ])

    const smallTokens = parseDialogueTokens('[font small]……………………はい。')
    expect(smallTokens.every((t) => t.kind === 'char' && t.fontSize === 'small')).toBe(true)

    const xSmallCenter = parseDialogueTokens(
      '本物の……[font x-small center][#遺分體:エレメンツ][font -]……と',
    )
    const ruby = xSmallCenter.find((t) => t.kind === 'ruby')
    expect(ruby).toMatchObject({
      base: '遺分體',
      ruby: 'エレメンツ',
      fontSize: 'x-small',
      verticalAlign: 'middle',
    })
    const tailChar = xSmallCenter[xSmallCenter.length - 1]
    expect(tailChar).toMatchObject({ kind: 'char', text: 'と', fontSize: 'normal' })
    expect(tailChar.kind === 'char' && tailChar.verticalAlign).toBeUndefined()

    // Bare [font] reset restores normal
    const bareReset = parseDialogueTokens('[font large]大[font]普')
    expect(bareReset[0]).toMatchObject({ kind: 'char', text: '大', fontSize: 'large' })
    expect(bareReset[1]).toMatchObject({ kind: 'char', text: '普', fontSize: 'normal' })
  })

  it('produces zero gaps in ScriptRuntime and rolls back cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '＠ロムルス',
      '[font x-large][line 3][#私:ローマ]である。[k]',
      '＠マシュ',
      '[font small]……………………はい。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100080310'))
    await runtime.nextStep()
    expect(runtime.getState().dialogue.rawText).toBe('[font x-large][line 3][#私:ローマ]である。')
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.nextStep()
    expect(runtime.getState().dialogue.rawText).toBe('[font small]……………………はい。')
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().dialogue.rawText).toBe('[font x-large][line 3][#私:ローマ]である。')
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })
})

describe('[align] dialogue text alignment directive', () => {
  it('parses [align center], [align right], [align] reset, and standalone [align center] lines', () => {
    const centered = parseDialogueTokens('[align center][f large]『　畏れよ　』[align]')
    expect(centered.every((t) => t.kind === 'char' && t.textAlign === 'center' && t.fontSize === 'large')).toBe(
      true,
    )
    expect(centered.map((t) => (t.kind === 'char' ? t.text : '')).join('')).toBe('『　畏れよ　』')

    const mixed = parseDialogueTokens('左寄せ[r][align right]右寄せ[align][r]戻す')
    const line1 = mixed.filter((t) => t.kind === 'char' && t.text === '左')
    const line2 = mixed.filter((t) => t.kind === 'char' && t.text === '右')
    const line3 = mixed.filter((t) => t.kind === 'char' && t.text === '戻')
    expect(line1[0].kind === 'char' && line1[0].textAlign).toBeUndefined()
    expect(line2[0].kind === 'char' && line2[0].textAlign).toBe('right')
    expect(line3[0].kind === 'char' && line3[0].textAlign).toBeUndefined()

    // Standalone [align center] attaches onto the following line without a spurious leading \n
    expect(joinDialogueLines(['[align center]', '（ガサゴソガサ）[align]'])).toBe(
      '[align center]（ガサゴソガサ）[align]',
    )

    // renderDialogueTokens wraps aligned lines with block-level textAlign
    const rendered = renderDialogueTokens(mixed, countRevealUnits(mixed))
    expect(rendered).toHaveLength(3)
    if (isValidElement<{ style?: CSSProperties; 'data-text-align'?: string }>(rendered[1])) {
      expect(rendered[1].props.style?.textAlign).toBe('right')
      expect(rendered[1].props['data-text-align']).toBe('right')
    } else {
      throw new Error('Expected aligned line wrapper element')
    }
  })

  it('produces zero gaps in ScriptRuntime for inline and standalone [align] and rolls back cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '＠ゼウス',
      '[align center][f large]『　畏れよ　』[align][k]',
      '[align center]',
      '（ガサゴソガサ）[align][k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0300060110'))
    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    expect(parseDialogueTokens(runtime.getState().dialogue.rawText)[0]).toMatchObject({
      kind: 'char',
      textAlign: 'center',
    })

    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    expect(runtime.getState().dialogue.rawText).toBe('[align center]（ガサゴソガサ）[align]')

    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })
})

describe('[s] dialogue text speed directive', () => {
  it('parses [s 0] instant, positive CPS values, [s -]/bare resets, and rejects invalid args', () => {
    expect(parseSpeedDirective('0')).toEqual({
      valid: true,
      speedCps: Number.POSITIVE_INFINITY,
    })
    expect(parseSpeedDirective('4')).toEqual({ valid: true, speedCps: 4 })
    expect(parseSpeedDirective('16')).toEqual({ valid: true, speedCps: 16 })
    expect(parseSpeedDirective('255')).toEqual({ valid: true, speedCps: 255 })
    expect(parseSpeedDirective('1000')).toEqual({ valid: true, speedCps: 1000 })
    expect(parseSpeedDirective('-')).toEqual({
      valid: true,
      speedCps: undefined,
    })
    expect(parseSpeedDirective(undefined)).toEqual({
      valid: true,
      speedCps: undefined,
    })
    expect(parseSpeedDirective('default')).toEqual({
      valid: true,
      speedCps: undefined,
    })
    expect(parseSpeedDirective('-5')).toEqual({ valid: false })
    expect(parseSpeedDirective('fast')).toEqual({ valid: false })
  })

  it('attaches standalone [s ...] lines without inserting a spurious leading <br />', () => {
    // JP/0200040210:L39-L40
    const joined = joinDialogueLines([
      '[s 255]',
      '　　[s 16]【翌日】[r]～セイレム滞在２日目～',
    ])
    expect(joined).toBe('[s 255]　　[s 16]【翌日】[r]～セイレム滞在２日目～')

    const tokens = parseDialogueTokens(joined)
    expect(tokens[0]).toMatchObject({ kind: 'char', text: '　', speedCps: 255 })
    expect(tokens[1]).toMatchObject({ kind: 'char', text: '　', speedCps: 255 })
    expect(tokens[2]).toMatchObject({ kind: 'char', text: '【', speedCps: 16 })
    expect(tokens[3]).toMatchObject({ kind: 'char', text: '翌', speedCps: 16 })
    expect(tokens.find((t) => t.kind === 'br')).toBe(tokens[6])
  })

  it('handles [s 0] instant reveal, [s -] reset, and ignores uppercase [S]', () => {
    // JP/0400052811:L612-L613
    const instantTokens = parseDialogueTokens(
      joinDialogueLines(['[s 0]', '気持ち悪い！！[r][s 0]気持ち悪い！！']),
    )
    expect(instantTokens[0]).toMatchObject({
      kind: 'char',
      text: '気',
      speedCps: Number.POSITIVE_INFINITY,
    })
    const nonBr = instantTokens.filter((t) => t.kind === 'char')
    expect(
      nonBr.every((t) => t.speedCps === Number.POSITIVE_INFINITY),
    ).toBe(true)

    // JP/9400610720:L33
    const resetTokens = parseDialogueTokens('[f large][s 6]絶対[s -]盗')
    expect(resetTokens[0]).toMatchObject({
      kind: 'char',
      text: '絶',
      fontSize: 'large',
      speedCps: 6,
    })
    expect(resetTokens[2]).toMatchObject({
      kind: 'char',
      text: '盗',
      fontSize: 'large',
    })
    expect(resetTokens[2].kind === 'char' && resetTokens[2].speedCps).toBeUndefined()

    // Uppercase [S] (e.g. JP/9413931510:L325 =spot[S]) is not a speed directive
    const upperTokens = parseDialogueTokens('[s 16]あ[S]い')
    expect(upperTokens[0]).toMatchObject({ kind: 'char', text: 'あ', speedCps: 16 })
    expect(upperTokens[1]).toMatchObject({ kind: 'char', text: 'い', speedCps: 16 })
  })

  it('advances typewriter reveal accurately across [s 0], fast-to-slow, and slow-to-fast transitions', () => {
    // All instant [s 0] completes immediately at dt = 0
    const instantStep = advanceTypewriterReveal(
      [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
      0,
      0,
      0,
      36,
    )
    expect(instantStep).toEqual({ count: 3, fracUnit: 0 })

    // [s 0] prefix followed by [s 12]: skips instant prefix in 0s, then paces at 12 cps
    const mixedInstant = advanceTypewriterReveal(
      [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 12, 12],
      0,
      0,
      0.1,
      36,
    )
    expect(mixedInstant.count).toBe(3)
    expect(mixedInstant.fracUnit).toBeCloseTo(0.2, 5)

    // [s 255] leading spaces -> [s 16] text: no overshoot into [s 16] text
    const fastToSlow = advanceTypewriterReveal(
      [255, 255, 255, 255, 16, 16],
      0,
      0,
      0.016,
      36,
    )
    expect(fastToSlow.count).toBe(4)
    expect(fastToSlow.fracUnit).toBeLessThan(0.1)

    // [s 4] -> [s 256]: slow pacing at 4 cps then rapid burst at 256 cps
    const slowStep = advanceTypewriterReveal([4, 4, 256, 256], 0, 0, 0.25, 36)
    expect(slowStep).toEqual({ count: 1, fracUnit: 0 })
    const burstStep = advanceTypewriterReveal([4, 4, 256, 256], 1, 0, 0.27, 36)
    expect(burstStep.count).toBe(4)
  })

  it('produces zero gaps in ScriptRuntime for standalone and inline [s ...] and rolls back cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '＠',
      '[s 255]',
      '　　[s 16]【翌日】',
      '[k]',
      '＠マシュ',
      '[s 4]',
      '……[s 256]ホームズさん！[s -]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0200040210'))
    await runtime.nextStep()
    expect(runtime.getState().dialogue.rawText).toBe('[s 255]　　[s 16]【翌日】')
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.nextStep()
    expect(runtime.getState().dialogue.rawText).toBe('[s 4]……[s 256]ホームズさん！[s -]')
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().dialogue.rawText).toBe('[s 255]　　[s 16]【翌日】')
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })

  it('resolves [tRoute], [tRaidShortName], [scrollStop], and speaker =spot[...] cleanly', () => {
    expect(
      tokensToPlainText(
        parseSpeakerTokens(
          'B：[tRoute 94087902 10 玉藻の前,11 タマモちゃんサマー,玉藻の前]',
        ),
      ),
    ).toBe('玉藻の前')
    expect(
      tokensToPlainText(
        parseSpeakerTokens(
          '[tRoute 94087902 10 玉藻の前,11 タマモちゃんサマー,玉藻の前]',
          {
            isRouteSelected: (_q, r) => r === '11',
          },
        ),
      ),
    ).toBe('タマモちゃんサマー')
    expect(tokensToPlainText(parseSpeakerTokens('J：ラニ＝Ｔ=spot[J]'))).toBe(
      'ラニ＝Ｔ',
    )

    expect(
      tokensToPlainText(
        parseDialogueTokens('[D9FF69][tRaidShortName 80593 1]が切除されました。[-]'),
      ),
    ).toBe('標的1が切除されました。')

    expect(
      tokensToPlainText(
        parseDialogueTokens(
          '[f large]愚かにも眠れないようね[%1]！[scrollStop][r][f x-small][speed 10000][align right]※バグではありません[align]',
          { playerName: '藤丸' },
        ),
      ),
    ).toBe('愚かにも眠れないようね藤丸！\n※バグではありません')
  })
})
