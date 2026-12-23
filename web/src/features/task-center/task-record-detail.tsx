import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { Button } from '../../components/ui/button'
import { FactGrid, FactNotice } from '../../components/ui/detail-facts'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { LoadingState } from '../../components/ui/loading-state'
import { ErrorState } from '../../components/ui/error-state'
import { Progress } from '../../components/ui/progress'
import { StatusBadge } from '../../components/ui/status-badge'
import { api } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useDateTime } from '../../lib/time-zone'
import { compactTaskLogs } from '../tasks/compact-task-logs'
import { taskKindFor } from './kinds'
import { useTaskRecord } from './queries'
import { triggerSourceLabel } from './history-labels'
import type { TaskLog, TaskStep, TaskRecord } from './types'

const statusTone = (status: string) => status === 'success' ? 'success' : status === 'failed' ? 'critical' : status === 'running' ? 'warning' : 'neutral'
const statusLabel = (status: string, zh: boolean) => ({
  pending: zh ? '等待中' : 'Pending',
  running: zh ? '执行中' : 'Running',
  success: zh ? '成功' : 'Succeeded',
  failed: zh ? '失败' : 'Failed',
  canceled: zh ? '已取消' : 'Canceled',
}[status] ?? status)

// TaskRecordDetail is the record inspector: summary, recorded input
// parameters, structured output, per-service steps and the full log.
export function TaskRecordDetail({ id: initialID, open, onOpenChange }: { id: string | undefined; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const { formatDateTime, formatTime } = useDateTime()
  const [id, setID] = useState(initialID)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { setID(initialID) }, [initialID, open])
  const client = useQueryClient()
  const query = useTaskRecord(open ? id : undefined)
  const task = query.data
  const logs = useQuery({
    queryKey: ['task-record-logs', id],
    queryFn: () => api<TaskLog[]>(`/tasks/${encodeURIComponent(id ?? '')}/logs`),
    enabled: open && !!id && !!task,
    refetchInterval: task && ['pending', 'running'].includes(task.status) ? 1_000 : false,
  })
  const steps = useQuery({
    queryKey: ['task-record-steps', id],
    queryFn: () => api<TaskStep[]>(`/tasks/${encodeURIComponent(id ?? '')}/steps`),
    enabled: open && !!id && !!task,
    refetchInterval: task && ['pending', 'running'].includes(task.status) ? 2_000 : false,
  })
  const children = useQuery({
    queryKey: ['task-children', id], queryFn: () => api<TaskRecord[]>(`/tasks/${encodeURIComponent(id ?? '')}/children`), enabled: open && !!task,
    refetchInterval: task && ['pending', 'running'].includes(task.status) ? 2000 : false,
  })
  const cancel = useMutation({ mutationFn: (target: string) => api(`/tasks/${encodeURIComponent(target)}/cancel`, { method: 'POST' }), onSuccess: (_data, target) => client.invalidateQueries({ queryKey: ['task-record', target] }) })
  const resetCancel = cancel.reset
  useEffect(() => { resetCancel() }, [id, resetCancel])
  const kind = task ? taskKindFor(task.type) : undefined
  const params = task?.params
  const project = params && typeof params === 'object' && 'project' in params && typeof params.project === 'string' ? params.project : undefined
  const businessLink = project ? kind?.businessLink?.(project, task?.node_id) : undefined
  const compacted = compactTaskLogs(logs.data ?? [])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent initialFocus={titleRef} className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle ref={titleRef} tabIndex={-1} className="flex flex-wrap items-center gap-2 leading-snug outline-none">
            <span className="min-w-0 [overflow-wrap:anywhere]">{task?.name ?? (zh ? '任务详情' : 'Task details')}</span>
            {task && <StatusBadge tone={statusTone(task.status)}>{statusLabel(task.status, zh)}</StatusBadge>}
          </DialogTitle>
        </DialogHeader>
        <div key={id} className="min-h-0 min-w-0 space-y-5 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-6">
          {query.isError ? <ErrorState title={zh ? '无法加载任务记录' : 'Unable to load task record'} description={query.error.message} /> : query.isPending || !task ? <LoadingState embedded label={zh ? '正在加载任务记录' : 'Loading task record'} /> : <>
            <div className="space-y-3 rounded-lg bg-surface p-3">
              <FactGrid columns={4} entries={[
                { label: zh ? '作用域' : 'Scope', value: task.scope === 'node' ? `${zh ? '节点' : 'Node'} · ${task.node_name || task.node_id}` : (zh ? '控制平面' : 'Control plane') },
                { label: zh ? '任务类型' : 'Task type', value: kind ? kind.label(zh) : task.type },
                { label: zh ? '触发来源' : 'Trigger source', value: `${triggerSourceLabel(task.triggered_by, zh)}${task.run_id ? ` · #${task.run_id}` : ''}${task.schedule_id ? ` · ${zh ? '规则' : 'Rule'} #${task.schedule_id}${task.schedule_name ? ` ${task.schedule_name}` : ''}` : ''}` },
                { label: zh ? '执行时间' : 'Timing', value: task.finished_at ? `${formatDateTime(task.created_at)} → ${formatTime(task.finished_at)}` : formatDateTime(task.created_at) },
              ]} />
              {(['pending', 'running'].includes(task.status) || (Number(task.progress) > 0 && Number(task.progress) < 100)) && <Progress value={Number(task.progress)} />}
              {task.message && (task.status === 'failed'
                ? <FactNotice tone="critical">{task.message}</FactNotice>
                : <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{task.message}</p>)}
            </div>
            {task.result_error && <ErrorState title={zh ? '结果记录异常' : 'Result evidence unavailable'} description={task.result_error} />}
            <div className="flex flex-wrap gap-2">
              {businessLink && <Button size="sm" variant="outline" nativeButton={false} render={<Link {...businessLink} />}>{zh ? '查看业务来源' : 'View business source'}</Button>}
              {task.parent_task_id && <Button size="sm" variant="outline" onClick={() => setID(task.parent_task_id)}>{zh ? '查看父任务' : 'View parent task'}</Button>}
              {id !== initialID && <Button size="sm" variant="outline" onClick={() => setID(initialID)}>{zh ? '返回原任务' : 'Back to original task'}</Button>}
              {['pending', 'running'].includes(task.status) && <Button size="sm" variant="outline" disabled={cancel.isPending || cancel.isSuccess} onClick={() => { if (id) cancel.mutate(id) }}>{cancel.isSuccess ? (zh ? '正在取消…' : 'Canceling…') : zh ? '取消任务' : 'Cancel task'}</Button>}
            </div>
            {cancel.isError && <ErrorState description={cancel.error.message} />}
            {children.isError && <ErrorState title={zh ? '无法加载关联执行' : 'Unable to load child tasks'} description={children.error.message} />}
            {!!children.data?.length && <RecordSection title={zh ? '关联子任务' : 'Child tasks'}><div className="flex flex-col items-start gap-1.5">{children.data.map(child => <Button key={child.id} size="sm" variant="outline" className="h-auto w-full max-w-full justify-start py-1.5 whitespace-normal text-left" onClick={() => setID(child.id)}>{child.node_name || child.node_id} · {child.name} · {statusLabel(child.status, zh)}</Button>)}</div></RecordSection>}
            {task.params != null && (
              <RecordSection title={zh ? '入参' : 'Input parameters'}>
                <details><summary className="cursor-pointer text-xs text-muted-foreground">{zh ? '展开原始入参' : 'Show recorded input'}</summary><JSONView value={task.params} /></details>
              </RecordSection>
            )}
            {(task.result != null || kind?.resultView) && (
              <RecordSection title={zh ? '出参 / 结果' : 'Output / result'}>
                {open && kind?.resultView && kind.resultView(task)}
                {task.result != null && <details><summary className="cursor-pointer text-xs text-muted-foreground">{zh ? '展开完整结果 JSON' : 'Show full result JSON'}</summary><JSONView value={task.result} /></details>}
              </RecordSection>
            )}
            {steps.isError && <ErrorState title={zh ? '无法加载步骤' : 'Unable to load steps'} description={steps.error.message} />}
            {(steps.data?.length ?? 0) > 0 && (
              <RecordSection title={zh ? '步骤' : 'Steps'}>
                <div className="space-y-1.5">
                  {(steps.data ?? []).map((step) => (
                    <div key={step.id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="max-w-56 truncate font-mono" title={step.id}>{step.id}</span>
                      <span className="flex min-w-0 flex-1 items-center gap-2"><Progress value={step.progress} /><span className="shrink-0 tabular-nums text-muted-foreground">{step.status} {step.current}/{step.total}</span></span>
                    </div>
                  ))}
                </div>
              </RecordSection>
            )}
            <RecordSection title={zh ? '日志' : 'Logs'}>
              {logs.isError && <ErrorState description={logs.error.message} />}
              <div className="max-h-72 space-y-1 overflow-y-auto overscroll-contain">
                {!logs.isError && compacted.length === 0 && <p className="py-2 text-center text-sm text-muted-foreground">{zh ? '等待任务输出…' : 'Waiting for task output…'}</p>}
                {compacted.map((log) => (
                  <div key={log.id} className="flex items-baseline gap-3">
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{formatTime(log.created_at)}</span>
                    <span className={cn('min-w-0 font-mono text-xs [overflow-wrap:anywhere]', log.level === 'error' ? 'text-destructive' : 'text-foreground')}>{log.message}</span>
                  </div>
                ))}
              </div>
            </RecordSection>
          </>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function RecordSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  )
}

function JSONView({ value }: { value: unknown }) {
  if (value == null) return null
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return <pre className="max-h-48 overflow-auto break-all whitespace-pre-wrap font-mono text-xs text-muted-foreground">{text}</pre>
}
