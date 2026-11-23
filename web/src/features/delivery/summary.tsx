import { Link } from '@tanstack/react-router'
import { StatusBadge } from '../../components/ui/status-badge'
import { shortCommit, publicationFailed, publicationRunning, type DeliveryRuntimeSummary, type PublicationSummary } from './types'

export function DeliveryRuntimeStatus({ runtime, zh }: { runtime: DeliveryRuntimeSummary; zh: boolean }) {
  if (!runtime.total) return <span>{zh ? '暂无目标节点' : 'No target nodes'}</span>
  if (runtime.unpublished === runtime.total) return <span>{zh ? '尚未部署' : 'Not deployed'}</span>
  const unknown = runtime.total - runtime.known - runtime.unpublished
  return <div>
    {runtime.known > 0 && <p>{zh ? `${runtime.healthy}/${runtime.total} 节点容器运行正常` : `${runtime.healthy}/${runtime.total} nodes running`}</p>}
    {unknown > 0 && <p className="text-muted-foreground">{zh ? `${unknown} 节点状态未知` : `${unknown} node states unknown`}</p>}
    {runtime.unpublished > 0 && <p className="text-muted-foreground">{zh ? `${runtime.unpublished} 节点尚未部署` : `${runtime.unpublished} nodes not deployed`}</p>}
  </div>
}

export function LatestPublication({ record, projectName, zh, releasing }: { record?: PublicationSummary; projectName: string; zh: boolean; releasing?: boolean }) {
  if (!record) return <span>{releasing ? (zh ? '执行中' : 'In progress') : (zh ? '尚未发布' : 'No publications')}</span>
  const failed = publicationFailed(record.status)
  const label = record.status === 'succeeded' ? (zh ? '成功' : 'Succeeded')
    : failed ? (zh ? '需要处理' : 'Needs attention')
    : publicationRunning(record.status) ? (zh ? '执行中' : 'In progress')
    : record.status === 'canceled' ? (zh ? '已取消' : 'Canceled')
    : record.status === 'rolled_back' ? (zh ? '已恢复' : 'Restored') : (zh ? '状态未知' : 'Unknown')
  const badge = <StatusBadge tone={record.status === 'succeeded' ? 'success' : failed ? 'critical' : 'neutral'}>#{record.id} · {label}</StatusBadge>
  return <div>
    {failed ? <Link to="/continuous-delivery/$projectName" params={{ projectName }} search={{ view: 'records', record: record.id }} className="underline-offset-2 hover:underline">{badge}</Link> : badge}
    <p className="mt-0.5 font-mono text-xs text-muted-foreground">{shortCommit(record.commit_sha)}</p>
  </div>
}
