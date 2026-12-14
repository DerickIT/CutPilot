export function ProjectGuide({ theme, onToggleTheme, onStart }: { theme: 'dark' | 'light'; onToggleTheme: () => void; onStart: () => void }) {
  return <main className="project-guide" data-theme={theme}>
    <header className="welcome-header"><div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span /><span /><span /></div><div><strong>CutPilot</strong><span className="brand-subtitle">本地视频工作室</span></div></div><div className="welcome-header-actions"><button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`切换到${theme === 'dark' ? '日间' : '夜间'}模式`} aria-pressed={theme === 'light'}>{theme === 'dark' ? '☀ 日间' : '☾ 夜间'}</button><span className="offline-pill"><span className="status-dot" />本地处理 · 不自动上传</span></div></header>
    <section className="guide-content" aria-labelledby="guide-title">
      <p className="overline">三步完成一条口播剪辑</p>
      <h1 id="guide-title">从素材到成片，按步骤完成</h1>
      <p className="guide-intro">选择本地口播视频和严格带时间的 JSON 转写，再校对文字、删除源区间、预览并导出。全部处理在本机完成。</p>
      <ol className="guide-steps" aria-label="剪辑步骤">
        <li><span>01</span><div><strong>导入视频和转写</strong><p>选择本地口播视频，以及每个词都带 source 时间范围的 timed JSON。</p></div></li>
        <li><span>02</span><div><strong>校对与粗剪</strong><p>修改转写文字，删除停顿或废话的源区间；每次修改都可撤销。</p></div></li>
        <li><span>03</span><div><strong>预览与导出</strong><p>播放 ripple 拼接后的结果，确认后导出本地 H.264/AAC MP4。</p></div></li>
      </ol>
      <button className="primary-button guide-start" onClick={onStart}>开始新项目</button>
    </section>
    <footer className="welcome-footer"><span>timed JSON · H.264/AAC MP4</span><span>视频和转写不会自动上传</span></footer>
  </main>
}
