import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import CleanupReview from './CleanupReview'
import type { CleanupProposal, TranscriptWord } from './model'

const words: TranscriptWord[] = [
  { id: 'word-1', text: '嗯', startUs: 0n, endUs: 100_000n },
  { id: 'word-2', text: '我们', startUs: 100_000n, endUs: 200_000n },
  { id: 'word-3', text: '开始', startUs: 200_000n, endUs: 300_000n },
  { id: 'word-4', text: '吧', startUs: 300_000n, endUs: 400_000n },
]

const pendingProposal = (id: string, startWordId = 'word-1', endWordId = 'word-2'): CleanupProposal => ({
  id,
  startWordId,
  endWordId,
  reason: '语气词建议',
  status: 'pending',
})

describe('CleanupReview', () => {
  it('shows the inclusive original range beside the supplied suggested text', () => {
    render(
      <CleanupReview
        proposals={[pendingProposal('cleanup-1')]}
        words={words}
        suggestedTextByProposal={{ 'cleanup-1': '我们开始' }}
        onDecision={vi.fn()}
      />,
    )

    expect(screen.getByRole('heading', { name: '语气词建议' })).toBeVisible()
    expect(screen.getByLabelText('修改前：嗯我们')).toBeVisible()
    expect(screen.getByLabelText('修改后：我们开始')).toBeVisible()
    expect(screen.getByText('待确认')).toBeVisible()
    expect(screen.getByText('AUTO / REVIEWABLE')).toBeVisible()
  })

  it('sends the individual proposal id for accept, reject, and restore', async () => {
    const user = userEvent.setup()
    const onDecision = vi.fn()
    const accepted = { ...pendingProposal('cleanup-accept'), reason: '重复表达' }
    const rejected = { ...pendingProposal('cleanup-reject'), reason: '停顿建议' }
    const restored: CleanupProposal = { ...pendingProposal('cleanup-restore'), status: 'accepted', reason: '已接受建议' }

    render(
      <CleanupReview
        proposals={[accepted, rejected, restored]}
        words={words}
        suggestedTextByProposal={{
          'cleanup-accept': '我们',
          'cleanup-reject': '我们开始',
          'cleanup-restore': '我们开始吧',
        }}
        onDecision={onDecision}
      />,
    )

    await user.click(screen.getByRole('button', { name: '接受清理建议：cleanup-accept' }))
    await user.click(screen.getByRole('button', { name: '拒绝清理建议：cleanup-reject' }))
    await user.click(screen.getByRole('button', { name: '恢复清理建议：cleanup-restore' }))

    expect(onDecision).toHaveBeenNthCalledWith(1, 'cleanup-accept', 'accept')
    expect(onDecision).toHaveBeenNthCalledWith(2, 'cleanup-reject', 'reject')
    expect(onDecision).toHaveBeenNthCalledWith(3, 'cleanup-restore', 'restore')
  })

  it('renders a safe fallback when either word anchor is missing', () => {
    render(
      <CleanupReview
        proposals={[pendingProposal('cleanup-missing', 'missing-word')]}
        words={words}
        suggestedTextByProposal={{ 'cleanup-missing': '保留这段' }}
        onDecision={vi.fn()}
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent('原文范围暂不可用：缺少词语锚点。')
    expect(screen.getByLabelText('修改前：原文范围暂不可用：缺少词语锚点。')).toBeVisible()
    expect(screen.getByLabelText('修改后：保留这段')).toBeVisible()
  })
})
