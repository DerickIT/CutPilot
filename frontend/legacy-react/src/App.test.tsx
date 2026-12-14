import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import App from './App'
import { fixtureMeta, fixtureProject } from './fixture'
import { createFixtureTransport, type Transport, type WireOp, type WireTurn } from './transport'

describe('fixture editor workflow', () => {
  it('reports fullscreen fallback when the preview host lacks Fullscreen API', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '全屏预览' }))
    expect(await screen.findByText('当前宿主不支持全屏预览。')).toBeVisible()
  })

  it('opens the project guide before presenting file selection', async () => {
    localStorage.setItem('cutpilot.theme', 'light')
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'guide-project', revision: 0n, durationUs: 0n, assetCount: 0, clipCount: 0, wordCount: 0 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [], overlays: [] } }),
                  history: async () => ({ ok: true as const, data: { undo: [], redo: [] } }),
    } as unknown as Transport
    const user = userEvent.setup()
    render(<App transport={transport} />)
    expect(await screen.findByRole('heading', { name: '从素材到成片，按步骤完成' })).toBeVisible()
    expect(screen.getByRole('main')).toHaveClass('project-guide')
    expect(screen.getByRole('button', { name: '开始新项目' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '选择视频…' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '切换到夜间模式' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '切换到夜间模式' }))
    expect(screen.getByRole('button', { name: '切换到日间模式' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(screen.getByRole('button', { name: '开始新项目' }))
    expect(screen.getByRole('button', { name: '选择视频…' })).toBeVisible()
    expect(localStorage.getItem('cutpilot.theme')).toBe('dark')
    localStorage.removeItem('cutpilot.theme')
  })

  it('renders the word editor and source-range controls as separate layout rows', async () => {
    const user = userEvent.setup()
    const transport = createFixtureTransport()
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    expect(screen.getByText('编辑选中词')).toBeVisible()
    expect(screen.getByText('按源时间删除并 ripple')).toBeVisible()
    expect(screen.getByLabelText('源区间开始微秒')).toBeVisible()
    expect(screen.getByLabelText('源区间结束微秒')).toBeVisible()
    expect(document.querySelector('.word-editor-row')).toBeInTheDocument()
    expect(document.querySelector('.source-range-row')).toBeInTheDocument()
    expect(document.querySelector('.source-range-row')).toHaveClass('source-range-row')
  })

  it('applies readable light-theme card colors and persists theme choice', async () => {
    localStorage.clear()
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '切换到日间模式' }))
    expect(localStorage.getItem('cutpilot.theme')).toBe('light')
    expect(document.querySelector('.app-shell')).toHaveAttribute('data-theme', 'light')
      })

  it('keeps guide, import, editing and theme changes in one continuous flow', async () => {
    localStorage.clear()
    localStorage.setItem('cutpilot.theme', 'light')
    const user = userEvent.setup()
    const emptyTransport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'flow-project', revision: 0n, durationUs: 0n, assetCount: 0, clipCount: 0, wordCount: 0 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [], overlays: [] } }),
                  history: async () => ({ ok: true as const, data: { undo: [], redo: [] } }),
    } as unknown as Transport
    render(<App transport={emptyTransport} />)
    expect(await screen.findByRole('heading', { name: '从素材到成片，按步骤完成' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '选择视频…' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '切换到夜间模式' }))
    expect(localStorage.getItem('cutpilot.theme')).toBe('dark')
    await user.click(screen.getByRole('button', { name: '开始新项目' }))
    expect(screen.getByRole('button', { name: '选择视频…' })).toBeVisible()
    expect(screen.getByRole('button', { name: '切换到日间模式' })).toBeVisible()
    localStorage.clear()
  })

  it('changes timeline layout scale through zoom controls', async () => {
    const user = userEvent.setup()
    render(<App />)
    expect(screen.queryByText('叠加')).not.toBeInTheDocument()
    expect(screen.queryByText('背景音乐')).not.toBeInTheDocument()
    const body = screen.getByRole('region', { name: '主视频时间线' }).querySelector('.timeline-body') as HTMLElement
    expect(body.style.width).toBe('100%')
    await user.click(screen.getByRole('button', { name: '放大时间线' }))
    expect(screen.getByText('125%')).toBeVisible()
    expect(body.style.width).toBe('125%')
  })

  it('searches across transcript word boundaries and restores the full transcript', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.type(screen.getByRole('searchbox', { name: '搜索转写' }), '大家好')
    expect(screen.getByRole('button', { name: '选择转写词 大' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '选择转写词 欢' })).not.toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox', { name: '搜索转写' }))
    expect(screen.getByRole('button', { name: '选择转写词 欢' })).toBeVisible()
  })


  it('shows real project status instead of fixture inspector content', async () => {
    const user = userEvent.setup()
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'empty', revision: 0n, durationUs: 0n, assetCount: 0, clipCount: 0, wordCount: 0 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [], overlays: [] } }),
                  history: async () => ({ ok: true as const, data: { undo: [], redo: [] } }),
    } as unknown as Transport
    render(<App transport={transport} />)
    expect(await screen.findByRole('heading', { name: '从素材到成片，按步骤完成' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '开始新项目' }))
    expect(await screen.findByRole('heading', { name: '视频加 timed JSON，开始粗剪' })).toBeVisible()
    expect(screen.getByRole('main')).toHaveClass('import-welcome')
    expect(screen.getByRole('button', { name: '选择视频…' })).toBeVisible()
    expect(screen.getByRole('button', { name: '选择 timed JSON…' })).toBeVisible()
    expect(screen.queryByRole('dialog', { name: /导入你的第一段素材/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '识别模式' })).not.toBeInTheDocument()
  })

  it('does not show fixture artwork when a real preview frame fails', async () => {
    const fixtureTransport = createFixtureTransport()
    const transport: Transport = {
      ...fixtureTransport,
      inspectPreviewFrame: async () => ({ ok: false, error: { code: 'preview_unavailable', message: 'ffmpeg frame extraction failed' } }),
    }
    render(<App transport={transport} />)
    expect(await screen.findByText('preview_unavailable · ffmpeg frame extraction failed')).toBeVisible()
    expect(screen.queryByText('CHAPTER 01')).not.toBeInTheDocument()
    expect(screen.queryByText('把复杂内容讲得更简单')).not.toBeInTheDocument()
    expect(screen.queryByText('FIXTURE FRAME')).not.toBeInTheDocument()
  })

  it('requests a real preview frame after the transport projection becomes ready', async () => {
    let previewCalls = 0
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'media-project', revision: 0n, durationUs: 2_000_000n, assetCount: 1, clipCount: 1, wordCount: 1 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [{ id: 'w1', source: { startUs: 0n, endUs: 500_000n }, text: '你好' }] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [{ id: 'c1', assetId: 'a1', source: { startUs: 0n, endUs: 2_000_000n } }], overlays: [] } }),
                  inspectPreviewFrame: async () => {
        previewCalls += 1
        return { ok: true as const, data: { image: 'frame', mimeType: 'image/png' as const, encoding: 'base64' as const, timeUs: 0n, sourceRevision: 0n, width: 1, height: 1 } }
      },
    } as unknown as Transport
    render(<App transport={transport} />)
    expect(await screen.findByAltText('项目 revision 0 的预览帧')).toBeVisible()
    expect(previewCalls).toBeGreaterThan(0)
  })

  it('routes empty projects away from preview and export until media is imported', async () => {
    const user = userEvent.setup()
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'empty', revision: 0n, durationUs: 0n, assetCount: 0, clipCount: 0, wordCount: 0 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [], overlays: [] } }),
                  exportProject: async () => { throw new Error('empty project must not export') },
    } as unknown as Transport
    render(<App transport={transport} />)
    expect(await screen.findByRole('heading', { name: '从素材到成片，按步骤完成' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '开始新项目' }))
    expect(screen.getByRole('heading', { name: '视频加 timed JSON，开始粗剪' })).toBeVisible()
    expect(screen.getByRole('button', { name: '选择视频…' })).toBeVisible()
    expect(screen.getByRole('button', { name: '选择 timed JSON…' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /04 预览/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '导出视频 ↗' })).not.toBeInTheDocument()
  })

  it('does not show fixture transcript while the real transport is loading', async () => {
    let resolveSummary: ((response: Awaited<ReturnType<Transport['projectSummary']>>) => void) | undefined
    const pendingSummary = new Promise<Awaited<ReturnType<Transport['projectSummary']>>>((resolve) => { resolveSummary = resolve })
    const transport = {
      projectSummary: () => pendingSummary,
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [], overlays: [] } }),
                } as unknown as Transport
    render(<App transport={transport} />)
    expect(screen.queryByRole('button', { name: '选择转写词 大' })).not.toBeInTheDocument()
    expect(screen.getByText('正在从 transport 加载项目 projection…')).toBeVisible()
    await act(async () => {
      resolveSummary?.({ ok: true, data: { projectId: 'empty', revision: 0n, durationUs: 0n, assetCount: 0, clipCount: 0, wordCount: 0 } })
      await Promise.resolve()
    })
    expect(await screen.findByRole('heading', { name: '从素材到成片，按步骤完成' })).toBeVisible()
  })

  it('shows a visible transport projection load error', async () => {
    const transport = { projectSummary: async () => ({ ok: false as const, error: { code: 'unavailable', message: 'Wails facade unavailable' } }) } as unknown as Transport
    render(<App transport={transport} />)
    expect(await screen.findByText('unavailable · Wails facade unavailable')).toBeVisible()
    expect(screen.getAllByText('TRANSPORT / ERROR')[0]).toBeVisible()
  })

  it('keeps transcript ranges inside the canonical fixture duration', () => {
    expect(fixtureProject.words.length).toBeGreaterThan(100)
    expect(fixtureProject.words.every((word) => word.start_us >= 0 && word.end_us > word.start_us && word.end_us <= fixtureMeta.duration_us)).toBe(true)
  })

  it('keeps fixture demo progress cancellable without presenting it as a real import', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '浏览文件' }))
    expect(screen.getByRole('progressbar', { name: '演示进度' })).toHaveAttribute('aria-valuenow', '35')
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByText('已取消，可以重新选择文件。')).toBeVisible()
    expect(screen.queryByRole('progressbar', { name: '演示进度' })).not.toBeInTheDocument()
  })

  it('shows single-video local transcription in the import dialog', () => {
    render(<App />)
    expect(screen.getByRole('dialog', { name: /导入你的第一段素材/ })).toBeVisible()
    expect(screen.getByText('导入你的第一段素材')).toBeVisible()
    expect(screen.getByText('本地演示模式不连接项目存储。')).toBeVisible()
    expect(screen.queryByRole('button', { name: '选择转写 JSON' })).not.toBeInTheDocument()
  })

  it('shows import context and explicit fixture status', () => {
    render(<App />)
    expect(screen.getByRole('dialog', { name: /导入你的第一段素材/ })).toBeVisible()
    expect(screen.getAllByText('FIXTURE / PREVIEW ONLY')[0]).toBeVisible()
    expect(screen.getByText('本地演示模式不连接项目存储。')).toBeVisible()
  })

  it('shows backend import error details and supports retry', async () => {
    const user = userEvent.setup()
    const fixtureTransport = createFixtureTransport()
    let attempts = 0
    const transport: Transport = {
      ...fixtureTransport,
      selectMediaFile: async () => ({ ok: true, data: { path: 'D:/素材/课程.mp4' } }),
      selectTranscriptFile: async () => ({ ok: true, data: { path: 'D:/素材/课程.txt' } }),
      importProjectFiles: async () => {
        attempts += 1
        return { ok: false, error: { code: 'media_unavailable', message: 'media probe failed (executable_not_found)', path: 'D:/素材/课程.mp4' } }
      },
    }
    render(<App transport={transport} />)
    await user.click(screen.getByRole('button', { name: '＋ 导入素材' }))
    await user.click(screen.getByRole('button', { name: '选择视频' }))
    await user.click(screen.getByRole('button', { name: '选择 timed JSON' }))
    await user.click(screen.getByRole('button', { name: '导入并编辑' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('media_unavailable · media probe failed (executable_not_found) · D:/素材/课程.mp4')
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(attempts).toBe(2)
  })


  it('cancels a fixture export with a user visible status', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '浏览文件' }))
    await user.click(screen.getByRole('button', { name: '稍后设置' }))
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    expect(screen.getAllByRole('button', { name: '取消' })[0]).toBeVisible()
    await user.click(screen.getAllByRole('button', { name: '取消' })[0])
    expect(screen.getByText('已取消导出任务，可以继续编辑。')).toBeVisible()
  })
  it('updates the timeline duration after a real ripple delete', async () => {
    const user = userEvent.setup()
    let revision = 1n
    let deleted = false
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'duration-project', revision, durationUs: deleted ? 1_500_000n : 2_000_000n, assetCount: 1, clipCount: deleted ? 2 : 1, wordCount: 0 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: deleted ? [
        { id: 'clip-a', assetId: 'asset-1', source: { startUs: 0n, endUs: 500_000n } },
        { id: 'clip-b', assetId: 'asset-1', source: { startUs: 1_000_000n, endUs: 2_000_000n } },
      ] : [{ id: 'clip-1', assetId: 'asset-1', source: { startUs: 0n, endUs: 2_000_000n } }], overlays: [] } }),
                  history: async () => ({ ok: true as const, data: { undo: [], redo: [] } }),
      dispatchTurn: async () => {
        deleted = true
        revision += 1n
        return { ok: true as const, data: { revision } }
      },
    } as unknown as Transport
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    expect(screen.getByText('00:02 总时长')).toBeVisible()
    await user.click(screen.getByLabelText('源区间开始微秒'))
    await user.type(screen.getByLabelText('源区间开始微秒'), '500000')
    await user.type(screen.getByLabelText('源区间结束微秒'), '1000000')
    await user.click(screen.getByRole('button', { name: '删除区间' }))
    expect(await screen.findByText('00:01 总时长')).toBeVisible()
  })

  it('submits selected transcript source time as a canonical ripple-delete turn', async () => {
    const user = userEvent.setup()
    let submitted: WireTurn | null = null
    const fixtureTransport = createFixtureTransport()
    const transport: Transport = {
      ...fixtureTransport,
      dispatchTurn: async ({ turn }) => {
        submitted = turn
        return { ok: true, data: { revision: 2n } }
      },
    }
    render(<App transport={transport} />)
    await screen.findByText('TRANSPORT / PROJECTION')
    await user.click(screen.getByRole('button', { name: '选择转写词 欢' }))
    await user.click(screen.getByRole('button', { name: '删除所选词并 ripple 拼接' }))
    expect(await screen.findByText(/已删除所选词对应的源区间并 ripple 拼接/)).toBeVisible()
    const turn = submitted as WireTurn | null
    expect(turn?.ops[0]).toMatchObject({
      kind: 'clip.ripple_delete_range',
      source: { start_us: expect.any(String), end_us: expect.any(String) },
    })
    expect(BigInt(turn?.ops[0].source?.end_us ?? '0')).toBeGreaterThan(BigInt(turn?.ops[0].source?.start_us ?? '0'))
  })
  it('refreshes transport history after edit and applies undo and redo', async () => {
    const user = userEvent.setup()
    let revision = 1n
    let text = '你好'
    let undoEntries: { id: string }[] = []
    let redoEntries: { id: string }[] = []
    const transport = {
      projectSummary: async () => ({ ok: true as const, data: { projectId: 'history-project', revision, durationUs: 2_000_000n, assetCount: 1, clipCount: 1, wordCount: 1 } }),
      getTranscriptRange: async () => ({ ok: true as const, data: { words: [{ id: 'word-1', source: { startUs: 0n, endUs: 500_000n }, text }] } }),
      getTimeline: async () => ({ ok: true as const, data: { clips: [{ id: 'clip-1', assetId: 'asset-1', source: { startUs: 0n, endUs: 2_000_000n } }], overlays: [] } }),
                  inspectPreviewFrame: async () => ({ ok: true as const, data: { image: 'frame', mimeType: 'image/png' as const, encoding: 'base64' as const, timeUs: 0n, sourceRevision: revision, width: 1, height: 1 } }),
      history: async () => ({ ok: true as const, data: { undo: undoEntries, redo: redoEntries } }),
      dispatchTurn: async ({ turn }: { turn: WireTurn }) => {
        text = turn.ops[0].text ?? text
        revision += 1n
        undoEntries = [{ id: turn.id }]
        redoEntries = []
        return { ok: true as const, data: { revision } }
      },
      applyHistory: async ({ direction }: { direction: 'undo' | 'redo' }) => {
        if (direction === 'undo') {
          text = '你好'
          revision += 1n
          undoEntries = []
          redoEntries = [{ id: 'edit-1' }]
        } else {
          text = '您好'
          revision += 1n
          undoEntries = [{ id: 'edit-1' }]
          redoEntries = []
        }
        return { ok: true as const, data: { revision } }
      },
    } as unknown as Transport

    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '选择转写词 你好' }))
    const editor = screen.getByRole('textbox', { name: '编辑选中词' })
    await user.clear(editor)
    await user.type(editor, '您好')
    await user.click(screen.getByRole('button', { name: '保存文字' }))

    expect(await screen.findByText('1 个编辑')).toBeVisible()
    expect(screen.getByRole('button', { name: '撤销' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '撤销' }))
    expect(await screen.findByText('已提交撤销 Turn。')).toBeVisible()
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重做' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '重做' }))
    expect(await screen.findByText('已提交重做 Turn。')).toBeVisible()
    expect(screen.getByRole('button', { name: '撤销' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '重做' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: '编辑选中词' })).toHaveValue('您好')
  })

  it('prepares and mounts real playback for the current project revision', async () => {
    const user = userEvent.setup()
    const fixtureTransport = createFixtureTransport()
    let request: { projectId: string; sourceRevision: bigint } | undefined
    const pendingJob = { projectId: 'fixture-project', id: 'playback-r1', identity: 'playback-r1', kind: 'export', sourceRevision: 1n, status: 'pending', progress: 0, retryCount: 0 }
    const completedJob = { ...pendingJob, status: 'completed', progress: 100 }
    let pollCalls = 0
    const transport: Transport = {
      ...fixtureTransport,
      preparePlayback: async (input) => {
        request = input
        return { ok: true as const, data: { job: pendingJob, url: '/media/playback?id=playback-r1&revision=1' } }
      },
      getJob: async () => { pollCalls += 1; return { ok: true as const, data: completedJob } },
    }
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '播放预览' }))
    const video = await screen.findByLabelText('真实播放预览')
    expect(request).toEqual({ projectId: 'fixture-project', sourceRevision: 1n })
    await waitFor(() => expect(pollCalls).toBeGreaterThan(0))
    expect(video).toHaveAttribute('src', '/media/playback?id=playback-r1&revision=1')
    expect(await screen.findByText('真实播放媒体已准备完成。')).toBeVisible()
  })

  it('sends a cancel request when export creation finishes after the user cancels', async () => {
    const user = userEvent.setup()
    const fixtureTransport = createFixtureTransport()
    type ExportResponse = Awaited<ReturnType<NonNullable<Transport['exportProject']>>>
    let resolveExport: ((response: ExportResponse) => void) | undefined
    const exportRequest = new Promise<ExportResponse>((resolve) => { resolveExport = resolve })
    let exportCalls = 0
    let cancelledJobId = ''
    const job = { projectId: 'fixture-project', id: 'export-delayed', identity: 'export-delayed', kind: 'export', sourceRevision: 1n, status: 'pending', progress: 0, retryCount: 0 }
    const transport: Transport = {
      ...fixtureTransport,
      exportProject: async () => { exportCalls += 1; return exportRequest },
      getJob: async () => ({ ok: true as const, data: job }),
      cancelJob: async ({ id }) => {
        cancelledJobId = id
        return { ok: true as const, data: { ...job, status: 'cancelled' } }
      },
    }
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    await user.click(await screen.findByRole('button', { name: '取消' }))
    expect(screen.getByText('正在创建导出任务，创建完成后会立即取消…')).toBeVisible()
    expect(exportCalls).toBe(1)

    await act(async () => {
      resolveExport?.({ ok: true, data: { job, outputPath: 'C:\\exports\\cutpilot.mp4' } })
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(cancelledJobId).toBe('export-delayed'))
    expect(await screen.findByText('已取消导出任务，可以继续编辑。')).toBeVisible()
    expect(screen.getByRole('button', { name: '重试导出 ↻' })).toBeVisible()
  })

  it('rejects a completed export when its artifact is not current', async () => {
    const user = userEvent.setup()
    let currentRequest: { projectId: string; id: string; sourceRevision: bigint } | undefined
    const fixtureTransport = createFixtureTransport()
    const job = { projectId: 'fixture-project', id: 'export-not-current', identity: 'export-not-current', kind: 'export', sourceRevision: 1n, status: 'completed', progress: 100, retryCount: 0 }
    const transport: Transport = {
      ...fixtureTransport,
      exportProject: async () => ({ ok: true as const, data: { job, outputPath: 'C:\\exports\\cutpilot.mp4' } }),
      getJob: async () => ({ ok: true as const, data: job }),
      artifactCurrent: async (request) => {
        currentRequest = request
        return { ok: true as const, data: { current: false } }
      },
    }
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    expect(await screen.findByText('导出完成，但输出 artifact 未通过 current 校验。')).toBeVisible()
    expect(currentRequest).toEqual({ projectId: 'fixture-project', id: 'export-not-current', sourceRevision: 1n })
    expect(screen.queryByText(/输出：C:\\exports\\cutpilot\.mp4/)).toBeNull()
  })

  it('starts a fresh export after the project revision changes', async () => {
    const user = userEvent.setup()
    const fixtureTransport = createFixtureTransport()
    let revision = 1n
    let exportCalls = 0
    let retryCalls = 0
    const job = { projectId: 'fixture-project', id: 'export-old-revision', identity: 'export-old-revision', kind: 'export', sourceRevision: 1n, status: 'cancelled', progress: 12, retryCount: 0 }
    const transport: Transport = {
      ...fixtureTransport,
      exportProject: async () => {
        exportCalls += 1
        return { ok: true as const, data: { job, outputPath: 'C:\\exports\\cutpilot.mp4' } }
      },
      getJob: async () => ({ ok: true as const, data: job }),
      retryJob: async () => {
        retryCalls += 1
        return { ok: true as const, data: job }
      },
      dispatchTurn: async () => {
        revision += 1n
        return { ok: true as const, data: { revision } }
      },
      projectSummary: async () => {
        const summary = await fixtureTransport.projectSummary()
        if (!summary.ok || !summary.data) return summary
        return { ...summary, data: { ...summary.data, revision } }
      },
    }
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    expect(await screen.findByRole('button', { name: '重试导出 ↻' })).toBeVisible()

    await user.click(screen.getByRole('button', { name: '选择转写词 大' }))
    const editor = screen.getByRole('textbox', { name: '编辑选中词' })
    await user.clear(editor)
    await user.type(editor, '新')
    await user.click(screen.getByRole('button', { name: '保存文字' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '导出视频 ↗' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: '重试导出 ↻' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    expect(exportCalls).toBe(2)
    expect(retryCalls).toBe(0)
  })

  it('retains a cancelled real export job for retry', async () => {
    const user = userEvent.setup()
    let retriedId = ''
    const fixtureTransport = createFixtureTransport()
    const job = { projectId: 'fixture-project', id: 'export-cancelled', identity: 'export-cancelled', kind: 'export', sourceRevision: 1n, status: 'cancelled', progress: 12, retryCount: 0 }
    const transport: Transport = {
      ...fixtureTransport,
      exportProject: async () => ({ ok: true as const, data: { job, outputPath: 'C:\\exports\\cutpilot.mp4' } }),
      getJob: async () => ({ ok: true as const, data: job }),
      retryJob: async ({ id }) => {
        retriedId = id
        return { ok: true as const, data: job }
      },
    }
    render(<App transport={transport} />)
    await screen.findByText('PROJECT / READY')
    await user.click(screen.getByRole('button', { name: '导出视频 ↗' }))
    await user.click(await screen.findByRole('button', { name: '重试导出 ↻' }))
    expect(retriedId).toBe('export-cancelled')
    expect(screen.getByRole('button', { name: '重试导出 ↻' })).toBeVisible()
  })
})
