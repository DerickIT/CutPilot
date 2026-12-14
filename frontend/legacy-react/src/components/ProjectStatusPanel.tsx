import type { ProjectRecovery } from '../transport'
import type { ProjectProjection } from '../project'

type LoadState = 'fixture' | 'loading' | 'ready' | 'error'

export function ProjectStatusPanel({ projection, loadState, recoveryStatus }: { projection: ProjectProjection; loadState: LoadState; recoveryStatus: ProjectRecovery | null }) {
  const hasMedia = projection.items.some((item) => item.lane === 'main')
  const recoveryText = recoveryStatus?.status === 'missing_media'
    ? '原始视频不可用，请重新关联媒体。'
    : hasMedia
      ? '当前项目已恢复，可以继续校对转写、删除源区间、预览和导出。'
      : '当前项目还没有媒体，请先导入视频和 timed JSON。'
  return <div className="project-status-panel">
    <div className="panel-intro"><span className="fixture-tag">{loadState === 'loading' ? 'TRANSPORT / LOADING' : loadState === 'error' ? 'TRANSPORT / ERROR' : hasMedia ? 'PROJECT / READY' : 'PROJECT / EMPTY'}</span><p>{loadState === 'loading' ? '正在读取本地项目…' : loadState === 'error' ? '项目读取失败，请先查看顶部错误信息。' : recoveryText}</p></div>
    <dl className="project-stats"><div><dt>项目</dt><dd>{recoveryStatus?.projectId ?? projection.projectId}</dd></div><div><dt>版本</dt><dd>{projection.revision.toString()}</dd></div><div><dt>转写词</dt><dd>{projection.words.length}</dd></div><div><dt>媒体</dt><dd>{hasMedia ? projection.assetName : '未导入'}</dd></div></dl>
  </div>
}
