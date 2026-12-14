import { useMemo, useState } from 'react'
import type { EditorState } from '../model'

function formatTime(us: number) {
  const totalSeconds = Math.floor(us / 1_000_000)
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}

export function Timeline({ timelineState, currentUs, selectedWordId, onSeek }: { timelineState: EditorState; currentUs: number; selectedWordId: string; onSeek: (us: number) => void }) {
  const [scale, setScale] = useState(1)
  const duration = Number(timelineState.durationUs)
  const selectedWord = timelineState.words.find((word) => word.id === selectedWordId)
  const ticks = useMemo(() => Array.from({ length: 11 }, (_, index) => index), [])
  const selectedRangeLeft = selectedWord ? Number(selectedWord.startUs) / duration * 100 : 0
  const selectedRangeWidth = selectedWord ? Number(selectedWord.endUs - selectedWord.startUs) / duration * 100 : 0
  const seekAt = (element: HTMLElement, clientX: number) => {
    const rect = element.getBoundingClientRect()
    if (rect.width > 0) onSeek(((clientX - rect.left) / rect.width) * duration)
  }

  return <section className="timeline-panel" aria-label="主视频时间线">
    <div className="timeline-header"><div><p className="overline">时间线</p><strong>主视频</strong><span className="timeline-hint">点击时间线定位播放头</span></div><div className="timeline-controls"><button aria-label="缩小时间线" onClick={() => setScale((value) => Math.max(1, value / 1.25))} disabled={scale <= 1}>−</button><span>{Math.round(scale * 100)}%</span><button aria-label="放大时间线" onClick={() => setScale((value) => Math.min(4, value * 1.25))} disabled={scale >= 4}>＋</button></div></div>
    <div className="timeline-scroll"><div className="timeline-body" style={{ width: `${scale * 100}%` }}><div className="ruler-label" aria-hidden="true" /><div className="ruler" onClick={(event) => seekAt(event.currentTarget, event.clientX)}>{ticks.map((tick) => <span key={tick} style={{ left: `${tick * 10}%` }}>{formatTime(tick * duration / 10)}</span>)}</div><div className="timeline-row"><div className="lane-label">主画面</div><div className="lane-track" onClick={(event) => seekAt(event.currentTarget, event.clientX)}>{timelineState.items.filter((item) => item.lane === 'main').map((item) => <div key={item.id} className="timeline-clip main-clip" style={{ left: `${Number(item.startUs) / duration * 100}%`, width: `${Number(item.endUs - item.startUs) / duration * 100}%` }}><span>{item.label}</span><i /><i /><i /><i /></div>)}</div></div><div className="playhead" style={{ left: `calc(92px + (100% - 92px) * ${currentUs / duration})` }}><span>{formatTime(currentUs)}</span><b /></div><div className="selected-range" style={{ left: `calc(92px + (100% - 92px) * ${selectedRangeLeft / 100})`, width: `calc((100% - 92px) * ${selectedRangeWidth / 100})` }} /></div></div>
    <div className="timeline-footer"><span><span className="legend-dot purple" />已选转写词</span><span className="timeline-duration">{formatTime(duration)} 总时长</span></div>
  </section>
}
