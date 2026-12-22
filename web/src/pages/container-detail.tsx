import { useResourceNode } from '../lib/node-resource-context'
import { NodeResourceError } from '../components/shell/node-resource-route'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useBlocker, useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { Check, ChevronLeft, Copy, MoreHorizontal, OctagonX, Pause, Pencil, Play, RefreshCw, Search, Square, Trash2, X } from 'lucide-react'
import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { FactHeader, MetaStrip } from '../components/ui/detail-facts'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../components/ui/input-group'
import { LoadingState } from '../components/ui/loading-state'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { Spinner } from '../components/ui/spinner'
import { StatusBadge } from '../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import type { ContainerDetail } from '../features/containers/types'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { nodePath } from '../lib/nodes'
import { confirmDialog, promptDialog } from '../stores/dialog'
import { toast } from '../stores/toast'
import { ContainerOverviewDiagnostics } from '../components/docker/container-observation'
import { ResourceFrame } from './images'

const LogViewer = lazy(() => import('../features/containers/log-viewer').then((module) => ({ default: module.LogViewer })))
const MonitoringView = lazy(() => import('../features/monitoring/view').then(module => ({ default: module.MonitoringView })))
const TerminalView = lazy(() => import('../features/containers/terminal-view').then((module) => ({ default: module.TerminalView })))
const FileManager = lazy(() => import('../features/containers/file-manager').then((module) => ({ default: module.ContainerFileManager })))
const EventsView = lazy(() => import('../features/containers/events-view').then(module => ({ default: module.EventsView })))
const tabs = ['Overview', 'Files', 'Logs', 'Terminal', 'Monitoring', 'Events', 'Inspect'] as const

