import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, GitCommitHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { FactGrid } from '@/components/ui/detail-facts'
import { ErrorState } from '@/components/ui/error-state'
import { InlineHelp } from '@/components/ui/inline-help'
import { InlineStatus } from '@/components/ui/inline-status'
import { LoadingState } from '@/components/ui/loading-state'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { DeliveryPipelineSummary } from './pipeline-summary'
import { DeliveryRecords } from './records'
import { shortCommit, type CDConfiguration, type CDDrift, type DeliveryRelease } from './types'

function triggerTypeLabel(trigger: string | undefined, zh: boolean) {
  if (trigger === 'webhook') return 'Webhook'
  if (trigger === 'poll') return zh ? '周期检查' : 'Scheduled check'
  if (trigger === 'manual') return zh ? '手动检查' : 'Manual check'
  return ''
}

function runtimeStatusText(node: CDDrift['nodes'][number], zh: boolean) {
  if (node.runtime_available === false || node.status === 'unknown') {
    return zh ? '运行未知' : 'Runtime unknown'
  }
  if (node.runtime_healthy === true) {
    return node.health_checks
      ? zh
        ? `容器运行 · ${node.health_checks} 项健康检查`
        : `Containers running · ${node.health_checks} health checks`
      : zh
        ? '容器运行 · 未配置健康检查'
        : 'Containers running · no health checks'
  }
  return node.reason || (zh ? '运行状态待确认' : 'Runtime unconfirmed')
}

