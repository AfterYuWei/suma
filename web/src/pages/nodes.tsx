import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  ArrowRightLeft,
  Copy,
  FolderTree,
  KeyRound,
  Link2Off,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { LoadingState } from '../components/ui/loading-state'
import { ErrorState } from '../components/ui/error-state'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Checkbox } from '../components/ui/checkbox'
import { FactNotice, FactRowList } from '../components/ui/detail-facts'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Spinner } from '../components/ui/spinner'
import { StatusBadge } from '../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'
import { Textarea } from '../components/ui/textarea'
import { TooltipHint } from '../components/ui/tooltip-hint'
import { InlineHelp } from '../components/ui/inline-help'
import { api, ApiError } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useDateTime } from '../lib/time-zone'
import {
  filterNodesByGroup,
  formatNodeError,
  groupFilterID,
  isAllowedPlaintextTCPHost,
  type DockerNode,
  type NodeGroup,
} from '../lib/nodes'
import { confirmDialog, promptDialog } from '../stores/dialog'
import { toast } from '../stores/toast'
import { useUIStore } from '../stores/ui'
import { ResourceFrame } from './images'

interface TLSCredential { id: number; name: string; fingerprint: string; authorized_node_ids: string[] }
interface NodeFormValues {
  name: string
  connection_type: 'unix' | 'tcp' | 'agent'
  endpoint: string
  tls_mode: 'required' | 'disabled'
  tls_credential_id?: number
  enabled: boolean
  group_ids: number[]
}
interface NodeInput extends NodeFormValues { plaintext_confirmation?: string }
interface AgentEnrollment { node_id: string; token: string; expires_at: string; public_url: string }
type StatusFilter = 'all' | 'online' | 'offline' | 'pairing' | 'disabled'

const blank = (groupID?: number): NodeFormValues => ({
  name: '',
  connection_type: 'unix',
  endpoint: 'unix:///var/run/docker.sock',
  tls_mode: 'disabled',
  enabled: true,
  group_ids: groupID ? [groupID] : [],
})

const connectionLabels: Record<string, string> = {
  unix: 'Unix Socket',
  tcp: 'Docker TCP',
  agent: 'Agent (WSS)',
}

function nodeStatus(node: DockerNode, zh: boolean) {
  if (!node.enabled && node.status !== 'pairing') return { tone: 'neutral', label: zh ? '已停用' : 'Disabled', key: 'disabled' } as const
  if (node.status === 'online') return { tone: 'success', label: zh ? '在线' : 'Online', key: 'online' } as const
  if (node.status === 'incompatible' || node.agent_enrollment?.last_error?.includes('protocol version is incompatible')) {
    return { tone: 'critical', label: zh ? '版本不兼容' : 'Incompatible', key: 'offline' } as const
  }
  if (node.status === 'pairing') return { tone: 'warning', label: zh ? '配对中' : 'Pairing', key: 'pairing' } as const
  if (node.status === 'offline') return { tone: 'neutral', label: zh ? '离线' : 'Offline', key: 'offline' } as const
  return { tone: 'neutral', label: zh ? '状态未知' : 'Unknown', key: 'offline' } as const
}

const agentDockerRun = (publicURL: string, token: string) =>
  `docker run -d --name suma-agent --restart unless-stopped \\\n  -e SUMA_AGENT_SERVER_URL=${publicURL} \\\n  -e SUMA_AGENT_TOKEN=${token} \\\n  -v /var/run/docker.sock:/var/run/docker.sock:ro \\\n  -v suma-agent-data:/var/lib/suma-agent \\\n  ghcr.io/afteryuwei/suma-agent:stable`

const agentCompose = (publicURL: string, token: string) =>
  `services:\n  suma-agent:\n    image: ghcr.io/afteryuwei/suma-agent:stable\n    container_name: suma-agent\n    restart: unless-stopped\n    environment:\n      SUMA_AGENT_SERVER_URL: ${publicURL}\n      SUMA_AGENT_TOKEN: ${token}\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock:ro\n      - suma-agent-data:/var/lib/suma-agent\nvolumes:\n  suma-agent-data:\n`

const remainingMs = (expiresAt: string, now: number) => {
  const expires = Date.parse(expiresAt)
  return Number.isFinite(expires) ? Math.max(0, expires - now) : 0
}

const tokenExpired = (expiresAt: string, now: number) => remainingMs(expiresAt, now) <= 0

