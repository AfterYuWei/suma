import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Copy, FolderTree, KeyRound, Link2Off, Pencil, PlugZap, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '../components/ui/loading-state'
import { ErrorState } from '../components/ui/error-state'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Checkbox } from '../components/ui/checkbox'
import { FactNotice, FactRowList } from '../components/ui/detail-facts'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Spinner } from '../components/ui/spinner'
import { StatusBadge } from '../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Textarea } from '../components/ui/textarea'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { InlineHelp } from '../components/ui/inline-help'
import { api, ApiError } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useDateTime } from '../lib/time-zone'
import { filterNodesByGroup, groupFilterID, type DockerNode, type NodeGroup } from '../lib/nodes'
import { confirmDialog, promptDialog } from '../stores/dialog'
import { toast } from '../stores/toast'
import { useUIStore } from '../stores/ui'
import { ResourceFrame } from './images'

interface TLSCredential { id: number; name: string; fingerprint: string; authorized_node_ids: string[] }
interface NodeFormValues { name: string; connection_type: 'unix' | 'tcp' | 'agent'; endpoint: string; tls_mode: 'required' | 'disabled'; tls_credential_id?: number; enabled: boolean; group_ids: number[] }
interface NodeInput extends NodeFormValues { plaintext_confirmation?: string }
interface AgentEnrollment { node_id: string; token: string; expires_at: string; public_url: string }

const blank = (groupID?: number): NodeFormValues => ({ name: '', connection_type: 'unix', endpoint: 'unix:///var/run/docker.sock', tls_mode: 'disabled', enabled: true, group_ids: groupID ? [groupID] : [] })

const connectionLabels: Record<string, string> = { unix: 'Unix Socket', tcp: 'Docker TCP', agent: 'Agent (WSS)' }

function nodeStatus(node: DockerNode, zh: boolean) {
  if (!node.enabled) return { tone: 'neutral', label: zh ? '已停用' : 'Disabled' } as const
  if (node.engine_change) return { tone: 'warning', label: zh ? '待确认' : 'Review required' } as const
  if (node.status === 'online') return { tone: 'success', label: zh ? '在线' : 'Online' } as const
  if (node.status === 'incompatible' || node.agent_enrollment?.last_error?.includes('protocol version is incompatible')) return { tone: 'critical', label: zh ? '版本不兼容' : 'Incompatible' } as const
  if (node.status === 'pairing') return { tone: 'warning', label: zh ? '配对中' : 'Pairing' } as const
  if (node.status === 'offline') return { tone: 'neutral', label: zh ? '离线' : 'Offline' } as const
  return { tone: 'neutral', label: zh ? '状态未知' : 'Unknown' } as const
}

const agentCompose = (publicURL: string, token: string) => `services:\n  suma-agent:\n    image: ghcr.io/afteryuwei/suma-agent:stable\n    container_name: suma-agent\n    restart: unless-stopped\n    environment:\n      SUMA_AGENT_SERVER_URL: ${publicURL}\n      SUMA_AGENT_TOKEN: ${token}\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock:ro\n      - suma-agent-data:/var/lib/suma-agent\nvolumes:\n  suma-agent-data:\n`

const tokenExpired = (expiresAt: string, now: number) => {
  const expires = Date.parse(expiresAt)
  return !Number.isFinite(expires) || expires <= now
}

function deletionMessage(error: Error, zh: boolean) {
  const data = error instanceof ApiError ? error.data : null
  if (zh && data && typeof data === 'object' && 'projects' in data && Array.isArray(data.projects)) {
    return `请先在以下持续交付项目中取消勾选该节点并保存：${data.projects.join('、')}`
  }
  return zh ? `删除失败：${error.message}` : `Deletion failed: ${error.message}`
}

