import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { afterEach, describe, expect, it } from 'vitest'
import App from './App.svelte'

afterEach(cleanup)

describe('内容准备框架', () => {
  it('首屏真实为空，没有视频、假图像或可调用的对齐', () => {
    const { container } = render(App)
    expect(screen.getByRole('region', { name: '工作区空状态' })).toBeVisible()
    expect(screen.getByLabelText('选择口播视频')).toBeInTheDocument()
    expect(container.querySelector('video, img')).toBeNull()
    expect(screen.getByRole('button', { name: '开始对齐' })).toBeDisabled()
    expect(screen.getByText('当前页面草稿不会自动保存')).toBeVisible()
  })

  it('编辑中文、多行与 emoji，字数根据实际草稿计算但不声称保存', async () => {
    render(App)
    const text = '第一段讲解。\n第二段 🙂'
    const input = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(input, { target: { value: text } })
    expect(input).toHaveValue(text)
    expect(screen.getByText(`${Array.from(text).length} 字符`)).toBeVisible()
    expect(screen.getByRole('button', { name: '开始对齐' })).toBeDisabled()
  })

  it('选择真实文件对象后只展示名称，不把它当作已探测媒体或对齐结果', async () => {
    render(App)
    await fireEvent.input(screen.getByRole('textbox', { name: /讲解文稿/ }), { target: { value: '文稿内容' } })
    await fireEvent.input(screen.getByLabelText('选择口播视频'), {
      target: { files: [new File(['test-only'], '本地讲解.mp4', { type: 'video/mp4' })] },
    })
    await waitFor(() => expect(screen.getByText('本地讲解.mp4')).toBeVisible())
    expect(screen.getByText('文件已选择 · 尚未检查媒体信息')).toBeVisible()
    expect(screen.getByRole('button', { name: '开始对齐' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('不会上传或开始处理')
  })

  it('取消选择不清空此前的文件名或文稿', async () => {
    render(App)
    const input = screen.getByLabelText('选择口播视频')
    const text = screen.getByRole('textbox', { name: /讲解文稿/ })
    await fireEvent.input(text, { target: { value: '保留草稿' } })
    await fireEvent.input(input, { target: { files: [new File(['test'], '已有.mp4', { type: 'video/mp4' })] } })
    await waitFor(() => expect(screen.getByText('已有.mp4')).toBeVisible())
    await fireEvent.input(input, { target: { files: [] } })
    expect(screen.getByText('已有.mp4')).toBeVisible()
    expect(text).toHaveValue('保留草稿')
  })

  it('拒绝非视频选择时保留已有草稿，不启用对齐', async () => {
    render(App)
    const input = screen.getByLabelText('选择口播视频')
    await fireEvent.input(input, { target: { files: [new File(['test'], '已有.mp4', { type: 'video/mp4' })] } })
    await waitFor(() => expect(screen.getByText('已有.mp4')).toBeVisible())
    await fireEvent.input(input, { target: { files: [new File(['text'], '非法.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('原选择保持不变'))
    expect(screen.getByText('已有.mp4')).toBeVisible()
    expect(screen.getByRole('button', { name: '开始对齐' })).toBeDisabled()
  })
})
