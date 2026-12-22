import { useResourceNode } from '../lib/node-resource-context'
import { NodeResourceError } from '../components/shell/node-resource-route'
import { MonitoringView } from '../features/monitoring/view'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useLocation } from '@tanstack/react-router'
import { ArrowDown, ArrowUp, ChartNoAxesCombined, CircleAlert, Cpu, FileText, FolderOpen, HeartPulse, MemoryStick, MoreHorizontal, OctagonX, Pause, Pencil, Play, Plus, RefreshCw, Search, Square, SquareTerminal, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ContainerFilters, SortMenu } from '../components/docker/container-filters'
import { DiagnosticsContent, ObservationOverlay } from '../components/docker/container-observation'
import { ContainerNetworks } from '../components/docker/container-networks'
import { defaultContainerView, useContainerViewStore, type ContainerView } from '../stores/container-view'
import { isAbnormal, selectContainers } from '../features/containers/observation'
import { ContainerPorts } from '../components/docker/container-ports'
import { Alert, AlertAction, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Checkbox } from '../components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../components/ui/input-group'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { LoadingState } from '../components/ui/loading-state'
import { Spinner } from '../components/ui/spinner'
import { StatusBadge } from '../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { rateLabel } from '../features/containers/network-rate'
import { useListMetrics } from '../features/containers/use-list-metrics'
import type { ContainerRuntime, ContainerSummary } from '../features/containers/types'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { nodePath } from '../lib/nodes'
import { useDateTime } from '../lib/time-zone'
import { confirmDialog, promptDialog } from '../stores/dialog'
import { toast } from '../stores/toast'
import { EmptyState, ResourceFrame } from './images'

