import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { FactGrid, FactNotice, MetaStrip } from '../../components/ui/detail-facts'
import { InlineHelp } from '../../components/ui/inline-help'
import { CopyValue } from '../../components/docker/container-observation'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { ListPagination } from '../../components/ui/list-pagination'
import { LoadingState } from '../../components/ui/loading-state'
import { ErrorState } from '../../components/ui/error-state'
import { api } from '../../lib/api'
import type { DockerNode } from '../../lib/nodes'
import { useDateTime } from '../../lib/time-zone'
import type { ListPageSize } from '../../stores/ui'
import type { DeliveryRecord, DeliveryRecordPage, DeliveryRelease } from './types'
import { parseStringList, recordEnvironmentFiles, shortCommit, recordOperationLabel } from './types'
import { ReleaseStatus } from './releases'

export function RecordSnapshot({ record, projectName, zh }: { record: DeliveryRecord; projectName: string; zh: boolean }) {
  const [visible, setVisible] = useState(false)
  const client = useQueryClient()
  const nodesQuery = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes') })
  const nodeNames = new Map((nodesQuery.data ?? []).map(node => [node.id, node.name]))
  const values = useQuery({ queryKey: ['delivery-record-environment', projectName, record.id], queryFn: () => api<Record<string, string>>(`/delivery-projects/${encodeURIComponent(projectName)}/records/${record.id}/environment`), enabled: visible, gcTime: 0, staleTime: 0 })
  const snapshotNote = record.operation === 'rollback_failed' || record.snapshot_note === 'Each node restores its own previous configuration record'
    ? (zh ? '各节点使用独立配置，请展开节点查看对应快照。' : 'Each node uses its own configuration; expand a node to inspect its snapshot.')
    : (zh ? '历史配置快照不完整，无法用于回滚。' : record.snapshot_note || 'The historical snapshot is incomplete and cannot be restored.')
  const composeFiles = parseStringList(record.compose_files).join(' → ')
  const envFiles = recordEnvironmentFiles(record).join(' → ')
  const filesValue = [composeFiles, envFiles].filter(Boolean).join(' · ')
  const imagesLabel = <span className="inline-flex items-center gap-1">
    {zh ? '镜像' : 'Images'}
    {!record.images_pinned && <InlineHelp variant="notice" label={zh ? '历史镜像' : 'historical images'}>{zh ? '此记录未固定镜像。重新应用配置时会重新解析镜像，可能使用不同版本。' : 'This record has no pinned images. Reapplying resolves the images again and may use different versions.'}</InlineHelp>}
  </span>
  return <div className="flex min-w-0 flex-col gap-2.5 text-xs">
    {!record.snapshot_complete && <p className="text-amber-600 dark:text-amber-400">{snapshotNote}</p>}
    <div className="space-y-2.5 rounded-lg bg-background/40 p-3">
      <FactGrid columns={2} entries={[
        { key: 'images', label: imagesLabel, value: parseStringList(record.image_references).join(', '), mono: true },
        { key: 'files', label: envFiles ? (zh ? 'Compose / 环境文件' : 'Compose / env files') : 'Compose', value: filesValue, mono: true },
        { key: 'nodes', label: zh ? '目标节点' : 'Target nodes', value: record.node_ids.map(id => nodeNames.get(id) ?? id).join(', ') },
        { key: 'policy', label: zh ? '超时 / 自动回滚' : 'Timeout / automatic rollback', value: record.snapshot_complete ? `${record.deployment_timeout}s / ${record.auto_rollback ? (zh ? '开启' : 'On') : (zh ? '关闭' : 'Off')}` : '—' },
      ]} />
      <MetaStrip items={[
        record.commit_sha && <span key="commit" className="inline-flex items-center gap-1">Commit <CopyValue value={record.commit_sha} label={shortCommit(record.commit_sha)} /></span>,
        record.config_hash && <span key="hash" className="inline-flex items-center gap-1">{zh ? '配置 Hash' : 'Configuration hash'} <CopyValue value={record.config_hash} label={record.config_hash.length > 16 ? record.config_hash.slice(0, 12) : record.config_hash} /></span>,
        record.git_credential_id ? `${zh ? 'Git 凭据' : 'Git credential'} #${record.git_credential_id}` : null,
        record.registry_credential_ids.length > 0 ? `${zh ? '镜像仓库凭据' : 'Registry credentials'} ${record.registry_credential_ids.map(id => `#${id}`).join(', ')}` : null,
      ]} />
    </div>
    {!!record.environment.length && <div className="rounded-lg bg-background/40 p-3">
      <div className="mb-2 flex items-center justify-between gap-2"><span className="text-muted-foreground">{zh ? '环境变量' : 'Environment variables'}</span><Button variant="outline" size="xs" onClick={() => { setVisible(!visible); if (visible) client.removeQueries({ queryKey: ['delivery-record-environment', projectName, record.id] }) }}>{visible ? (zh ? '隐藏变量值' : 'Hide values') : (zh ? '显示变量值' : 'Show values')}</Button></div>
      {values.isError && visible && <p className="text-destructive">{values.error.message}</p>}
      {record.environment.map(variable => <p key={variable.name} className="whitespace-pre-wrap break-all font-mono">{variable.name}={visible && values.data ? values.data[variable.name] : '••••••'}</p>)}
    </div>}
  </div>
}

