import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.svelte'
import { ProjectApiError, type Project, type ProjectApi } from './project-api'

const emptyProject: Project = { schema_version: 1, project_id: '0123456789abcdef0123456789abcdef', revision: '1', manuscript: { text: '' }, source_video: null }
function fakeApi(picker: ProjectApi['selectSourceVideo'] = async () => ({ cancelled: true })): ProjectApi {
  let project: Project | null = null
  return {
    async loadCurrentProject() { return project ? { status: 'ready', project, source_video_status: project.source_video ? 'available' : 'none' } : { status: 'empty' } },
    async createCurrentProject(input) {
      project = { ...emptyProject, manuscript: input.manuscript, source_video: input.source_video_candidate ? testSource(input.source_video_candidate.display_name) : null }
      return { project }
    },
    async saveCurrentProject(input) {
      if (!project || project.revision !== input.expected_revision) throw new ProjectApiError('revision_conflict', 'conflict')
      project = { ...project, manuscript: input.manuscript, revision: String(Number(project.revision) + 1),
        source_video: input.source_video_update.op === 'set' ? testSource(input.source_video_update.candidate.display_name) : project.source_video }
      return { project }
    },
    async selectSourceVideo() { return picker() },
    async startSourceVideoProbe({ source }) { return { operation: { operation_id: 'probe-1', status: 'completed', source_kind: source.kind, media: { schema_version: 1, source: { display_name: source.kind === 'candidate' ? source.candidate_token.replace('token-', '') : project?.source_video?.display_name ?? '已有.mp4', file_size_bytes: '32', modified_time_unix_ns: '123' }, duration_us: '1000', format_name: 'mp4', video_streams: [{ index: 0, codec_name: 'h264', width: 1280, height: 720 }], audio_streams: [{ index: 1, codec_name: 'aac' }] } } } },
    async getSourceVideoProbe(operation_id) { return { operation: { operation_id, status: 'completed', source_kind: 'candidate' } } },
    async cancelSourceVideoProbe(operation_id) { return { operation: { operation_id, status: 'cancelled', source_kind: 'candidate' } } },
  }
}
function testSource(name: string) {
  return { display_name: name, source_path: `C:\\Media\\${name}`, file_size_bytes: '32', modified_time_unix_ns: '123' }
}
function renderApp(api = fakeApi()) { return render(App, { props: { projectApi: api } }) }
async function waitUntilReady() { await waitFor(() => expect(screen.getByRole('textbox', { name: /讲解文稿/ })).toBeEnabled()) }
const fileApi = (name = '已有.mp4'): ProjectApi['selectSourceVideo'] => async () => ({ cancelled: false, source_video: { candidate_token: `token-${name}`, display_name: name } })

afterEach(() => { cleanup(); localStorage.clear() })

function manuscriptFile(text: string, name = '文稿.txt'): File {
  const file = new File([text], name, { type: 'text/plain' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(text).buffer })
  return file
}

async function selectManuscript(file?: File) {
  const input = screen.getByLabelText('选择文稿文件') as HTMLInputElement
  if (!file) return // Browser file selection cannot be cancelled through an input event.
  await fireEvent.change(input, { target: { files: [file] } })
}

describe('文稿文件到页面草稿', () => {
  it('导入真实文件内容为纯文本，不启用对齐', async () => {
    const { container } = renderApp()
    await selectManuscript(manuscriptFile('# 讲解 🙂\r\n<script>原文</script>', '讲解.md'))
    await waitFor(() => expect(screen.getByRole('textbox', { name: /讲解文稿/ })).toHaveValue('# 讲解 🙂\n<script>原文</script>'))
    expect(container.querySelector('script')).toBeNull()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
  })
  it('已有文稿时确认替换，拒绝与取消均保留原稿', async () => {
    renderApp()
    await waitUntilReady()
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '原文' } })
    await selectManuscript()
    expect(text).toHaveValue('原文')
    await selectManuscript(manuscriptFile('新文'))
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeVisible())
    expect(text).toHaveValue('原文')
    await fireEvent.click(screen.getByRole('button', { name: '保留原稿' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(text).toHaveValue('原文')
    await selectManuscript(manuscriptFile('新文'))
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeVisible())
    await fireEvent.click(screen.getByRole('button', { name: '替换文稿' }))
    expect(text).toHaveValue('新文')
  })
  it('替换确认框 Escape 取消并将焦点返回导入按钮', async () => {
    renderApp()
    await waitUntilReady()
    await fireEvent.input(screen.getByRole('textbox', { name: /讲解文稿/ }), { target: { value: '原文' } })
    await selectManuscript(manuscriptFile('新文'))
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeVisible())
    await fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByRole('button', { name: '导入文稿' })).toHaveFocus()
    expect(screen.getByRole('textbox', { name: /讲解文稿/ })).toHaveValue('原文')
  })
  it('文件错误保留旧文稿', async () => {
    renderApp()
    await waitUntilReady()
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '原文' } })
    await selectManuscript(manuscriptFile('   '))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('原有草稿保持不变'))
    expect(text).toHaveValue('原文')
  })
  it('读取期间修改再改回也不允许旧读取结果覆盖', async () => {
    renderApp()
    let resolve!: (buffer: ArrayBuffer) => void
    const pending = new Promise<ArrayBuffer>((done) => { resolve = done })
    const file = new File(['text'], '文稿.txt')
    Object.defineProperty(file, 'arrayBuffer', { value: () => pending })
    await selectManuscript(file)
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '临时修改' } })
    await fireEvent.input(text, { target: { value: '' } })
    resolve(new TextEncoder().encode('过期内容').buffer)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('读取期间文稿已修改'))
    expect(text).toHaveValue('')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('工作台流程导航', () => {
  it('只呈现准备素材为当前步骤，其余功能明确待接入且不可点击', () => {
    renderApp()
    expect(screen.getByRole('navigation', { name: '创作流程' })).toBeVisible()
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('准备素材')
    expect(screen.getAllByText('待接入')).toHaveLength(4)
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: '先加入你已经准备好的内容' })).toBeVisible()
    expect(screen.getByText('还没有视频预览')).toBeVisible()
    expect(screen.getByRole('button', { name: /继续下一步/ })).toBeDisabled()
  })
})

