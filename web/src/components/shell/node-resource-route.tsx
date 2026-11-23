import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useMatch, useNavigate } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'
import { api, ApiError } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { defaultDockerNode, routeNodeSearch, type DockerNode } from '../../lib/nodes'
import { NodeResourceContext } from '../../lib/node-resource-context'
import { useUIStore } from '../../stores/ui'
import { Button } from '../ui/button'
import { ErrorState } from '../ui/error-state'
import { LoadingState } from '../ui/loading-state'

export function NodeResourceRoute({ children, pinLegacy = false }: { children: ReactNode; pinLegacy?: boolean }) {
  const location = useLocation()
  const match = useMatch({ strict: false, select: route => ({ pathname: route.pathname, search: route.search }) })
  const navigate = useNavigate()
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const current = useUIStore(state => state.currentNodeID)
  const requested = routeNodeSearch(match.search).node
  const query = useQuery({ queryKey: ['nodes'], queryFn: ({ signal }) => api<DockerNode[]>('/nodes', { signal }) })
  const nodes = query.data ?? []
  const node = requested === undefined ? defaultDockerNode(nodes, current) : nodes.find(row => row.id === requested)
  const pin = pinLegacy && requested === undefined && node?.enabled ? node.id : undefined

  useEffect(() => {
    if (!pin || location.pathname !== match.pathname) return
    const search = new URLSearchParams(location.searchStr)
    search.set('node', pin)
    void navigate({ href: `${location.pathname}?${search}${location.hash ? '#' + location.hash : ''}`, replace: true })
  }, [location.pathname, location.searchStr, location.hash, match.pathname, navigate, pin])

  if (query.isPending) return <LoadingState label={zh ? '正在加载节点' : 'Loading node'} />
  if (query.isError && !query.data) return <NodeResourceError error={query.error} retry={() => void query.refetch()} />
  if (!node?.enabled) return <div className="space-y-2">
    <ErrorState description={node ? (zh ? `节点 ${node.name} 已停用。` : `Node ${node.name} is disabled.`) : (zh ? '找不到目标 Docker 节点。' : 'The target Docker node was not found.')} />
    <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/nodes" search={node ? { node: node.id } : {}} />}>{zh ? '查看节点' : 'View nodes'}</Button>
  </div>
  if (pin) return <LoadingState label={zh ? '正在定位节点' : 'Opening node'} />
  return <NodeResourceContext.Provider key={node.id} value={node}>{children}</NodeResourceContext.Provider>
}

export function NodeResourceError({ node, error, missing, retry }: { node?: DockerNode; error: unknown; missing?: string; retry: () => void }) {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const notFound = error instanceof ApiError && error.status === 404
  const unavailable = node && (node.status !== 'online' || (error instanceof ApiError && error.status === 503))
  return <div className="space-y-2">
    <ErrorState description={unavailable ? (zh ? `无法连接节点 ${node.name}。` : `Unable to connect to node ${node.name}.`) : notFound && missing ? missing : error instanceof Error ? error.message : (zh ? '无法读取资源。' : 'Unable to read the resource.')} />
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={retry}>{zh ? '重试' : 'Retry'}</Button>
      {node && <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/nodes" search={{ node: node.id }} />}>{zh ? '查看节点信息' : 'View node information'}</Button>}
    </div>
  </div>
}
