import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { ArrowUpRight, ChevronLeft, MoreHorizontal, Rocket, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { InlineStatus } from '../components/ui/inline-status'
import { InlineHelp } from '../components/ui/inline-help'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { ErrorState } from '../components/ui/error-state'
import { LoadingState } from '../components/ui/loading-state'
import { DeliveryRecords } from '../features/delivery/records'
import { CDSettings } from '../features/delivery/settings'
import { DeliveryAutomationSwitch } from '../features/delivery/automation-switch'
import { DeliveryPipelineSummary, DeliveryUpdatePanel, type PendingCandidateInfo } from '../features/delivery/pipeline-summary'
import { useReleaseFlow } from '../features/delivery/release-flow'
import type { CDConfiguration, CDDrift, DeliveryProject, DeliveryRecordPage, DeliveryRelease } from '../features/delivery/types'
import { shortCommit } from '../features/delivery/types'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { promptDialog, promptWithCheckboxDialog } from '../stores/dialog'
import { ResourceFrame } from './images'

type View = 'Publish' | 'Records' | 'Settings'

function triggerTypeLabel(trigger: string | undefined, zh: boolean) {
  if (trigger === 'webhook') return 'Webhook'
  if (trigger === 'poll') return zh ? '周期检查' : 'Scheduled check'
  if (trigger === 'manual') return zh ? '手动检查' : 'Manual check'
  return ''
}

export function ContinuousDeliveryDetailPage() {
  const { projectName } = useParams({ from: '/continuous-delivery/$projectName' })
  const encodedName = encodeURIComponent(projectName)
  const base = `/delivery-projects/${encodedName}`
  const client = useQueryClient()
  const navigate = useNavigate()
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const projectQuery = useQuery({ queryKey: ['delivery-project', projectName], queryFn: () => api<DeliveryProject>(base) })
  const cdQuery = useQuery({ queryKey: ['delivery-configuration', projectName], queryFn: () => api<CDConfiguration>(`${base}/configuration`), refetchInterval: 5000 })
  const isGit = cdQuery.data?.configured === true
  const driftQuery = useQuery({ queryKey: ['delivery-drift', projectName], queryFn: () => api<CDDrift>(`${base}/drift`), enabled: isGit, refetchInterval: 5000 })
  const releasesQuery = useQuery({ queryKey: ['delivery-releases', projectName], queryFn: () => api<DeliveryRelease[]>(`${base}/releases`), enabled: isGit, refetchInterval: 5000 })
  const records = useQuery({ queryKey: ['delivery-records-summary', projectName], queryFn: () => api<DeliveryRecordPage>(`${base}/records?page=1&page_size=10`), enabled: isGit, refetchInterval: 3000 })
  const initialView = useSearch({from: '/continuous-delivery/$projectName'})
  const [view, setView] = useState<View>(initialView.view === 'records' ? 'Records' : 'Publish')
  useEffect(() => { if (initialView.view === 'records') setView('Records') }, [initialView.view, initialView.record])
  const [notice, setNotice] = useState<{message: string; tone: 'success' | 'error'} | null>(null)
  const [checkTaskID, setCheckTaskID] = useState('')
  const checkRefreshed = useRef('')
  const checkTask = useQuery({
    queryKey: ['delivery-sync-task', checkTaskID],
    queryFn: () => api<{id: string; status: string; message?: string}>(`/tasks/${encodeURIComponent(checkTaskID)}`),
    enabled: !!checkTaskID,
    refetchInterval: query => ['success', 'failed', 'canceled'].includes(query.state.data?.status ?? '') ? false : 1000,
  })
  useEffect(() => {
    if (!checkTaskID || !checkTask.data) return
    if (!['success', 'failed', 'canceled'].includes(checkTask.data.status)) return
    if (checkRefreshed.current === checkTaskID) return
    checkRefreshed.current = checkTaskID
    for (const queryKey of [['delivery-releases', projectName], ['delivery-configuration', projectName], ['delivery-drift', projectName], ['delivery-records-summary', projectName], ['cd-overview']]) {
      void client.invalidateQueries({ queryKey })
    }
  }, [checkTaskID, checkTask.data, client, projectName])
  const flow = useReleaseFlow({base, projectName, zh, enabled: isGit, canPublish: cdQuery.data?.reconcile_mode !== 'observe', releases: releasesQuery.data ?? []})
  const firstPrepare = useRef('')
  const actionPending = flow.pending
  useEffect(() => { if (cdQuery.data && !cdQuery.data.configured) setView('Settings') }, [cdQuery.data])
  useEffect(() => {
    if (!isGit || !flow.initialRequested || firstPrepare.current === projectName) return
    const timer = window.setTimeout(() => {
      if (firstPrepare.current === projectName) return
      firstPrepare.current = projectName
      setView('Publish')
      flow.start()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [isGit, flow, projectName])
  const sync = useMutation({
    mutationFn: () => api<{id?: string; status?: string; message?: string}>(`${base}/sync`, {method: 'POST'}),
    onMutate: () => setNotice(null),
    onSuccess: task => {
      if (task?.id) {
        checkRefreshed.current = ''
        setCheckTaskID(task.id)
      } else {
        setNotice({message: zh ? '更新检查已启动，不会改变运行容器。' : 'Update check started. Running containers are unchanged.', tone: 'success'})
      }
      void client.invalidateQueries({queryKey: ['delivery-releases', projectName]})
    },
    onError: error => setNotice({message: error.message, tone: 'error'}),
  })
  const removeProject = async (force: boolean) => {
    const request = {
      title: force ? (zh ? `强制删除 ${projectName}？` : `Force delete ${projectName}?`) : (zh ? `删除 ${projectName}？` : `Delete ${projectName}?`),
      description: force
        ? (zh ? '此操作不可撤销，默认会一并删除项目命名卷。' : 'Cannot be undone; named volumes are deleted by default.')
        : (zh ? '仅删除交付记录与本地文件，运行中的容器不受影响。' : 'Removes delivery records and files; running containers stay.'),
      details: force
        ? (zh ? ['移除：容器、网络、孤立容器、发布记录与 Git 工作区', '存储卷：默认一并清空（可勾选下方保留）'] : ['Removed: containers, networks, orphans, release records, and Git worktree', 'Volumes: deleted by default (check below to keep)'])
        : undefined,
      confirmLabel: force ? (zh ? '强制删除' : 'Force delete') : (zh ? '删除项目' : 'Delete project'),
      danger: true,
      input: { label: zh ? `输入 ${projectName} 确认` : `Type ${projectName} to confirm`, requiredValue: projectName },
      ...(force ? { checkbox: { label: zh ? '保留命名存储卷与数据' : 'Preserve named volumes and data', description: zh ? '仅删除容器和网络。' : 'Only remove containers and networks.' } } : {}),
    }
    const result = force ? await promptWithCheckboxDialog(request) : await promptDialog(request)
    const confirmed = typeof result === 'string' ? result : result?.value
    if (confirmed !== projectName) return
    const preserveVolumes = typeof result === 'object' && result?.checked === true
    try {
      await api(`/delivery-projects/${encodedName}?confirm=${encodedName}${force ? `&force=true&preserve_volumes=${preserveVolumes}` : ''}`, { method: 'DELETE' })
      client.removeQueries({ queryKey: ['delivery-project', projectName] })
      client.removeQueries({ queryKey: ['delivery-configuration', projectName] })
      client.removeQueries({ queryKey: ['delivery-drift', projectName] })
      client.removeQueries({ queryKey: ['delivery-releases', projectName] })
      await client.invalidateQueries({ queryKey: ['delivery-projects'] })
      void navigate({ to: '/continuous-delivery' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : String(error), tone: 'error' })
    }
  }

  if (projectQuery.isPending || cdQuery.isPending) return <LoadingState label={zh ? '正在加载发布项目' : 'Loading release project'} rows={6} />
  if (projectQuery.isError || cdQuery.isError || !projectQuery.data || !cdQuery.data) return <div className="space-y-4">
    <Button variant="ghost" size="sm" className="-ml-2 w-fit text-muted-foreground" onClick={() => void navigate({to: '/continuous-delivery'})}><ChevronLeft />{zh ? '返回持续交付' : 'Back to Continuous Delivery'}</Button>
    <ErrorState title={zh ? '无法加载发布项目' : 'Unable to load release project'} description={(projectQuery.error || cdQuery.error)?.message || (zh ? '找不到此发布项目，可能已被删除。' : 'This delivery project could not be found or may have been removed.')} />
    <Button variant="outline" size="sm" onClick={() => { void projectQuery.refetch(); void cdQuery.refetch() }}>{zh ? '重试' : 'Retry'}</Button>
  </div>
  const project = projectQuery.data
  const configuration = cdQuery.data
  const latest = records.data?.items.find(record => record.operation !== 'auto_rollback')
  const failed = latest?.attempts.filter(attempt => ['failed', 'interrupted'].includes(attempt.status)) ?? []
  const canPublish = configuration.reconcile_mode !== 'observe'
  const activeCommit = driftQuery.data?.active_commit || configuration.observed_commit || records.data?.items.find(record => record.status === 'succeeded')?.commit_sha || ''
  const hasSuccessfulRelease = !!activeCommit || !!configuration.active_release_id || (records.data?.items.some(record => record.status === 'succeeded') ?? false)
  const latestCandidateRelease = (releasesQuery.data ?? []).find(release => release.status !== 'rejected')
  const pendingCandidate: PendingCandidateInfo | null = latestCandidateRelease && latestCandidateRelease.commit_sha && latestCandidateRelease.commit_sha !== activeCommit
    ? {
        commitSHA: latestCandidateRelease.commit_sha,
        commitMessage: latestCandidateRelease.commit_message,
        triggerLabel: triggerTypeLabel(latestCandidateRelease.trigger_type, zh),
        releaseID: latestCandidateRelease.id,
      }
    : configuration.desired_commit && configuration.desired_commit !== activeCommit
      ? { commitSHA: configuration.desired_commit }
      : null
  const checkRunning = sync.isPending || (!!checkTaskID && !['success', 'failed', 'canceled'].includes(checkTask.data?.status ?? ''))
  const checkState = checkRunning
    ? { running: true, message: checkTask.data?.message }
    : checkTaskID && checkTask.data
      ? { running: false, status: checkTask.data.status, message: checkTask.data.message }
      : null
  const deploymentName = project.deployment_name || project.name
  return <div className="flex w-full min-w-0 flex-col gap-4">
    <Button variant="ghost" size="sm" className="-ml-2 w-fit text-muted-foreground" onClick={() => void navigate({to: '/continuous-delivery'})}><ChevronLeft />{zh ? '持续交付' : 'Continuous Delivery'}</Button>
    <ResourceFrame title={project.name} detail={isGit ? `${configuration.repository.ref} · ${configuration.repository.compose_files.join(' → ')}` : (zh ? '连接 Git 来源后准备首次发布' : 'Connect Git to prepare the first release')} action={<div className="flex flex-wrap items-center gap-2">
      {isGit && <><div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{zh ? '自动触发' : 'Automatic triggers'}</span><DeliveryAutomationSwitch projectName={projectName} enabled={configuration.automation_enabled !== false} version={configuration.automation_version} zh={zh} /></div><Button onClick={flow.open} disabled={!canPublish && !actionPending && !flow.ready || sync.isPending}><Rocket />{actionPending ? (zh ? '查看发布进度' : 'View release progress') : flow.ready ? (zh ? '继续发布' : 'Continue release') : (zh ? '发布' : 'Publish')}</Button></>}
      <DropdownMenu><DropdownMenuTrigger render={<Button variant="outline" aria-label={zh ? '项目更多操作' : 'More project actions'}><MoreHorizontal /></Button>} /><DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuItem disabled={actionPending} variant="destructive" onClick={() => void removeProject(false)}><Trash2 />{zh ? '删除项目，保留运行容器' : 'Delete project; retain containers'}</DropdownMenuItem>
        <DropdownMenuItem disabled={actionPending} variant="destructive" onClick={() => void removeProject(true)}><Trash2 />{zh ? '强制删除' : 'Force delete'}</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
    </div>}>
      <Tabs className="mb-4" value={view} onValueChange={value => {if (value === 'Publish' || value === 'Records' || value === 'Settings') { setView(value); setNotice(null) }}}><TabsList>{(isGit ? ['Publish', 'Records', 'Settings'] : ['Settings']).map(name => <TabsTrigger key={name} value={name}>{name === 'Publish' ? (zh ? '发布' : 'Publish') : name === 'Records' ? (zh ? '发布记录' : 'Releases') : (zh ? '设置' : 'Settings')}</TabsTrigger>)}</TabsList></Tabs>
      {notice && <InlineStatus tone={notice.tone}>{notice.message}</InlineStatus>}
      {!canPublish && view === 'Publish' && <p className="text-sm text-muted-foreground">{zh ? '当前仅检查更新。切换为手动确认或自动发布后，才能发布和恢复。' : 'This project only checks for updates. Select manual or automatic delivery to publish or restore.'}</p>}
      {view === 'Publish' && isGit && <div className="space-y-4">
        <DeliveryPipelineSummary
          zh={zh}
          reconcileMode={configuration.reconcile_mode}
          automationEnabled={configuration.automation_enabled !== false}
          timerEnabled={configuration.timer_enabled !== false}
          syncIntervalSeconds={configuration.sync_interval_seconds}
          webhookEnabled={configuration.webhook_enabled}
          initialApplicationRequired={configuration.initial_application_required}
          lastRunAt={configuration.last_run_at}
          nextRunAt={configuration.next_run_at}
          lastTriggerError={configuration.last_trigger_error}
          onOpenSettings={() => setView('Settings')}
        />
        <DeliveryUpdatePanel
          zh={zh}
          canPublish={canPublish}
          busy={sync.isPending}
          flowPending={actionPending}
          flowReady={flow.ready}
          initialRequired={!!configuration.initial_application_required}
          hasSuccessfulRelease={hasSuccessfulRelease}
          activeCommit={activeCommit}
          candidate={pendingCandidate}
          checkTask={checkState}
          onCheck={() => sync.mutate()}
          onPublish={releaseID => flow.start(releaseID ? { operation: 'deploy', release_id: releaseID } : { operation: 'deploy' })}
          onContinueReview={flow.open}
          onOpenSettings={() => setView('Settings')}
        />
        <section className="section-surface space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <h3 className="text-sm font-medium">{zh ? '当前运行' : 'Current runtime'}</h3>
              <InlineHelp label={zh ? '当前运行' : 'current runtime'}>{zh ? '运行状态来自各节点的 Docker。「上次成功」显示最近一次成功发布的 Commit。' : 'Runtime status comes from each Docker node. Last success shows the commit from the most recent successful publication.'}</InlineHelp>
            </div>
          </div>
          {driftQuery.isError ? <InlineStatus tone="error">{driftQuery.error.message}</InlineStatus> : !driftQuery.data ? <LoadingState compact label={zh ? '读取节点状态' : 'Reading node state'} /> : driftQuery.data.nodes.map(node => <div key={node.node_id} className="grid min-w-0 items-center gap-1 rounded-md bg-muted/30 p-3 text-xs sm:grid-cols-[minmax(8rem,1fr)_minmax(9rem,1fr)_minmax(12rem,2fr)_auto]">
            <span className="break-words font-medium">{node.node_name}</span>
            <span className="break-all font-mono text-muted-foreground">{zh ? '上次成功' : 'Last success'} {shortCommit(node.active_commit)}</span>
            <span className={node.status === 'unknown' || node.reason_code === 'runtime_unhealthy' ? 'text-destructive' : 'text-muted-foreground'}>{node.runtime_available === false || node.status === 'unknown' ? (zh ? '运行未知' : 'Runtime unknown') : node.runtime_healthy === true ? (node.health_checks ? (zh ? `容器运行 · ${node.health_checks} 项健康检查` : `Containers running · ${node.health_checks} health checks`) : (zh ? '容器运行 · 未配置健康检查' : 'Containers running · no health checks')) : node.reason || (zh ? '运行状态待确认' : 'Runtime unconfirmed')}</span>
            {node.active_commit && <Link to="/projects/$backend/$projectName" params={{ backend: 'compose', projectName: deploymentName }} search={{ node: node.node_id }} className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">{zh ? '节点项目' : 'Node project'}<ArrowUpRight className="size-3" /></Link>}
          </div>)}
        </section>
        {latest && <section className="section-surface space-y-3"><h3 className="text-sm font-medium">{zh ? `最近发布 #${latest.id}` : `Latest release #${latest.id}`}</h3><p className="text-xs text-muted-foreground"><span className="font-mono">{shortCommit(latest.commit_sha)}</span> · {zh ? `成功 ${latest.attempts.filter(attempt => attempt.status === 'succeeded').length}，失败 ${failed.length}` : `${latest.attempts.filter(attempt => attempt.status === 'succeeded').length} succeeded, ${failed.length} failed`}</p>{latest.failure_reason && <InlineStatus tone="error">{latest.failure_reason}</InlineStatus>}{failed.map(attempt => <p key={attempt.id} className="break-words text-xs text-destructive">{attempt.node_name || attempt.node_id} · {attempt.failure_reason || (zh ? '查看任务日志确认失败阶段' : 'Inspect task logs for the failing stage')}</p>)}<div className="flex flex-wrap gap-2">{failed.length > 0 && <Button size="sm" disabled={!canPublish || actionPending} onClick={() => flow.start({operation: 'retry', source_record_id: latest.id})}>{zh ? `重试失败节点（${failed.length}）` : `Retry failed nodes (${failed.length})`}</Button>}{failed.length > 0 && <Button variant="outline" size="sm" disabled={!canPublish || actionPending} onClick={() => flow.start({operation: 'restore-failed', source_record_id: latest.id})}>{zh ? '恢复失败节点' : 'Restore failed nodes'}</Button>}{latest.task_id && <Button variant="outline" size="sm" onClick={() => { if (latest.task_id) flow.resume(latest.task_id) }}>{zh ? '查看本次结果' : 'Inspect this publication'}</Button>}<Button variant="outline" size="sm" onClick={() => setView('Records')}>{zh ? '全部发布记录' : 'All release records'}</Button></div></section>}
      </div>}
      {view === 'Records' && isGit && <DeliveryRecords projectName={projectName} recordID={initialView.record} releases={releasesQuery.data ?? []} busy={actionPending} canDeliver={canPublish} zh={zh} onRollback={record => flow.start({operation: record.images_pinned ? 'restore' : 'reapply', source_record_id: record.id})} onRetry={record => flow.start({operation: 'retry', source_record_id: record.id})} onRestoreFailed={record => flow.start({operation: 'restore-failed', source_record_id: record.id})} />}
      {view === 'Settings' && <CDSettings projectName={projectName} configuration={configuration} zh={zh} showTaskCenterLink onSaved={value => {
        client.setQueryData(['delivery-configuration', projectName], value)
        for (const queryKey of [['delivery-projects'], ['delivery-project', projectName], ['delivery-drift', projectName], ['cd-overview']]) {
          void client.invalidateQueries({ queryKey })
        }
      }} />}
    </ResourceFrame>
    {flow.panel}
  </div>
}
