import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { DialogueState } from '../core/types.ts'
import { DebugInspector } from './DebugInspector.tsx'
import { DialogueBox } from './DialogueBox.tsx'
import { HistoryDrawer } from './HistoryDrawer.tsx'
import { ChapterSelector, QuestTitleText } from './ChapterSelector.tsx'
import {
  clearAtlasApiCache,
  extractWarQuestGroups,
  fetchWarList,
  getQuestSectionLabel,
} from '../services/atlasApi.ts'

function makeBaseDialogue(): DialogueState {
  return {
    visible: true,
    speaker: 'マシュ',
    rawText: '質問',
    commitId: 1,
    instantReveal: true,
    sourceRange: [1, 3],
    shake: null,
  }
}

describe('DialogueBox / HistoryDrawer / DebugInspector UI & Gaps', () => {
  it('renders v1 choices-panel replacing dialogue panel when choices are active', () => {
    const html = renderToStaticMarkup(
      <DialogueBox
        dialogue={makeBaseDialogue()}
        choices={{
          blockLine: 10,
          endLine: 14,
          centered: true,
          options: [
            {
              index: 1,
              rawText: '選択肢A',
              params: [],
              isTimeoutFallback: false,
              line: 10,
              startPc: 1,
              endPc: 2,
            },
            {
              index: 2,
              rawText: '選択肢B',
              params: [],
              isTimeoutFallback: false,
              line: 12,
              startPc: 3,
              endPc: 4,
            },
          ],
        }}
        awaitingAdvance={false}
      />,
    )

    expect(html).toContain('class="choices-panel choices-panel--centered"')
    expect(html).toContain('data-centered="true"')
    expect(html).toContain('選択肢A')
    expect(html).toContain('選択肢B')
    expect(html).not.toContain('data-testid="dialogue-box"')
  })

  it('renders HistoryDrawer choice entries matching v1 bracket/italic formatting', () => {
    const html = renderToStaticMarkup(
      <HistoryDrawer
        entries={[
          {
            step: 1,
            speaker: 'マシュ',
            rawText: '最初の台詞',
            sourceRange: [1, 3],
          },
          {
            step: 2,
            speaker: '',
            rawText: '選んだ選択肢',
            sourceRange: [4, 4],
            isChoice: true,
          },
        ]}
        onRollback={vi.fn()}
        onClose={vi.fn()}
        labels={{
          history: '历史记录',
          noHistory: '暂无历史记录',
          rollback: '回滚到此处',
          close: '关闭',
          narration: '旁白',
          choiceSelected: '选择',
        }}
      />,
    )

    expect(html).toContain('[选择]')
    expect(html).toContain('<em>選んだ選択肢</em>')
    expect(html.indexOf('最初の台詞')).toBeLessThan(html.indexOf('選んだ選択肢'))
  })

  it('surfaces both static unimplemented commands and runtime degraded gaps in DebugInspector', () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)
    const script = parseScript('[totallyUnknownCmd arg1]\n[wt badArg]\n', 'JP', '0000000000')
    runtime.loadParsedScript(script)
    const baseState = runtime.getState()
    const state = {
      ...baseState,
      gaps: [
        {
          line: 2,
          command: 'wt',
          raw: '[wt badArg]',
          reason: 'Expected numeric duration for [wt]',
        },
      ],
    }

    const html = renderToStaticMarkup(
      <DebugInspector
        script={script}
        state={state}
        liveAudio={state.audio}
        rendererType="webgl"
        onSeekToLine={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(html).toContain('Gaps (2)')
    expect(html).toContain('Only gaps (2)')
    expect(html).toContain('is-gap-unimplemented')

    runtime.dispose()
    audio.dispose()
  })

  it('opens ChapterSelector directly inside currentSelection warId directory', () => {
    const html = renderToStaticMarkup(
      <ChapterSelector
        region="CN"
        currentSelection={{
          region: 'CN',
          scriptId: '0100000011',
          warId: 100,
          warName: '冬木',
          questId: 1000000,
          questName: '序章',
        }}
        lastProgress={null}
        onSelectScript={vi.fn()}
        onClose={vi.fn()}
        canClose
      />,
    )

    expect(html).toContain('data-testid="btn-back-to-wars"')
    expect(html).not.toContain('war-item')
  })

  it('isolates AbortSignal across concurrent StrictMode callers of fetchWarList', async () => {
    clearAtlasApiCache()
    const payload = [{ id: 100, name: 'Fuyuki', longName: 'Fuyuki', age: '', eventId: 0, eventName: '', flags: ['mainScenario'] }]
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve(
              new Response(JSON.stringify(payload), {
                status: 200,
                headers: { 'content-type': 'application/json' },
              }),
            )
          }, 15)
        }),
    )

    const c1 = new AbortController()
    const c2 = new AbortController()
    const p1 = fetchWarList('CN', c1.signal)
    const p2 = fetchWarList('CN', c2.signal)
    c1.abort()

    await expect(p1).rejects.toThrow()
    await expect(p2).resolves.toEqual(payload)

    fetchSpy.mockRestore()
    clearAtlasApiCache()
  })

  it('orders quests by priority descending and formats sentinel sections & [dl:] quest titles', () => {
    const groups = extractWarQuestGroups({
      id: 407,
      age: '',
      name: '終章',
      longName: '終章',
      flags: ['mainScenario'],
      eventId: 0,
      eventName: '',
      spots: [
        {
          id: 40701,
          name: 'Spot A',
          quests: [
            {
              id: 4000751,
              name: 'オロチ 決断戦',
              type: 'main',
              spotId: 40701,
              warId: 407,
              chapterSubId: 51,
              chapterSubStr: '',
              priority: 4000877,
              phaseScripts: [{ phase: 1, scripts: [{ scriptId: '0400075111', script: '' }] }],
            },
            {
              id: 4000691,
              name: 'オルガマリークエスト ダイジェスト',
              type: 'main',
              spotId: 40701,
              warId: 407,
              chapterSubId: 91,
              chapterSubStr: '',
              priority: 4000899,
              phaseScripts: [{ phase: 1, scripts: [{ scriptId: '0400069110', script: '' }] }],
            },
            {
              id: 4000741,
              name: 'オロチ・フロストレルム',
              type: 'main',
              spotId: 40701,
              warId: 407,
              chapterSubId: 41,
              chapterSubStr: ' ',
              priority: 4000878,
              phaseScripts: [{ phase: 1, scripts: [{ scriptId: '0400074110', script: '' }] }],
            },
            {
              id: 4000705,
              name: '[dl:y=-1:w=0.75:g=22:h=0.05:e=1]0[/dl].',
              type: 'main',
              spotId: 40701,
              warId: 407,
              chapterSubId: 5,
              chapterSubStr: '',
              priority: 4000893,
              phaseScripts: [{ phase: 1, scripts: [{ scriptId: '0400070510', script: '' }] }],
            },
          ],
        },
      ],
    })

    expect(groups[0].items.map((x) => x.quest.id)).toEqual([
      4000691,
      4000705,
      4000741,
      4000751,
    ])
    expect(getQuestSectionLabel(groups[0].items[0].quest, true)).toBe('')
    expect(getQuestSectionLabel(groups[0].items[1].quest, true)).toBe('5')
    expect(getQuestSectionLabel(groups[0].items[2].quest, true)).toBe('')
    expect(getQuestSectionLabel(groups[0].items[3].quest, true)).toBe('51')

    const dlHtml = renderToStaticMarkup(
      <span>
        <QuestTitleText name="[dl:y=-1:w=0.75:g=22:h=0.05:e=1]0[/dl]." />
      </span>,
    )
    expect(dlHtml).toBe('<span><s>0</s>.</span>')
  })

  it('virtualizes large DebugInspector Source line lists cleanly to avoid multi-thousand DOM reconciliations', () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)
    const manyLines = Array.from({ length: 800 }, (_, i) => `[wt 0.${i % 9}]`).join('\n')
    const script = parseScript(manyLines, 'JP', '0400075811')
    runtime.loadParsedScript(script)
    const html = renderToStaticMarkup(
      <DebugInspector
        script={script}
        state={runtime.getState()}
        getAudioTelemetry={() => audio.getTelemetry()}
        rendererType="webgl"
        onSeekToLine={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const lineRowCount = (html.match(/class="inspector-line/g) ?? []).length
    expect(lineRowCount).toBe(180)

    runtime.dispose()
    audio.dispose()
  })
})
