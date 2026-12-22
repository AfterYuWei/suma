import { useDateTime } from '../lib/time-zone'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { Button } from '../components/ui/button'
import { EmptyState } from '../components/ui/empty-state'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../components/ui/input-group'
import { LoadingState } from '../components/ui/loading-state'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { ResourceFrame } from '../components/ui/resource-frame'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { StatusBadge } from '../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import type { User } from '../features/auth/types'
import { api } from '../lib/api'
import { displayDockerId } from '../lib/docker-id'
import { useI18n } from '../lib/i18n'
import { nodePath } from '../lib/nodes'
import { useUIStore } from '../stores/ui'

interface Audit { id: number; scope: 'control_plane' | 'node'; node_id?: string; node_name?: string; user_id?: number; username?: string; action: string; resource_type: string; resource_name: string; ip: string; result: string; created_at: string; source?: string; task_id?: string; details?: string }

function auditResultLabel(result: string, zh: boolean) {
  if (!zh) return result
  return ({ success: '成功', failed: '失败', denied: '已拒绝' } as Record<string, string>)[result] ?? result
}

export function AuditLogsPage() {
  const { formatDateTime } = useDateTime()

  const nodeID = useUIStore((state) => state.currentNodeID)
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const [scope, setScope] = useState<'current' | 'control_plane' | 'all'>('all')
  const [resultFilter, setResultFilter] = useState<'all' | 'success' | 'failed'>('all')
  const [timeWindow, setTimeWindow] = useState<'all' | '24h' | '7d' | '30d'>('all')
  const [filter, setFilter] = useState('')
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<User>('/auth/session') })
  const containersQuery = useQuery({ queryKey: ['containers', nodeID], queryFn: () => api<{ id: string; name: string }[]>(nodePath(nodeID, '/containers')) })
  const containerNames = new Map((containersQuery.data ?? []).map((item) => [item.id, item.name]))
  const query = useQuery({ queryKey: ['audit-logs', scope, nodeID], queryFn: () => api<Audit[]>(scope === 'current' ? nodePath(nodeID, '/audit-logs') : `/audit-logs?scope=${scope}`), refetchInterval: 5000 })
  const allRows = query.data ?? []
  const term = filter.trim().toLowerCase()
  const cutoff = timeWindow === 'all' ? 0 : Date.now() - ({ '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 }[timeWindow])
  const rows = allRows.filter((row) => {
    if (resultFilter === 'success' && row.result !== 'success') return false
    if (resultFilter === 'failed' && row.result === 'success') return false
    if (cutoff > 0 && Date.parse(row.created_at) < cutoff) return false
    if (!term) return true
    const actor = row.username || (row.user_id && session.data?.id === row.user_id ? (session.data.nickname || session.data.username) : '')
    const resolvedContainer = row.resource_type === 'container' ? (containerNames.get(row.resource_name) ?? '') : ''
    return `${row.action} ${row.resource_type} ${row.resource_name} ${resolvedContainer} ${row.node_name ?? ''} ${row.node_id ?? ''} ${row.ip ?? ''} ${row.details ?? ''} ${actor}`.toLowerCase().includes(term)
  })
  const pagination = useListPagination(rows, `${scope}:${resultFilter}:${timeWindow}:${term}`)

  const scopeItems = [
    { value: 'all', label: zh ? '全部范围' : 'All scopes' },
    { value: 'current', label: zh ? '当前节点' : 'Current node' },
    { value: 'control_plane', label: zh ? '控制平面' : 'Control plane' },
  ]
  const timeWindowItems = [
    { value: 'all', label: zh ? '全部时间' : 'All time' },
    { value: '24h', label: zh ? '最近 24 小时' : 'Last 24h' },
    { value: '7d', label: zh ? '最近 7 天' : 'Last 7 days' },
    { value: '30d', label: zh ? '最近 30 天' : 'Last 30 days' },
  ]

  const toolbar = <div className="flex w-full flex-wrap items-center gap-2">
    <div className="flex flex-wrap gap-1">
      {([['all', zh ? '全部结果' : 'All results'], ['success', zh ? '成功' : 'Success'], ['failed', zh ? '失败 / 拒绝' : 'Failed / denied']] as const).map(([value, label]) => (
        <Button key={value} size="sm" variant={resultFilter === value ? 'secondary' : 'ghost'} onClick={() => setResultFilter(value)}>{label}</Button>
      ))}
    </div>
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <Select items={timeWindowItems} value={timeWindow} onValueChange={(value) => { if (value) setTimeWindow(value as typeof timeWindow) }}>
        <SelectTrigger size="sm" className="w-32" aria-label={zh ? '时间范围' : 'Time range'}><SelectValue /></SelectTrigger>
        <SelectContent align="end">
          {timeWindowItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select items={scopeItems} value={scope} onValueChange={(value) => { if (value) setScope(value as typeof scope) }}>
        <SelectTrigger size="sm" className="w-32" aria-label={zh ? '审计范围' : 'Audit scope'}><SelectValue /></SelectTrigger>
        <SelectContent align="end">
          {scopeItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <InputGroup className="w-52 sm:w-64">
        <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
        <InputGroupInput value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={zh ? '搜索操作、资源、节点或 IP…' : 'Search action, resource, node or IP…'} aria-label={zh ? '筛选审计日志' : 'Filter audit logs'} />
        {!!filter && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={zh ? '清空筛选' : 'Clear filter'} onClick={() => setFilter('')}><X /></InputGroupButton></InputGroupAddon>}
      </InputGroup>
    </div>
  </div>

  return (
    <ResourceFrame title={t('auditLogs')}>
      <div className="flex w-full flex-col gap-4">
        {toolbar}
        {query.isPending
          ? <LoadingState compact label={zh ? '正在加载审计日志' : 'Loading audit logs'} />
          : rows.length === 0
            ? <EmptyState icon={<Search />} title={allRows.length > 0 ? (zh ? '没有匹配的审计记录' : 'No matching audit records') : (zh ? '暂无审计记录' : 'No audit records')} />
            : (
              <>
                <ListShell><Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-44">{zh ? '时间' : 'Time'}</TableHead>
                      {scope !== 'current' && <TableHead>{zh ? '作用域 / 节点' : 'Scope / node'}</TableHead>}
                      <TableHead>{zh ? '操作' : 'Action'}</TableHead>
                      <TableHead>{zh ? '资源' : 'Resource'}</TableHead>
                      <TableHead className="w-28">{zh ? '结果' : 'Result'}</TableHead>
                      <TableHead className="w-40">IP</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagination.items.map((row) => {
                      const actor = row.username
                        || (row.user_id && session.data?.id === row.user_id ? (session.data.nickname || session.data.username) : undefined)
                        || (row.user_id ? `${zh ? '用户' : 'user'} #${row.user_id}` : row.source === 'chat' ? (zh ? '访客' : 'guest') : '—')
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(row.created_at)}</TableCell>
                          {scope !== 'current' && <TableCell><div>{row.scope === 'control_plane' ? (zh ? '控制平面' : 'Control plane') : (zh ? '节点' : 'Node')}</div>{row.node_id && <div className="text-xs text-muted-foreground">{row.node_name || row.node_id}</div>}</TableCell>}
                          <TableCell><div className="font-mono text-xs font-medium">{row.action}</div><div className="text-xs text-muted-foreground">{row.source || 'site'} · {actor}</div></TableCell>
                          <TableCell className="max-w-md break-words"><div>{`${row.resource_type} · `}<span className="font-mono text-xs">{row.resource_type === 'container' ? (containerNames.get(row.resource_name) ? `${containerNames.get(row.resource_name)} (${displayDockerId(row.resource_name)})` : displayDockerId(row.resource_name)) : row.resource_name}</span></div>{row.task_id && <Link to="/tasks" hash={row.task_id} className="text-xs underline">{zh ? '查看任务' : 'View task'}</Link>}{row.details && <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">{zh ? '审计详情' : 'Audit details'}</summary><p className="mt-1 whitespace-pre-wrap break-all font-mono">{row.details}</p></details>}</TableCell>
                          <TableCell>
                            <StatusBadge tone={row.result === 'success' ? 'success' : row.result === 'failed' || row.result === 'denied' ? 'critical' : 'neutral'}>{auditResultLabel(row.result, zh)}</StatusBadge>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{row.ip || '—'}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table></ListShell>
                <ListPagination {...pagination} zh={zh} />
              </>
            )}
      </div>
    </ResourceFrame>
  )
}