describe('内容准备框架', () => {
  it('主题切换保留草稿和文件选择，记住用户偏好', async () => {
    localStorage.setItem('cutpilot.theme', 'dark')
    renderApp(fakeApi(fileApi()))
    await waitUntilReady()
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '切换时保留稿件' } })
    await fireEvent.click(screen.getByRole('button', { name: '浏览文件' }))
    await waitFor(() => expect(screen.getByText('待检查候选：已有.mp4；检查完成前不会替换已保存引用。')).toBeVisible())
    await fireEvent.click(screen.getByRole('button', { name: '切换到日间模式' }))
    expect(document.documentElement.dataset.mode).toBe('light')
    expect(localStorage.getItem('cutpilot.theme')).toBe('light')
    expect(text).toHaveValue('切换时保留稿件')
    expect(screen.getByText('待检查候选：已有.mp4；检查完成前不会替换已保存引用。')).toBeVisible()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
    await fireEvent.click(screen.getByRole('button', { name: '切换到夜间模式' }))
    expect(document.documentElement.dataset.mode).toBe('dark')
  })

  it('首屏真实为空，没有视频、假图像或可调用的对齐', async () => {
    const { container } = renderApp()
    await waitUntilReady()
    expect(screen.getByRole('region', { name: '视频预览状态' })).toBeVisible()
    expect(screen.getByRole('button', { name: '浏览文件' })).toBeInTheDocument()
    expect(container.querySelector('video, img')).toBeNull()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('尚无项目内容')
  })

  it('编辑中文、多行与 emoji，字数根据实际草稿计算但不声称保存', async () => {
    renderApp()
    await waitUntilReady()
    const text = '第一段讲解。\n第二段 🙂'
    const input = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(input, { target: { value: text } })
    expect(input).toHaveValue(text)
    expect(screen.getByText(`${Array.from(text).length} 字符`)).toBeVisible()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
  })

  it('选择真实本机引用后只显示名称，不冒称已探测或对齐', async () => {
    renderApp(fakeApi(fileApi('本地讲解.mp4')))
    await waitUntilReady()
    await fireEvent.input(screen.getByRole('textbox', { name: /讲解文稿/ }), { target: { value: '文稿内容' } })
    await fireEvent.click(screen.getByRole('button', { name: '浏览文件' }))
    await waitFor(() => expect(screen.getByText('待检查候选：本地讲解.mp4；检查完成前不会替换已保存引用。')).toBeVisible())
    expect(screen.getByText('选择本地口播视频')).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: '检查媒体' }))
    await waitFor(() => expect(screen.getByText('媒体检查完成；结果仅暂存于本次运行。')).toBeVisible())
    await waitFor(() => expect(screen.getByText('本地讲解.mp4')).toBeVisible())
    expect(screen.getByText('视频尚未检查')).toBeVisible()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
    expect(document.getElementById('project-save-status')).toHaveTextContent('已保存')
  })

  it('取消原生文件选择不清空此前的引用或文稿', async () => {
    const select = vi.fn<ProjectApi['selectSourceVideo']>()
      .mockResolvedValueOnce({ cancelled: false, source_video: { candidate_token: 'selected', display_name: '已有.mp4' } })
      .mockResolvedValueOnce({ cancelled: true })
    renderApp(fakeApi(select))
    await waitUntilReady()
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '保留草稿' } })
    await fireEvent.click(screen.getByRole('button', { name: '浏览文件' }))
    await waitFor(() => expect(screen.getByText('待检查候选：已有.mp4；检查完成前不会替换已保存引用。')).toBeVisible())
    const picker = screen.getByRole('button', { name: '浏览文件' })
    await fireEvent.click(picker)
    await waitFor(() => expect(select).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(picker).toBeEnabled())
    await waitFor(() => expect(document.getElementById('project-save-status')).toHaveTextContent('已保存'))
    expect(screen.getByText('待检查候选：已有.mp4；检查完成前不会替换已保存引用。')).toBeVisible()
    expect(text).toHaveValue('保留草稿')
  })

  it('浏览器伪造候选不能代替原生选择器，选择取消不改变项目', async () => {
    const api = fakeApi(async () => ({ cancelled: true }))
    renderApp(api)
    await waitUntilReady()
    await fireEvent.click(screen.getByRole('button', { name: '浏览文件' }))
    expect(screen.getByText('选择本地口播视频')).toBeVisible()
    expect(screen.getByRole('button', { name: '继续下一步' })).toBeDisabled()
  })
})
