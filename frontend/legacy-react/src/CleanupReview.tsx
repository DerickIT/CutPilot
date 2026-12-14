import type { CSSProperties } from 'react'
import type { CleanupProposal, TranscriptWord } from './model'

export type CleanupDecision = 'accept' | 'reject' | 'restore'

export interface CleanupReviewProps {
  readonly proposals: readonly CleanupProposal[]
  readonly words: readonly TranscriptWord[]
  readonly suggestedTextByProposal: Readonly<Record<string, string>>
  readonly onDecision: (proposalId: string, decision: CleanupDecision) => void | Promise<void>
}

type OriginalTextResult =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'fallback'; readonly text: string }

function originalTextForProposal(
  proposal: CleanupProposal,
  words: readonly TranscriptWord[],
): OriginalTextResult {
  const startIndex = words.findIndex((word) => word.id === proposal.startWordId)
  const endIndex = words.findIndex((word) => word.id === proposal.endWordId)

  if (startIndex < 0 || endIndex < 0) {
    return { kind: 'fallback', text: '原文范围暂不可用：缺少词语锚点。' }
  }

  if (startIndex > endIndex) {
    return { kind: 'fallback', text: '原文范围暂不可用：词语锚点顺序无效。' }
  }

  return {
    kind: 'text',
    text: words.slice(startIndex, endIndex + 1).map((word) => word.text).join(''),
  }
}

function statusLabel(status: CleanupProposal['status']): string {
  switch (status) {
    case 'accepted':
      return '已接受'
    case 'rejected':
      return '已拒绝'
    case 'pending':
      return '待确认'
  }
}

function confidenceLabel(confidence: number | undefined): string {
  if (confidence === undefined) return ''
  return `置信度 ${Math.round(confidence * 100)}%`
}

const beforeStateStyle: CSSProperties = {
  backgroundColor: '#fff7ed',
  border: '1px solid #fed7aa',
  borderRadius: '10px',
  padding: '12px',
}

const afterStateStyle: CSSProperties = {
  backgroundColor: '#ecfdf5',
  border: '1px solid #a7f3d0',
  borderRadius: '10px',
  padding: '12px',
}

export function CleanupReview({
  proposals,
  words,
  suggestedTextByProposal,
  onDecision,
}: CleanupReviewProps) {
  return (
    <section aria-labelledby="cleanup-review-title">
      <header>
        <p>AUTO / REVIEWABLE</p>
        <h2 id="cleanup-review-title">清理建议审阅</h2>
        <p>建议只会在你确认后生效，原始转写会保留。</p>
      </header>

      {proposals.length === 0 ? (
        <p>当前没有清理建议。</p>
      ) : (
        <div>
          {proposals.map((proposal) => {
            const original = originalTextForProposal(proposal, words)
            const suggestedText = suggestedTextByProposal[proposal.id] ?? (proposal.sourceRange ? '删除该源时间范围' : '暂无建议文本。')
            const isPending = proposal.status === 'pending'
            const titleId = `cleanup-proposal-${proposal.id}-title`

            return (
              <article
                key={proposal.id}
                aria-labelledby={titleId}
                data-proposal-id={proposal.id}
                data-status={proposal.status}
              >
                <div>
                  <span>清理提案 · {proposal.id}</span>
                  <span aria-label={`提案状态：${statusLabel(proposal.status)}`}>
                    {statusLabel(proposal.status)}
                  </span>
                </div>
                <h3 id={titleId}>{proposal.reason}</h3>
                {(proposal.confidence !== undefined || proposal.sourceRange) && <p>{[confidenceLabel(proposal.confidence), proposal.sourceRange ? `${proposal.sourceRange.startUs.toString()}–${proposal.sourceRange.endUs.toString()} 微秒` : ''].filter(Boolean).join(' · ')}</p>}

                <div>
                  <div aria-label={`修改前：${original.text}`} style={beforeStateStyle}>
                    <strong>修改前</strong>
                    <p>{original.text}</p>
                  </div>
                  <div aria-label={`修改后：${suggestedText}`} style={afterStateStyle}>
                    <strong>修改后</strong>
                    <p>{suggestedText}</p>
                  </div>
                </div>

                {original.kind === 'fallback' && <p role="status">{original.text}</p>}

                {isPending ? (
                  <div>
                    <button
                      type="button"
                      aria-label={`接受清理建议：${proposal.id}`}
                      onClick={() => onDecision(proposal.id, 'accept')}
                    >
                      接受
                    </button>
                    <button
                      type="button"
                      aria-label={`拒绝清理建议：${proposal.id}`}
                      onClick={() => onDecision(proposal.id, 'reject')}
                    >
                      拒绝
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={`恢复清理建议：${proposal.id}`}
                    onClick={() => onDecision(proposal.id, 'restore')}
                  >
                    恢复
                  </button>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default CleanupReview
