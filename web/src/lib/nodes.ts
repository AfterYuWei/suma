import { useUIStore } from '../stores/ui'

export interface DockerNode {
  id: string
  name: string
  connection_type: 'unix' | 'tcp' | 'agent'
  endpoint: string
  tls_mode: 'required' | 'disabled'
  tls_credential_id?: number
  enabled: boolean
  engine_id?: string
  engine_version?: string
  status: 'unknown' | 'pairing' | 'online' | 'offline' | 'incompatible'
  agent_version?: string
  agent_connected_at?: string
  agent_enrollment?: { node_id: string; expires_at: string; consumed_at?: string; last_error?: string }
  last_error?: string
  last_latency_ms?: number
  last_checked_at?: string
  created_at: string
  updated_at: string
	group_ids: number[]
}

export interface NodeGroup {
  id: number
  name: string
  description: string
  is_default: boolean
  node_count: number
  created_at: string
  updated_at: string
}

export type NodeGroupFilter = 'default' | 'all' | `group:${number}`

export const groupFilterID = (filter: NodeGroupFilter): number | null => {
  if (!filter.startsWith('group:')) return null
  const id = Number(filter.slice(6))
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export const filterNodesByGroup = (nodes: DockerNode[], filter: NodeGroupFilter): DockerNode[] => {
  if (filter === 'all' || filter === 'default') return nodes
  const id = groupFilterID(filter)
  return id == null ? nodes : nodes.filter((node) => node.group_ids.includes(id))
}

export const nodesForFilteredSelection = (nodes: DockerNode[], filter: NodeGroupFilter, selectedIDs: string[]) => {
  const filtered = filterNodesByGroup(nodes, filter)
  const filteredIDs = new Set(filtered.map((node) => node.id))
  const selected = new Set(selectedIDs)
  return {
    filtered,
    outsideSelected: nodes.filter((node) => selected.has(node.id) && !filteredIDs.has(node.id)),
  }
}

export const fleetGroupQuery = (filter: NodeGroupFilter): string => {
  const id = groupFilterID(filter)
  return id == null ? '' : `?group_id=${id}`
}

export const nodePath = (nodeID: string, path: string) => `/nodes/${encodeURIComponent(nodeID)}${path}`
export const currentNodePath = (path: string) => nodePath(useUIStore.getState().currentNodeID, path)

export function routeNodeSearch(search: Record<string, unknown>): { node?: string } {
  if (search.node === undefined) return {}
  return { node: typeof search.node === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(search.node) ? search.node : '' }
}

export function defaultDockerNode(nodes: DockerNode[], currentID: string) {
  return nodes.find(node => node.id === currentID && node.enabled)
    ?? nodes.find(node => node.enabled && node.connection_type === 'unix')
    ?? nodes.find(node => node.enabled)
    ?? nodes[0]
}

export function formatNodeError(raw: string | undefined, zh: boolean): string {
  if (!raw) return ''
  if (!zh) return raw
  const normalized = raw.trim()
  if (normalized === 'Agent disconnected') return 'Agent 已断开连接'
  if (normalized === 'Agent credential revoked') return 'Agent 凭据已撤销，请重新配对'
  if (normalized === 'Agent is offline') return 'Agent 当前离线'
  if (normalized === 'Docker node is disabled') return '该节点已停用'
  if (normalized === 'Agent node is disabled') return '该 Agent 节点已停用'
  if (normalized.includes('protocol version is incompatible')) return 'Agent 协议版本不兼容，请升级 Agent 镜像后重启'
  if (normalized.includes('enrollment token has expired or was used')) return '配对令牌已过期或已被使用'
  return normalized
}

export function isAllowedPlaintextTCPHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!normalized) return false
  if (normalized === 'localhost' || normalized === '::1') return true
  const ipv4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number)
    if (octets.some((octet) => octet < 0 || octet > 255)) return false
    const [a, b] = octets
    if (a === 127) return true
    if (a === 10) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // Tailscale CGNAT 100.64.0.0/10
    return false
  }
  // IPv6 Unique Local (fc00::/7, including Tailscale fd7a:115c:a1e0::/48)
  if (normalized.includes(':') && /^(fc|fd)[0-9a-f]{2}:/i.test(normalized)) return true
  return false
}