export function ContainerDetailPage() {
  const node = useResourceNode()
  const nodeID = node.id
  const { containerId } = useParams({ from: '/containers/$containerId' })
  const containerPath = nodePath(nodeID, `/containers/${encodeURIComponent(containerId)}`)
  const navigate = useNavigate()
  const client = useQueryClient()
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const hash = useRouterState({ select: (state) => state.location.hash })
  useEffect(() => { if (hash.toLowerCase() === 'stats') void navigate({ to: '/containers/$containerId', params: { containerId }, search: { node: nodeID }, hash: 'monitoring', replace: true, resetScroll: false }) }, [hash, containerId, navigate, nodeID])
  const tab = tabs.find((name) => name.toLowerCase() === (hash.toLowerCase() === 'stats' ? 'monitoring' : hash.toLowerCase())) ?? 'Overview'
  const [filesDirty, setFilesDirty] = useState(false)
  const [inspectSearch, setInspectSearch] = useState('')
  const [inspectCopied, setInspectCopied] = useState(false)
  const bypassNavigationPrompt = useRef(false)
  useBlocker({
    disabled: !filesDirty,
    enableBeforeUnload: filesDirty,
    shouldBlockFn: async () => bypassNavigationPrompt.current ? false : !await confirmDialog({ title: zh ? '放弃未保存的更改？' : 'Discard unsaved changes?', confirmLabel: zh ? '放弃' : 'Discard', danger: true }),
  })
  const query = useQuery({ queryKey: ['container', nodeID, containerId], queryFn: ({ signal }) => api<ContainerDetail>(containerPath, { signal }), refetchInterval: 10_000 })
  const environmentPagination = useListPagination(query.data?.environment ?? [])
  const inspectText = useMemo(() => query.data ? JSON.stringify(query.data, null, 2) : '', [query.data])
  const filteredInspectText = useMemo(() => {
    const term = inspectSearch.trim().toLowerCase()
    if (!term) return inspectText
    return inspectText.split('\n').filter((line) => line.toLowerCase().includes(term)).join('\n')
  }, [inspectText, inspectSearch])
  const action = useMutation({
    mutationFn: (name: string) => api(`${containerPath}/${name}`, { method: 'POST' }),
    onSuccess: (_data, name) => {
      const labelMap: Record<string, [string, string]> = { start: ['容器已启动', 'Container started'], stop: ['容器已停止', 'Container stopped'], restart: ['容器已重启', 'Container restarted'], pause: ['容器已暂停', 'Container paused'], unpause: ['容器已恢复', 'Container resumed'], kill: ['已强制终止容器', 'Container killed'] }
      toast.success(labelMap[name]?.[zh ? 0 : 1] ?? (zh ? '操作已完成' : 'Action completed'))
      client.invalidateQueries({ queryKey: ['container', nodeID, containerId] }); client.invalidateQueries({ queryKey: ['containers', nodeID] }); client.invalidateQueries({ queryKey: ['container-runtime', nodeID] }); client.invalidateQueries({ queryKey: ['container-diagnostics', nodeID, containerId] }); client.invalidateQueries({ queryKey: ['container-metrics', nodeID] })
    },
    onError: (error) => toast.error(zh ? '操作失败' : 'Action failed', error.message),
  })
  const rename = async () => { const name = await promptDialog({ title: t('renameContainer'), confirmLabel: t('save'), input: { label: t('newContainerName'), initialValue: query.data?.name } }); if (!name) return; try { await api(containerPath, { method: 'PATCH', body: JSON.stringify({ name }) }); toast.success(zh ? '容器已重命名' : 'Container renamed'); await Promise.all([client.invalidateQueries({ queryKey: ['container', nodeID, containerId] }), client.invalidateQueries({ queryKey: ['containers', nodeID] })]) } catch (error) { toast.error(zh ? '重命名失败' : 'Rename failed', error instanceof Error ? error.message : String(error)) } }
  const remove = async () => { const name = query.data?.name ?? containerId; if (!await confirmDialog({ title: t('removeContainer'), description: t('removeContainerDescription', { name }), confirmLabel: t('remove'), danger: true })) return; try { await api(containerPath, { method: 'DELETE' }); toast.success(zh ? '容器已删除' : 'Container removed'); await Promise.all([client.invalidateQueries({ queryKey: ['containers', nodeID] }), client.invalidateQueries({ queryKey: ['container-metrics', nodeID] })]); bypassNavigationPrompt.current = true; void navigate({ to: '/containers', search: { node: nodeID } }) } catch (error) { toast.error(zh ? '删除失败' : 'Removal failed', error instanceof Error ? error.message : String(error)) } }
  const kill = async () => { const name = query.data?.name ?? containerId; if (await confirmDialog({ title: t('killContainer'), description: t('killContainerDescription', { name }), confirmLabel: zh ? '强制终止' : 'Force kill', danger: true })) action.mutate('kill') }
  if (query.isPending) return <LoadingState label={zh ? '正在加载容器详情' : 'Loading container details'} rows={6} />
  if (!query.data) return <NodeResourceError node={node} error={query.error} missing={zh ? '此节点上已找不到该容器。' : 'This container was not found on this node.'} retry={() => void query.refetch()} />
  const row = query.data
  const label = (name: (typeof tabs)[number]) => zh ? ({ Overview: '概览', Files: '文件', Logs: '日志', Terminal: '终端', Monitoring: '监控', Events: '事件', Inspect: '检查' } as const)[name] : name

  const stateLabel = zh ? ({ running: '运行中', paused: '已暂停', restarting: '重启中', exited: '已停止', dead: '异常', created: '已创建' } as Record<string, string>)[row.state] ?? row.state : row.state

  const actions = <div className="flex flex-wrap items-center gap-2">

    <StatusBadge tone={row.state === 'running' ? 'success' : row.state === 'paused' || row.state === 'restarting' ? 'warning' : row.state === 'dead' ? 'critical' : 'neutral'}>{stateLabel}</StatusBadge>
    {row.state === 'running'
      ? <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate('stop')}>{action.isPending ? <Spinner /> : <Square />}{zh ? '停止' : 'Stop'}</Button>
      : <Button disabled={action.isPending} onClick={() => action.mutate('start')}>{action.isPending ? <Spinner /> : <Play />}{zh ? '启动' : 'Start'}</Button>}
    <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate('restart')}>{action.isPending ? <Spinner /> : <RefreshCw />}{zh ? '重启' : 'Restart'}</Button>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline"><MoreHorizontal />{zh ? '更多' : 'More'}</Button>} />
      <DropdownMenuContent align="end" className="w-44">
        {row.state === 'paused' ? <MenuAction label={zh ? '恢复' : 'Unpause'} icon={Play} run={() => action.mutate('unpause')} /> : <MenuAction label={zh ? '暂停' : 'Pause'} icon={Pause} run={() => action.mutate('pause')} />}
        <MenuAction label={zh ? '强制终止' : 'Kill process'} icon={OctagonX} danger run={() => void kill()} />
        <MenuAction label={zh ? '查看事件' : 'View events'} icon={RefreshCw} run={() => void navigate({ to: '/containers/$containerId', params: { containerId }, search: { node: nodeID }, hash: 'events' })} />
        <MenuAction label={t('renameContainer')} icon={Pencil} run={() => void rename()} />
        <DropdownMenuSeparator />
        <MenuAction label={t('remove')} icon={Trash2} danger run={() => void remove()} />
      </DropdownMenuContent>
    </DropdownMenu>
  </div>

  return <div className="flex w-full flex-col items-start gap-5">
    <div className="-mb-1">
      <Button variant="ghost" size="sm" className="-ml-1 text-muted-foreground hover:text-foreground" onClick={() => void navigate({ to: '/containers', search: { node: nodeID } })}><ChevronLeft />{t('containers')}</Button>
    </div>
    <ResourceFrame title={row.name} detail={`${row.image} · ${row.status}`} action={actions}>
    <Tabs className="w-full min-w-0" value={tab} onValueChange={(name) => { const next = String(name).toLowerCase(); if (next !== hash.toLowerCase()) void navigate({ to: '/containers/$containerId', params: { containerId }, search: { node: nodeID }, hash: next, resetScroll: false, hashScrollIntoView: false }) }}>
      <TabsList className="w-full max-w-full justify-start gap-1 overflow-x-auto">
        {tabs.map((name) => <TabsTrigger key={name} value={name} className="flex-none px-3">{label(name)}</TabsTrigger>)}
      </TabsList>
    </Tabs>
    <div className="mt-6 w-full">
      {tab === 'Overview' && <div className="grid gap-4 lg:grid-cols-2">
        <ContainerOverviewDiagnostics nodeID={nodeID} row={row} zh={zh} />
        <section className="section-surface space-y-3 lg:col-span-2">
          <FactHeader title={zh ? '环境变量' : 'Environment'} aside={row.environment.length > 0 && <MetaStrip items={[zh ? `${row.environment.length} 项` : `${row.environment.length} variables`, row.environment.some(item => item.sensitive) && (zh ? '敏感值已遮挡' : 'Sensitive values masked')]} />} />
          {row.environment.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{zh ? '无环境变量。' : 'No environment variables.'}</p>
          ) : (
            <div className="overflow-hidden rounded-md bg-background/40">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-8">{zh ? '变量' : 'Variable'}</TableHead>
                    <TableHead className="h-8">{zh ? '值' : 'Value'}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {environmentPagination.items.map((item) => (
                    <TableRow key={item.key}>
                      <TableCell className="w-[32%] max-w-[280px] break-all whitespace-normal font-mono text-xs">{item.key}</TableCell>
                      <TableCell className="break-all whitespace-normal font-mono text-xs">{item.sensitive ? <span className="text-muted-foreground">••••••••</span> : item.value}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ListPagination {...environmentPagination} zh={zh} hideIfSinglePage />
            </div>
          )}
        </section>
      </div>}
      {tab === 'Logs' && <LogViewer nodeID={nodeID} containerId={row.id} />}
      {tab === 'Files' && <FileManager nodeID={nodeID} container={row} onDirtyChange={setFilesDirty} />}
      {tab === 'Terminal' && <TerminalView nodeID={nodeID} nodeName={node.name} containerId={row.id} containerName={row.name} />}
      {tab === 'Monitoring' && <MonitoringView nodeID={nodeID} containerID={row.id} name={row.name} />}
      {tab === 'Events' && <EventsView nodeID={nodeID} containerId={row.id} />}
      {tab === 'Inspect' && (
        <section className="section-surface space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="w-full sm:w-72">
              <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
              <InputGroupInput value={inspectSearch} onChange={(event) => setInspectSearch(event.target.value)} placeholder={zh ? '过滤 JSON 行…' : 'Filter JSON lines…'} aria-label={zh ? '搜索检查内容' : 'Search inspect output'} />
              {!!inspectSearch && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={zh ? '清空搜索' : 'Clear search'} onClick={() => setInspectSearch('')}><X /></InputGroupButton></InputGroupAddon>}
            </InputGroup>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(inspectText)
                  setInspectCopied(true)
                  setTimeout(() => setInspectCopied(false), 1800)
                } catch {
                  toast.error(zh ? '复制失败' : 'Copy failed')
                }
              }}
            >
              {inspectCopied ? <Check /> : <Copy />}
              {inspectCopied ? (zh ? '已复制' : 'Copied') : (zh ? '复制 JSON' : 'Copy JSON')}
            </Button>
          </div>
          <pre className="max-h-[60vh] overflow-auto overscroll-contain rounded-lg bg-background/40 p-3 text-xs leading-relaxed"><code>{filteredInspectText || (zh ? '没有匹配的字段。' : 'No matching lines.')}</code></pre>
        </section>
      )}
    </div>
    </ResourceFrame>
  </div>
}

function MenuAction({ label, icon: Icon, run, danger = false }: { label: string; icon: typeof Play; run: () => void; danger?: boolean }) { return <DropdownMenuItem onClick={run} variant={danger ? 'destructive' : 'default'}><Icon size={16} />{label}</DropdownMenuItem> }
