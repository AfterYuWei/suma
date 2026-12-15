import {Tabs, TabsList, TabsTrigger} from '../components/ui/tabs'
import {DeliveryHistory} from '../features/delivery/history'
import { useDateTime } from '../lib/time-zone'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { GitPullRequest, Plus } from 'lucide-react'
import { Button } from '../components/ui/button'
import { InlineHelp } from '../components/ui/inline-help'
import { ErrorState } from '../components/ui/error-state'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { LoadingState } from '../components/ui/loading-state'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { summarizeRuntime, type CDDrift, type DeliveryProject, type DeliveryRuntimeSummary } from '../features/delivery/types'
import { DeliveryRuntimeStatus, LatestPublication } from '../features/delivery/summary'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { ResourceFrame } from './images'

interface CDOverviewProject {
  name: string
  runtime?: DeliveryRuntimeSummary
}

export function ContinuousDeliveryPage() {
  const { formatDateTime } = useDateTime()

  const navigate = useNavigate()
  const {view, task} = useSearch({from: '/continuous-delivery'})
  const records = view === 'records'
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const query = useQuery({ queryKey: ['delivery-projects'], queryFn: ({ signal }) => api<DeliveryProject[]>('/delivery-projects', { signal }), enabled: !records, refetchInterval: 5000 })
  const rows = query.data ?? []
  const cdOverview = useQuery({
    queryKey: ['cd-overview'],
    queryFn: ({ signal }) => api<{ projects?: CDOverviewProject[] }>('/cd/overview', { signal }),
    enabled: !records && rows.length > 0,
    refetchInterval: 10000,
  })
  const overviewProjects = Array.isArray(cdOverview.data?.projects) ? cdOverview.data.projects : undefined
  const runtimeByName = new Map((overviewProjects ?? []).filter(item => item.runtime).map(item => [item.name, item.runtime!]))
  const pagination = useListPagination(rows)
  return <ResourceFrame title={zh ? '持续交付' : 'Continuous Delivery'} detail={records ? undefined : zh ? `${rows.length} 个交付项目` : `${rows.length} delivery projects`} lead={records && <InlineHelp label={zh ? '交付记录' : 'delivery records'}>{zh ? '包含全局交付与节点项目的发布记录。' : 'Includes publications from global delivery and node projects.'}</InlineHelp>} action={<div className="flex flex-wrap items-center gap-2"><Button onClick={() => void navigate({ to: '/continuous-delivery/new/project' })}><Plus data-icon="inline-start" />{zh ? '新建项目' : 'New project'}</Button></div>}>
    <Tabs className="mb-4" value={records ? 'records' : 'projects'} onValueChange={value => void navigate({to:'/continuous-delivery',search:{view:value === 'records' ? 'records' : undefined},replace:true})}><TabsList><TabsTrigger value="projects">{zh ? '项目' : 'Projects'}</TabsTrigger><TabsTrigger value="records">{zh ? '记录' : 'Records'}</TabsTrigger></TabsList></Tabs>
    {records ? <DeliveryHistory key={task ?? 'all'} zh={zh} taskID={task}/> : query.isPending ? <LoadingState compact rows={7} label={zh ? '正在加载持续交付项目' : 'Loading delivery projects'} /> : query.isError ? <ErrorState description={query.error.message} /> : rows.length === 0 ? <div className="flex w-full flex-col items-center gap-1.5 rounded-lg bg-surface py-12 text-center"><GitPullRequest className="size-6 text-muted-foreground" /><p className="text-sm font-medium">{zh ? '还没有持续交付项目' : 'No delivery projects yet'}</p></div> : (
      <><ListShell><Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-[240px]">{zh ? '项目' : 'Project'}</TableHead>
            <TableHead className="w-[220px]">{zh ? 'Docker 运行' : 'Docker runtime'}</TableHead>
            <TableHead className="w-[200px]">{zh ? '最近发布' : 'Latest publication'}</TableHead>
            <TableHead className="w-[130px]">{zh ? '自动触发' : 'Automatic triggers'}</TableHead>
            <TableHead className="w-[180px]">{zh ? '更新时间' : 'Updated'}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pagination.items.map(project => <DeliveryProjectRow key={project.id} project={project} runtime={runtimeByName.get(project.name)} overviewPending={cdOverview.isPending} overviewSupported={overviewProjects !== undefined} zh={zh} updated={formatDateTime(String(project.updated_at))} />)}
        </TableBody>
      </Table></ListShell><ListPagination {...pagination} zh={zh} /></>
    )}
  </ResourceFrame>
}

function DeliveryProjectRow({project, runtime, overviewPending, overviewSupported, zh, updated}: {project: DeliveryProject; runtime?: DeliveryRuntimeSummary; overviewPending: boolean; overviewSupported: boolean; zh: boolean; updated: string}) {
  const base = `/delivery-projects/${encodeURIComponent(project.name)}`
  const drift = useQuery({queryKey: ['delivery-drift', project.name], queryFn: () => api<CDDrift>(`${base}/drift`), enabled: project.configured && !runtime && !overviewPending && !overviewSupported, refetchInterval: 10000})
  const resolvedRuntime = runtime ?? (drift.data ? summarizeRuntime(drift.data.nodes) : undefined)
  return <TableRow>
    <TableCell className="whitespace-normal"><Link to="/continuous-delivery/$projectName" params={{projectName: project.name}} className="font-medium underline-offset-4 hover:underline">{project.name}</Link><p className="mt-1 max-w-xs truncate font-mono text-xs text-muted-foreground">{project.git_ref || (zh ? '尚未连接 Git' : 'Git not configured')}</p></TableCell>
    <TableCell className="whitespace-normal text-xs">{!project.configured ? (zh ? '待配置' : 'Setup required') : resolvedRuntime ? <DeliveryRuntimeStatus runtime={resolvedRuntime} zh={zh} /> : drift.isError ? (zh ? '无法读取运行状态' : 'Runtime unavailable') : (overviewPending || drift.isPending) ? (zh ? '读取中' : 'Loading') : <DeliveryRuntimeStatus runtime={{ total: 0, known: 0, healthy: 0, unpublished: 0, degraded: false }} zh={zh} />}</TableCell>
    <TableCell className="whitespace-normal text-xs"><LatestPublication record={project.latest_publication} projectName={project.name} zh={zh} /></TableCell>
    <TableCell className="text-xs text-muted-foreground">{project.automation_enabled !== false ? (zh ? '已开启' : 'On') : (zh ? '已暂停' : 'Paused')}</TableCell>
    <TableCell className="text-xs text-muted-foreground">{updated}</TableCell>
  </TableRow>
}
