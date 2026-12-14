import { useMemo, useState } from 'react'

type TranscriptWord = { readonly id: string; readonly text: string; readonly startUs: bigint; readonly endUs: bigint }

export function TranscriptPanel({ words, selectedWordId, onSelect, wordDraft, onWordDraftChange, onSaveWord, isSavingWord, onRippleDelete, onSourceRangeDelete, sourceRangeStart, sourceRangeEnd, onSourceRangeStartChange, onSourceRangeEndChange, isCuttingWord }: { words: readonly TranscriptWord[]; selectedWordId: string; onSelect: (id: string, start: number) => void; wordDraft: string; onWordDraftChange: (value: string) => void; onSaveWord: () => void; isSavingWord: boolean; onRippleDelete?: () => void; onSourceRangeDelete?: () => void; sourceRangeStart?: string; sourceRangeEnd?: string; onSourceRangeStartChange?: (value: string) => void; onSourceRangeEndChange?: (value: string) => void; isCuttingWord?: boolean }) {
  const [query, setQuery] = useState('')
  const visibleWords = useMemo(() => {
    if (!query) return words
    const text = words.map((word) => word.text).join('')
    const ranges: { start: number; end: number }[] = []
    for (let start = text.indexOf(query); start >= 0; start = text.indexOf(query, start + 1)) ranges.push({ start, end: start + query.length })
    let cursor = 0
    return words.filter((word) => {
      const start = cursor
      cursor += word.text.length
      return ranges.some((range) => start < range.end && cursor > range.start)
    })
  }, [query, words])

  return <div className="transcript-panel">
    <div className="transcript-meta"><span>{words.length} 个转写词</span><input type="search" aria-label="搜索转写" placeholder="搜索转写" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    <div className="transcript-scroll">{words.length === 0 ? <div className="inline-empty transcript-empty">尚未导入转写。请点击顶部“导入”选择 timed JSON。</div> : visibleWords.map((word) => <button key={word.id} className={`word ${selectedWordId === word.id ? 'is-current' : ''}`} onClick={() => onSelect(word.id, Number(word.startUs))} aria-label={`选择转写词 ${word.text}`}>{word.text}</button>)}</div>
    <div className="word-editor">
      <label htmlFor="transcript-word-editor">编辑选中词</label>
      <div className="word-editor-row"><input id="transcript-word-editor" aria-label="编辑选中词" value={wordDraft} onChange={(event) => onWordDraftChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void onSaveWord() } }} /><button className="primary-button small" onClick={() => void onSaveWord()} disabled={isSavingWord || wordDraft.trim().length === 0}>{isSavingWord ? '保存中…' : '保存文字'}</button></div>
      {onRippleDelete && <button className="secondary-button small word-ripple-button" onClick={() => void onRippleDelete()} disabled={isCuttingWord || !selectedWordId}>{isCuttingWord ? '删除并拼接中…' : '删除所选词并 ripple 拼接'}</button>}
      {onSourceRangeDelete && <div className="source-range-editor"><label htmlFor="source-range-start">按源时间删除并 ripple</label><div className="source-range-row"><input id="source-range-start" aria-label="源区间开始微秒" inputMode="numeric" value={sourceRangeStart ?? ''} onChange={(event) => onSourceRangeStartChange?.(event.target.value)} placeholder="开始微秒" /><input aria-label="源区间结束微秒" inputMode="numeric" value={sourceRangeEnd ?? ''} onChange={(event) => onSourceRangeEndChange?.(event.target.value)} placeholder="结束微秒" /><button className="secondary-button small" onClick={() => void onSourceRangeDelete()} disabled={isCuttingWord}>{isCuttingWord ? '处理中…' : '删除区间'}</button></div></div>}
    </div>
    <div className="inline-empty">选择转写词后，可以修改文字或删除其源区间并 ripple 拼接。</div>
  </div>
}