export function DeliveryRecords({ projectName, recordID, currentNodeID, releases, busy, canDeliver, zh, onRollback, onRetry, onRestoreFailed }: { projectName: string; recordID?: number; currentNodeID?: string; releases: DeliveryRelease[]; busy: boolean; canDeliver: boolean; zh: boolean; onRollback: (record: DeliveryRecord) => void; onRetry?: (record: DeliveryRecord) => void; onRestoreFailed?: (record: DeliveryRecord) => void }) {
  const [operation, setOperation] = useState('all'), [status, setStatus] = useState('all'), [releaseID, setReleaseID] = useState('all')
  const [page, setPage] = useState(0), [pageSize, setPageSize] = useState<ListPageSize>(20)
  const { formatDateTime } = useDateTime()
  const base = `/delivery-projects/${encodeURIComponent(projectName)}/records`
  const query = useQuery({ queryKey: ['delivery-records', projectName, releaseID, operation, status, page, pageSize], queryFn: ({ signal }) => api<DeliveryRecordPage>(`${base}?page=${page + 1}&page_size=${pageSize}${releaseID === 'all' ? '' : `&release_id=${releaseID}`}${operation === 'all' ? '' : `&operation=${operation}`}${status === 'all' ? '' : `&status=${status}`}`, { signal }), enabled: !recordID, refetchInterval: 5_000 })
  const linked = useQuery({ queryKey: ['delivery-record', projectName, recordID], queryFn: ({ signal }) => api<DeliveryRecord>(`${base}/${recordID}`, { signal }), enabled: !!recordID })
  const result = recordID ? linked : query
  const items = recordID ? (linked.data ? [linked.data] : []) : query.data?.items ?? []
  const counts = query.data?.counts ?? {}
  const releaseOptions = [{ value: 'all', label: zh ? '全部 Release' : 'All releases' }, ...releases.map(release => ({ value: String(release.id), label: `#${release.id} · ${shortCommit(release.commit_sha)}` }))]
  const operationOptions = [{ value: 'all', label: zh ? '全部操作' : 'All operations' }, ...['deploy', 'retry', 'manual_rollback', 'auto_rollback', 'rollback_failed'].map(kind => ({ value: kind, label: recordOperationLabel(kind, zh) }))]
  const statusLabels: Record<string, [string, string]> = {
    succeeded: ['成功', 'Succeeded'],
    failed: ['失败', 'Failed'],
    partial_failed: ['部分失败', 'Partially failed'],
    interrupted: ['已中断', 'Interrupted'],
    deploying: ['发布中', 'Deploying'],
    validating: ['校验中', 'Validating'],
    pending: ['等待中', 'Pending'],
  }
  const statusOptions = [{ value: 'all', label: zh ? '全部状态' : 'All statuses' }, ...['succeeded', 'failed', 'partial_failed', 'interrupted', 'deploying', 'validating', 'pending'].map(value => ({ value, label: statusLabels[value]?.[zh ? 0 : 1] ?? value }))]
  return <div className="flex min-w-0 flex-col gap-3">
    {recordID ? <div><Button variant="outline" size="sm" nativeButton={false} render={<Link to="/continuous-delivery/$projectName" params={{ projectName }} search={{ view: 'records' }} />}>{zh ? '查看全部发布记录' : 'View all publications'}</Button></div> : <>
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">{['deploy', 'retry', 'manual_rollback', 'auto_rollback', 'rollback_failed'].map(kind => <span key={kind}>{recordOperationLabel(kind, zh)} <span className="text-foreground tabular-nums">{counts[kind] ?? 0}</span></span>)}</div>
    <div className="flex flex-wrap gap-2">
      <Select items={releaseOptions} value={releaseID} onValueChange={value => { if (value) { setReleaseID(value); setPage(0) } }}><SelectTrigger className="w-48" aria-label="Release"><SelectValue /></SelectTrigger><SelectContent>{releaseOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>
      <Select items={operationOptions} value={operation} onValueChange={value => { if (value) { setOperation(value); setPage(0) } }}><SelectTrigger className="w-44" aria-label={zh ? '操作类型' : 'Operation type'}><SelectValue /></SelectTrigger><SelectContent>{operationOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>
      <Select items={statusOptions} value={status} onValueChange={value => { if (value) { setStatus(value); setPage(0) } }}><SelectTrigger className="w-36" aria-label={zh ? '记录状态' : 'Record status'}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{zh ? '全部状态' : 'All statuses'}</SelectItem>{['succeeded', 'failed', 'partial_failed', 'interrupted', 'deploying', 'validating', 'pending'].map(value => <SelectItem key={value} value={value}><ReleaseStatus status={value} zh={zh} /></SelectItem>)}</SelectContent></Select>
    </div>
    </>}
    {result.isPending ? <LoadingState label={zh ? '正在加载记录' : 'Loading records'} /> : result.isError ? <ErrorState title={zh ? '无法加载记录' : 'Unable to load records'} description={result.error.message} /> : <>
      {!items.length && <p className="rounded-lg bg-muted/40 p-8 text-center text-sm text-muted-foreground">{zh ? '暂无交付记录' : 'No delivery records'}</p>}
      {items.map(record => {
        const failed = record.attempts.filter(attempt => ['failed', 'interrupted'].includes(attempt.status)).length
        return <details key={record.id} open={recordID === record.id || undefined} className="min-w-0 rounded-lg bg-surface px-3 py-2">
          <summary className="cursor-pointer list-none"><div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><span className="font-medium">#{record.id} · {recordOperationLabel(record.operation, zh)}</span><ReleaseStatus status={record.status} zh={zh} /><span className="text-xs text-muted-foreground">Release #{record.release_id} · {shortCommit(record.commit_sha)}</span><span className="ml-auto text-xs text-muted-foreground">{record.actor_name || (zh ? '未知执行人' : 'Unknown actor')} · {formatDateTime(record.started_at || record.created_at)}</span></div></summary>
          <div className="mt-3 flex min-w-0 flex-col gap-3">
            {record.failure_reason && <FactNotice tone="critical">{record.failure_reason}</FactNotice>}
            <MetaStrip items={[
              zh ? `节点：成功 ${record.attempts.filter(a => a.status === 'succeeded').length} / 失败 ${failed}` : `Nodes: ${record.attempts.filter(a => a.status === 'succeeded').length} succeeded / ${failed} failed`,
              <span key="task" className="break-all">{zh ? '任务' : 'Task'}: {record.task_id ? <Link to="/tasks" hash={record.task_id} className="text-foreground underline underline-offset-2">{record.task_id}</Link> : '—'}</span>,
              record.source_record_id && `${zh ? '来源记录' : 'Source record'} #${record.source_record_id}`,
            ]} />
            {!!record.attempts.length && <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{zh ? '节点结果' : 'Node results'}</p>
              {record.attempts.map(attempt => <div key={attempt.id} className="flex flex-wrap items-start gap-2 rounded-md bg-background/40 px-3 py-2 text-xs"><span className="font-medium">{attempt.node_name || attempt.node_id}</span>{currentNodeID && attempt.node_id === currentNodeID && <Badge variant="secondary" className="text-[10px]">{zh ? '当前节点' : 'Current'}</Badge>}<ReleaseStatus status={attempt.status} zh={zh} />{attempt.failure_reason && <span className="min-w-0 break-all text-red-600 dark:text-red-400">{attempt.failure_reason}</span>}{attempt.target_record_id && <span className="text-muted-foreground">{zh ? '配置记录' : 'Configuration record'} #{attempt.target_record_id}</span>}{attempt.target_record_id && attempt.target_record_id !== record.id && <NodeRecordSnapshot projectName={projectName} recordID={attempt.target_record_id} zh={zh} />}</div>)}
            </div>}
            {canDeliver && <div className="flex flex-wrap gap-2">{failed > 0 && record.images_pinned && onRetry && <Button size="sm" disabled={busy} onClick={() => onRetry(record)}>{zh ? `重试失败节点（${failed}）` : `Retry failed nodes (${failed})`}</Button>}{failed > 0 && onRestoreFailed && <Button variant="outline" size="sm" disabled={busy} onClick={() => onRestoreFailed(record)}>{zh ? '恢复失败节点' : 'Restore failed nodes'}</Button>}{record.attempts.some(attempt => attempt.status === 'succeeded') && <Button variant="outline" size="sm" disabled={busy || !record.snapshot_complete} onClick={() => onRollback(record)}><RotateCcw />{record.images_pinned ? (zh ? '恢复到此版本' : 'Restore this version') : (zh ? '重新应用历史配置' : 'Reapply historical configuration')}</Button>}</div>}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{zh ? '配置快照' : 'Configuration snapshot'}</p>
              <RecordSnapshot key={record.id} record={record} projectName={projectName} zh={zh} />
            </div>
          </div>
        </details>
      })}
      {!recordID && query.data && <ListPagination total={query.data.total} page={page} pageCount={Math.max(1, Math.ceil(query.data.total / pageSize))} pageSize={pageSize} setPage={setPage} setPageSize={size => { setPageSize(size); setPage(0) }} zh={zh} />}
    </>}
  </div>
}

function NodeRecordSnapshot({ projectName, recordID, zh }: { projectName: string; recordID: number; zh: boolean }) {
  const [open, setOpen] = useState(false)
  const query = useQuery({ queryKey: ['delivery-record', projectName, recordID], queryFn: () => api<DeliveryRecord>(`/delivery-projects/${encodeURIComponent(projectName)}/records/${recordID}`), enabled: open })
  return <details className="w-full" onToggle={event => setOpen(event.currentTarget.open)}><summary className="cursor-pointer">{zh ? '查看节点配置快照' : 'Inspect node configuration snapshot'}</summary><div className="mt-2">{open && (query.isPending ? <span>{zh ? '加载中' : 'Loading'}</span> : query.isError ? <span className="text-destructive">{query.error.message}</span> : <RecordSnapshot record={query.data} projectName={projectName} zh={zh} />)}</div></details>
}
