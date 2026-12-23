import { useContainerDiagnostics } from '../../features/containers/use-container-diagnostics'
import { useSmallScreen } from '../../features/containers/use-small-screen'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense, useState, type ReactElement, type ReactNode } from 'react'
import { Button } from '../ui/button'
import { FactGrid, FactHeader, FactNotice, MetaStrip, type FactEntry } from '../ui/detail-facts'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '../ui/dialog'
import { Spinner } from '../ui/spinner'
import { StatusBadge } from '../ui/status-badge'
import { useDateTime } from '../../lib/time-zone'
import type { ContainerDetail, ContainerDiagnostics, MetricPoint } from '../../features/containers/types'
import { hasIPv6, healthPolicySummary, runtimeAnomaly, sizeLabel } from '../../features/containers/observation'

const MetricCharts = lazy(() => import('../../features/containers/metric-charts').then(m => ({ default: m.MetricCharts })))
export function ObservationOverlay({ open, onOpenChange, trigger, title, children }: { open: boolean; onOpenChange: (open: boolean) => void; trigger: ReactElement; title: string; children: ReactNode }) {
  const small = useSmallScreen()
  if (small) return <Dialog open={open} onOpenChange={onOpenChange}><DialogTrigger render={trigger} /><DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"><DialogHeader className="shrink-0 px-4 py-4 pr-12"><DialogTitle>{title}</DialogTitle></DialogHeader><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5">{open && children}</div></DialogContent></Dialog>
  return <Popover open={open} onOpenChange={onOpenChange}><PopoverTrigger render={trigger} /><PopoverContent className="max-h-[75dvh] w-[520px] max-w-[calc(100vw-32px)] overflow-y-auto p-4 shadow-none"><h3 className="font-medium">{title}</h3>{open && children}</PopoverContent></Popover>
}
export function QueryMessage({ pending, error, retry, zh }: { pending: boolean; error: boolean; retry: () => void; zh: boolean }) {
  if (pending) return <div className="flex items-center gap-2 py-4 text-muted-foreground"><Spinner />{zh ? '正在读取…' : 'Loading…'}</div>
  if (error) return <div className="flex items-center justify-between gap-3 py-4 text-destructive">{zh ? '数据暂不可用' : 'Data unavailable'}<Button variant="outline" size="sm" onClick={retry}>{zh ? '重试' : 'Retry'}</Button></div>
  return null
}

function DiagnosticsMessage({ diagnostics, zh }: { diagnostics: ReturnType<typeof useContainerDiagnostics>; zh: boolean }) {
  const { query, fresh } = diagnostics
  return <QueryMessage pending={query.isPending} error={query.isError || !fresh} retry={() => void query.refetch()} zh={zh} />
}

const healthTone = (status?: string | null) => status === 'healthy' ? 'success' : status === 'unhealthy' ? 'critical' : status === 'starting' ? 'warning' : 'neutral'
const healthName = (status: string | null | undefined, zh: boolean) => ({ healthy: zh ? '健康' : 'Healthy', unhealthy: zh ? '不健康' : 'Unhealthy', starting: zh ? '检查启动中' : 'Starting', none: zh ? '未配置' : 'No check' }[status ?? ''] ?? (zh ? '未知' : 'Unknown'))

/** Runtime facts with an exit/OOM block that only appears when there is something to explain. */
export function RuntimeFacts({ data, zh, extra = [], columns = 3 }: { data?: ContainerDiagnostics; zh: boolean; extra?: FactEntry[]; columns?: 2 | 3 | 4 }) {
  const { formatDateTime } = useDateTime()
  const r = data?.runtime
  const date = (value?: string | null) => value ? formatDateTime(value) : '—'
  const anomaly = runtimeAnomaly(r)
  const restarts = r?.restart_count
  const entries: FactEntry[] = [
    ...extra,
    { label: zh ? '启动时间' : 'Started', value: date(r?.started_at) },
    { label: zh ? '重启次数' : 'Restarts', value: restarts?.toString(), tone: (restarts ?? 0) > 0 ? 'warning' : 'default' },
    { label: zh ? '重启策略' : 'Restart policy', value: data?.restart_policy, mono: true },
  ]
  const showExit = anomaly === 'critical' || !!r?.finished_at
  return <div className="space-y-3">
    <FactGrid entries={entries} columns={columns} />
    {r && showExit && <FactNotice tone={anomaly === 'critical' ? 'critical' : 'notice'} title={zh ? '上次退出' : 'Last exit'}>
      <MetaStrip className={anomaly === 'critical' ? 'text-inherit' : undefined} items={[
        r.exit_code != null && `${zh ? '退出码' : 'Exit code'} ${r.exit_code}`,
        r.oom_killed === true && (zh ? '内存不足被终止（OOM）' : 'Killed for out of memory (OOM)'),
        r.finished_at && date(r.finished_at),
      ]} />
      {r.state_error && <p className="mt-1">{r.state_error}</p>}
    </FactNotice>}
  </div>
}

