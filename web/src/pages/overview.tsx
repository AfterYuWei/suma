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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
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
  const nodeNames = new Map((allNodes.data ?? []).map((node) => [node.id, node.name]))
  const deliveries = (cd.data?.projects ?? []).map(project => {
    const runtime = project.runtime ?? { total: project.node_ids.length, known: 0, healthy: 0, unpublished: 0, degraded: false }
    const releasing = project.releasing || publicationRunning(project.latest_publication?.status)
    const awaiting = project.configured && project.awaiting_approval && project.reconcile_mode !== 'observe' && !releasing
    const needsAttention = awaiting || publicationFailed(project.latest_publication?.status) || runtime.degraded
    return { project, runtime, awaiting, releasing, needsAttention }
  }).sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention))
  const attentionCount = deliveries.filter(row => row.needsAttention).length
  const runningCount = deliveries.filter(row => row.releasing).length

  return (
        <div className="flex w-full flex-col gap-5">
          <section aria-labelledby="overview-nodes-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <h3 id="overview-nodes-heading" className="cn-font-heading text-base font-medium">{zh ? '节点资源' : 'Node resources'}</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">{zh ? '查看节点负载与运行容器' : 'Node load and running containers'}</p>
            </div>
            <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" onClick={() => void navigate({ to: '/nodes' })}><ArrowUpRight className="size-4" />{zh ? '管理节点' : 'Manage nodes'}</Button>
          </div>
          {allNodes.isError
            ? <div className="space-y-2"><ErrorState description={allNodes.error.message} /><Button variant="ghost" size="sm" onClick={() => void allNodes.refetch()}>{zh ? '重试' : 'Retry'}</Button></div>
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
            <CardDescription>{zh ? '跨节点项目的 Docker 运行与最近发布' : 'Docker runtime and latest publication across nodes'}</CardDescription>
            <CardAction className="flex flex-wrap items-center justify-end gap-2">
              {attentionCount > 0 && <StatusBadge tone="warning">{zh ? `${attentionCount} 项待处理` : `${attentionCount} need attention`}</StatusBadge>}
              {runningCount > 0 && <StatusBadge tone="neutral">{zh ? `${runningCount} 项执行中` : `${runningCount} in progress`}</StatusBadge>}
              <Button variant="ghost" size="icon-sm" aria-label={zh ? '查看持续交付' : 'View continuous delivery'} onClick={() => void navigate({ to: '/continuous-delivery' })}><ArrowUpRight /></Button>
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
                : <div className="flex max-h-80 flex-col space-y-1 overflow-y-auto overscroll-contain">
                    {deliveries.map(({ project, runtime, awaiting, releasing }) => {
                      return (
                        <div key={project.name} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,0.75fr)_minmax(7rem,0.65fr)] sm:items-start">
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
                            <p className="mb-0.5 text-muted-foreground">{zh ? '最近发布' : 'Latest publication'}</p>
                            <LatestPublication projectName={project.name} record={project.latest_publication} releasing={releasing} zh={zh} />
                            <div className="mt-1 flex flex-wrap gap-1">
                              {awaiting && <Link to="/continuous-delivery/$projectName" params={{ projectName: project.name }}><StatusBadge tone="warning">{zh ? '待发布' : 'Ready to publish'}</StatusBadge></Link>}
                              {!project.automation_enabled && <StatusBadge tone="neutral">{zh ? '自动触发已暂停' : 'Auto triggers paused'}</StatusBadge>}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>)}
          </CardContent>
            </Card>
          </div>
        </div>
  )
}