export function NodesPage() {
  const { language } = useI18n()
  const { formatDateTime } = useDateTime()
  const { node: detailNodeID } = useSearch({ from: '/nodes' })
  const navigate = useNavigate()
  const zh = language === 'zh-CN'
  const agentURLHelp = zh ? '请通过 HTTPS 访问 SUMA，或检查 SUMA_AGENT_PUBLIC_URL 配置。' : 'Open SUMA over HTTPS or check SUMA_AGENT_PUBLIC_URL.'
  const client = useQueryClient()
  const currentGroupFilter = useUIStore((state) => state.currentGroupFilter)
  const setCurrentGroupFilter = useUIStore((state) => state.setCurrentGroupFilter)
  const [pairing, setPairing] = useState<AgentEnrollment | null>(null)
  const query = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes'), refetchInterval: pairing ? 2_000 : 15_000 })
  const groups = useQuery({ queryKey: ['node-groups'], queryFn: () => api<NodeGroup[]>('/node-groups') })
  const credentials = useQuery({ queryKey: ['docker-tls-credentials'], queryFn: () => api<TLSCredential[]>('/credentials/docker-tls') })
  const [editing, setEditing] = useState<DockerNode | null>(null)
  const [values, setValues] = useState<NodeFormValues>(() => blank())
  const [open, setOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<NodeGroup | null>(null)
  const [groupValues, setGroupValues] = useState({ name: '', description: '' })
  const [agentActionError, setAgentActionError] = useState('')
  const [formError, setFormError] = useState('')
  const [reissuing, setReissuing] = useState(false)
  const [replacementNode, setReplacementNode] = useState<DockerNode | null>(null)
  const [replacementEngineID, setReplacementEngineID] = useState('')
  const [replacementConfirmation, setReplacementConfirmation] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const hasPendingEnrollment = pairing !== null || query.data?.some((node) => node.agent_enrollment && !node.agent_enrollment.consumed_at && !tokenExpired(node.agent_enrollment.expires_at, now))
  useEffect(() => {
    if (!hasPendingEnrollment) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasPendingEnrollment])
  const save = useMutation({ mutationFn: (input: NodeInput) => api<DockerNode>(editing ? `/nodes/${editing.id}` : '/nodes', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(input) }), onSuccess: async () => { setOpen(false); toast.success(editing ? (zh ? '节点已更新' : 'Node updated') : (zh ? '节点已添加' : 'Node added')); await Promise.all([client.invalidateQueries({ queryKey: ['nodes'] }), client.invalidateQueries({ queryKey: ['node-groups'] })]) } })
  const enroll = useMutation({ mutationFn: (input: { name: string; group_ids?: number[]; node_id?: string }) => api<AgentEnrollment>('/agent-enrollments', { method: 'POST', body: JSON.stringify(input) }), onSuccess: async (value) => { setOpen(false); setPairing(value); setNow(Date.now()); await client.invalidateQueries({ queryKey: ['nodes'] }) } })
  const replaceEngine = useMutation({
    mutationFn: ({ node, engineID, confirmation }: { node: DockerNode; engineID: string; confirmation: string }) => api<AgentEnrollment>(`/nodes/${node.id}/agent/replace-engine`, { method: 'POST', body: JSON.stringify({ previous_engine_id: node.engine_id, engine_id: engineID, confirmation }) }),
    onSuccess: async (value) => { setReplacementNode(null); setAgentActionError(''); setPairing(value); setNow(Date.now()); await client.invalidateQueries({ queryKey: ['nodes'] }) },
  })
  const confirmEngine = useMutation({
    mutationFn: ({ id, change }: { id: string; change: NonNullable<DockerNode['engine_change']> }) =>
      api(`/nodes/${id}/agent/confirm-engine`, { method: 'POST', body: JSON.stringify(change) }),
    onSuccess: () => setReplacementNode(null),
    onSettled: () => client.invalidateQueries({ queryKey: ['nodes'] }),
  })
  const replacing = replaceEngine.isPending || confirmEngine.isPending
  const reviewEngine = (node: DockerNode) => {
    setOpen(false)
    setPairing(null)
    setReplacementNode(query.data?.find(item => item.id === node.id) ?? node)
    setReplacementEngineID('')
    setReplacementConfirmation('')
    replaceEngine.reset()
    confirmEngine.reset()
  }
  const reviewButton = (node: DockerNode) => (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      {zh ? '检测到 Docker 引擎变更' : 'Docker Engine changed'}
      <Button size="sm" variant="outline" onClick={() => reviewEngine(node)}>{zh ? '查看并换绑' : 'Review change'}</Button>
    </div>
  )
  const detected = replacementNode?.engine_change
  const latestNode = query.data?.find(node => node.id === replacementNode?.id)
  const stale = detected && latestNode?.engine_change?.id !== detected.id
  const saveGroup = useMutation({ mutationFn: (input: { name: string; description: string }) => api<NodeGroup>(editingGroup ? `/node-groups/${editingGroup.id}` : '/node-groups', { method: editingGroup ? 'PUT' : 'POST', body: JSON.stringify(input) }), onSuccess: async () => { setGroupOpen(false); toast.success(editingGroup ? (zh ? '分组已更新' : 'Group updated') : (zh ? '分组已创建' : 'Group created')); await Promise.all([client.invalidateQueries({ queryKey: ['node-groups'] }), client.invalidateQueries({ queryKey: ['nodes'] })]) } })
  const test = useMutation({
    mutationFn: (id: string) => api(`/nodes/${id}/test`, { method: 'POST' }),
    onSuccess: () => { toast.success(zh ? '节点连接正常' : 'Node connection succeeded'); void client.invalidateQueries({ queryKey: ['nodes'] }) },
    onError: (error) => { toast.error(zh ? '节点连接失败' : 'Node connection failed', error.message); void client.invalidateQueries({ queryKey: ['nodes'] }) },
  })
  const edit = (node: DockerNode) => { setEditing(node); setFormError(''); save.reset(); enroll.reset(); setValues({ name: node.name, connection_type: node.connection_type, endpoint: node.endpoint, tls_mode: node.tls_mode, tls_credential_id: node.tls_credential_id, enabled: node.enabled, group_ids: node.group_ids }); setOpen(true) }
  const remove = useMutation({
    mutationFn: (id: string) => api(`/nodes/${encodeURIComponent(id)}?revoke_grants=true`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success(zh ? '节点已删除' : 'Node deleted')
      await Promise.all(['nodes', 'node-groups', 'git-credentials', 'registry-credentials', 'docker-tls-credentials'].map(key => client.invalidateQueries({ queryKey: [key] })))
    },
  })
  const confirmRemoval = async (node: DockerNode) => {
    if (await confirmDialog({
      title: zh ? `删除节点 ${node.name}？` : `Delete node ${node.name}?`,
      description: zh ? '仅从 SUMA 移除该节点，不会停止主机上的容器。' : 'Removes this node from SUMA without stopping host containers.',
      details: zh
        ? ['解除该节点的凭据授权（保留凭据本体与历史记录）', '若仍被持续交付项目引用，请先取消勾选该节点']
        : ['Revokes credential grants for this node (credentials & history stay)', 'Remove it from CD targets first if referenced'],
      confirmLabel: zh ? '删除节点' : 'Delete node', danger: true,
    })) remove.mutate(node.id)
  }
  const reissue = async (nodeID: string) => {
    if (reissuing) return
    const node = query.data?.find((item) => item.id === nodeID)
    const hasActiveToken = Boolean(node?.agent_enrollment && !node.agent_enrollment.consumed_at && !tokenExpired(node.agent_enrollment.expires_at, now))
    if (node?.agent_connected_at || node?.agent_enrollment?.consumed_at) {
      if (!await confirmDialog({ title: zh ? '刷新配对令牌？' : 'Refresh pairing token?', description: zh ? '旧 Agent 凭据将立即失效并断开，需用新令牌重新部署。' : 'The old Agent credential is revoked immediately; redeploy with the new token.', confirmLabel: zh ? '刷新并重新配对' : 'Refresh and pair again', danger: true })) return
    } else if (hasActiveToken) {
      if (!await confirmDialog({ title: zh ? '轮换当前配对令牌？' : 'Rotate current pairing token?', description: zh ? '当前尚未过期的配对令牌将立即作废并生成新令牌。' : 'The current unexpired pairing token will be invalidated and replaced.', confirmLabel: zh ? '生成新令牌' : 'Generate new token' })) return
    }
    try { setReissuing(true); setAgentActionError(''); const value = await api<AgentEnrollment>(`/agent-enrollments/${nodeID}/reissue`, { method: 'POST' }); setPairing(value); setNow(Date.now()); await client.invalidateQueries({ queryKey: ['nodes'] }) } catch (error) { setAgentActionError(error instanceof ApiError && error.code === 20501 ? agentURLHelp : error instanceof Error ? error.message : String(error)) } finally { setReissuing(false) } }
  const revoke = async (node: DockerNode) => { if (!await confirmDialog({ title: zh ? `撤销 ${node.name} 的 Agent 凭据？` : `Revoke Agent for ${node.name}?`, description: zh ? 'Agent 将立即断开，重新接入需生成新令牌。' : 'The Agent disconnects immediately and requires a new token to pair again.', confirmLabel: zh ? '撤销凭据' : 'Revoke credential', danger: true })) return; try { setAgentActionError(''); await api(`/nodes/${node.id}/agent/revoke`, { method: 'POST' }); toast.success(zh ? 'Agent 凭据已撤销' : 'Agent credential revoked'); await client.invalidateQueries({ queryKey: ['nodes'] }) } catch (error) { setAgentActionError(error instanceof Error ? error.message : String(error)) } }
  const submitNode = async () => {
    setFormError('')
    const trimmedName = values.name.trim()
    const trimmedEndpoint = values.endpoint.trim()
    if (!trimmedName) {
      setFormError(zh ? '请输入节点名称。' : 'Enter a node name.')
      return
    }
    if (values.connection_type === 'unix' && !/^unix:\/\/\/.+/.test(trimmedEndpoint)) {
      setFormError(zh ? 'Unix Socket 地址必须以 unix:/// 开头（例如 unix:///var/run/docker.sock）。' : 'Unix socket endpoint must start with unix:/// (e.g. unix:///var/run/docker.sock).')
      return
    }
    if (values.connection_type === 'tcp' && !/^tcp:\/\/.+:\d+$/.test(trimmedEndpoint)) {
      setFormError(zh ? 'Docker TCP 地址格式无效（例如 tcp://10.20.0.8:2376）。' : 'Invalid Docker TCP endpoint (e.g. tcp://10.20.0.8:2376).')
      return
    }
    if (values.connection_type === 'agent' && editing?.connection_type !== 'agent') {
      enroll.mutate(editing ? { name: editing.name, node_id: editing.id } : { name: trimmedName, group_ids: values.group_ids })
      return
    }
    const normalizedValues = { ...values, name: trimmedName, endpoint: trimmedEndpoint }
    if (values.connection_type !== 'tcp' || values.tls_mode !== 'disabled') {
      save.mutate(normalizedValues)
      return
    }
    let host = ''
    try { host = new URL(trimmedEndpoint).hostname.replace(/^\[|\]$/g, '') } catch { /* The server returns the canonical endpoint validation error. */ }
    if (!host) {
      save.mutate(normalizedValues)
      return
    }
    const confirmation = await promptDialog({
      title: zh ? '确认无 TLS Docker TCP？' : 'Confirm plaintext Docker TCP?',
      description: zh
        ? `可达 ${host} Docker 端口的设备均可控制宿主机，请仅用于可信内网或 Tailscale。`
        : `Any host reaching ${host}'s Docker port gains full control. Use only on private or Tailscale networks.`,
      confirmLabel: zh ? '确认并保存' : 'Confirm and save',
      danger: true,
      input: { label: zh ? `输入 IP ${host} 确认` : `Type IP ${host} to confirm`, requiredValue: host },
    })
    if (confirmation === host) save.mutate({ ...normalizedValues, plaintext_confirmation: host })
  }
  const createNode = () => { setEditing(null); setFormError(''); save.reset(); enroll.reset(); setValues(blank(groupFilterID(currentGroupFilter) ?? undefined)); setOpen(true) }
  const createGroup = () => { saveGroup.reset(); setEditingGroup(null); setGroupValues({ name: '', description: '' }); setGroupOpen(true) }
  const editGroup = (group: NodeGroup) => { saveGroup.reset(); setEditingGroup(group); setGroupValues({ name: group.name, description: group.description }); setGroupOpen(true) }
  const removeGroup = async (group: NodeGroup) => {
    if (!await confirmDialog({ title: zh ? `删除分组 ${group.name}？` : `Delete group ${group.name}?`, description: zh ? `仅解除 ${group.node_count} 个节点的分组归属，不会删除节点。` : `Detaches ${group.node_count} nodes without deleting them.`, confirmLabel: zh ? '删除分组' : 'Delete group', danger: true })) return
    await api(`/node-groups/${group.id}`, { method: 'DELETE' })
    if (currentGroupFilter === `group:${group.id}`) setCurrentGroupFilter('all')
    toast.success(zh ? '分组已删除' : 'Group deleted')
    await Promise.all([client.invalidateQueries({ queryKey: ['node-groups'] }), client.invalidateQueries({ queryKey: ['nodes'] })])
  }
  const update = (patch: Partial<NodeFormValues>) => { setFormError(''); setValues((previous) => ({ ...previous, ...patch })) }
  const tcp = values.connection_type === 'tcp'
  const pairingExpired = pairing !== null && tokenExpired(pairing.expires_at, now)
  const pairingNode = pairing && query.data?.find((node) => node.id === pairing.node_id)
  const pairingUsed = Boolean(pairingNode?.agent_enrollment?.consumed_at)
  const pairingConnected = pairing !== null && pairingNode?.connection_type === 'agent' && pairingNode.status === 'online' && pairingNode.agent_connected_at && Date.parse(pairingNode.agent_connected_at) >= Date.parse(pairing.expires_at) - 10 * 60_000
  const detailNode = query.data?.find(node => node.id === detailNodeID)
  const detailStatus = detailNode && nodeStatus(detailNode, zh)
  const filteredNodes = filterNodesByGroup(query.data ?? [], currentGroupFilter)
  const pagination = useListPagination(filteredNodes)

  return <ResourceFrame title={zh ? 'Docker 节点' : 'Docker nodes'} action={<Button onClick={createNode}><Plus />{zh ? '添加节点' : 'Add node'}</Button>}>
    <section className="section-surface mb-4 flex flex-col gap-3" aria-labelledby="node-groups-heading">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <FolderTree className="size-4 text-muted-foreground" />
          <h2 id="node-groups-heading" className="text-sm font-medium">{zh ? '节点分组' : 'Node groups'}</h2>
          <InlineHelp label={zh ? '节点分组' : 'node groups'}>{zh ? '按分组筛选节点列表，不影响当前已选操作节点。' : 'Filters the node list without changing the active Docker node.'}</InlineHelp>
        </div>
        <Button variant="outline" size="sm" onClick={createGroup}><Plus />{zh ? '新建分组' : 'New group'}</Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button variant={currentGroupFilter === 'all' ? 'secondary' : 'ghost'} size="sm" onClick={() => setCurrentGroupFilter('all')}>{zh ? '全部' : 'All'} · {(query.data ?? []).length}</Button>
        {(groups.data ?? []).map((group) => <div key={group.id} className="flex items-center rounded-md bg-card">
          <Button variant={currentGroupFilter === `group:${group.id}` ? 'secondary' : 'ghost'} size="sm" className={group.is_default ? undefined : 'rounded-r-none'} onClick={() => setCurrentGroupFilter(`group:${group.id}`)}>{group.name} · {group.node_count}</Button>
          {!group.is_default && <>
            <TooltipHint content={zh ? '编辑分组' : 'Edit group'}><Button variant="ghost" size="icon-sm" className="rounded-none text-muted-foreground hover:text-foreground" aria-label={zh ? '编辑分组' : 'Edit group'} onClick={() => editGroup(group)}><Pencil /></Button></TooltipHint>
            <TooltipHint content={zh ? '删除分组' : 'Delete group'}><Button variant="ghost" size="icon-sm" className="rounded-l-none text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={zh ? '删除分组' : 'Delete group'} onClick={() => void removeGroup(group)}><Trash2 /></Button></TooltipHint>
          </>}
        </div>)}
      </div>
    </section>
    {agentActionError && <Alert variant="destructive" className="mb-4"><AlertDescription>{agentActionError}</AlertDescription></Alert>}
    {query.isPending
      ? <LoadingState compact rows={4} label={zh ? '正在加载节点' : 'Loading nodes'} />
      : (
          <><ListShell><Table>
            <TableHeader>
              <TableRow>
                <TableHead>{zh ? '节点' : 'Node'}</TableHead>
                <TableHead className="w-44">{zh ? '连接' : 'Connection'}</TableHead>
                <TableHead className="min-w-40">{zh ? '分组' : 'Groups'}</TableHead>
                <TableHead className="w-28">{zh ? '状态' : 'Status'}</TableHead>
                <TableHead className="w-40 text-right">{zh ? '操作' : 'Actions'}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredNodes.length === 0 && (
                <TableRow><TableCell colSpan={5} className="h-24 text-center text-muted-foreground">{zh ? '当前分组筛选下暂无节点' : 'No nodes match the current group filter'}</TableCell></TableRow>
              )}
              {pagination.items.map((node) => (
                <TableRow key={node.id}>
                  <TableCell className="max-w-80 whitespace-normal">
                    <Link to="/nodes" search={{ node: node.id }} className="font-medium hover:underline">{node.name}</Link>
                    <TooltipHint content={node.endpoint}><span className="block truncate text-xs text-muted-foreground">{node.connection_type === 'agent' ? (zh ? '主动连接到 SUMA' : 'Outbound connection to SUMA') : node.endpoint}{node.agent_version ? ` · ${node.agent_version}` : ''}</span></TooltipHint>
                    {remove.isError && remove.variables === node.id && <div role="alert" className="mt-1 whitespace-normal break-words text-xs text-destructive">
                      {deletionMessage(remove.error, zh)}
                    </div>}
                    {node.engine_change ? reviewButton(node) : confirmEngine.isSuccess && confirmEngine.variables.id === node.id && node.status === 'offline' && !node.last_error && !node.agent_enrollment?.last_error ? (
                      <div role="status" className="mt-1 text-xs text-muted-foreground">{zh ? '已换绑，等待 Agent 自动重连' : 'Engine updated. Waiting for the Agent to reconnect.'}</div>
                    ) : <>
                      {node.last_error && <div className="mt-0.5 text-xs break-all text-destructive">{node.last_error}</div>}
                      {node.agent_enrollment && (!node.agent_enrollment.consumed_at || (!node.agent_connected_at && node.status !== 'online')) && <div className={cn('mt-0.5 text-xs', !node.agent_enrollment.consumed_at && tokenExpired(node.agent_enrollment.expires_at, now) ? 'text-destructive' : 'text-muted-foreground')}>{node.agent_enrollment.consumed_at ? (zh ? '配对完成，等待 Agent 连接' : 'Paired; waiting for the Agent to connect') : tokenExpired(node.agent_enrollment.expires_at, now) ? (zh ? '配对令牌已过期；请刷新后再配对' : 'Pairing token expired; refresh it to pair') : (zh ? '等待 Agent 使用令牌' : 'Waiting for Agent to use the token')}</div>}
                      {node.agent_enrollment?.last_error && <div className="mt-0.5 text-xs break-all text-destructive">{node.agent_enrollment.last_error}</div>}
                    </>}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="font-mono text-xs">{node.connection_type.toUpperCase()}</Badge>
                      <Badge variant="outline" className="text-xs">{node.connection_type === 'agent' ? 'WSS' : node.tls_mode === 'required' ? 'mTLS' : 'PLAIN'}</Badge>
                    </div>
                  </TableCell>
                  <TableCell><div className="flex flex-wrap gap-1">{node.group_ids.length === 0 ? <span className="text-xs text-muted-foreground">{zh ? '未分组' : 'No group'}</span> : node.group_ids.map((id) => { const group = groups.data?.find((item) => item.id === id); return <Badge key={id} variant="secondary" className="text-xs">{group?.name ?? `#${id}`}</Badge> })}</div></TableCell>
                  <TableCell><StatusBadge tone={nodeStatus(node, zh).tone}>{nodeStatus(node, zh).label}</StatusBadge></TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-0.5">
                      <TooltipHint content={zh ? '测试连接' : 'Test connection'}><Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={zh ? '测试连接' : 'Test connection'}
                        disabled={test.isPending && test.variables === node.id}
                        onClick={() => test.mutate(node.id)}
                      >{test.isPending && test.variables === node.id ? <Spinner /> : <PlugZap />}</Button></TooltipHint>
                      {(node.connection_type === 'agent' || node.agent_enrollment) && <><TooltipHint content={zh ? '刷新配对令牌' : 'Refresh pairing token'}><Button variant="ghost" size="icon-sm" disabled={reissuing} aria-label={zh ? '手动刷新配对令牌' : 'Refresh pairing token manually'} onClick={() => void reissue(node.id)}><KeyRound /></Button></TooltipHint>{node.connection_type === 'agent' && <TooltipHint content={zh ? '撤销 Agent' : 'Revoke Agent'}><Button variant="ghost" size="icon-sm" aria-label={zh ? '撤销 Agent' : 'Revoke Agent'} onClick={() => void revoke(node)}><Link2Off /></Button></TooltipHint>}</>}
                      <TooltipHint content={zh ? '编辑' : 'Edit'}><Button variant="ghost" size="icon-sm" aria-label={zh ? '编辑' : 'Edit'} onClick={() => edit(node)}><Pencil /></Button></TooltipHint>
                      <TooltipHint content={zh ? '删除' : 'Delete'}><Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        disabled={node.id === 'local' || remove.isPending}
                        aria-label={zh ? '删除' : 'Delete'}
                        onClick={() => void confirmRemoval(node)}
                      ><Trash2 /></Button></TooltipHint>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table></ListShell><ListPagination {...pagination} zh={zh} /></>
        )}

    <Dialog open={groupOpen} onOpenChange={setGroupOpen}>
      {groupOpen && <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{editingGroup ? (zh ? '编辑分组' : 'Edit group') : (zh ? '新建分组' : 'New group')}</DialogTitle></DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); saveGroup.mutate(groupValues) }} className="flex flex-col gap-4">
          <div className="grid gap-1.5"><Label htmlFor="group-name">{zh ? '名称' : 'Name'}</Label><Input id="group-name" required maxLength={128} value={groupValues.name} onChange={(event) => setGroupValues((current) => ({ ...current, name: event.target.value }))} /></div>
          <div className="grid gap-1.5"><Label htmlFor="group-description">{zh ? '描述（可选）' : 'Description (optional)'}</Label><Textarea id="group-description" maxLength={512} rows={4} value={groupValues.description} onChange={(event) => setGroupValues((current) => ({ ...current, description: event.target.value }))} /></div>
          {saveGroup.isError && <Alert variant="destructive"><AlertDescription>{saveGroup.error.message}</AlertDescription></Alert>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setGroupOpen(false)}>{zh ? '取消' : 'Cancel'}</Button><Button type="submit" disabled={saveGroup.isPending}>{saveGroup.isPending && <Spinner />}{zh ? '保存分组' : 'Save group'}</Button></DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>

    <Dialog open={open} onOpenChange={(next) => setOpen(next)} disablePointerDismissal>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle>{editing ? (zh ? '编辑节点' : 'Edit node') : (zh ? '添加节点' : 'Add node')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); void submitNode() }} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
          <div className="grid gap-1.5">
            <Label htmlFor="node-name">{zh ? '节点名称' : 'Node name'}</Label>
            <Input id="node-name" required value={values.name} onChange={(event) => update({ name: event.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <div className="flex items-center gap-1">
              <Label htmlFor="node-connection">{zh ? '连接方式' : 'Connection type'}</Label>
              <InlineHelp label={zh ? '节点连接' : 'node connection'}>{values.connection_type === 'agent'
                ? (zh ? '保存后生成 10 分钟内有效的配对令牌。Agent 主动连接，配对时校验 Engine 身份。' : 'Saving creates a pairing token valid for 10 minutes. The Agent connects outbound and verifies the Engine identity during pairing.')
                : (zh ? '保存前会连接并校验 Engine 身份。' : 'SUMA connects and verifies the Engine identity before saving.')}</InlineHelp>
            </div>
            <Select<'unix' | 'tcp' | 'agent'> value={values.connection_type} onValueChange={(next) => { if (next === null) return; const isTCP = next === 'tcp'; update({ connection_type: next, endpoint: next === 'agent' ? (editing?.connection_type === 'agent' ? editing.endpoint : '') : isTCP ? 'tcp://docker.example.com:2376' : 'unix:///var/run/docker.sock', tls_mode: isTCP ? 'required' : 'disabled', tls_credential_id: undefined }) }}>
              <SelectTrigger id="node-connection" aria-label={zh ? '连接方式' : 'Connection type'} className="w-full min-w-0"><SelectValue>{connectionLabels[values.connection_type]}</SelectValue></SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value="unix">Unix Socket</SelectItem>
                  <SelectItem value="tcp">Docker TCP</SelectItem>
                  <SelectItem value="agent">Agent (WSS)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          {values.connection_type !== 'agent' && <div className="grid gap-1.5">
            <Label htmlFor="node-endpoint">Endpoint</Label>
            <Input id="node-endpoint" required value={values.endpoint} onChange={(event) => update({ endpoint: event.target.value })} />
          </div>}
          {editing?.connection_type === 'agent' && values.connection_type === 'agent' && editing.engine_id && <Button type="button" variant="outline" onClick={() => reviewEngine(editing)}>{zh ? '迁移服务器 / 更换 Docker Engine' : 'Migrate server / replace Docker Engine'}</Button>}
          {tcp && <>
            <div className="grid gap-1.5">
              <Label>TLS</Label>
              <Select<'required' | 'disabled'> value={values.tls_mode} onValueChange={(next) => { if (next !== null) update({ tls_mode: next }) }}>
                <SelectTrigger aria-label="TLS" className="w-full min-w-0"><SelectValue><span className="truncate">{values.tls_mode === 'required' ? `mTLS (${zh ? '推荐' : 'recommended'})` : (zh ? '无 TLS（内网或 Tailscale）' : 'No TLS (private network or Tailscale)')}</span></SelectValue></SelectTrigger>
                <SelectContent align="start" alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value="required">{`mTLS (${zh ? '推荐' : 'recommended'})`}</SelectItem>
                    <SelectItem value="disabled"><span className="whitespace-normal">{zh ? '无 TLS（内网或 Tailscale）' : 'No TLS (private network or Tailscale)'}</span></SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            {values.tls_mode === 'required' && (
              <div className="grid gap-1.5">
                <Label htmlFor="node-tls-credential">{zh ? 'Docker TLS 凭据' : 'Docker TLS credential'}</Label>
                <Select<number> value={values.tls_credential_id ?? null} onValueChange={(next) => update({ tls_credential_id: next === null ? undefined : next })}>
                  <SelectTrigger id="node-tls-credential" className="w-full min-w-0"><SelectValue>{(selected: number | null) => <span className="truncate">{selected == null ? (zh ? '选择凭据' : 'Choose credential') : (() => { const credential = credentials.data?.find((item) => item.id === selected); return credential ? `${credential.name} · ${credential.fingerprint}` : String(selected) })()}</span>}</SelectValue></SelectTrigger>
                  <SelectContent align="start" alignItemWithTrigger={false}>
                    <SelectGroup>
                      {(credentials.data ?? []).map((credential) => (
                        <SelectItem key={credential.id} value={credential.id}><span className="whitespace-normal break-all">{`${credential.name} · ${credential.fingerprint}`}</span></SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            )}
          </>}
          <div className="grid gap-2">
            <Label>{zh ? '所属分组（可多选）' : 'Groups (multiple allowed)'}</Label>
            <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-md bg-surface p-3">
              {(groups.data ?? []).length === 0 ? <p className="text-xs text-muted-foreground">{zh ? '暂无分组' : 'No groups'}</p> : (groups.data ?? []).map((group) => <label key={group.id} className="flex cursor-pointer items-start gap-2">
                <Checkbox checked={values.group_ids.includes(group.id)} onCheckedChange={(checked) => update({ group_ids: checked ? [...values.group_ids, group.id] : values.group_ids.filter((id) => id !== group.id) })} className="mt-0.5" />
                <span className="min-w-0"><span className="block truncate text-sm">{group.name}</span>{group.description && <span className="block truncate text-xs text-muted-foreground">{group.description}</span>}</span>
              </label>)}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={values.enabled} onCheckedChange={(checked) => update({ enabled: Boolean(checked) })} />
            {zh ? '启用节点' : 'Enable node'}
          </label>
          {(formError || save.isError || enroll.isError) && <Alert variant="destructive"><AlertDescription>{formError || (enroll.error instanceof ApiError && enroll.error.code === 20501 ? agentURLHelp : save.error?.message ?? enroll.error?.message)}</AlertDescription></Alert>}
          </div>
          <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 bg-surface px-4 py-3 sm:px-6">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>{zh ? '取消' : 'Cancel'}</Button>
            <Button type="submit" disabled={save.isPending || enroll.isPending}>{(save.isPending || enroll.isPending) && <Spinner className="size-4" />}{values.connection_type === 'agent' && editing?.connection_type !== 'agent' ? (zh ? '生成配对令牌' : 'Create pairing token') : (zh ? '保存节点' : 'Save node')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <Dialog open={replacementNode !== null} onOpenChange={next => { if (!next && !replacing) setReplacementNode(null) }}>
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{zh ? '更换 Docker Engine' : 'Replace Docker Engine'}</DialogTitle></DialogHeader>
        {replacementNode && <>
          <div className="break-all"><strong>{replacementNode.name}</strong> <span className="text-xs text-muted-foreground">{replacementNode.id}</span></div>
          <dl className="grid gap-3 rounded-lg bg-muted p-3">
            <div><dt className="text-xs text-muted-foreground">{zh ? '当前 Engine ID' : 'Current Engine ID'}</dt>
              <dd className="select-all break-words font-mono text-xs sm:text-sm">{replacementNode.engine_id}</dd></div>
            {detected && <div><dt className="text-xs text-muted-foreground">{zh ? 'Agent 检测到的新 Engine ID' : 'New Engine ID detected by Agent'}</dt>
              <dd className="select-all break-words font-mono text-xs sm:text-sm font-medium">{detected.engine_id}</dd></div>}
          </dl>
          <p className="text-xs text-muted-foreground">{zh ? '将保留分组、项目关联、凭据授权和历史记录；业务数据不会自动迁移。' : 'Retains groups, project links, credential grants and history. Data is not migrated.'}</p>
          {detected ? <>
            <p className="text-xs text-muted-foreground">{zh ? '仅在重装或迁移该主机后确认，Agent 会自动重连。' : 'Confirm only after reinstalling or migrating this host; Agent reconnects automatically.'}</p>
            {(stale || confirmEngine.isError) && <Alert variant="destructive"><AlertDescription>{stale ? (zh ? '连接信息已变化，请关闭后重新查看。' : 'Connection changed. Close and review again.') : confirmEngine.error?.message}</AlertDescription></Alert>}
            <DialogFooter>
              <Button variant="outline" disabled={replacing} onClick={() => setReplacementNode(null)}>{zh ? '取消' : 'Cancel'}</Button>
              <Button disabled={replacing || stale} onClick={() => confirmEngine.mutate({ id: replacementNode.id, change: detected })}>{replacing && <Spinner />}{zh ? '确认换绑' : 'Confirm change'}</Button>
            </DialogFooter>
          </> : latestNode?.engine_change ? reviewButton(latestNode) : <form className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" onSubmit={event => {
            event.preventDefault()
            if (!replacing) replaceEngine.mutate({ node: replacementNode, engineID: replacementEngineID.trim(), confirmation: replacementConfirmation })
          }}>
            <p className="text-muted-foreground">{zh ? '尚未检测到新引擎。手动换绑会撤销原凭据，需要用新令牌重新部署 Agent。' : 'No new Engine detected. Manual replacement revokes the credential and requires redeploying the Agent with a new token.'}</p>
            <div className="grid gap-1.5">
              <Label htmlFor="replacement-engine">{zh ? '新主机的 Engine ID' : 'New host Engine ID'}</Label>
              <Input id="replacement-engine" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9:._\-]*" autoComplete="off" value={replacementEngineID} onChange={(event) => setReplacementEngineID(event.target.value)} disabled={replaceEngine.isPending} className="font-mono" />
              <p className="text-xs text-muted-foreground">{zh ? '在新主机上运行以下命令；如使用自定义 Docker socket，请替换路径。' : 'Run this on the new host. Replace the path if using a custom Docker socket.'}</p>
              <pre className="whitespace-pre-wrap break-all rounded-md bg-surface p-3 text-xs"><code>{"docker -H unix:///var/run/docker.sock info --format '{{.ID}}'"}</code></pre>
              <p className="text-xs text-muted-foreground">{zh ? '只有 Engine ID 与填写值一致的 Agent 才能上线。填错后可重新执行更换操作修正。' : 'Only an Agent with this Engine ID can go online. If entered incorrectly, repeat this operation with the correct ID.'}</p>
            </div>
            <div className="grid gap-1.5"><Label htmlFor="replacement-confirmation">{zh ? `输入节点名 ${replacementNode.name} 以确认` : `Enter node name ${replacementNode.name} to confirm`}</Label><Input id="replacement-confirmation" required autoComplete="off" value={replacementConfirmation} onChange={(event) => setReplacementConfirmation(event.target.value)} disabled={replaceEngine.isPending} /></div>
            {replaceEngine.isError && <Alert variant="destructive"><AlertDescription>{replaceEngine.error instanceof ApiError && replaceEngine.error.code === 20501 ? agentURLHelp : replaceEngine.error.message}</AlertDescription></Alert>}
            <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={replaceEngine.isPending} onClick={() => setReplacementNode(null)}>{zh ? '取消' : 'Cancel'}</Button><Button type="submit" variant="destructive" disabled={replaceEngine.isPending || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(replacementEngineID.trim()) || replacementEngineID.trim() === replacementNode.engine_id || replacementConfirmation !== replacementNode.name}>{replaceEngine.isPending && <Spinner className="size-4" />}{zh ? '确认更换并生成令牌' : 'Replace and create token'}</Button></div>
          </form>}
        </>}
      </DialogContent>
    </Dialog>
    <Dialog open={detailNodeID !== undefined} onOpenChange={open => { if (!open) void navigate({ to: '/nodes', search: {}, replace: true }) }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[480px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle>{detailNode?.name ?? (zh ? '节点信息' : 'Node information')}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-6">
          {query.isPending ? <LoadingState rows={3} label={zh ? '正在加载节点' : 'Loading node'} /> : query.isError && !detailNode
            ? <><ErrorState description={query.error.message} /><Button variant="outline" size="sm" onClick={() => void query.refetch()}>{zh ? '重试' : 'Retry'}</Button></>
            : !detailNode || !detailStatus ? <ErrorState description={zh ? '找不到目标 Docker 节点。' : 'The target Docker node was not found.'} />
            : <>
              <div className="space-y-3 rounded-md bg-surface p-3 text-sm">
                <StatusBadge tone={detailStatus.tone}>{detailStatus.label}</StatusBadge>
                <FactRowList entries={[
                  { label: zh ? '连接方式' : 'Connection type', value: connectionLabels[detailNode.connection_type] },
                  { label: zh ? '节点 ID' : 'Node ID', value: detailNode.id, mono: true },
                  { label: zh ? '引擎版本' : 'Engine version', value: detailNode.engine_version || '—', mono: true },
                  { label: zh ? '探测延迟' : 'Latency', value: detailNode.status === 'online' && detailNode.last_latency_ms != null ? `${detailNode.last_latency_ms} ms` : '—', mono: true },
                  { label: zh ? '最后检查' : 'Last checked', value: detailNode.last_checked_at ? formatDateTime(detailNode.last_checked_at) : '—' },
                ]} />
                {detailNode.engine_change ? reviewButton(detailNode) : (detailNode.last_error || detailNode.agent_enrollment?.last_error) && <FactNotice tone="critical">{detailNode.last_error || detailNode.agent_enrollment?.last_error}</FactNotice>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={!detailNode.enabled || test.isPending} onClick={() => test.mutate(detailNode.id)}>{test.isPending && test.variables === detailNode.id && <Spinner />}{zh ? '测试连接' : 'Test connection'}</Button>
                {detailNode.enabled && detailNode.status === 'online' && <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/containers" search={{ node: detailNode.id }} />}>{zh ? '查看此节点容器' : 'View containers on this node'}</Button>}
              </div>
              {test.isError && test.variables === detailNode.id && <ErrorState description={test.error.message} />}
            </>}
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={pairing !== null} onOpenChange={(next) => { if (!next) setPairing(null) }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[620px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle>{zh ? 'Agent 配对' : 'Agent pairing'}</DialogTitle>
          <DialogDescription>{zh ? '令牌仅显示一次，10 分钟内单次有效；配对后凭据长期保存在数据卷中。请勿提交含令牌的文件到仓库。' : 'Token is shown once and valid for 10 minutes (single use). Paired credentials persist in the data volume. Never commit tokens.'}</DialogDescription>
        </DialogHeader>
        {pairing && <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-6">
          <p className="text-xs text-muted-foreground">{zh ? `连接地址：${pairing.public_url}（需远端主机可达且信任 HTTPS 证书）` : `Endpoint: ${pairing.public_url} (must be reachable with a trusted HTTPS certificate)`}</p>
          <div className="grid gap-1.5"><Label htmlFor="pairing-node-id">{zh ? '节点 ID' : 'Node ID'}</Label><Input id="pairing-node-id" aria-label={zh ? '节点 ID' : 'Node ID'} readOnly value={pairing.node_id} /></div>
          {pairingNode?.engine_change ? reviewButton(pairingNode) : pairingConnected ? <Alert><AlertDescription>{zh ? 'Agent 已上线，请保留 suma-agent-data 卷；现在可移除 Compose 中的 SUMA_AGENT_TOKEN。' : 'Agent is online. Keep the suma-agent-data volume; you can now remove SUMA_AGENT_TOKEN.'}</AlertDescription></Alert> : pairingUsed ? <Alert><AlertDescription>{zh ? '令牌已使用，等待 Agent 连入；请检查网络与 HTTPS 证书。' : 'Token used; waiting for Agent to connect. Check network and HTTPS certificate.'}</AlertDescription></Alert> : pairingExpired ? <Alert variant="destructive"><AlertDescription>{zh ? '配对令牌已过期，请刷新令牌后再部署。' : 'Pairing token expired. Refresh before deploying.'}</AlertDescription></Alert> : <>
            <div className="grid gap-1.5"><Label htmlFor="pairing-token">{zh ? '配对令牌' : 'Pairing token'}</Label><div className="flex gap-2"><Input id="pairing-token" aria-label={zh ? '配对令牌' : 'Pairing token'} readOnly value={pairing.token} className="font-mono" /><Button type="button" variant="outline" onClick={() => { void navigator.clipboard.writeText(pairing.token); toast.success(zh ? '已复制配对令牌' : 'Pairing token copied') }}><Copy />{zh ? '复制' : 'Copy'}</Button></div></div>
            <div className="grid gap-1.5"><Label>docker-compose.yml</Label><pre className="overflow-x-auto rounded-md bg-surface p-3 text-xs">{agentCompose(pairing.public_url, pairing.token)}</pre><Button type="button" variant="outline" onClick={() => { void navigator.clipboard.writeText(agentCompose(pairing.public_url, pairing.token)); toast.success(zh ? '已复制 Compose 配置' : 'Compose copied') }}><Copy />{zh ? '复制 Compose' : 'Copy Compose'}</Button></div>
          </>}
          {agentActionError && <Alert variant="destructive"><AlertDescription>{agentActionError}</AlertDescription></Alert>}
          {!pairingNode?.engine_change && pairingNode?.agent_enrollment?.last_error && <Alert variant="destructive"><AlertDescription>{pairingNode.agent_enrollment.last_error}</AlertDescription></Alert>}
          {pairingConnected && pairingNode.enabled && <Button className="self-start" nativeButton={false} render={<Link to="/containers" search={{ node: pairing.node_id }} />}>{zh ? '查看此节点容器' : 'View containers on this node'}</Button>}
          {!pairingConnected && !pairingNode?.engine_change && <Button type="button" variant="outline" disabled={reissuing} onClick={() => void reissue(pairing.node_id)}>{reissuing && <Spinner className="size-4" />}<RefreshCw />{zh ? '手动刷新令牌' : 'Refresh token manually'}</Button>}
          <p className="text-xs text-muted-foreground">{zh ? '提示：只读挂载 docker.sock 仍具备节点控制权，生产环境请固定镜像版本。' : 'Note: a read-only docker.sock mount still grants node control. Pin the image version in production.'}</p>
        </div>}
      </DialogContent>
    </Dialog>
  </ResourceFrame>
}
