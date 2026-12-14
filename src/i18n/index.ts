import type { Region } from '../types/atlas';

export type UILang = 'zh-CN' | 'zh-TW' | 'ja' | 'ko' | 'en';

export function detectDefaultRegion(): Region {
  const langs =
    typeof navigator !== 'undefined'
      ? [...(navigator.languages || []), navigator.language].filter(Boolean)
      : ['en'];

  for (const raw of langs) {
    const lang = raw.toLowerCase();
    if (lang.startsWith('zh')) {
      if (lang.includes('tw') || lang.includes('hk') || lang.includes('mo') || lang.includes('hant')) {
        return 'TW';
      }
      return 'CN';
    }
    if (lang.startsWith('ja')) return 'JP';
    if (lang.startsWith('ko')) return 'KR';
    if (lang.startsWith('en')) return 'NA';
  }
  return 'NA';
}

export function regionToUILang(region: Region): UILang {
  switch (region) {
    case 'CN':
      return 'zh-CN';
    case 'TW':
      return 'zh-TW';
    case 'JP':
      return 'ja';
    case 'KR':
      return 'ko';
    case 'NA':
    default:
      return 'en';
  }
}

export const REGION_LABELS: Record<Region, string> = {
  CN: '简体中文 (CN)',
  TW: '繁體中文 (TW)',
  JP: '日本語 (JP)',
  NA: 'English (NA)',
  KR: '한국어 (KR)',
};