/** Health check: verdict first, probe command and static policy grouped, latest results last. */
export function HealthFacts({ data, zh }: { data?: ContainerDiagnostics; zh: boolean }) {
  const { formatDateTime } = useDateTime()
  const r = data?.runtime, h = data?.health
  const date = (value?: string | null) => value ? formatDateTime(value) : '—'
  const logs = [...(h?.logs ?? [])].reverse()
  const failed = logs.findIndex(log => log.exit_code !== 0)
  return <section className="space-y-3">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h4 className="flex items-center gap-2 font-medium">{zh ? '健康检查' : 'Health check'}<StatusBadge tone={healthTone(r?.health_status)}>{healthName(r?.health_status, zh)}</StatusBadge></h4>
      {h?.configured && <MetaStrip items={[
        (h.failing_streak ?? 0) > 0 && <span key="failures" className="text-red-600 dark:text-red-400">{zh ? `连续失败 ${h.failing_streak}` : `${h.failing_streak} consecutive failures`}</span>,
        h.last_checked_at && `${zh ? '最近检查' : 'Last check'} ${date(h.last_checked_at)}`,
      ]} />}
    </div>
    {r?.state && r.state !== 'running' && <p className="text-xs text-muted-foreground">{zh ? '容器未运行，以下为历史检查结果。' : 'Container is not running; results below are historical.'}</p>}
    {h?.configured === false ? <p className="text-muted-foreground">{zh ? '未配置健康检查' : 'No health check configured'}</p> : h?.configured == null ? <p className="text-muted-foreground">{zh ? '检查配置未知' : 'Health configuration unknown'}</p> : <>
      <div className="space-y-2 rounded-md bg-background/40 p-3">
        {h.command && <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs">{h.command}</pre>}
        <MetaStrip items={healthPolicySummary(h, zh)} />
      </div>
      {!h.logs.length && <p className="text-xs text-muted-foreground">{zh ? '尚无检查记录' : 'No check results yet'}</p>}
      {!!logs.length && <div className="space-y-1">{logs.map((log, index) => <details key={`${log.started_at}-${index}`} open={index === (failed < 0 ? 0 : failed) || undefined} className="group rounded-md px-1 py-1">
        <summary className="cursor-pointer text-xs"><span className={log.exit_code !== 0 ? 'text-red-600 dark:text-red-400' : ''}>{date(log.finished_at)} · {zh ? '退出码' : 'Exit'} {log.exit_code}</span><span className="text-muted-foreground"> · {Math.max(0, Date.parse(log.finished_at) - Date.parse(log.started_at))}ms</span></summary>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/50 p-2 font-mono text-xs">{log.output || '—'}</pre>
        {(log.output_redacted || log.output_truncated) && <p className="mt-1 text-xs text-muted-foreground">{zh ? '输出已脱敏或截断' : 'Output redacted or truncated'}</p>}
      </details>)}</div>}
    </>}
  </section>
}

/** Compact diagnostics for popovers and dialogs; the container detail page composes the parts directly. */
export function DiagnosticsContent({ nodeID, containerID, zh, healthOnly = false }: { nodeID: string; containerID: string; zh: boolean; healthOnly?: boolean }) {
  const { formatDateTime } = useDateTime()
  const diagnostics = useContainerDiagnostics(nodeID, containerID), { data } = diagnostics
  const linkProps = { to: '/containers/$containerId', params: { containerId: containerID }, search: { node: nodeID } } as const
  return <div className="space-y-4 text-left text-sm">
    <DiagnosticsMessage diagnostics={diagnostics} zh={zh} />
    {data && <>
      {!healthOnly && <RuntimeFacts data={data} zh={zh} columns={3} />}
      <HealthFacts data={data} zh={zh} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
        <Link {...linkProps} hash="logs" className="underline decoration-foreground/35 underline-offset-4 hover:decoration-foreground">{zh ? '查看日志' : 'View logs'}</Link>
        <Link {...linkProps} hash="events" className="underline decoration-foreground/35 underline-offset-4 hover:decoration-foreground">{zh ? '查看事件' : 'View events'}</Link>
        <span className="ml-auto text-muted-foreground">{zh ? '数据更新时间' : 'Observed'}：{data.runtime.observed_at ? formatDateTime(data.runtime.observed_at) : '—'}</span>
      </div>
    </>}
  </div>
}
/**
 * Container detail overview: runtime/process facts and health side by side, then networks and mounts.
 * Both panels read one diagnostics query; loading and error states are shown once, on the left.
 */
export function ContainerOverviewDiagnostics({ nodeID, row, zh }: { nodeID: string; row: ContainerDetail; zh: boolean }) {
  const { formatDateTime } = useDateTime()
  const diagnostics = useContainerDiagnostics(nodeID, row.id), { data } = diagnostics
  const process: FactEntry[] = [
    { label: zh ? '容器 ID' : 'Container ID', value: <CopyValue value={row.id} label={row.id.slice(0, 12)} />, key: 'id' },
    { label: 'PID', value: row.pid ? String(row.pid) : '—', mono: true },
    { label: zh ? '工作目录' : 'Working directory', value: row.working_directory, mono: true },
  ]
  const restartPolicy = data?.restart_policy ?? row.restart_policy
  const merged = data ? { ...data, restart_policy: restartPolicy } : undefined
  return <>
    <section className="section-surface min-w-0 space-y-3 text-sm">
      <FactHeader title={zh ? '运行与进程' : 'Runtime and process'} aside={data?.runtime.observed_at && `${zh ? '数据更新时间' : 'Observed'} ${formatDateTime(data.runtime.observed_at)}`} />
      <DiagnosticsMessage diagnostics={diagnostics} zh={zh} />
      {merged ? <RuntimeFacts data={merged} zh={zh} extra={process} columns={3} /> : <FactGrid columns={3} entries={[...process, { label: zh ? '重启策略' : 'Restart policy', value: restartPolicy, mono: true }]} />}
      {row.read_only_rootfs && <MetaStrip items={[zh ? '只读根文件系统' : 'Read-only root filesystem']} />}
    </section>
    <section className="section-surface min-w-0 text-sm">
      {data ? <HealthFacts data={data} zh={zh} /> : <div className="space-y-2"><h4 className="font-medium">{zh ? '健康检查' : 'Health check'}</h4><p className="text-xs text-muted-foreground">{zh ? '等待诊断数据' : 'Waiting for diagnostics'}</p></div>}
    </section>
    <section className="section-surface min-w-0 lg:col-span-2"><ContainerTopologyContent data={row} zh={zh} /></section>
  </>
}
export function CopyValue({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return <button type="button" className="cursor-pointer break-all text-left font-mono text-xs underline-offset-3 hover:underline" title={value} aria-label={`Copy ${value}`} onClick={() => { void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => setCopied(false)) }}>{label ?? value}{copied && ' ✓'}</button>
}
export function ContainerTopologyContent({ data, zh }: { data: Pick<ContainerDetail, 'networks' | 'mounts'> & { network_mode?: string | null }; zh: boolean }) {
  const unassigned = <span className="font-normal text-muted-foreground">{zh ? '未分配' : 'Unassigned'}</span>
  const address = (value?: string | null) => value ? <CopyValue value={value} /> : unassigned
  return <div className="grid gap-5 md:grid-cols-2">
    <section className="min-w-0 space-y-2">
      <h4 className="text-sm font-medium">{zh ? '网络' : 'Networks'} <span className="text-xs font-normal text-muted-foreground">{data.network_mode ?? '—'}</span></h4>
      {!data.networks?.length && <p className="text-xs text-muted-foreground">{zh ? '无独立网络端点' : 'No independent network endpoints'}</p>}
      {data.networks?.map(n => <div key={n.name} className="min-w-0 space-y-2 rounded-md bg-background/40 p-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1"><CopyValue value={n.name} />{n.mac_address && <span className="flex items-center gap-1 text-xs text-muted-foreground">MAC <CopyValue value={n.mac_address} /></span>}</div>
        <FactGrid columns={2} entries={[
          { label: 'IPv4', value: address(n.ip_address) },
          { label: zh ? '网关' : 'Gateway', value: address(n.gateway) },
          ...(hasIPv6(n) ? [{ label: 'IPv6', value: address(n.ipv6_address) }, { label: zh ? 'IPv6 网关' : 'IPv6 gateway', value: address(n.ipv6_gateway) }] : []),
        ]} />
      </div>)}
    </section>
    <section className="min-w-0 space-y-2">
      <h4 className="text-sm font-medium">{zh ? '挂载' : 'Mounts'}</h4>
      {!data.mounts?.length && <p className="text-xs text-muted-foreground">{zh ? '无挂载' : 'No mounts'}</p>}
      {data.mounts?.map((m, i) => <div key={`${m.destination}-${i}`} className="min-w-0 space-y-1.5 rounded-md bg-background/40 p-3 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-3"><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{m.type === 'volume' ? m.anonymous === true ? zh ? '匿名卷' : 'Anonymous volume' : m.anonymous === false ? zh ? '具名卷' : 'Named volume' : 'volume' : m.type} {m.type === 'volume' ? m.name || (zh ? '未命名卷' : 'Unnamed volume') : ''}</span><span className="shrink-0 rounded-sm bg-muted/60 px-1.5 py-0.5 text-muted-foreground">{m.read_write ? zh ? '读写' : 'Read/write' : zh ? '只读' : 'Read-only'}</span></div>
        {m.source && <div className="min-w-0 text-muted-foreground"><CopyValue value={m.source} /></div>}
        <div className="flex min-w-0 items-baseline gap-1.5"><span aria-hidden="true" className="text-muted-foreground">→</span><CopyValue value={m.destination} /></div>
        {m.source.endsWith('docker.sock') && <p className="text-amber-600 dark:text-amber-400">{zh ? 'Docker Socket 可控制 Engine，只读挂载不限制 API 权限。' : 'Docker socket grants Engine control; a read-only mount does not restrict API permissions.'}</p>}
      </div>)}
    </section>
  </div>
}
export function MemoryBar({ used, limit, zh }: { used?: number; limit?: number | null; zh: boolean }) {
  if (used == null || limit == null || limit <= 0) return null
  const ratio = used / limit * 100
  return <div role="meter" aria-label={zh ? '内存限额使用率' : 'Memory limit usage'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, ratio)} aria-valuetext={`${ratio.toFixed(1)}%`} className="mx-auto h-0.5 w-24 overflow-hidden bg-muted"><div className={ratio >= 90 ? 'h-full bg-destructive' : ratio >= 80 ? 'h-full bg-amber-500' : 'h-full bg-muted-foreground/50'} style={{ width: `${Math.min(100, ratio)}%` }} /></div>
}
export function ResourceTrend({ points, limit, unavailable, nodeID, containerID, zh }: { points: MetricPoint[]; limit?: number | null; unavailable: boolean; nodeID: string; containerID: string; zh: boolean }) {
  const [minutes, setMinutes] = useState(1), last = points.at(-1)
  const { formatDateTime } = useDateTime()
  return <div className="space-y-3 text-left"><div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">{unavailable ? zh ? '数据不可用' : 'Data unavailable' : !points.length ? zh ? '采样中' : 'Sampling' :  `CPU ${last?.cpu != null ? `${last.cpu.toFixed(1)}%` : '—'} · ${last?.memory != null ? sizeLabel(last.memory) : '—'} / ${limit == null ? '—' : limit === 0 ? '∞' : sizeLabel(limit)}${limit != null && limit > 0 && last?.memory != null ? ` · ${(last.memory / limit * 100).toFixed(1)}%` : ''}`}</span><div className="flex gap-1">{[1, 5].map(m => <Button key={m} size="xs" variant={m === minutes ? 'secondary' : 'ghost'} onClick={() => setMinutes(m)}>{m} min</Button>)}</div></div><Suspense fallback={<Spinner />}><MetricCharts points={points} minutes={minutes} compact /></Suspense><MemoryBar used={!unavailable && last?.memory != null ? last.memory : undefined} limit={limit} zh={zh} /><Link to="/containers/$containerId" params={{ containerId: containerID }} search={{ node: nodeID }} hash="stats" className="text-xs underline decoration-foreground/35 underline-offset-4 hover:decoration-foreground">{zh ? '查看完整统计' : 'View full statistics'}</Link><p className="text-xs text-muted-foreground">{zh ? '数据更新时间' : 'Updated'}: {last ? formatDateTime(new Date(last.time).toISOString()) : '—'}</p><span className="sr-only">{nodeID}</span></div>
}