const formatCountdown = (ms: number) => {
  const totalSeconds = Math.ceil(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

const hasActivePendingToken = (node: DockerNode, now: number) =>
  Boolean(
    node.agent_enrollment
    && !node.agent_enrollment.consumed_at
    && !tokenExpired(node.agent_enrollment.expires_at, now)
    && node.last_error !== 'Agent credential revoked',
  )

const isPendingMigration = (node: DockerNode) =>
  node.connection_type !== 'agent' && Boolean(node.agent_enrollment)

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
  const agentURLHelp = zh
    ? '请通过 HTTPS 访问 SUMA，或检查 SUMA_AGENT_PUBLIC_URL 配置。'
    : 'Open SUMA over HTTPS or check SUMA_AGENT_PUBLIC_URL.'
  const client = useQueryClient()
  const currentGroupFilter = useUIStore((state) => state.currentGroupFilter)
  const setCurrentGroupFilter = useUIStore((state) => state.setCurrentGroupFilter)

  const [pairing, setPairing] = useState<AgentEnrollment | null>(null)
  const [deployTab, setDeployTab] = useState<'run' | 'compose'>('run')
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const query = useQuery({
    queryKey: ['nodes'],
    queryFn: () => api<DockerNode[]>('/nodes'),
    refetchInterval: pairing ? 2_000 : 15_000,
  })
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
  const [cancelingID, setCancelingID] = useState<string | null>(null)
  const [togglingID, setTogglingID] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const hasPendingEnrollment = pairing !== null || query.data?.some((node) => hasActivePendingToken(node, now))
  useEffect(() => {
    if (!hasPendingEnrollment) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasPendingEnrollment])

  const save = useMutation({
    mutationFn: (input: NodeInput) =>
      api<DockerNode>(editing ? `/nodes/${editing.id}` : '/nodes', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: async () => {
      setOpen(false)
      toast.success(editing ? (zh ? '节点已更新' : 'Node updated') : (zh ? '节点已添加' : 'Node added'))
      await Promise.all([
        client.invalidateQueries({ queryKey: ['nodes'] }),
        client.invalidateQueries({ queryKey: ['node-groups'] }),
      ])
    },
  })

  const enroll = useMutation({
    mutationFn: (input: { name: string; group_ids?: number[]; node_id?: string }) =>
      api<AgentEnrollment>('/agent-enrollments', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: async (value) => {
      setOpen(false)
      setAgentActionError('')
      setPairing(value)
      setNow(Date.now())
      await client.invalidateQueries({ queryKey: ['nodes'] })
    },
  })

  const saveGroup = useMutation({
    mutationFn: (input: { name: string; description: string }) =>
      api<NodeGroup>(editingGroup ? `/node-groups/${editingGroup.id}` : '/node-groups', {
        method: editingGroup ? 'PUT' : 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: async () => {
      setGroupOpen(false)
      toast.success(editingGroup ? (zh ? '分组已更新' : 'Group updated') : (zh ? '分组已创建' : 'Group created'))
      await Promise.all([
        client.invalidateQueries({ queryKey: ['node-groups'] }),
        client.invalidateQueries({ queryKey: ['nodes'] }),
      ])
    },
  })

  const test = useMutation({
    mutationFn: (id: string) => api(`/nodes/${id}/test`, { method: 'POST' }),
    onSuccess: () => {
      toast.success(zh ? '节点连接正常' : 'Node connection succeeded')
      void client.invalidateQueries({ queryKey: ['nodes'] })
    },
    onError: (error) => {
      toast.error(zh ? '节点连接失败' : 'Node connection failed', formatNodeError(error.message, zh))
      void client.invalidateQueries({ queryKey: ['nodes'] })
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api(`/nodes/${encodeURIComponent(id)}?revoke_grants=true`, { method: 'DELETE' }),
    onSuccess: async (_, id) => {
      if (detailNodeID === id) void navigate({ to: '/nodes', search: {}, replace: true })
      toast.success(zh ? '节点已删除' : 'Node deleted')
      await Promise.all(
        ['nodes', 'node-groups', 'git-credentials', 'registry-credentials', 'docker-tls-credentials'].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      )
    },
  })

  const edit = (node: DockerNode) => {
    setEditing(node)
    setFormError('')
    save.reset()
    enroll.reset()
    setValues({
      name: node.name,
      connection_type: node.connection_type,
      endpoint: node.endpoint,
      tls_mode: node.tls_mode,
      tls_credential_id: node.tls_credential_id,
      enabled: node.enabled,
      group_ids: node.group_ids,
    })
    setOpen(true)
  }

  const toggleEnabled = async (node: DockerNode) => {
    if (togglingID) return
    const nextEnabled = !node.enabled
    if (!nextEnabled) {
      const confirmed = await confirmDialog({
        title: zh ? `停用节点 ${node.name}？` : `Disable node ${node.name}?`,
        description: zh
          ? '停用后 SUMA 将停止探测和操作该节点（不会停止主机上的容器）。'
          : 'SUMA stops probing and operating this node without stopping host containers.',
        confirmLabel: zh ? '停用节点' : 'Disable node',
      })
      if (!confirmed) return
    }
    try {
      setTogglingID(node.id)
      setAgentActionError('')
      await api<DockerNode>(`/nodes/${encodeURIComponent(node.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: node.name,
          connection_type: node.connection_type,
          endpoint: node.endpoint,
          tls_mode: node.tls_mode,
          tls_credential_id: node.tls_credential_id,
          enabled: nextEnabled,
          group_ids: node.group_ids,
        }),
      })
      toast.success(nextEnabled ? (zh ? '节点已启用' : 'Node enabled') : (zh ? '节点已停用' : 'Node disabled'))
      await client.invalidateQueries({ queryKey: ['nodes'] })
    } catch (error) {
      toast.error(
        nextEnabled ? (zh ? '启用节点失败' : 'Failed to enable node') : (zh ? '停用节点失败' : 'Failed to disable node'),
        formatNodeError(error instanceof Error ? error.message : String(error), zh),
      )
    } finally {
      setTogglingID(null)
    }
  }

  const confirmRemoval = async (node: DockerNode) => {
    if (
      await confirmDialog({
        title: zh ? `删除节点 ${node.name}？` : `Delete node ${node.name}?`,
        description: zh
          ? '仅从 SUMA 移除该节点，不会停止主机上的容器。'
          : 'Removes this node from SUMA without stopping host containers.',
        details: zh
          ? ['解除该节点的凭据授权（保留凭据本体与历史记录）', '若仍被持续交付项目引用，请先取消勾选该节点']
          : ['Revokes credential grants for this node (credentials & history stay)', 'Remove it from CD targets first if referenced'],
        confirmLabel: zh ? '删除节点' : 'Delete node',
        danger: true,
      })
    ) {
      remove.mutate(node.id)
    }
  }

  const reissue = async (nodeID: string) => {
    if (reissuing) return
    const node = query.data?.find((item) => item.id === nodeID)
    const activeToken = node ? hasActivePendingToken(node, now) : false
    const pairedBefore = Boolean(node && node.connection_type === 'agent' && (node.agent_connected_at || node.engine_id || node.agent_enrollment?.consumed_at))
    if (pairedBefore) {
      const confirmed = await confirmDialog({
        title: zh ? `重新配对 / 换机重连 ${node?.name ?? ''}？` : `Re-pair / replace host for ${node?.name ?? ''}?`,
        description: zh
          ? '旧 Agent 凭据将立即吊销并断开，同时生成 10 分钟内仅首台主机有效的一次性配对令牌。新主机接入后将无感上线。'
          : 'The old Agent credential is revoked immediately and a 10-minute single-use pairing token is created. The new host connects seamlessly.',
        details: zh
          ? [
              '保留原节点 ID、分组、持续交付目标、凭据授权和历史记录',
              '同一令牌被首台主机使用后立即作废，其他机器再次调用无效',
              '不会自动迁移宿主机上的业务数据与卷',
            ]
          : [
              'Retains node ID, groups, CD targets, credential grants, and history',
              'Token is invalidated after first use; other hosts cannot reuse it',
              'Host data and Docker volumes are not migrated automatically',
            ],
        confirmLabel: zh ? '生成新令牌' : 'Generate new token',
        danger: true,
      })
      if (!confirmed) return
    } else if (activeToken) {
      const confirmed = await confirmDialog({
        title: zh ? '重新生成配对令牌？' : 'Regenerate pairing token?',
        description: zh
          ? '当前尚未过期的配对令牌将立即作废并生成新令牌。'
          : 'The current unexpired pairing token will be invalidated and replaced.',
        confirmLabel: zh ? '重新生成令牌' : 'Regenerate token',
      })
      if (!confirmed) return
    }
    try {
      setReissuing(true)
      setAgentActionError('')
      const value = await api<AgentEnrollment>(`/agent-enrollments/${encodeURIComponent(nodeID)}/reissue`, { method: 'POST' })
      setPairing(value)
      setNow(Date.now())
      await client.invalidateQueries({ queryKey: ['nodes'] })
    } catch (error) {
      setAgentActionError(
        error instanceof ApiError && error.code === 20501
          ? agentURLHelp
          : formatNodeError(error instanceof Error ? error.message : String(error), zh),
      )
    } finally {
      setReissuing(false)
    }
  }

  const cancelPairing = async (node: DockerNode) => {
    if (cancelingID) return
    const isDraftNew = node.connection_type === 'agent' && !node.engine_id && !node.agent_connected_at
    const migration = isPendingMigration(node)
    const confirmed = await confirmDialog({
      title: migration
        ? (zh ? `取消 ${node.name} 的 Agent 迁移？` : `Cancel Agent migration for ${node.name}?`)
        : isDraftNew
          ? (zh ? `取消配对并移除 ${node.name}？` : `Cancel pairing and remove ${node.name}?`)
          : (zh ? `取消 ${node.name} 的待配对令牌？` : `Cancel pending pairing token for ${node.name}?`),
      description: migration
        ? (zh ? '将作废当前配对令牌，节点保持原有的直连方式不变。' : 'Invalidates the pairing token and keeps the existing direct connection unchanged.')
        : isDraftNew
          ? (zh ? '将作废配对令牌并删除该未激活的草稿节点。' : 'Invalidates the token and deletes this unpaired draft node.')
          : (zh ? '将作废尚未使用的配对令牌，节点本身及历史记录保持不变。' : 'Invalidates the unused pairing token without removing the node.'),
      confirmLabel: migration ? (zh ? '取消迁移' : 'Cancel migration') : (zh ? '取消配对' : 'Cancel pairing'),
      danger: isDraftNew,
    })
    if (!confirmed) return
    try {
      setCancelingID(node.id)
      setAgentActionError('')
      await api(`/agent-enrollments/${encodeURIComponent(node.id)}`, { method: 'DELETE' })
      if (pairing?.node_id === node.id) setPairing(null)
      if (isDraftNew && detailNodeID === node.id) void navigate({ to: '/nodes', search: {}, replace: true })
      toast.success(migration ? (zh ? '已取消 Agent 迁移' : 'Agent migration canceled') : (zh ? '已取消配对' : 'Pairing canceled'))
      await Promise.all([
        client.invalidateQueries({ queryKey: ['nodes'] }),
        client.invalidateQueries({ queryKey: ['node-groups'] }),
      ])
    } catch (error) {
      setAgentActionError(formatNodeError(error instanceof Error ? error.message : String(error), zh))
    } finally {
      setCancelingID(null)
    }
  }

  const revoke = async (node: DockerNode) => {
    if (
      !await confirmDialog({
        title: zh ? `撤销 ${node.name} 的 Agent 凭据？` : `Revoke Agent for ${node.name}?`,
        description: zh
          ? 'Agent 将立即断开，重新接入或换机重连时需生成新令牌。'
          : 'The Agent disconnects immediately and requires a new token to pair again.',
        confirmLabel: zh ? '撤销凭据' : 'Revoke credential',
        danger: true,
      })
    ) return
    try {
      setAgentActionError('')
      await api(`/nodes/${encodeURIComponent(node.id)}/agent/revoke`, { method: 'POST' })
      toast.success(zh ? 'Agent 凭据已撤销' : 'Agent credential revoked')
      await client.invalidateQueries({ queryKey: ['nodes'] })
    } catch (error) {
      setAgentActionError(formatNodeError(error instanceof Error ? error.message : String(error), zh))
    }
  }

  const submitNode = async () => {
    setFormError('')
    const trimmedName = values.name.trim()
    const trimmedEndpoint = values.endpoint.trim()
    if (!trimmedName) {
      setFormError(zh ? '请输入节点名称。' : 'Enter a node name.')
      return
    }
    if (values.connection_type === 'unix' && !/^unix:\/\/\/.+/.test(trimmedEndpoint)) {
      setFormError(
        zh
          ? 'Unix Socket 地址必须以 unix:/// 开头（例如 unix:///var/run/docker.sock）。'
          : 'Unix socket endpoint must start with unix:/// (e.g. unix:///var/run/docker.sock).',
      )
      return
    }
    if (values.connection_type === 'tcp' && !/^tcp:\/\/.+:\d+$/.test(trimmedEndpoint)) {
      setFormError(zh ? 'Docker TCP 地址格式无效（例如 tcp://10.20.0.8:2376）。' : 'Invalid Docker TCP endpoint (e.g. tcp://10.20.0.8:2376).')
      return
    }
    if (values.connection_type === 'tcp' && values.tls_mode === 'required' && values.tls_credential_id == null) {
      setFormError(zh ? 'mTLS 模式需要选择一个 Docker TLS 凭据。' : 'Select a Docker TLS credential for mTLS mode.')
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
    try {
      host = new URL(trimmedEndpoint).hostname.replace(/^\[|\]$/g, '')
    } catch {
      /* Let server validate malformed URLs */
    }
    if (!host) {
      save.mutate(normalizedValues)
      return
    }
    if (!isAllowedPlaintextTCPHost(host)) {
      setFormError(
        zh
          ? '无 TLS Docker TCP 仅允许回环（localhost / 127.0.0.1）、私有内网 IP 或 Tailscale IP，不支持域名或公网地址。'
          : 'Plaintext Docker TCP is allowed only on loopback, private network, or Tailscale IP addresses (no hostnames or public IPs).',
      )
      return
    }
    const confirmation = await promptDialog({
      title: zh ? '确认无 TLS Docker TCP？' : 'Confirm plaintext Docker TCP?',
      description: zh
        ? `可达 ${host} Docker 端口的设备均可控制宿主机，请仅用于可信内网或 Tailscale。`
        : `Any host reaching ${host}'s Docker port gains full control. Use only on private or Tailscale networks.`,
      confirmLabel: zh ? '确认并保存' : 'Confirm and save',
      danger: true,
      input: { label: zh ? `输入地址 ${host} 确认` : `Type ${host} to confirm`, requiredValue: host },
    })
    if (confirmation === host) save.mutate({ ...normalizedValues, plaintext_confirmation: host })
  }

  const createNode = () => {
    setEditing(null)
    setFormError('')
    save.reset()
    enroll.reset()
    setValues(blank(groupFilterID(currentGroupFilter) ?? undefined))
    setOpen(true)
  }
  const createGroup = () => {
    saveGroup.reset()
    setEditingGroup(null)
    setGroupValues({ name: '', description: '' })
    setGroupOpen(true)
  }
  const editGroup = (group: NodeGroup) => {
    saveGroup.reset()
    setEditingGroup(group)
    setGroupValues({ name: group.name, description: group.description })
    setGroupOpen(true)
  }
  const removeGroup = async (group: NodeGroup) => {
    if (
      !await confirmDialog({
        title: zh ? `删除分组 ${group.name}？` : `Delete group ${group.name}?`,
        description: zh
          ? `仅解除 ${group.node_count} 个节点的分组归属，不会删除节点。`
          : `Detaches ${group.node_count} nodes without deleting them.`,
        confirmLabel: zh ? '删除分组' : 'Delete group',
        danger: true,
      })
    ) return
    await api(`/node-groups/${group.id}`, { method: 'DELETE' })
    if (currentGroupFilter === `group:${group.id}`) setCurrentGroupFilter('all')
    toast.success(zh ? '分组已删除' : 'Group deleted')
    await Promise.all([
      client.invalidateQueries({ queryKey: ['node-groups'] }),
      client.invalidateQueries({ queryKey: ['nodes'] }),
    ])
  }

  const update = (patch: Partial<NodeFormValues>) => {
    setFormError('')
    setValues((previous) => ({ ...previous, ...patch }))
  }

  const tcp = values.connection_type === 'tcp'
  const pairingLeftMs = pairing ? remainingMs(pairing.expires_at, now) : 0
  const pairingExpired = pairing !== null && pairingLeftMs <= 0
  const pairingNode = pairing && query.data?.find((node) => node.id === pairing.node_id)
  const pairingUsed = Boolean(pairingNode?.agent_enrollment?.consumed_at)
  const pairingConnected =
    pairing !== null
    && pairingNode?.connection_type === 'agent'
    && pairingNode.status === 'online'
    && pairingNode.agent_connected_at
    && Date.parse(pairingNode.agent_connected_at) >= Date.parse(pairing.expires_at) - 10 * 60_000
  const detailNode = query.data?.find((node) => node.id === detailNodeID)
  const detailStatus = detailNode && nodeStatus(detailNode, zh)

  const groupFilteredNodes = useMemo(
    () => filterNodesByGroup(query.data ?? [], currentGroupFilter),
    [query.data, currentGroupFilter],
  )

  const statusCounts = useMemo(() => {
    const counts = { all: groupFilteredNodes.length, online: 0, offline: 0, pairing: 0, disabled: 0 }
    for (const node of groupFilteredNodes) {
      counts[nodeStatus(node, zh).key]++
    }
    return counts
  }, [groupFilteredNodes, zh])

  const filteredNodes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return groupFilteredNodes.filter((node) => {
      if (statusFilter !== 'all' && nodeStatus(node, zh).key !== statusFilter) return false
      if (!q) return true
      return `${node.name} ${node.id} ${node.endpoint} ${node.engine_id ?? ''}`.toLowerCase().includes(q)
    })
  }, [groupFilteredNodes, searchTerm, statusFilter, zh])

  const pagination = useListPagination(filteredNodes)

  const renderNodeSubtitle = (node: DockerNode) => {
    const label = node.connection_type === 'agent' ? (zh ? 'Agent 主动回连' : 'Outbound Agent') : node.endpoint
    return (
      <TooltipHint content={node.endpoint} className="block max-w-full">
        <span className="block truncate text-xs text-muted-foreground">
          {label}
          {node.agent_version ? ` · ${node.agent_version}` : ''}
          {node.engine_version ? ` · Docker ${node.engine_version}` : ''}
        </span>
      </TooltipHint>
    )
  }

  const renderNodeInlineNotices = (node: DockerNode) => {
    const migration = isPendingMigration(node)
    const activeToken = hasActivePendingToken(node, now)
    const expiredUnconsumed =
      Boolean(node.agent_enrollment)
      && !node.agent_enrollment!.consumed_at
      && tokenExpired(node.agent_enrollment!.expires_at, now)
      && node.last_error !== 'Agent credential revoked'
    const consumedWaiting =
      Boolean(node.agent_enrollment?.consumed_at)
      && !node.agent_connected_at
      && node.status !== 'online'
      && node.last_error !== 'Agent credential revoked'
    const canQuickRepair =
      node.connection_type === 'agent'
      && node.status !== 'online'
      && node.status !== 'pairing'
      && node.enabled

    return (
      <>
        {remove.isError && remove.variables === node.id && (
          <div role="alert" className="mt-1 whitespace-normal break-words text-xs text-destructive">
            {deletionMessage(remove.error, zh)}
          </div>
        )}
        {migration && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <span>
              {activeToken
                ? (zh
                    ? `正在迁移为 Agent（剩余 ${formatCountdown(remainingMs(node.agent_enrollment!.expires_at, now))}）`
                    : `Migrating to Agent (${formatCountdown(remainingMs(node.agent_enrollment!.expires_at, now))} left)`)
                : expiredUnconsumed
                  ? (zh ? 'Agent 迁移令牌已过期' : 'Agent migration token expired')
                  : (zh ? '正在迁移为 Agent，等待接入' : 'Migrating to Agent; waiting for connection')}
            </span>
            <button
              type="button"
              className="cursor-pointer underline decoration-current/45 underline-offset-4 hover:text-foreground hover:decoration-current"
              onClick={() => void reissue(node.id)}
            >
              {zh ? '重新生成令牌' : 'Regenerate token'}
            </button>
            <button
              type="button"
              className="cursor-pointer underline decoration-current/45 underline-offset-4 hover:text-foreground hover:decoration-current"
              onClick={() => void cancelPairing(node)}
            >
              {zh ? '取消迁移' : 'Cancel migration'}
            </button>
          </div>
        )}
        {!migration && activeToken && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {zh
                ? `等待新主机接入（剩余 ${formatCountdown(remainingMs(node.agent_enrollment!.expires_at, now))}）`
                : `Waiting for Agent (${formatCountdown(remainingMs(node.agent_enrollment!.expires_at, now))} left)`}
            </span>
            <button
              type="button"
              className="cursor-pointer underline decoration-current/45 underline-offset-4 hover:text-foreground hover:decoration-current"
              onClick={() => void cancelPairing(node)}
            >
              {zh ? '取消配对' : 'Cancel pairing'}
            </button>
          </div>
        )}
        {!migration && consumedWaiting && (
          <div className="mt-1 text-xs text-muted-foreground">
            {zh ? '配对完成，等待 Agent 建立连接' : 'Paired; waiting for the Agent to connect'}
          </div>
        )}
        {!migration && expiredUnconsumed && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-destructive">
            <span>{zh ? '配对令牌已过期' : 'Pairing token expired'}</span>
            <button
              type="button"
              className="cursor-pointer underline decoration-current/45 underline-offset-4 hover:decoration-current"
              onClick={() => void reissue(node.id)}
            >
              {zh ? '重新生成' : 'Regenerate'}
            </button>
          </div>
        )}
        {canQuickRepair && !activeToken && (
          <div className="mt-1 text-xs text-muted-foreground">
            <button
              type="button"
              className="cursor-pointer underline decoration-current/45 underline-offset-4 hover:text-foreground hover:decoration-current"
              onClick={() => void reissue(node.id)}
            >
              {zh ? '重装 / 换机重连' : 'Re-pair / replace host'}
            </button>
          </div>
        )}
      </>
    )
  }

  const renderNodeActions = (node: DockerNode) => {
    const canTest = node.enabled && node.status !== 'pairing'
    const isAgent = node.connection_type === 'agent'
    const migration = isPendingMigration(node)
    const canRevoke = isAgent && node.status !== 'pairing' && node.last_error !== 'Agent credential revoked'
    const canCancelEnrollment = Boolean(node.agent_enrollment && (migration || !node.engine_id || !node.agent_enrollment.consumed_at))

    return (
      <div className="flex items-center justify-end gap-1">
        {isAgent && (node.status === 'pairing' || node.status === 'offline') ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={reissuing}
            onClick={() => void reissue(node.id)}
          >
            <KeyRound className="size-3.5" />
            {node.status === 'pairing' ? (zh ? '重发令牌' : 'Reissue') : (zh ? '换机重连' : 'Re-pair')}
          </Button>
        ) : (
          <TooltipHint content={canTest ? (zh ? '测试连接' : 'Test connection') : (zh ? '节点未就绪，暂不可测试' : 'Node unavailable for test')}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={zh ? '测试连接' : 'Test connection'}
              disabled={!canTest || (test.isPending && test.variables === node.id)}
              onClick={() => test.mutate(node.id)}
            >
              {test.isPending && test.variables === node.id ? <Spinner /> : <PlugZap />}
            </Button>
          </TooltipHint>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={zh ? `更多操作：${node.name}` : `More actions for ${node.name}`}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={!canTest || (test.isPending && test.variables === node.id)} onClick={() => test.mutate(node.id)}>
                <PlugZap />
                {zh ? '测试连接' : 'Test connection'}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => edit(node)}>
                <Pencil />
                {zh ? '编辑节点' : 'Edit node'}
              </DropdownMenuItem>
              {node.status !== 'pairing' && (
                <DropdownMenuItem disabled={togglingID === node.id} onClick={() => void toggleEnabled(node)}>
                  <Power />
                  {node.enabled ? (zh ? '停用节点' : 'Disable node') : (zh ? '启用节点' : 'Enable node')}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            {(isAgent || migration) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem disabled={reissuing} onClick={() => void reissue(node.id)}>
                    <KeyRound />
                    {isAgent
                      ? (node.engine_id || node.agent_connected_at
                          ? (zh ? '重新配对 / 换机重连' : 'Re-pair / replace host')
                          : (zh ? '重新生成配对令牌' : 'Regenerate pairing token'))
                      : (zh ? '重新生成迁移令牌' : 'Regenerate migration token')}
                  </DropdownMenuItem>
                  {canCancelEnrollment && (
                    <DropdownMenuItem disabled={cancelingID === node.id} onClick={() => void cancelPairing(node)}>
                      <X />
                      {migration ? (zh ? '取消 Agent 迁移' : 'Cancel Agent migration') : (zh ? '取消配对' : 'Cancel pairing')}
                    </DropdownMenuItem>
                  )}
                  {canRevoke && (
                    <DropdownMenuItem variant="destructive" onClick={() => void revoke(node)}>
                      <Link2Off />
                      {zh ? '撤销 Agent 凭据' : 'Revoke Agent credential'}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </>
            )}
            {!isAgent && !migration && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => {
                      edit(node)
                      setValues((previous) => ({
                        ...previous,
                        connection_type: 'agent',
                        endpoint: '',
                        tls_mode: 'disabled',
                        tls_credential_id: undefined,
                      }))
                    }}
                  >
                    <ArrowRightLeft />
                    {zh ? '转为 Agent 接入' : 'Switch to Agent'}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                variant="destructive"
                disabled={node.id === 'local' || remove.isPending}
                onClick={() => void confirmRemoval(node)}
              >
                <Trash2 />
                {node.id === 'local' ? (zh ? '删除（默认节点不可删）' : 'Delete (default protected)') : (zh ? '删除节点' : 'Delete node')}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  }

  return (
    <ResourceFrame
      title={zh ? 'Docker 节点' : 'Docker nodes'}
      action={
        <Button onClick={createNode}>
          <Plus />
          {zh ? '添加节点' : 'Add node'}
        </Button>
      }
    >
      <section className="section-surface mb-4 flex flex-col gap-3" aria-labelledby="node-groups-heading">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto flex min-w-0 items-center gap-2">
            <FolderTree className="size-4 text-muted-foreground" />
            <h2 id="node-groups-heading" className="text-sm font-medium">
              {zh ? '节点分组' : 'Node groups'}
            </h2>
            <InlineHelp label={zh ? '节点分组' : 'node groups'}>
              {zh ? '按分组筛选节点列表，不影响当前已选操作节点。' : 'Filters the node list without changing the active Docker node.'}
            </InlineHelp>
          </div>
          <Button variant="outline" size="sm" onClick={createGroup}>
            <Plus />
            {zh ? '新建分组' : 'New group'}
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            variant={currentGroupFilter === 'all' ? 'secondary' : 'ghost'}
            size="sm"
            className={currentGroupFilter === 'all' ? undefined : 'bg-card'}
            onClick={() => setCurrentGroupFilter('all')}
          >
            {zh ? '全部' : 'All'} · {(query.data ?? []).length}
          </Button>
          {(groups.data ?? []).map((group) => (
            <div key={group.id} className="flex items-center rounded-md bg-card">
              <Button
                variant={currentGroupFilter === `group:${group.id}` ? 'secondary' : 'ghost'}
                size="sm"
                className={group.is_default ? undefined : 'rounded-r-none'}
                onClick={() => setCurrentGroupFilter(`group:${group.id}`)}
              >
                {group.name} · {group.node_count}
              </Button>
              {!group.is_default && (
                <>
                  <TooltipHint content={zh ? '编辑分组' : 'Edit group'}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="rounded-none text-muted-foreground hover:text-foreground"
                      aria-label={zh ? '编辑分组' : 'Edit group'}
                      onClick={() => editGroup(group)}
                    >
                      <Pencil />
                    </Button>
                  </TooltipHint>
                  <TooltipHint content={zh ? '删除分组' : 'Delete group'}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="rounded-l-none text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      aria-label={zh ? '删除分组' : 'Delete group'}
                      onClick={() => void removeGroup(group)}
                    >
                      <Trash2 />
                    </Button>
                  </TooltipHint>
                </>
              )}
            </div>
          ))}
        </div>
      </section>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-surface p-1">
          {(
            [
              ['all', zh ? '全部' : 'All'],
              ['online', zh ? '在线' : 'Online'],
              ['offline', zh ? '离线' : 'Offline'],
              ['pairing', zh ? '配对中' : 'Pairing'],
              ['disabled', zh ? '已停用' : 'Disabled'],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              type="button"
              size="xs"
              variant={statusFilter === key ? 'secondary' : 'ghost'}
              onClick={() => setStatusFilter(key)}
              className="gap-1"
            >
              <span>{label}</span>
              <span className="tabular-nums text-muted-foreground">{statusCounts[key]}</span>
            </Button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder={zh ? '搜索节点名称、ID 或地址' : 'Search node name, ID, or endpoint'}
            aria-label={zh ? '搜索节点' : 'Search nodes'}
            className="pr-8 pl-8"
          />
          {searchTerm && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={zh ? '清除搜索' : 'Clear search'}
              className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground"
              onClick={() => setSearchTerm('')}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {agentActionError && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{agentActionError}</AlertDescription>
        </Alert>
      )}

      {query.isPending ? (
        <LoadingState compact rows={4} label={zh ? '正在加载节点' : 'Loading nodes'} />
      ) : (
        <>
          {/* Mobile card list (< md) to avoid horizontal table scroll losing node names */}
          <div className="space-y-2 md:hidden">
            {filteredNodes.length === 0 ? (
              <div className="rounded-lg bg-surface px-4 py-10 text-center text-sm text-muted-foreground">
                {zh ? '当前筛选条件下暂无节点' : 'No nodes match the current filter'}
              </div>
            ) : (
              pagination.items.map((node) => {
                const status = nodeStatus(node, zh)
                return (
                  <article key={node.id} className="rounded-lg bg-surface p-3.5 transition-colors hover:bg-surface/80">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to="/nodes" search={{ node: node.id }} className="truncate font-medium hover:underline">
                            {node.name}
                          </Link>
                          <TooltipHint content={formatNodeError(node.last_error || node.agent_enrollment?.last_error, zh) || undefined}>
                            <StatusBadge
                              tone={status.tone}
                              className={formatNodeError(node.last_error || node.agent_enrollment?.last_error, zh) ? 'cursor-help' : undefined}
                            >
                              {status.label}
                            </StatusBadge>
                          </TooltipHint>
                        </div>
                        {renderNodeSubtitle(node)}
                      </div>
                      <div className="shrink-0">{renderNodeActions(node)}</div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="font-mono text-xs">
                        {node.connection_type.toUpperCase()}
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        {node.connection_type === 'agent' ? 'WSS' : node.tls_mode === 'required' ? 'mTLS' : 'PLAIN'}
                      </Badge>
                      {node.status === 'online' && node.last_latency_ms != null && (
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">{node.last_latency_ms} ms</span>
                      )}
                      {node.group_ids.map((id) => {
                        const group = groups.data?.find((item) => item.id === id)
                        return (
                          <Badge key={id} variant="secondary" className="text-xs">
                            {group?.name ?? `#${id}`}
                          </Badge>
                        )
                      })}
                    </div>
                    {renderNodeInlineNotices(node)}
                  </article>
                )
              })
            )}
          </div>

          {/* Desktop dense table (md+) */}
          <div className="hidden md:block">
            <ListShell>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{zh ? '节点' : 'Node'}</TableHead>
                    <TableHead className="w-48">{zh ? '连接' : 'Connection'}</TableHead>
                    <TableHead className="min-w-36">{zh ? '分组' : 'Groups'}</TableHead>
                    <TableHead className="w-32">{zh ? '状态' : 'Status'}</TableHead>
                    <TableHead className="w-36 text-right">{zh ? '操作' : 'Actions'}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredNodes.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                        {zh ? '当前筛选条件下暂无节点' : 'No nodes match the current filter'}
                      </TableCell>
                    </TableRow>
                  )}
                  {pagination.items.map((node) => {
                    const status = nodeStatus(node, zh)
                    return (
                      <TableRow key={node.id}>
                        <TableCell className="max-w-96 whitespace-normal">
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <Link to="/nodes" search={{ node: node.id }} className="block w-fit max-w-full truncate font-medium hover:underline">
                              {node.name}
                            </Link>
                            {renderNodeSubtitle(node)}
                          </div>
                          {renderNodeInlineNotices(node)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="font-mono text-xs">
                              {node.connection_type.toUpperCase()}
                            </Badge>
                            <Badge variant="outline" className="text-xs">
                              {node.connection_type === 'agent' ? 'WSS' : node.tls_mode === 'required' ? 'mTLS' : 'PLAIN'}
                            </Badge>
                            {node.status === 'online' && node.last_latency_ms != null && (
                              <span className="font-mono text-xs text-muted-foreground tabular-nums">{node.last_latency_ms}ms</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {node.group_ids.length === 0 ? (
                              <span className="text-xs text-muted-foreground">{zh ? '未分组' : 'No group'}</span>
                            ) : (
                              node.group_ids.map((id) => {
                                const group = groups.data?.find((item) => item.id === id)
                                return (
                                  <Badge key={id} variant="secondary" className="text-xs">
                                    {group?.name ?? `#${id}`}
                                  </Badge>
                                )
                              })
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <TooltipHint content={formatNodeError(node.last_error || node.agent_enrollment?.last_error, zh) || undefined}>
                            <StatusBadge
                              tone={status.tone}
                              className={formatNodeError(node.last_error || node.agent_enrollment?.last_error, zh) ? 'cursor-help' : undefined}
                            >
                              {status.label}
                            </StatusBadge>
                          </TooltipHint>
                        </TableCell>
                        <TableCell>{renderNodeActions(node)}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </ListShell>
          </div>
          <ListPagination {...pagination} zh={zh} />
        </>
      )}

      {/* Node group create / edit dialog */}
      <Dialog open={groupOpen} onOpenChange={setGroupOpen}>
        {groupOpen && (
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingGroup ? (zh ? '编辑分组' : 'Edit group') : (zh ? '新建分组' : 'New group')}</DialogTitle>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                saveGroup.mutate(groupValues)
              }}
              className="flex flex-col gap-4"
            >
              <div className="grid gap-1.5">
                <Label htmlFor="group-name">{zh ? '名称' : 'Name'}</Label>
                <Input
                  id="group-name"
                  required
                  maxLength={128}
                  value={groupValues.name}
                  onChange={(event) => setGroupValues((current) => ({ ...current, name: event.target.value }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="group-description">{zh ? '描述（可选）' : 'Description (optional)'}</Label>
                <Textarea
                  id="group-description"
                  maxLength={512}
                  rows={4}
                  value={groupValues.description}
                  onChange={(event) => setGroupValues((current) => ({ ...current, description: event.target.value }))}
                />
              </div>
              {saveGroup.isError && (
                <Alert variant="destructive">
                  <AlertDescription>{saveGroup.error.message}</AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setGroupOpen(false)}>
                  {zh ? '取消' : 'Cancel'}
                </Button>
                <Button type="submit" disabled={saveGroup.isPending}>
                  {saveGroup.isPending && <Spinner />}
                  {zh ? '保存分组' : 'Save group'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>

      {/* Node create / edit dialog */}
      <Dialog open={open} onOpenChange={(next) => setOpen(next)} disablePointerDismissal>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
          <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
            <DialogTitle>{editing ? (zh ? '编辑节点' : 'Edit node') : (zh ? '添加节点' : 'Add node')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void submitNode()
            }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
              {editing && isPendingMigration(editing) && (
                <Alert>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      {zh
                        ? '该节点已有进行中的 Agent 迁移配对，新主机接入后将自动切换为 Agent 连接。'
                        : 'An Agent migration is pending for this node and will switch over automatically once connected.'}
                    </span>
                    <Button type="button" variant="outline" size="xs" onClick={() => void cancelPairing(editing)}>
                      {zh ? '取消迁移' : 'Cancel migration'}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              <div className="grid gap-1.5">
                <Label htmlFor="node-name">{zh ? '节点名称' : 'Node name'}</Label>
                <Input
                  id="node-name"
                  required
                  placeholder={zh ? '例如：hk-vps-01' : 'e.g. hk-vps-01'}
                  value={values.name}
                  onChange={(event) => update({ name: event.target.value })}
                />
              </div>

              <div className="grid gap-1.5">
                <div className="flex items-center gap-1">
                  <Label htmlFor="node-connection">{zh ? '连接方式' : 'Connection type'}</Label>
                  <InlineHelp label={zh ? '节点连接' : 'node connection'}>
                    {values.connection_type === 'agent'
                      ? (zh
                          ? '生成 10 分钟内单次有效的配对令牌。Agent 主动回连，重装或换机可直接无感重连。'
                          : 'Creates a 10-minute single-use pairing token. Agent connects outbound and supports seamless host replacement.')
                      : (zh
                          ? '修改连接地址或重新启用节点时，SUMA 会先探测目标主机连通性；仅修改名称、分组或停用节点可离线保存。'
                          : 'SUMA probes connectivity when changing endpoints or re-enabling; metadata edits and disabling work offline.')}
                  </InlineHelp>
                </div>
                <Select<'unix' | 'tcp' | 'agent'>
                  value={values.connection_type}
                  onValueChange={(next) => {
                    if (next === null) return
                    const isTCP = next === 'tcp'
                    update({
                      connection_type: next,
                      endpoint:
                        next === 'agent'
                          ? (editing?.connection_type === 'agent' ? editing.endpoint : '')
                          : isTCP
                            ? 'tcp://10.20.0.8:2376'
                            : 'unix:///var/run/docker.sock',
                      tls_mode: isTCP ? 'required' : 'disabled',
                      tls_credential_id: undefined,
                    })
                  }}
                >
                  <SelectTrigger id="node-connection" aria-label={zh ? '连接方式' : 'Connection type'} className="w-full min-w-0">
                    <SelectValue>{connectionLabels[values.connection_type]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value="unix">Unix Socket</SelectItem>
                      <SelectItem value="tcp">Docker TCP</SelectItem>
                      <SelectItem value="agent">Agent (WSS)</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              {editing && editing.connection_type !== 'agent' && values.connection_type === 'agent' && (
                <Alert>
                  <AlertDescription className="text-xs">
                    {zh
                      ? '将发起原位迁移：保存后生成一次性配对令牌，保留当前节点 ID、分组、持续交付目标与凭据授权；新主机接入后无感切换，原主机即使已离线或重装也可直接迁移。'
                      : 'Starts an in-place migration with a one-time pairing token. Node ID, groups, CD targets, and credential grants stay intact even if the previous host is offline or reinstalled.'}
                  </AlertDescription>
                </Alert>
              )}

              {values.connection_type !== 'agent' && (
                <div className="grid gap-1.5">
                  <Label htmlFor="node-endpoint">{zh ? '节点地址' : 'Endpoint'}</Label>
                  <Input
                    id="node-endpoint"
                    required
                    value={values.endpoint}
                    onChange={(event) => update({ endpoint: event.target.value })}
                  />
                </div>
              )}

              {editing?.connection_type === 'agent' && values.connection_type === 'agent' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface p-3 text-xs">
                  <span className="text-muted-foreground">
                    {zh
                      ? '重装系统或更换服务器后若原数据卷丢失，可一键生成新令牌无感换机重连。'
                      : 'If the host was reinstalled or replaced without the data volume, issue a fresh token to reconnect seamlessly.'}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={reissuing}
                    onClick={() => {
                      setOpen(false)
                      void reissue(editing.id)
                    }}
                  >
                    <KeyRound className="size-3.5" />
                    {zh ? '重新配对 / 换机重连' : 'Re-pair / replace host'}
                  </Button>
                </div>
              )}

              {tcp && (
                <>
                  <div className="grid gap-1.5">
                    <Label>TLS</Label>
                    <Select<'required' | 'disabled'>
                      value={values.tls_mode}
                      onValueChange={(next) => {
                        if (next === null) return
                        const nextEndpoint =
                          next === 'disabled' && values.endpoint.endsWith(':2376')
                            ? values.endpoint.replace(/:2376$/, ':2375')
                            : next === 'required' && values.endpoint.endsWith(':2375')
                              ? values.endpoint.replace(/:2375$/, ':2376')
                              : values.endpoint
                        update({
                          tls_mode: next,
                          endpoint: nextEndpoint,
                          tls_credential_id: next === 'disabled' ? undefined : values.tls_credential_id,
                        })
                      }}
                    >
                      <SelectTrigger aria-label="TLS" className="w-full min-w-0">
                        <SelectValue>
                          <span className="truncate">
                            {values.tls_mode === 'required'
                              ? `mTLS (${zh ? '推荐' : 'recommended'})`
                              : (zh ? '无 TLS（内网或 Tailscale）' : 'No TLS (private network or Tailscale)')}
                          </span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent align="start" alignItemWithTrigger={false}>
                        <SelectGroup>
                          <SelectItem value="required">{`mTLS (${zh ? '推荐' : 'recommended'})`}</SelectItem>
                          <SelectItem value="disabled">
                            <span className="whitespace-normal">
                              {zh ? '无 TLS（内网或 Tailscale）' : 'No TLS (private network or Tailscale)'}
                            </span>
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  {values.tls_mode === 'required' && (
                    <div className="grid gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="node-tls-credential">{zh ? 'Docker TLS 凭据' : 'Docker TLS credential'}</Label>
                        <Link
                          to="/authentication"
                          className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                          onClick={() => setOpen(false)}
                        >
                          {zh ? '前往认证中心管理' : 'Manage in Auth Center'}
                        </Link>
                      </div>
                      {(credentials.data ?? []).length === 0 ? (
                        <div className="rounded-md bg-surface p-3 text-xs text-muted-foreground">
                          {zh
                            ? '尚未创建 Docker TLS 凭据，请先前往认证中心上传 CA、客户端证书与私钥。'
                            : 'No Docker TLS credentials yet. Create one in the Authentication Center first.'}
                        </div>
                      ) : (
                        <Select<number>
                          value={values.tls_credential_id ?? null}
                          onValueChange={(next) => update({ tls_credential_id: next === null ? undefined : next })}
                        >
                          <SelectTrigger
                            id="node-tls-credential"
                            aria-label={zh ? 'Docker TLS 凭据' : 'Docker TLS credential'}
                            className="w-full min-w-0"
                          >
                            <SelectValue>
                              {(selected: number | null) => (
                                <span className="truncate">
                                  {selected == null
                                    ? (zh ? '选择凭据' : 'Choose credential')
                                    : (() => {
                                        const credential = credentials.data?.find((item) => item.id === selected)
                                        return credential ? `${credential.name} · ${credential.fingerprint}` : String(selected)
                                      })()}
                                </span>
                              )}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent align="start" alignItemWithTrigger={false}>
                            <SelectGroup>
                              {(credentials.data ?? []).map((credential) => (
                                <SelectItem key={credential.id} value={credential.id}>
                                  <span className="whitespace-normal break-all">{`${credential.name} · ${credential.fingerprint}`}</span>
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  )}
                </>
              )}

              <div className="grid gap-2">
                <Label>{zh ? '所属分组（可多选）' : 'Groups (multiple allowed)'}</Label>
                <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-md bg-surface p-3">
                  {(groups.data ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">{zh ? '暂无分组' : 'No groups'}</p>
                  ) : (
                    (groups.data ?? []).map((group) => (
                      <label key={group.id} className="flex cursor-pointer items-start gap-2">
                        <Checkbox
                          checked={values.group_ids.includes(group.id)}
                          onCheckedChange={(checked) =>
                            update({
                              group_ids: checked
                                ? [...values.group_ids, group.id]
                                : values.group_ids.filter((id) => id !== group.id),
                            })
                          }
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm">{group.name}</span>
                          {group.description && <span className="block truncate text-xs text-muted-foreground">{group.description}</span>}
                        </span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              {!(values.connection_type === 'agent' && editing?.connection_type !== 'agent') && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={values.enabled} onCheckedChange={(checked) => update({ enabled: Boolean(checked) })} />
                  {zh ? '启用节点' : 'Enable node'}
                </label>
              )}

              {(formError || save.isError || enroll.isError) && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {formError
                      || (enroll.error instanceof ApiError && enroll.error.code === 20501
                        ? agentURLHelp
                        : formatNodeError(save.error?.message ?? enroll.error?.message, zh))}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 bg-surface px-4 py-3 sm:px-6">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {zh ? '取消' : 'Cancel'}
              </Button>
              <Button type="submit" disabled={save.isPending || enroll.isPending}>
                {(save.isPending || enroll.isPending) && <Spinner className="size-4" />}
                {values.connection_type === 'agent' && editing?.connection_type !== 'agent'
                  ? (zh ? '生成配对令牌' : 'Create pairing token')
                  : (zh ? '保存节点' : 'Save node')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Node detail dialog (/nodes?node=<id>) */}
      <Dialog
        open={detailNodeID !== undefined}
        onOpenChange={(next) => {
          if (!next) void navigate({ to: '/nodes', search: {}, replace: true })
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
          <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
            <DialogTitle>{detailNode?.name ?? (zh ? '节点信息' : 'Node information')}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-6">
            {query.isPending ? (
              <LoadingState rows={3} label={zh ? '正在加载节点' : 'Loading node'} />
            ) : query.isError && !detailNode ? (
              <>
                <ErrorState description={query.error.message} />
                <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                  {zh ? '重试' : 'Retry'}
                </Button>
              </>
            ) : !detailNode || !detailStatus ? (
              <ErrorState description={zh ? '找不到目标 Docker 节点。' : 'The target Docker node was not found.'} />
            ) : (
              <>
                <div className="space-y-3 rounded-md bg-surface p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={detailStatus.tone}>{detailStatus.label}</StatusBadge>
                    {isPendingMigration(detailNode) && (
                      <Badge variant="outline" className="text-xs text-amber-600 dark:text-amber-400">
                        {zh ? 'Agent 迁移配对中' : 'Agent migration pending'}
                      </Badge>
                    )}
                  </div>
                  <FactRowList
                    entries={[
                      {
                        label: zh ? '连接方式' : 'Connection',
                        value: `${connectionLabels[detailNode.connection_type]} · ${detailNode.connection_type === 'agent' ? 'WSS' : detailNode.tls_mode === 'required' ? 'mTLS' : (zh ? '明文' : 'Plain')}`,
                      },
                      { label: zh ? '节点地址' : 'Endpoint', value: detailNode.endpoint, mono: true },
                      { label: zh ? '节点 ID' : 'Node ID', value: detailNode.id, mono: true },
                      { label: 'Engine ID', value: detailNode.engine_id || '—', mono: true },
                      { label: zh ? '引擎版本' : 'Engine version', value: detailNode.engine_version || '—', mono: true },
                      ...(detailNode.connection_type === 'agent'
                        ? [
                            { label: zh ? 'Agent 版本' : 'Agent version', value: detailNode.agent_version || '—', mono: true },
                            {
                              label: zh ? '最近上线' : 'Last connected',
                              value: detailNode.agent_connected_at ? formatDateTime(detailNode.agent_connected_at) : '—',
                            },
                          ]
                        : []),
                      {
                        label: zh ? '探测延迟' : 'Latency',
                        value:
                          detailNode.status === 'online' && detailNode.last_latency_ms != null
                            ? `${detailNode.last_latency_ms} ms`
                            : '—',
                        mono: true,
                      },
                      {
                        label: zh ? '最后检查' : 'Last checked',
                        value: detailNode.last_checked_at ? formatDateTime(detailNode.last_checked_at) : '—',
                      },
                      {
                        label: zh ? '所属分组' : 'Groups',
                        value:
                          detailNode.group_ids.length === 0
                            ? (zh ? '未分组' : 'No group')
                            : detailNode.group_ids
                                .map((id) => groups.data?.find((item) => item.id === id)?.name ?? `#${id}`)
                                .join(' · '),
                      },
                    ]}
                  />
                  {(detailNode.last_error || detailNode.agent_enrollment?.last_error) && (
                    <FactNotice tone="critical">
                      {formatNodeError(detailNode.last_error || detailNode.agent_enrollment?.last_error, zh)}
                    </FactNotice>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!detailNode.enabled || detailNode.status === 'pairing' || test.isPending}
                    onClick={() => test.mutate(detailNode.id)}
                  >
                    {test.isPending && test.variables === detailNode.id && <Spinner />}
                    {zh ? '测试连接' : 'Test connection'}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => edit(detailNode)}>
                    <Pencil className="size-3.5" />
                    {zh ? '编辑' : 'Edit'}
                  </Button>
                  {detailNode.connection_type === 'agent' && (
                    <Button variant="outline" size="sm" disabled={reissuing} onClick={() => void reissue(detailNode.id)}>
                      <KeyRound className="size-3.5" />
                      {zh ? '重新配对 / 换机重连' : 'Re-pair / replace host'}
                    </Button>
                  )}
                  {detailNode.agent_enrollment && (isPendingMigration(detailNode) || !detailNode.engine_id || !detailNode.agent_enrollment.consumed_at) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={cancelingID === detailNode.id}
                      onClick={() => void cancelPairing(detailNode)}
                    >
                      <X className="size-3.5" />
                      {isPendingMigration(detailNode) ? (zh ? '取消迁移' : 'Cancel migration') : (zh ? '取消配对' : 'Cancel pairing')}
                    </Button>
                  )}
                  {detailNode.enabled && detailNode.status === 'online' && (
                    <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/containers" search={{ node: detailNode.id }} />}>
                      {zh ? '查看此节点容器' : 'View containers on this node'}
                    </Button>
                  )}
                </div>
                {test.isError && test.variables === detailNode.id && (
                  <ErrorState description={formatNodeError(test.error.message, zh)} />
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Agent pairing wizard dialog */}
      <Dialog open={pairing !== null} onOpenChange={(next) => { if (!next) setPairing(null) }}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]">
          <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{zh ? 'Agent 配对与重连' : 'Agent pairing'}</DialogTitle>
              {pairing && !pairingConnected && !pairingUsed && (
                <Badge variant={pairingExpired ? 'destructive' : 'secondary'} className="font-mono text-xs tabular-nums">
                  {pairingExpired
                    ? (zh ? '已过期' : 'Expired')
                    : (zh ? `剩余 ${formatCountdown(pairingLeftMs)}` : `${formatCountdown(pairingLeftMs)} left`)}
                </Badge>
              )}
            </div>
            <DialogDescription>
              {zh
                ? '令牌仅显示一次，10 分钟内单次有效；首台成功接入的机器消费后立即作废，其他机器调用无效。配对后凭据长期保存在数据卷中，请勿提交含令牌的文件到仓库。'
                : 'Shown once and valid for 10 minutes (single use). Consumed immediately by the first enrolled host; other hosts are rejected. Persistent credentials stay in the data volume.'}
            </DialogDescription>
          </DialogHeader>

          {pairing && (
            <>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
                <div className="grid gap-2 rounded-md bg-surface p-3 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <span className="block text-muted-foreground">{zh ? '节点 ID' : 'Node ID'}</span>
                    <span className="mt-0.5 block truncate font-mono text-foreground">{pairing.node_id}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-muted-foreground">{zh ? '控制平面地址（HTTPS）' : 'Control-plane HTTPS URL'}</span>
                    <span className="mt-0.5 block truncate font-mono text-foreground">{pairing.public_url}</span>
                  </div>
                </div>

                {pairingConnected ? (
                  <div className="space-y-3">
                    <Alert>
                      <AlertDescription>
                        {zh
                          ? 'Agent 已无感上线！请保留 suma-agent-data 卷用于自动重连；如使用 Compose 部署，现在可移除 SUMA_AGENT_TOKEN。'
                          : 'Agent is online! Keep the suma-agent-data volume for automatic reconnects; you can now remove SUMA_AGENT_TOKEN from Compose.'}
                      </AlertDescription>
                    </Alert>
                    <div className="rounded-md bg-surface p-3">
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        {zh ? '重装 / 换机后快捷恢复入口' : 'Quick recovery links'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {pairingNode.enabled && (
                          <>
                            <Button
                              size="sm"
                              nativeButton={false}
                              render={<Link to="/containers" search={{ node: pairing.node_id }} />}
                              onClick={() => setPairing(null)}
                            >
                              {zh ? '查看此节点容器' : 'View containers'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              nativeButton={false}
                              render={<Link to="/projects" search={{ node: pairing.node_id }} />}
                              onClick={() => setPairing(null)}
                            >
                              {zh ? '查看此节点项目' : 'View projects'}
                            </Button>
                          </>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          nativeButton={false}
                          render={<Link to="/continuous-delivery" />}
                          onClick={() => setPairing(null)}
                        >
                          {zh ? '打开持续交付' : 'Continuous Delivery'}
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : pairingUsed ? (
                  <Alert>
                    <AlertDescription>
                      {zh
                        ? '令牌已被使用，等待 Agent 完成连接；若长时间未上线，请检查目标主机网络与 HTTPS 证书。'
                        : 'Token used; waiting for the Agent to finish connecting. Check network reachability and HTTPS certificate.'}
                    </AlertDescription>
                  </Alert>
                ) : pairingExpired ? (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {zh ? '配对令牌已过期，请重新生成令牌后再部署。' : 'Pairing token expired. Regenerate before deploying.'}
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <div className="grid gap-1.5">
                      <Label htmlFor="pairing-token">{zh ? '一次性配对令牌' : 'One-time pairing token'}</Label>
                      <div className="flex gap-2">
                        <Input
                          id="pairing-token"
                          aria-label={zh ? '配对令牌' : 'Pairing token'}
                          readOnly
                          value={pairing.token}
                          className="font-mono text-xs"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            void navigator.clipboard.writeText(pairing.token)
                            toast.success(zh ? '已复制配对令牌' : 'Pairing token copied')
                          }}
                        >
                          <Copy />
                          {zh ? '复制' : 'Copy'}
                        </Button>
                      </div>
                    </div>

                    <Tabs value={deployTab} onValueChange={(next) => setDeployTab(next as 'run' | 'compose')}>
                      <TabsList>
                        <TabsTrigger value="run">{zh ? '快捷命令 (docker run)' : 'Quick command (docker run)'}</TabsTrigger>
                        <TabsTrigger value="compose">docker-compose.yml</TabsTrigger>
                      </TabsList>
                      <TabsContent value="run" className="mt-2 space-y-2">
                        <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-surface p-3 font-mono text-xs">
                          {agentDockerRun(pairing.public_url, pairing.token)}
                        </pre>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(agentDockerRun(pairing.public_url, pairing.token))
                            toast.success(zh ? '已复制 docker run 命令' : 'docker run command copied')
                          }}
                        >
                          <Copy />
                          {zh ? '复制 docker run 命令' : 'Copy docker run command'}
                        </Button>
                      </TabsContent>
                      <TabsContent value="compose" className="mt-2 space-y-2">
                        <pre className="overflow-x-auto rounded-md bg-surface p-3 font-mono text-xs">
                          {agentCompose(pairing.public_url, pairing.token)}
                        </pre>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(agentCompose(pairing.public_url, pairing.token))
                            toast.success(zh ? '已复制 Compose 配置' : 'Compose copied')
                          }}
                        >
                          <Copy />
                          {zh ? '复制 Compose 配置' : 'Copy Compose'}
                        </Button>
                      </TabsContent>
                    </Tabs>
                  </>
                )}

                {agentActionError && (
                  <Alert variant="destructive">
                    <AlertDescription>{agentActionError}</AlertDescription>
                  </Alert>
                )}
                {pairingNode?.agent_enrollment?.last_error && (
                  <Alert variant="destructive">
                    <AlertDescription>{formatNodeError(pairingNode.agent_enrollment.last_error, zh)}</AlertDescription>
                  </Alert>
                )}
                <p className="text-xs text-muted-foreground">
                  {zh
                    ? '安全提示：只读挂载 docker.sock 仍具备宿主机 Docker 控制权；生产环境建议固定镜像版本。'
                    : 'Security note: a read-only docker.sock mount still grants full Docker control. Pin the image tag in production.'}
                </p>
              </div>

              <DialogFooter className="m-0 shrink-0 flex-row flex-wrap items-center justify-between gap-2 bg-surface px-4 py-3 sm:px-6">
                <div className="flex flex-wrap gap-2">
                  {!pairingConnected && (
                    <Button type="button" variant="outline" size="sm" disabled={reissuing} onClick={() => void reissue(pairing.node_id)}>
                      {reissuing && <Spinner className="size-3.5" />}
                      <RefreshCw className="size-3.5" />
                      {zh ? '重新生成令牌' : 'Regenerate token'}
                    </Button>
                  )}
                  {!pairingConnected && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={cancelingID === pairing.node_id || !pairingNode}
                      onClick={() => { if (pairingNode) void cancelPairing(pairingNode) }}
                    >
                      {zh ? '取消配对' : 'Cancel pairing'}
                    </Button>
                  )}
                </div>
                <Button type="button" variant={pairingConnected ? 'default' : 'outline'} size="sm" onClick={() => setPairing(null)}>
                  {pairingConnected ? (zh ? '完成' : 'Done') : (zh ? '稍后部署' : 'Close')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ResourceFrame>
  )
}