export function DeliveryProjectReadOnlyView({
  deliveryProjectName,
  nodeID,
  zh,
}: {
  deliveryProjectName: string
  nodeID: string
  zh: boolean
}) {
  const encodedName = encodeURIComponent(deliveryProjectName)
  const base = `/delivery-projects/${encodedName}`

  const cdQuery = useQuery({
    queryKey: ['delivery-configuration', deliveryProjectName],
    queryFn: () => api<CDConfiguration>(`${base}/configuration`),
    refetchInterval: 5000,
  })
  const isGit = cdQuery.data?.configured === true
  const driftQuery = useQuery({
    queryKey: ['delivery-drift', deliveryProjectName],
    queryFn: () => api<CDDrift>(`${base}/drift`),
    enabled: isGit,
    refetchInterval: 5000,
  })
  const releasesQuery = useQuery({
    queryKey: ['delivery-releases', deliveryProjectName],
    queryFn: () => api<DeliveryRelease[]>(`${base}/releases`),
    enabled: isGit,
    refetchInterval: 5000,
  })

  if (cdQuery.isPending) {
    return <LoadingState label={zh ? '正在加载发布信息' : 'Loading release information'} rows={4} />
  }
  if (cdQuery.isError || !cdQuery.data) {
    return (
      <ErrorState
        title={zh ? '无法加载发布信息' : 'Unable to load release information'}
        description={
          cdQuery.error?.message ||
          (zh ? '找不到对应的全局持续交付项目。' : 'Unable to find the linked global Continuous Delivery project.')
        }
      />
    )
  }

  const configuration = cdQuery.data
  if (!isGit) {
    return (
      <section className="section-surface text-sm text-muted-foreground">
        {zh
          ? '该全局持续交付项目尚未配置 Git 来源，请点击右上角「打开持续交付」进行配置。'
          : 'This global Continuous Delivery project does not have a Git source configured yet. Use "Open Continuous Delivery" in the top right to configure it.'}
      </section>
    )
  }

  const driftNodes = driftQuery.data?.nodes ?? []
  const currentNodeDrift = driftNodes.find((item) => item.node_id === nodeID)
  const activeCommit = driftQuery.data?.active_commit || configuration.observed_commit || ''
  const currentNodeCommit = currentNodeDrift?.active_commit || activeCommit
  const hasSuccessfulRelease = !!activeCommit || !!configuration.active_release_id
  const latestCandidate = (releasesQuery.data ?? []).find((release) => release.status !== 'rejected')
  const pendingCandidate =
    latestCandidate && latestCandidate.commit_sha && latestCandidate.commit_sha !== activeCommit
      ? latestCandidate
      : null
  const needsInitial = !hasSuccessfulRelease || !!configuration.initial_application_required

  return (
    <div className="flex w-full min-w-0 flex-col gap-4" data-testid="delivery-cd-readonly-view">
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
        showTaskCenterLink={false}
      />

      <section className="section-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{zh ? '来源与发布状态' : 'Source & release status'}</h3>
            {needsInitial ? (
              <StatusBadge tone="warning">{zh ? '待首次发布' : 'Initial release pending'}</StatusBadge>
            ) : pendingCandidate ? (
              <StatusBadge tone="warning">{zh ? '发现新版本' : 'Update available'}</StatusBadge>
            ) : (
              <StatusBadge tone="success">
                <CheckCircle2 className="size-3" />
                {zh ? '已与远端同步' : 'Up to date'}
              </StatusBadge>
            )}
          </div>
          <span className="text-xs text-muted-foreground">
            {zh ? '由全局持续交付托管 · 只读' : 'Managed by global CD · read-only'}
          </span>
        </div>

        <FactGrid
          columns={2}
          entries={[
            {
              key: 'repo',
              label: zh ? 'Git 仓库' : 'Git repository',
              value: configuration.repository.clone_url || '—',
              mono: true,
            },
            {
              key: 'ref',
              label: zh ? '追踪引用' : 'Tracked reference',
              value: `${configuration.repository.ref_type === 'tag' ? 'Tag' : zh ? '分支' : 'Branch'} · ${configuration.repository.ref || '—'}`,
              mono: true,
            },
            {
              key: 'compose',
              label: zh ? 'Compose 文件' : 'Compose files',
              value:
                [
                  configuration.repository.compose_files.join(' → '),
                  configuration.repository.environment_file,
                ]
                  .filter(Boolean)
                  .join(' · ') || '—',
              mono: true,
            },
            {
              key: 'commit',
              label: zh ? '当前节点版本' : 'Current node revision',
              value: currentNodeCommit ? shortCommit(currentNodeCommit) : '—',
              mono: true,
            },
          ]}
        />

        {pendingCandidate && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-muted/30 px-3 py-2 text-xs">
            <span className="inline-flex items-center gap-1 font-mono font-medium text-foreground">
              <GitCommitHorizontal className="size-3.5 text-muted-foreground" />
              {shortCommit(activeCommit)} → {shortCommit(pendingCandidate.commit_sha)}
            </span>
            {pendingCandidate.commit_message && (
              <span className="break-words text-foreground">{pendingCandidate.commit_message}</span>
            )}
            {pendingCandidate.trigger_type && (
              <span className="text-muted-foreground">· {triggerTypeLabel(pendingCandidate.trigger_type, zh)}</span>
            )}
          </div>
        )}
      </section>

      <section className="section-surface space-y-3">
        <div className="flex items-center gap-1">
          <h3 className="text-sm font-medium">{zh ? '节点运行状态' : 'Node runtime status'}</h3>
          <InlineHelp label={zh ? '节点运行状态' : 'node runtime status'}>
            {zh
              ? '运行状态来自各目标节点的 Docker，「上次成功」为最近一次成功发布的 Commit。'
              : 'Runtime status comes from each target Docker node. Last success shows the commit from the most recent successful publication.'}
          </InlineHelp>
        </div>
        {driftQuery.isError ? (
          <InlineStatus tone="error">{driftQuery.error.message}</InlineStatus>
        ) : !driftQuery.data ? (
          <LoadingState compact label={zh ? '读取节点状态' : 'Reading node state'} />
        ) : driftNodes.length === 0 ? (
          <p className="text-xs text-muted-foreground">{zh ? '暂无目标节点' : 'No target nodes'}</p>
        ) : (
          <div className="space-y-1.5">
            {driftNodes.map((node) => {
              const isCurrent = node.node_id === nodeID
              return (
                <div
                  key={node.node_id}
                  className="grid min-w-0 items-center gap-1 rounded-md bg-muted/30 p-3 text-xs sm:grid-cols-[minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(12rem,2fr)]"
                >
                  <span className="flex min-w-0 items-center gap-1.5 font-medium">
                    <span className="truncate">{node.node_name}</span>
                    {isCurrent && (
                      <Badge variant="secondary" className="shrink-0 text-[10px]">
                        {zh ? '当前节点' : 'Current'}
                      </Badge>
                    )}
                  </span>
                  <span className="break-all font-mono text-muted-foreground">
                    {zh ? '上次成功' : 'Last success'} {shortCommit(node.active_commit)}
                  </span>
                  <span
                    className={
                      node.status === 'unknown' || node.reason_code === 'runtime_unhealthy'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                    }
                  >
                    {runtimeStatusText(node, zh)}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="section-surface space-y-3">
        <h3 className="text-sm font-medium">{zh ? '发布记录' : 'Release history'}</h3>
        <DeliveryRecords
          projectName={deliveryProjectName}
          currentNodeID={nodeID}
          releases={releasesQuery.data ?? []}
          busy={false}
          canDeliver={false}
          zh={zh}
          onRollback={() => {}}
        />
      </section>
    </div>
  )
}