const memory = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`
const uptime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds % 86400 / 3600)
  const minutes = Math.floor(seconds % 3600 / 60)
  const remaining = Math.floor(seconds % 60)
  if (days > 0) return `Up ${days}d ${hours}h`
  if (hours > 0) return `Up ${hours}h ${minutes}m`
  if (minutes > 0) return `Up ${minutes}m ${remaining}s`
  return 'Up <1m'
}
const creationTime = (value: string, formatter: Intl.DateTimeFormat) => {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}
const stateLabel = (state: string, zh: boolean) => zh ? ({ running: '运行中', paused: '已暂停', restarting: '重启中', exited: '已停止', dead: '异常', created: '已创建' }[state] ?? state) : state
const healthLabel = (health: string | null | undefined, zh: boolean) => ({ healthy: zh ? '健康' : 'Healthy', unhealthy: zh ? '不健康' : 'Unhealthy', starting: zh ? '检查启动中' : 'Starting', syncing: zh ? '同步中' : 'Syncing', none: zh ? '未配置' : 'No check' }[health ?? ''] ?? (zh ? '未知' : 'Unknown'))

export function ContainersPage(): React.JSX.Element | null {
  const pathname = useLocation({ select: location => location.pathname })
  return pathname === '/containers' ? <LiveContainersPage /> : null
}
function LiveContainersPage() {
  const navigate = useNavigate()
  const node = useResourceNode()
  const nodeID = node.id
  const view = useContainerViewStore(state => state.views[nodeID]) ?? defaultContainerView
  const updateView = useContainerViewStore(state => state.update)
  const filter = view.search
  const [overlay, setOverlay] = useState('')
  const [expanded,setExpanded]=useState('')
  const [mobile,setMobile]=useState(()=>window.matchMedia('(max-width: 767px)').matches)
  useEffect(()=>{const media=window.matchMedia('(max-width: 767px)');const change=()=>setMobile(media.matches);media.addEventListener('change',change);return()=>media.removeEventListener('change',change)},[])
  useEffect(()=>setExpanded(''),[nodeID])
  const toggleTrend=(id:string)=>setExpanded(old=>old===id?'':id)
  const [interacting, setInteracting] = useState(false)
  const update = (patch: Partial<ContainerView>) => { updateView(nodeID, patch); setSelected(new Set()); setOverlay(''); order.current = [] }
  const setFilter = (search: string) => update({ search })
  const order = useRef<string[]>([])
  const reconciledAt = useRef(0)
  const [clock, setClock] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [operationError, setOperationError] = useState('')
  const { t, language } = useI18n()
  const { formatDateTime, timeZone } = useDateTime()
  const createdFormatter = useMemo(() => new Intl.DateTimeFormat('en-GB', { timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), [timeZone])
  const zh = language === 'zh-CN'
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['containers', nodeID], queryFn: ({ signal }) => api<ContainerSummary[]>(nodePath(nodeID, '/containers'), { signal }), refetchInterval: 10_000 })
  const runtime = useQuery({ queryKey: ['container-runtime', nodeID], queryFn: ({ signal }) => api<ContainerRuntime[]>(nodePath(nodeID, '/containers/runtime'), { signal }), refetchInterval: 10_000, retry: false })
  const metrics = useListMetrics(nodeID)
  const invalidateContainers = () => Promise.all(['containers', 'container-metrics', 'container-runtime', 'container-diagnostics', 'container'].map(key => queryClient.invalidateQueries({ queryKey: [key, nodeID] })))
  const action = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api(nodePath(nodeID, `/containers/${id}/${name}`), { method: 'POST' }),
    onMutate: () => setOperationError(''),
    onSuccess: async (_data, { name }) => {
      const labels: Record<string, [string, string]> = { start: ['容器已启动', 'Container started'], stop: ['容器已停止', 'Container stopped'], restart: ['容器已重启', 'Container restarted'], pause: ['容器已暂停', 'Container paused'], unpause: ['容器已恢复', 'Container resumed'], kill: ['已强制终止容器', 'Container killed'] }
      toast.success(labels[name]?.[zh ? 0 : 1] ?? (zh ? '操作已完成' : 'Action completed'))
      await invalidateContainers()
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '容器操作失败' : 'Container action failed', error.message) },
  })
  useEffect(() => { setSelected(new Set()); setOperationError(''); setOverlay(''); order.current = [] }, [nodeID])
  const batch = useMutation({
    mutationFn: ({ ids, name }: { ids: string[]; name: string }) => api<{ results: { id: string; success: boolean; error?: string }[] }>(nodePath(nodeID, '/containers/batch'), { method: 'POST', body: JSON.stringify({ ids, action: name, remove_volumes: false, force: name === 'remove' }) }),
    onMutate: () => setOperationError(''),
    onSuccess: async (result) => {
      const failedRows = result.results.filter((item) => !item.success)
      const succeeded = result.results.length - failedRows.length
      setSelected(new Set(failedRows.map((item) => item.id)))
      if (failedRows.length) {
        const reason = failedRows.find((item) => item.error)?.error
        const message = zh ? `${failedRows.length} 个容器操作失败${reason ? `：${reason}` : '。'}` : `${failedRows.length} container operations failed${reason ? `: ${reason}` : '.'}`
        setOperationError(message)
        toast.error(zh ? '部分操作失败' : 'Some operations failed', message)
      } else if (succeeded > 0) {
        toast.success(zh ? `已完成 ${succeeded} 个容器操作` : `Updated ${succeeded} container(s)`)
      }
      await invalidateContainers()
    },
    onError: (error) => { setOperationError(error.message); toast.error(zh ? '批量操作失败' : 'Batch action failed', error.message) },
  })
  const metricsById = new Map(metrics.samples?.map(row => [row.id, { ...row, available: row.available && !metrics.unavailable }]))
  const runtimeFresh = !runtime.isError && (!runtime.dataUpdatedAt || clock - runtime.dataUpdatedAt <= 30_000)
  const baseByID = new Map(query.data?.map(row => [row.id, row]))
  const snapshotsByID = new Map(runtimeFresh ? runtime.data?.map(row => [row.id, row]) : [])
  const runtimeById = new Map(runtimeFresh ? runtime.data?.filter(meta => !meta.state || baseByID.get(meta.id)?.state === meta.state).map(row => [row.id, row]) : [])
  const rowsSorted = selectContainers(query.data ?? [], view, runtimeById, metricsById, zh)
  const frozen = (interacting || selected.size > 0 || !!overlay) && ['cpu', 'memory', 'memory_ratio', 'receive', 'transmit', 'uptime'].includes(view.sort)
  if (!frozen || !order.current.length) order.current = rowsSorted.map(row => row.id)
  const ranks = new Map(order.current.map((id, i) => [id, i]))
  const rows = frozen ? [...rowsSorted].sort((a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)) : rowsSorted
  const resetKey = `${nodeID}:${JSON.stringify(view)}`
  const pagination = useListPagination(rows, resetKey)
  const running = query.data?.filter(row => row.state === 'running').length ?? 0
  const paused = query.data?.filter(row => row.state === 'paused').length ?? 0
  const stopped = query.data?.filter(row => row.state === 'exited').length ?? 0
  const abnormal = query.data?.filter(row => isAbnormal(row, runtimeById.get(row.id))).length ?? 0
  const unknown = query.data?.filter(row => (!runtimeById.get(row.id) || runtimeById.get(row.id)?.health_status == null || runtimeById.get(row.id)?.restart_count == null) && !isAbnormal(row)).length ?? 0
  const projects = [...new Set(query.data?.map(row => row.labels['com.docker.compose.project']).filter(Boolean))].sort()
  useEffect(() => { const ids = new Set(query.data?.map(row => row.id)); setSelected(current => { const next = new Set([...current].filter(id => ids.has(id))); return next.size === current.size ? current : next }) }, [query.data])
  useEffect(() => { setOverlay('') }, [pagination.page, resetKey])
  useEffect(() => { const states = new Map(query.data?.map(row => [row.id, row.state])); if (runtimeFresh && reconciledAt.current !== runtime.dataUpdatedAt && runtime.data?.some(meta => meta.state && states.has(meta.id) && states.get(meta.id) !== meta.state)) { reconciledAt.current = runtime.dataUpdatedAt; void queryClient.invalidateQueries({ queryKey: ['containers', nodeID] }) } }, [runtime.data, runtime.dataUpdatedAt, runtimeFresh, nodeID, queryClient, query.data])
  const selectedRows = query.data?.filter((row) => selected.has(row.id)) ?? []
  const allSelected = pagination.items.length > 0 && pagination.items.every((row) => selected.has(row.id))
  const someSelected = !allSelected && pagination.items.some((row) => selected.has(row.id))

  const toggleAll = (checked: boolean | 'indeterminate') => setSelected((current) => { const next = new Set(current); for (const row of pagination.items) { if (checked === true) next.add(row.id); else next.delete(row.id) }; return next })
  const toggleOne = (id: string, checked: boolean) => setSelected((current) => { const next = new Set(current); if (checked) next.add(id); else next.delete(id); return next })

  const runBatch = async (name: string) => {
    if (!selectedRows.length) return
    if (name === 'remove') {
      const names = selectedRows.slice(0, 3).map((row) => row.name).join('、')
      if (!await confirmDialog({ title: zh ? `删除选中的 ${selectedRows.length} 个容器？` : `Remove ${selectedRows.length} selected containers?`, description: zh ? `${names}${selectedRows.length > 3 ? ' 等' : ''}。运行中的容器将被强制停止并删除；已挂载的存储卷会保留。` : `${names}${selectedRows.length > 3 ? ' and others' : ''}. Running containers will be forcibly stopped and removed; attached volumes are preserved.`, confirmLabel: zh ? '批量删除' : 'Remove selected', danger: true })) return
    }
    batch.mutate({ ids: selectedRows.map((row) => row.id), name })
  }
  const renameContainer = async (row: ContainerSummary) => {
    const name = await promptDialog({ title: zh ? `重命名 ${row.name}` : `Rename ${row.name}`, description: zh ? '仅修改名称，不重建容器。' : 'Changes only the container name without recreating it.', confirmLabel: zh ? '保存名称' : 'Save name', input: { label: zh ? '新容器名称' : 'New container name', initialValue: row.name } })
    if (!name?.trim() || name.trim() === row.name) return
    setOperationError('')
    try {
      await api(nodePath(nodeID, `/containers/${row.id}`), { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) })
      toast.success(zh ? '容器已重命名' : 'Container renamed')
      await queryClient.invalidateQueries({ queryKey: ['containers', nodeID] })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setOperationError(message)
      toast.error(zh ? '重命名失败' : 'Rename failed', message)
    }
  }
  const removeContainer = async (row: ContainerSummary) => {
    const confirmed = await confirmDialog({ title: zh ? `删除容器 ${row.name}？` : `Remove container ${row.name}?`, description: zh ? '容器需处于已停止状态；已挂载的存储卷会保留。' : 'The container must be stopped; attached volumes are preserved.', confirmLabel: zh ? '删除容器' : 'Remove container', danger: true })
    if (!confirmed) return
    setOperationError('')
    try {
      await api(nodePath(nodeID, `/containers/${row.id}?remove_volumes=false`), { method: 'DELETE' })
      toast.success(zh ? `已删除容器 ${row.name}` : `Removed ${row.name}`)
      await invalidateContainers()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setOperationError(message)
      toast.error(zh ? '删除容器失败' : 'Failed to remove container', message)
    }
  }
  const killContainer = async (row: ContainerSummary) => { if (await confirmDialog({ title: zh ? `强制终止 ${row.name}？` : `Force kill ${row.name}?`, description: zh ? '立即终止主进程，不等待优雅退出。' : 'Kills the main process immediately without graceful shutdown.', confirmLabel: zh ? '强制终止' : 'Force kill', danger: true })) action.mutate({ id: row.id, name: 'kill' }) }

  const showTraffic = view.columns.includes('traffic')
  const showNetwork = view.columns.includes('network')
  const showTime = view.columns.includes('time')
  const columnCount = 7 + view.columns.length
  const hasPageMemoryLimit = pagination.items.some(row => (runtimeById.get(row.id)?.memory_limit_bytes ?? 0) > 0)
  const resourceColMin = hasPageMemoryLimit ? 148 : 96
  const tableMinWidth = 688 + resourceColMin + (showTraffic ? 96 : 0) + (showNetwork ? 128 : 0) + (showTime ? 100 : 0)
  const hasFilters = Boolean(view.search || view.states.length > 0 || view.health.length > 0 || view.source || view.project || view.diagnostic)

  const filterBar = selected.size > 0 ? (
    <div className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-surface px-3 py-2">
      <Badge variant="secondary">{selected.size} {zh ? '已选' : 'selected'}{selectedRows.filter(row => !pagination.items.some(item => item.id === row.id)).length > 0 && ` (${zh ? '含其他页' : 'other pages'} ${selectedRows.filter(row => !pagination.items.some(item => item.id === row.id)).length})`}</Badge>
      <Button size="sm" variant="outline" disabled={batch.isPending} onClick={() => void runBatch('start')}>{batch.isPending ? <Spinner /> : <Play />}{zh ? '启动' : 'Start'}</Button>
      <Button size="sm" variant="outline" disabled={batch.isPending} onClick={() => void runBatch('stop')}>{batch.isPending ? <Spinner /> : <Square />}{zh ? '停止' : 'Stop'}</Button>
      <Button size="sm" variant="outline" disabled={batch.isPending} onClick={() => void runBatch('restart')}>{batch.isPending ? <Spinner /> : <RefreshCw />}{zh ? '重启' : 'Restart'}</Button>
      <Button size="sm" variant="destructive" disabled={batch.isPending} onClick={() => void runBatch('remove')}>{batch.isPending ? <Spinner /> : <Trash2 />}{zh ? '删除' : 'Remove'}</Button>
      <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => setSelected(new Set())}>{zh ? '取消选择' : 'Clear selection'}</Button>
    </div>
  ) : (
    <div className="flex w-full flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {([['running', running, zh ? '运行中' : 'running'], ['paused', paused, zh ? '已暂停' : 'paused'], ['exited', stopped, zh ? '已停止' : 'stopped']] as const).map(([state, count, label]) => {
          const active = view.states.includes(state)
          return (
            <button key={state} type="button" aria-label={`${label} ${count}`} aria-pressed={active} onClick={() => update({ states: view.states.length === 1 && view.states[0] === state ? [] : [state] })} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <StatusBadge tone={state === 'running' ? 'success' : state === 'paused' ? 'warning' : 'neutral'} className={active ? 'ring-1 ring-foreground/40' : 'opacity-80 hover:opacity-100'}>{count} {label}</StatusBadge>
            </button>
          )
        })}
        <button type="button" aria-pressed={view.diagnostic === 'abnormal'} onClick={() => update({ diagnostic: view.diagnostic === 'abnormal' ? '' : 'abnormal' })} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <StatusBadge tone={abnormal ? 'critical' : 'neutral'} className={view.diagnostic === 'abnormal' ? 'ring-1 ring-destructive/60' : 'opacity-80 hover:opacity-100'}>{abnormal} {zh ? '异常' : 'abnormal'}{unknown > 0 && ` · ${unknown} ${zh ? '待确认' : 'unknown'}`}</StatusBadge>
        </button>
      </div>
      <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto">
        <ContainerFilters view={view} update={update} projects={projects} zh={zh} />
        {hasFilters && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => update({ ...defaultContainerView, sort: view.sort, descending: view.descending, columns: view.columns })}>{zh ? '清除筛选' : 'Clear filters'}<X data-icon="inline-end" aria-hidden="true" /></Button>}
        <InputGroup className="w-full sm:w-60">
          <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
          <InputGroupInput value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={zh ? '名称、镜像、网络、端口…' : 'Name, image, network, port…'} aria-label={zh ? '筛选容器' : 'Filter containers'} />
          {!!filter && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={zh ? '清空筛选' : 'Clear filter'} onClick={() => setFilter('')}><X /></InputGroupButton></InputGroupAddon>}
        </InputGroup>
      </div>
    </div>
  )

  return <ResourceFrame compact title={t('containers')} detail={zh ? `${rows.length === query.data?.length ? '' : `${rows.length} / `}${query.data?.length ?? 0} 个容器` : `${rows.length === query.data?.length ? '' : `${rows.length} / `}${query.data?.length ?? 0} containers`} action={
    <div className="flex items-center gap-2">
      {frozen && <span className="text-xs text-muted-foreground">{zh ? '排序待更新' : 'Sort pending'}</span>}
      <Button disabled={!nodeID} nativeButton={false} render={<Link to="/containers/new" search={{ node: nodeID }} />}><Plus />{zh ? '新增容器' : 'New container'}</Button>
    </div>
  }>
    <div className="flex w-full min-w-0 flex-col gap-3">
      {filterBar}
      {query.isPending && <LoadingState compact rows={7} label={zh ? '正在加载容器' : 'Loading containers'} />}
      {query.isError && <NodeResourceError node={node} error={query.error} retry={() => void query.refetch()} />}
      {!!operationError && (
        <Alert variant="destructive" className="w-full">
          <CircleAlert />
          <AlertDescription>{operationError}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-xs" aria-label={zh ? '关闭' : 'Dismiss'} onClick={() => setOperationError('')}><X /></Button>
          </AlertAction>
        </Alert>
      )}
      {!query.isPending && !query.isError && (rows.length === 0 ? <EmptyState icon={<Search className="size-5" />} title={zh ? '没有匹配的容器' : 'No matching containers'} detail={zh ? '调整筛选条件或新建容器后再试。' : 'Adjust the filter or create a container on this node.'} /> :
        <><ListShell className="@container">
          <Table onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)} onFocus={() => setInteracting(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false) }} style={{ minWidth: tableMinWidth }} className="table-fixed [&_td]:px-1.5 [&_td]:py-[7px] [&_th]:h-8 [&_th]:px-1.5">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8 px-0 text-center">
                  <div className="flex items-center justify-center">
                    <Checkbox checked={allSelected} indeterminate={someSelected} onCheckedChange={(checked) => toggleAll(checked)} aria-label={allSelected ? (zh ? '取消选择本页' : 'Deselect this page') : (zh ? '选择本页' : 'Select this page')} />
                  </div>
                </TableHead>
                <TableHead className="w-[max(144px,13cqw)] text-left"><SortMenu view={view} update={update} zh={zh} label={zh ? '容器' : 'Container'} fields={['name']} className="-ml-2" /></TableHead>
                <TableHead className="w-[max(108px,8.5cqw)] text-left">{zh ? '状态' : 'Status'}</TableHead>
                <TableHead className={`${hasPageMemoryLimit ? 'w-[max(148px,11.5cqw)]' : 'w-[max(96px,8cqw)]'} text-left`}><SortMenu view={view} update={update} zh={zh} label={zh ? '资源' : 'Resources'} fields={['cpu', 'memory', 'memory_ratio']} className="-ml-2" /></TableHead>
                {showTraffic && <TableHead className="w-[max(96px,8cqw)] text-left"><SortMenu view={view} update={update} zh={zh} label={zh ? '流量' : 'Traffic'} fields={['receive', 'transmit']} className="-ml-2" /></TableHead>}
                {showNetwork && <TableHead className="w-[max(128px,13cqw)] text-left">{zh ? '网络' : 'Network'}</TableHead>}
                <TableHead className="w-[max(148px,11cqw)] text-left">{zh ? '端口' : 'Ports'}</TableHead>
                <TableHead className="text-left"><SortMenu view={view} update={update} zh={zh} label={zh ? '镜像' : 'Image'} fields={['image']} className="-ml-2" /></TableHead>
                {showTime && <TableHead className="w-[max(100px,8cqw)] text-right"><SortMenu view={view} update={update} zh={zh} label={zh ? '时间' : 'Time'} fields={['created', 'uptime']} className="-mr-2 ml-auto" /></TableHead>}
                <TableHead className="sticky right-0 z-10 w-[104px] bg-surface text-right">{zh ? '操作' : 'Actions'}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagination.items.map((row) => {
                const sample = metricsById.get(row.id)
                const meta = runtimeById.get(row.id)
                const snapshot = snapshotsByID.get(row.id)
                const syncing = !!snapshot?.state && snapshot.state !== row.state
                const available = !syncing && row.state === 'running' && sample?.available && !metrics.unavailable
                const cpuAvailable = available && sample.cpu_available !== false
                const memoryAvailable = available && sample.memory_available !== false
                const uptimeAvailable = available && !!sample.started_at && Number.isFinite(Date.parse(sample.started_at))
                const startedAt = uptimeAvailable && sample.started_at ? formatDateTime(sample.started_at) : '—'
                const createdAt = creationTime(row.created, createdFormatter)
                const health = syncing ? 'syncing' : row.state === 'running' ? meta?.health_status : meta?.health_status === 'none' ? 'none' : undefined
                const project = row.labels['com.docker.compose.project']
                const service = row.labels['com.docker.compose.service']
                const limit = meta?.memory_limit_bytes
                const hasLimit = limit != null && limit > 0
                const memUsed = memoryAvailable ? memory(sample.memory_bytes) : '—'
                const rowAbnormal = isAbnormal(row, meta)
                const restarts = meta?.restart_count ?? 0
                const dotColor = rowAbnormal ? 'bg-red-500' : row.state === 'running' ? 'bg-emerald-500' : row.state === 'paused' || row.state === 'restarting' ? 'bg-amber-500' : 'bg-muted-foreground/70'
                const stateBadge = (
                  <StatusBadge tone="neutral" className="h-5 justify-start gap-1.5 rounded-none border-transparent bg-transparent px-0 py-0 text-xs font-medium leading-5 text-foreground">
                    <span aria-hidden="true" className="inline-flex size-3 shrink-0 items-center justify-center"><span className={`size-1.5 rounded-full ${dotColor}`} /></span>
                    <span className={row.state === 'dead' ? 'text-red-600 dark:text-red-400' : undefined}>{stateLabel(row.state, zh)}</span>
                  </StatusBadge>
                )
                const rate = metrics.unavailable ? { status: 'unavailable' as const } : sample?.rate
                const networkLabel = rate?.status === 'ready' ? undefined : rate?.status === 'unavailable' ? (zh ? '不可用' : 'Unavailable') : (zh ? '采样中' : 'Sampling')
                return (
                <Fragment key={row.id}><TableRow className="group" data-state={selected.has(row.id) ? 'selected' : undefined}>
                  <TableCell className="px-0 text-center">
                    <div className="flex items-center justify-center">
                      <Checkbox checked={selected.has(row.id)} onCheckedChange={(checked) => toggleOne(row.id, Boolean(checked))} aria-label={`${zh ? '选择' : 'Select'} ${row.name}`} />
                    </div>
                  </TableCell>
                  <TableCell className="text-left">
                    <div className="grid h-10 min-w-0 grid-rows-2 justify-items-start leading-5">
                      <TooltipHint content={row.name}><Link to="/containers/$containerId" params={{ containerId: row.id }} search={{ node: nodeID }} className="max-w-full truncate text-left font-medium hover:underline">{row.name}</Link></TooltipHint>
                      <TooltipHint content={row.id}><span className="font-mono text-xs leading-5 text-muted-foreground">{row.id.slice(0, 12)}</span></TooltipHint>
                    </div>
                  </TableCell>
                  <TableCell className="text-left">
                    <div className="grid h-10 min-w-0 grid-rows-2 justify-items-start leading-5">
                      {restarts > 0 || rowAbnormal ? (
                        <ObservationOverlay open={overlay === `${row.id}:diagnostics`} onOpenChange={open => setOverlay(open ? `${row.id}:diagnostics` : '')} title={zh ? '运行诊断' : 'Runtime diagnostics'} trigger={<button type="button" aria-label={`${zh ? '运行诊断' : 'Runtime diagnostics'} ${row.name}`} className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-sm text-left outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring">{stateBadge}{restarts > 0 && <span className="inline-flex items-center gap-0.5 text-[10px] font-normal text-muted-foreground"><RefreshCw className="size-2.5" />{restarts}</span>}</button>}><DiagnosticsContent nodeID={nodeID} containerID={row.id} zh={zh} /></ObservationOverlay>
                      ) : stateBadge}
                      <ObservationOverlay open={overlay === `${row.id}:health`} onOpenChange={open => setOverlay(open ? `${row.id}:health` : '')} title={zh ? '健康检查' : 'Health check'} trigger={<button type="button" aria-label={`${zh ? '健康检查' : 'Health check'} ${row.name}`} className="inline-flex h-5 cursor-pointer items-center rounded-sm text-left outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"><StatusBadge tone={health === 'healthy' ? 'success' : health === 'unhealthy' ? 'critical' : health === 'starting' ? 'warning' : 'neutral'} className="h-5 justify-start gap-1.5 rounded-none border-transparent bg-transparent px-0 py-0 text-xs font-normal leading-5">
                        <HeartPulse aria-hidden="true" />
                        <span className={health === 'unhealthy' ? undefined : 'text-muted-foreground'}>{row.state === 'running' || health === 'none' ? healthLabel(health, zh) : '—'}</span>
                      </StatusBadge></button>}><DiagnosticsContent nodeID={nodeID} containerID={row.id} zh={zh} healthOnly /></ObservationOverlay>
                    </div>
                  </TableCell>
                  <TableCell className="text-left">
                    <button type="button" aria-expanded={expanded===row.id} onClick={()=>toggleTrend(row.id)} className="w-full text-left" aria-label={`${zh ? '资源趋势' : 'Resource trends'} ${row.name}`}>
                      <div className="grid h-10 min-w-0 grid-rows-2 justify-items-start font-mono leading-5 tabular-nums">
                        <span className="inline-flex max-w-full items-center gap-1.5 text-xs leading-5">
                          <Cpu aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/75" />
                          <span className="sr-only">CPU </span>
                          <span className="truncate">{cpuAvailable ? `${sample.cpu_percent.toFixed(1)}%` : '—'}</span>
                        </span>
                        <span className="inline-flex max-w-full items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                          <MemoryStick aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/75" />
                          <span className="sr-only">{zh ? '内存 ' : 'Memory '}</span>
                          <span className="truncate">{hasLimit ? <>{memUsed} <span className="text-muted-foreground/65">/ {memory(limit)}</span></> : memUsed}</span>
                        </span>
                      </div>
                    </button>
                  </TableCell>
                  {showTraffic && <TableCell className="text-left font-mono tabular-nums"><div className="grid h-10 min-w-0 grid-rows-2 justify-items-start text-xs leading-5"><span className="inline-flex max-w-full items-center gap-1.5 leading-5"><ArrowDown aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/75" /><span className="sr-only">↓ </span><span className="truncate">{row.state !== 'running' || syncing ? '—' : rate?.status === 'ready' ? rateLabel(rate.receive) : networkLabel}</span></span><span className="inline-flex max-w-full items-center gap-1.5 leading-5 text-muted-foreground"><ArrowUp aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/75" /><span className="sr-only">↑ </span><span className="truncate">{row.state !== 'running' || syncing ? '—' : rate?.status === 'ready' ? rateLabel(rate.transmit) : networkLabel}</span></span></div></TableCell>}
                  {showNetwork && <TableCell className="text-left"><ContainerNetworks networks={row.networks} zh={zh} /></TableCell>}
                  <TableCell className="text-left font-mono"><ContainerPorts ports={row.ports} zh={zh} /></TableCell>
                  <TableCell className="text-left">
                    <div className="grid h-10 min-w-0 grid-rows-2 justify-items-start leading-5">
                      <TooltipHint content={row.image}><span className="max-w-full truncate text-left font-mono text-xs leading-5">{row.image}</span></TooltipHint>
                      {project ? <TooltipHint content={`Compose · ${project}${service ? ` / ${service}` : ''}`}><span className="max-w-full truncate text-left text-xs leading-5 text-muted-foreground"><Link to="/projects/$backend/$projectName" params={{ backend: 'compose', projectName: project }} search={{ node: nodeID }} className="hover:underline">{project}</Link>{service && <> / {service}</>}</span></TooltipHint> : <span className="text-xs leading-5 text-muted-foreground">{zh ? '独立容器' : 'Standalone'}</span>}
                    </div>
                  </TableCell>
                  {showTime && <TableCell className="text-right">
                    <div className="grid h-10 min-w-0 grid-rows-2 justify-items-end font-mono leading-5 tabular-nums">
                      <TooltipHint content={createdAt !== '—' ? `${zh ? '创建时间' : 'Created at'}: ${formatDateTime(row.created)}` : undefined}><span className="truncate text-xs leading-5">{createdAt}</span></TooltipHint>
                      <TooltipHint content={startedAt !== '—' ? `${zh ? '启动时间' : 'Started at'}: ${startedAt}` : undefined} className="h-5"><span className="block h-5 min-w-0 truncate text-xs leading-5 text-muted-foreground">{uptimeAvailable ? uptime(sample.uptime_seconds) : '—'}</span></TooltipHint>
                    </div>
                  </TableCell>}
                  <TableCell className="sticky right-0 z-10 bg-card text-right transition-colors group-hover:bg-surface group-data-[state=selected]:bg-muted">
                    <ContainerActions trend={()=>toggleTrend(row.id)} expanded={expanded===row.id} row={row} zh={zh} pending={action.isPending && action.variables?.id === row.id} open={(tab) => void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: tab })} run={(name) => action.mutate({ id: row.id, name })} rename={() => void renameContainer(row)} kill={() => void killContainer(row)} remove={() => void removeContainer(row)} />
                  </TableCell>
                </TableRow>
                {expanded===row.id&&!mobile&&<TableRow><TableCell colSpan={columnCount} className="bg-surface/50 !p-0"><div className="sticky left-0 w-[100cqw] max-w-full px-4 py-4"><MonitoringView nodeID={nodeID} containerID={row.id} name={row.name} compact /></div></TableCell></TableRow>}
                </Fragment>
              )})}
            </TableBody>
          </Table>
        </ListShell><ListPagination {...pagination} zh={zh} /></>)}
    </div>
      <Dialog open={mobile&&!!expanded} onOpenChange={open=>{if(!open)setExpanded('')}}><DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"><DialogHeader className="shrink-0 px-4 py-4 pr-12"><DialogTitle>{query.data?.find(row=>row.id===expanded)?.name} · {zh?'资源趋势':'Resource trends'}</DialogTitle></DialogHeader>{mobile&&expanded&&<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4"><MonitoringView nodeID={nodeID} containerID={expanded} name={query.data?.find(row=>row.id===expanded)?.name} compact /></div>}</DialogContent></Dialog>
  </ResourceFrame>
}

function ContainerActions({ trend, expanded, row, zh, pending, open, run, rename, kill, remove }: { trend: () => void; expanded: boolean; row: ContainerSummary; zh: boolean; pending: boolean; open: (tab: 'logs' | 'files' | 'terminal' | 'events') => void; run: (name: string) => void; rename: () => void; kill: () => void; remove: () => void }) {
  const primary = row.state === 'running' ? 'stop' : row.state === 'paused' ? 'unpause' : 'start'
  const primaryLabel = row.state === 'running' ? (zh ? '停止' : 'Stop') : row.state === 'paused' ? (zh ? '恢复' : 'Unpause') : (zh ? '启动' : 'Start')
  return <div className="flex items-center justify-end gap-0.5">
    <TooltipHint content={primaryLabel}><Button variant={primary === 'stop' ? 'ghost' : 'secondary'} size="icon-sm" disabled={pending} aria-label={primaryLabel} onClick={() => run(primary)}>{pending ? <Spinner /> : primary === 'stop' ? <Square /> : <Play />}</Button></TooltipHint>
    <TooltipHint content={zh ? '日志' : 'Logs'}><Button variant="ghost" size="icon-sm" aria-label={zh ? '日志' : 'Logs'} onClick={() => open('logs')}><FileText /></Button></TooltipHint>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={zh ? '更多操作' : 'More actions'}><MoreHorizontal /></Button>} />
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem disabled={row.state !== 'running'} onClick={() => open('terminal')}><SquareTerminal />{zh ? '终端' : 'Terminal'}</DropdownMenuItem>
        <DropdownMenuItem disabled={row.state !== 'running'} onClick={() => open('files')}><FolderOpen />{zh ? '文件' : 'Files'}</DropdownMenuItem>
        <DropdownMenuItem onClick={trend}><ChartNoAxesCombined />{expanded ? (zh ? '收起资源趋势' : 'Hide resource trends') : (zh ? '资源趋势' : 'Resource trends')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={pending} onClick={() => run('restart')}><RefreshCw />{zh ? '重启' : 'Restart'}</DropdownMenuItem>
        {row.state === 'running' && <DropdownMenuItem disabled={pending} onClick={() => run('pause')}><Pause />{zh ? '暂停' : 'Pause'}</DropdownMenuItem>}
        {row.state === 'paused' && <DropdownMenuItem disabled={pending} onClick={() => run('unpause')}><Play />{zh ? '恢复' : 'Unpause'}</DropdownMenuItem>}
        <DropdownMenuItem onClick={() => open('events')}><FileText />{zh ? '查看事件' : 'View events'}</DropdownMenuItem>
        <DropdownMenuItem onClick={rename}><Pencil />{zh ? '重命名' : 'Rename'}</DropdownMenuItem>
        <DropdownMenuSeparator />
        {(row.state === 'running' || row.state === 'paused') && <DropdownMenuItem variant="destructive" onClick={kill}><OctagonX />{zh ? '强制终止' : 'Force kill'}</DropdownMenuItem>}
        <DropdownMenuItem variant="destructive" onClick={remove}><Trash2 />{zh ? '删除容器' : 'Remove container'}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
}