const MESSAGES = {
  'zh-CN': {
    appTitle: 'FGO 剧情播放器',
    chapters: '章节选择',
    history: '历史记录',
    settings: '设置',
    region: '语言 / 服务器',
    mainStory: '主线剧情',
    events: '活动剧情',
    others: '其他',
    searchPlaceholder: '搜索章节名称或 ID...',
    directScriptId: '直接加载脚本 ID',
    load: '加载',
    resumeLast: '继续上次进度',
    loading: '加载中...',
    error: '错误',
    backToWars: '返回章节列表',
    noScripts: '该章节暂无脚本',
    step: '进度',
    rollback: '回滚到此处',
    noHistory: '暂无历史记录',
    close: '关闭',
    auto: '自动',
    mute: '静音',
    unmute: '取消静音',
    hideUI: '隐藏界面',
    showUI: '显示界面',
    masterName: '御主名称',
    masterGender: '御主性别',
    male: '男',
    female: '女',
    defaultMasterName: '藤丸立香',
    bufferStatus: '缓存',
    clearCache: '清空缓存',
    scriptEnd: '—— 本节剧情结束 ——',
    nextScript: '下一节',
    prevScript: '上一节',
    replay: '重播本节',
    tapToContinue: '点击或按空格继续',
    choiceSelected: '选择',
    narration: '旁白',
    voice: '语音',
    movieNote: '剧情影片',
    skipMovie: '跳过影片',
    showDebug: '调试信息',
  },
  'zh-TW': {
    appTitle: 'FGO 劇情播放器',
    chapters: '章節選擇',
    history: '歷史紀錄',
    settings: '設定',
    region: '語言 / 伺服器',
    mainStory: '主線劇情',
    events: '活動劇情',
    others: '其他',
    searchPlaceholder: '搜尋章節名稱或 ID...',
    directScriptId: '直接載入腳本 ID',
    load: '載入',
    resumeLast: '繼續上次進度',
    loading: '載入中...',
    error: '錯誤',
    backToWars: '返回章節列表',
    noScripts: '該章節暫無腳本',
    step: '進度',
    rollback: '回滾到此處',
    noHistory: '暫無歷史紀錄',
    close: '關閉',
    auto: '自動',
    mute: '靜音',
    unmute: '取消靜音',
    hideUI: '隱藏介面',
    showUI: '顯示介面',
    masterName: '御主名稱',
    masterGender: '御主性別',
    male: '男',
    female: '女',
    defaultMasterName: '藤丸立香',
    bufferStatus: '快取',
    clearCache: '清除快取',
    scriptEnd: '—— 本節劇情結束 ——',
    nextScript: '下一節',
    prevScript: '上一節',
    replay: '重播本節',
    tapToContinue: '點擊或按空白鍵繼續',
    choiceSelected: '選擇',
    narration: '旁白',
    voice: '語音',
    movieNote: '劇情影片',
    skipMovie: '略過影片',
    showDebug: '除錯資訊',
  },
  ja: {
    appTitle: 'FGO シナリオプレイヤー',
    chapters: '章選択',
    history: 'ログ / 巻き戻し',
    settings: '設定',
    region: '言語 / サーバー',
    mainStory: 'メインストーリー',
    events: 'イベント',
    others: 'その他',
    searchPlaceholder: '章名または ID で検索...',
    directScriptId: 'スクリプト ID 直接読込',
    load: '読込',
    resumeLast: '前回の続きから',
    loading: '読み込み中...',
    error: 'エラー',
    backToWars: '章一覧へ戻る',
    noScripts: 'スクリプトがありません',
    step: '進行',
    rollback: 'ここまで戻る',
    noHistory: '履歴がありません',
    close: '閉じる',
    auto: 'オート',
    mute: 'ミュート',
    unmute: 'ミュート解除',
    hideUI: 'UI非表示',
    showUI: 'UI表示',
    masterName: 'マスター名',
    masterGender: '性別',
    male: '男性',
    female: '女性',
    defaultMasterName: '藤丸立香',
    bufferStatus: 'キャッシュ',
    clearCache: 'キャッシュ消去',
    scriptEnd: '—— シナリオ終了 ——',
    nextScript: '次へ',
    prevScript: '前へ',
    replay: '最初から',
    tapToContinue: 'クリック / Space で次へ',
    choiceSelected: '選択',
    narration: 'ナレーション',
    voice: 'ボイス',
    movieNote: 'ムービー',
    skipMovie: 'スキップ',
    showDebug: 'デバッグ',
  },
  ko: {
    appTitle: 'FGO 스토리 플레이어',
    chapters: '챕터 선택',
    history: '기록 / 되돌리기',
    settings: '설정',
    region: '언어 / 서버',
    mainStory: '메인 스토리',
    events: '이벤트',
    others: '기타',
    searchPlaceholder: '챕터 이름 또는 ID 검색...',
    directScriptId: '스크립트 ID 직접 로드',
    load: '로드',
    resumeLast: '이어서 보기',
    loading: '로딩 중...',
    error: '오류',
    backToWars: '목록으로',
    noScripts: '스크립트가 없습니다',
    step: '진행',
    rollback: '여기로 되돌리기',
    noHistory: '기록이 없습니다',
    close: '닫기',
    auto: '자동',
    mute: '음소거',
    unmute: '음소거 해제',
    hideUI: 'UI 숨김',
    showUI: 'UI 표시',
    masterName: '마스터 이름',
    masterGender: '성별',
    male: '남성',
    female: '여성',
    defaultMasterName: '후지마루 리츠카',
    bufferStatus: '캐시',
    clearCache: '캐시 비우기',
    scriptEnd: '—— 스토리 종료 ——',
    nextScript: '다음',
    prevScript: '이전',
    replay: '다시 보기',
    tapToContinue: '클릭 또는 Space로 진행',
    choiceSelected: '선택',
    narration: '내레이션',
    voice: '보이스',
    movieNote: '무비',
    skipMovie: '건너뛰기',
    showDebug: '디버그',
  },
  en: {
    appTitle: 'FGO Script Player',
    chapters: 'Chapters',
    history: 'History / Rollback',
    settings: 'Settings',
    region: 'Language / Server',
    mainStory: 'Main Story',
    events: 'Events',
    others: 'Others',
    searchPlaceholder: 'Search war name or ID...',
    directScriptId: 'Load Script ID',
    load: 'Load',
    resumeLast: 'Resume Last Progress',
    loading: 'Loading...',
    error: 'Error',
    backToWars: 'Back to Chapters',
    noScripts: 'No scripts in this chapter',
    step: 'Step',
    rollback: 'Rollback here',
    noHistory: 'No history yet',
    close: 'Close',
    auto: 'Auto',
    mute: 'Mute',
    unmute: 'Unmute',
    hideUI: 'Hide UI',
    showUI: 'Show UI',
    masterName: 'Master Name',
    masterGender: 'Gender',
    male: 'Male',
    female: 'Female',
    defaultMasterName: 'Ritsuka Fujimaru',
    bufferStatus: 'Buffered',
    clearCache: 'Clear Cache',
    scriptEnd: '—— End of Script ——',
    nextScript: 'Next',
    prevScript: 'Prev',
    replay: 'Replay',
    tapToContinue: 'Click or press Space to continue',
    choiceSelected: 'Choice',
    narration: 'Narration',
    voice: 'Voice',
    movieNote: 'Movie',
    skipMovie: 'Skip Movie',
    showDebug: 'Debug',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['en'];

export function getMessages(region: Region) {
  return MESSAGES[regionToUILang(region)];
}
