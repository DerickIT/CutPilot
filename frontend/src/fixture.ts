import projectSnapshot from '../../fixtures/projects/minimal.json'

export interface FixtureWord {
  id: string
  text: string
  start_us: number
  end_us: number
  confidence: number
}

export interface FixtureOverlay {
  id: string
  template_id: string
  lane: string
  start_us: number
  duration_us: number
  title?: string
}

export interface FixtureProject {
  schema_version: 1
  assets: typeof projectSnapshot.assets
  clips: typeof projectSnapshot.clips
  words: FixtureWord[]
  overlays: FixtureOverlay[]
}

export interface TemplateCard {
  id: string
  title: string
  category: string
  description: string
  accent: 'violet' | 'blue' | 'amber' | 'green'
  slots: string[]
  offline: boolean
}

const chineseLines = [
  '大家好，欢迎回到今天的课程。',
  '这一节我们用一个清晰的例子，理解如何把复杂内容讲得更简单。',
  '先观察问题，再拆分步骤，最后用画面帮助观众记住重点。',
  '请注意，任何自动建议都需要经过你的确认，原始转写会一直保留。',
  '当你准备好之后，可以从场景面板选择一个模板，再把它拖到时间线上。',
  '我们会在预览中检查节奏、字幕和音频，确保导出结果和预览一致。',
]

function buildWords(): FixtureWord[] {
  const words: FixtureWord[] = []
  let cursor = 100_000
  let index = 1
  for (const line of chineseLines) {
    for (const char of line) {
      if (char === '，' || char === '。' || char === '、') {
        cursor += 5_000
        continue
      }
      words.push({
        id: `w_${String(index).padStart(5, '0')}`,
        text: char,
        start_us: cursor,
        end_us: cursor + 45_000,
        confidence: index % 11 === 0 ? 0.81 : 0.97,
      })
      cursor += 55_000
      index += 1
    }
    cursor += 25_000
  }
  return words
}

export const fixtureProject: FixtureProject = {
  schema_version: 1,
  assets: projectSnapshot.assets,
  clips: projectSnapshot.clips,
  words: buildWords(),
  overlays: [
    {
      ...projectSnapshot.overlays[0],
      id: 'o1',
      lane: 'overlay',
      start_us: 100_000,
      duration_us: 1_500_000,
      title: '章节标题',
    },
    {
      id: 'o2',
      template_id: 'builtin/key-point@0.1.0',
      lane: 'captions',
      start_us: 3_400_000,
      duration_us: 1_800_000,
      title: '关键点卡片',
    },
  ],
}

export const templateCards: TemplateCard[] = [
  {
    id: 'builtin/title-card@0.1.0',
    title: '章节标题',
    category: '标题',
    description: '用清晰的章节卡片建立内容结构。',
    accent: 'violet',
    slots: ['标题', '副标题'],
    offline: true,
  },
  {
    id: 'builtin/key-point@0.1.0',
    title: '关键点卡片',
    category: '重点',
    description: '突出一条需要观众记住的结论。',
    accent: 'blue',
    slots: ['重点文字', '图标'],
    offline: true,
  },
  {
    id: 'builtin/quote@0.1.0',
    title: '引用卡片',
    category: '重点',
    description: '适合引用原话或展示简短定义。',
    accent: 'amber',
    slots: ['引用文字', '来源'],
    offline: true,
  },
  {
    id: 'builtin/chapter@0.1.0',
    title: '章节进度',
    category: '结构',
    description: '让观众知道当前内容在整集中的位置。',
    accent: 'green',
    slots: ['章节名称', '进度'],
    offline: true,
  },
]

export const fixtureMeta = {
  source: 'fixtures/projects/minimal.json',
  duration_us: 10_000_000,
  language: '普通话（简体中文）',
  aspectRatio: '9:16 竖屏',
}

if (fixtureProject.words.some((word) => word.start_us < 0 || word.end_us <= word.start_us || word.end_us > fixtureMeta.duration_us)) {
  throw new RangeError('fixture transcript words must stay within the project duration')
}
