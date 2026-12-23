import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowUpRight,
  GitPullRequest,
} from 'lucide-react'
import { NodeResourceOverview } from '../components/docker/node-resource-overview'
import { LoadingState } from '../components/ui/loading-state'
import { ErrorState } from '../components/ui/error-state'
import { Button } from '../components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { StatusBadge } from '../components/ui/status-badge'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { DeliveryRuntimeStatus, LatestPublication } from '../features/delivery/summary'
import { publicationFailed, publicationRunning, type DeliveryRuntimeSummary, type PublicationSummary } from '../features/delivery/types'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { filterNodesByGroup, type DockerNode } from '../lib/nodes'
import { useUIStore } from '../stores/ui'

interface CDProject {
  name: string
  configured: boolean
  automation_enabled: boolean
  repository_url?: string
  reconcile_mode: string
  node_ids: string[]
  drifted: boolean
  drift_reason?: string
  awaiting_approval: boolean
  releasing: boolean
  runtime?: DeliveryRuntimeSummary
  latest_publication?: PublicationSummary
}
interface CDOverview { projects: CDProject[] }

const fleetRefreshInterval = 10_000

export function OverviewPage() {
  const navigate = useNavigate()
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const currentGroupFilter = useUIStore((state) => state.currentGroupFilter)

  const allNodes = useQuery({
    queryKey: ['nodes'],
    queryFn: ({ signal }) => api<DockerNode[]>('/nodes', { signal }),
    refetchInterval: fleetRefreshInterval,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const cd = useQuery({ queryKey: ['cd-overview'], queryFn: ({ signal }) => api<CDOverview>('/cd/overview', { signal }), refetchInterval: fleetRefreshInterval })

  const nodes = filterNodesByGroup(allNodes.data ?? [], currentGroupFilter)
  const visibleNodeIDs = new Set(nodes.map((node) => node.id))
  const nodeNames = new Map((allNodes.data ?? []).map((node) => [node.id, node.name]))
  const deliveries = (cd.data?.projects ?? [])
    .filter((project) => currentGroupFilter === 'all' || project.node_ids.length === 0 || project.node_ids.some((id) => visibleNodeIDs.has(id)))
    .map(project => {
    const runtime = project.runtime ?? { total: project.node_ids.length, known: 0, healthy: 0, unpublished: 0, degraded: false }
    const releasing = project.releasing || publicationRunning(project.latest_publication?.status)
    const awaiting = project.configured && project.awaiting_approval && project.reconcile_mode !== 'observe' && !releasing
    const needsAttention = awaiting || publicationFailed(project.latest_publication?.status) || runtime.degraded
    return { project, runtime, awaiting, releasing, needsAttention }
  }).sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention))
  const attentionCount = deliveries.filter(row => row.needsAttention).length
  const runningCount = deliveries.filter(row => row.releasing).length

  const onlineNodes = nodes.filter(node => node.enabled && node.status === 'online').length
  const offlineNodes = nodes.filter(node => node.enabled && node.status !== 'online').length
  const visibleDeliveries = deliveries.slice(0, 6)

  return (
        <div className="flex w-full flex-col gap-5">
          {!allNodes.isPending && !allNodes.isError && nodes.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-surface px-4 py-2.5 text-xs">
              <span className="inline-flex items-center gap-2 text-muted-foreground">
                <span aria-hidden="true" className={`size-1.5 rounded-full ${offlineNodes > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                {zh ? '在线节点' : 'Online nodes'}
                <strong className="font-medium text-foreground tabular-nums">{onlineNodes} / {nodes.length}</strong>
              </span>
              {offlineNodes > 0 && (
                <Link to="/nodes" className="text-destructive underline-offset-4 hover:underline tabular-nums">
                  {zh ? `${offlineNodes} 个离线` : `${offlineNodes} offline`}
                </Link>
              )}
              {cd.data && (
                <Link to="/continuous-delivery" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground">
                  {zh ? '持续交付' : 'Delivery'}
                  <strong className="font-medium text-foreground tabular-nums">{deliveries.length}</strong>
                </Link>
              )}
            </div>
          )}
          <section aria-labelledby="overview-nodes-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h3 id="overview-nodes-heading" className="cn-font-heading text-base font-medium">{zh ? '节点资源' : 'Node resources'}</h3>
            <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => void navigate({ to: '/nodes' })}><ArrowUpRight className="size-4" />{zh ? '管理节点' : 'Manage nodes'}</Button>
          </div>
          {allNodes.isError
            ? <div className="space-y-2"><ErrorState description={allNodes.error.message} /><Button variant="outline" size="sm" onClick={() => void allNodes.refetch()}>{zh ? '重试' : 'Retry'}</Button></div>
            : allNodes.isPending
            ? <LoadingState rows={5} label={zh ? '正在加载节点' : 'Loading nodes'} />
            : nodes.length === 0
              ? <div className="rounded-lg bg-surface py-12 text-center text-sm text-muted-foreground">{zh ? '暂无节点' : 'No nodes'}</div>
              : <NodeResourceOverview nodes={nodes} />}
          </section>

          <div>
            <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><GitPullRequest className="size-4 text-muted-foreground" />{zh ? '持续交付' : 'Continuous delivery'}</CardTitle>
            <CardAction className="flex flex-wrap items-center justify-end gap-2">
              {attentionCount > 0 && <StatusBadge tone="warning">{zh ? `${attentionCount} 项待处理` : `${attentionCount} need attention`}</StatusBadge>}
              {runningCount > 0 && <StatusBadge tone="neutral">{zh ? `${runningCount} 项执行中` : `${runningCount} in progress`}</StatusBadge>}
              <Button variant="ghost" size="sm" className="text-muted-foreground" aria-label={zh ? '查看持续交付' : 'View continuous delivery'} onClick={() => void navigate({ to: '/continuous-delivery' })}><ArrowUpRight className="size-4" />{zh ? '管理交付' : 'Manage delivery'}</Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {cd.isError && <div className="mb-3 space-y-1">
              {cd.data ? <p role="status" className="text-sm text-muted-foreground">{zh ? '更新失败，当前显示上次结果。' : 'Refresh failed. Showing the previous results.'}</p> : <ErrorState title={zh ? '无法加载持续交付' : 'Unable to load continuous delivery'} description={cd.error.message} />}
              <Button variant="outline" size="sm" onClick={() => void cd.refetch()}>{zh ? '重试' : 'Retry'}</Button>
            </div>}
            {cd.isPending
              ? <LoadingState embedded rows={3} label={zh ? '正在加载交付项目' : 'Loading delivery projects'} />
              : cd.data && (deliveries.length === 0
                ? <p className="py-8 text-center text-sm text-muted-foreground">{zh ? '暂无交付项目' : 'No delivery projects'}</p>
                : <div className="flex flex-col space-y-1">
                    {visibleDeliveries.map(({ project, runtime, awaiting, releasing }) => {
                      return (
                        <div key={project.name} className="grid gap-2 rounded-md px-2 py-2.5 transition-colors hover:bg-muted/40 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.75fr)_minmax(7rem,0.65fr)] sm:items-start">
                          <div className="min-w-0">
                            <Link to="/continuous-delivery/$projectName" params={{ projectName: project.name }} className="break-words font-medium underline-offset-4 hover:underline">{project.name}</Link>
                            <div className="truncate text-xs text-muted-foreground">{project.repository_url || (zh ? '尚未配置 Git 仓库' : 'Git repository not configured')}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">{project.node_ids.map((id) => <span key={id} className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{nodeNames.get(id) ?? id}</span>)}</div>
                          </div>
                          <div className="text-xs">
                            <p className="mb-0.5 text-muted-foreground">{zh ? 'Docker 运行' : 'Docker runtime'}</p>
                            {project.configured ? <DeliveryRuntimeStatus runtime={runtime} zh={zh} /> : (zh ? '待配置' : 'Setup required')}
                            {runtime.degraded && <TooltipHint content={project.drift_reason}><Link to="/continuous-delivery/$projectName" params={{ projectName: project.name }} className="mt-1 inline-block"><StatusBadge tone="warning">{project.drifted ? (zh ? '偏移' : 'Drift') : (zh ? '运行异常' : 'Runtime issue')}</StatusBadge></Link></TooltipHint>}
                          </div>
                          <div className="text-xs">
                            <p className="mb-0.5 text-muted-foreground">{zh ? '最近发布' : 'Latest release'}</p>
                            <LatestPublication projectName={project.name} record={project.latest_publication} releasing={releasing} zh={zh} />
                            <div className="mt-1 flex flex-wrap gap-1">
                              {awaiting && <Link to="/continuous-delivery/$projectName" params={{ projectName: project.name }}><StatusBadge tone="warning">{zh ? '待发布' : 'Ready to publish'}</StatusBadge></Link>}
                              {!project.automation_enabled && <StatusBadge tone="neutral">{zh ? '自动触发已暂停' : 'Auto triggers paused'}</StatusBadge>}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                    {deliveries.length > visibleDeliveries.length && (
                      <div className="pt-2">
                        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void navigate({ to: '/continuous-delivery' })}>
                          {zh ? `查看全部 ${deliveries.length} 个交付项目` : `View all ${deliveries.length} delivery projects`}
                          <ArrowUpRight className="size-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>)}
          </CardContent>
            </Card>
          </div>
        </div>
  )
}
