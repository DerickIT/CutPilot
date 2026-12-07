import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from './App'
import { fixtureMeta, fixtureProject } from './fixture'

describe('fixture editor workflow', () => {
  it('keeps transcript ranges inside the canonical fixture duration', () => {
    expect(fixtureProject.words.length).toBeGreaterThan(100)
    expect(fixtureProject.words.every((word) => word.start_us >= 0 && word.end_us > word.start_us && word.end_us <= fixtureMeta.duration_us)).toBe(true)
  })

  it('shows import context and explicit fixture status', () => {
    render(<App />)
    expect(screen.getByRole('dialog', { name: /导入你的第一段素材/ })).toBeVisible()
    expect(screen.getByText('FIXTURE / MOCK')).toBeVisible()
    expect(screen.getByText('本地优先，原始媒体不会自动上传。')).toBeVisible()
  })

  it('seeks from transcript selection and can recover cleanup state', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '浏览文件' }))
    await new Promise((resolve) => window.setTimeout(resolve, 650))
    await user.click(screen.getByRole('button', { name: '开始编辑 →' }))
    await user.click(screen.getByRole('button', { name: '选择转写词 欢' }))
    expect(screen.getByRole('img', { name: /预览画面，当前时间/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '确认 2 项' }))
    expect(screen.getByText('建议已处理')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '恢复' }))
    expect(screen.getByText('确认 2 项')).toBeVisible()
  })

  it('cancels a fixture export with a user visible status', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '浏览文件' }))
    await new Promise((resolve) => window.setTimeout(resolve, 650))
    await user.click(screen.getByRole('button', { name: '开始编辑 →' }))
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    expect(screen.getByRole('button', { name: '取消' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByText('已取消导出任务，可以继续编辑。')).toBeVisible()
  })
})
