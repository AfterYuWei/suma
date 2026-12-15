import { useContainerViewStore } from '../../stores/container-view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useMemo } from 'react'
import type { ContainerSummary } from '../../features/containers/types'
import { api } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { nodePath, type DockerNode } from '../../lib/nodes'
import { confirmDialog } from '../../stores/dialog'
import { useUIStore } from '../../stores/ui'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '../ui/command'

interface Project { name: string; backend: string }
interface Image { id: string; tags: string[] }
interface Result { id: string; label: string; detail: string; type: string; run: () => void }

export function CommandPalette({ open, close, nodeID }: { open: boolean; close: () => void; nodeID: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setCurrentNodeID = useUIStore((state) => state.setCurrentNodeID)
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes'), enabled: open })
  const containers = useQuery({ queryKey: ['containers', nodeID], queryFn: () => api<ContainerSummary[]>(nodePath(nodeID, '/containers')), enabled: open && !!nodeID })
  const projects = useQuery({ queryKey: ['projects', nodeID], queryFn: () => api<Project[]>(nodePath(nodeID, '/projects')), enabled: open && !!nodeID })
  const deliveries = useQuery({ queryKey: ['delivery-projects'], queryFn: () => api<Project[]>('/delivery-projects'), enabled: open })
  const rules = useQuery({ queryKey: ['notification-rules'], queryFn: () => api<{id: string; name: string}[]>('/notifications/rules'), enabled: open })
  const images = useQuery({ queryKey: ['images', nodeID], queryFn: () => api<Image[]>(nodePath(nodeID, '/images')), enabled: open && !!nodeID })

  const groups = useMemo(() => {
    const byType = new Map<string, Result[]>()
    const push = (result: Result) => {
      const bucket = byType.get(result.type) ?? []
      bucket.push(result)
      byType.set(result.type, bucket)
    }

    nodes.data?.filter((node) => node.enabled).forEach((node) => {
      const active = node.id === nodeID
      const latency = node.status === 'online' && node.last_latency_ms != null ? ` · ${node.last_latency_ms}ms` : ''
      push({
        id: `node-${node.id}`,
        label: active ? `${node.name} (${zh ? '当前节点' : 'Current node'})` : `${zh ? '切换节点：' : 'Switch node: '}${node.name}`,
        detail: `${node.connection_type.toUpperCase()} · ${node.status === 'online' ? (zh ? '在线' : 'online') : (zh ? '离线' : 'offline')}${latency}`,
        type: zh ? '节点' : 'Nodes',
        run: () => {
          close()
          if (!active) void setCurrentNodeID(node.id)
        },
      })
    })

    ;[
      { id: 'abnormal-containers', label: zh ? '查看异常容器' : 'View abnormal containers', detail: zh ? '容器诊断' : 'Container diagnostics', type: zh ? '操作' : 'Actions', run: () => { useContainerViewStore.getState().update(nodeID, { diagnostic: 'abnormal', search: '', states: [], health: [], source: '', project: '' }); close(); void navigate({ to: '/containers', search: { node: nodeID } }) } },
      { id: 'containers', label: zh ? '打开容器' : 'Open containers', detail: zh ? '导航' : 'Navigation', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/containers', search: { node: nodeID } }) } },
      { id: 'create-container', label: zh ? '新增容器' : 'New container', detail: zh ? '当前节点' : 'Current node', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/containers/new', search: { node: nodeID } }) } },
      { id: 'projects', label: zh ? '创建项目' : 'Create project', detail: zh ? '可视化或 Compose 配置' : 'Visual or Compose configuration', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/projects/new', search: { node: nodeID } }) } },
      { id: 'continuous-delivery', label: zh ? '打开持续交付' : 'Open continuous delivery', detail: zh ? 'Git 发布与回滚' : 'Git releases and rollback', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/continuous-delivery' }) } },
      { id: 'pull', label: zh ? '拉取镜像' : 'Pull an image', detail: zh ? 'Docker 镜像' : 'Docker image', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/images', search: { node: nodeID } }) } },
      { id: 'authentication', label: zh ? '打开认证中心' : 'Open Authentication Center', detail: zh ? 'Git 与镜像仓库凭据' : 'Git and registry credentials', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/authentication' }) } },
      { id: 'storage-cleanup', label: zh ? '打开存储清理' : 'Open storage cleanup', detail: zh ? '定时策略、预览与历史' : 'Schedules, preview and history', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'cleanup' }) } },
      { id: 'monitoring-settings', label: zh ? '打开监控设置' : 'Open monitoring settings', detail: '', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'monitoring' }) } },
      { id: 'monitoring-history', label: zh ? '查看容器监控历史' : 'View container monitoring history', detail: '', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/monitoring-history' }) } },
      { id: 'notifications', label: zh ? '打开通知渠道' : 'Open notification channels', detail: '', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'notifications' }) } },
      { id: 'account', label: zh ? '打开账户设置' : 'Open account settings', detail: zh ? '头像、资料与密码' : 'Avatar, profile, and password', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/account' }) } },
    ].forEach(push)

    // Prioritize primary entity navigation (Projects, CD, Containers, Images) above sub-actions.
    projects.data?.forEach((row) => push({ id: `project-${row.backend}-${row.name}`, label: row.name, detail: row.backend === 'compose' ? 'Compose Project' : 'Swarm Stack', type: zh ? '项目' : 'Projects', run: () => { close(); void navigate({ to: '/projects/$backend/$projectName', params: { backend: row.backend, projectName: row.name }, search: { node: nodeID } }) } }))
    deliveries.data?.forEach((row) => push({ id: `delivery-${row.name}`, label: row.name, detail: zh ? '持续交付项目' : 'Continuous delivery project', type: zh ? '持续交付' : 'Continuous Delivery', run: () => { close(); void navigate({ to: '/continuous-delivery/$projectName', params: { projectName: row.name } }) } }))
    containers.data?.forEach((row) => {
      push({ id: `container-${row.id}`, label: row.name, detail: `${row.state} · ${row.image}`, type: zh ? '容器' : 'Containers', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID } }) } })
    })
    images.data?.forEach((row) => push({ id: `image-${row.id}`, label: row.tags?.[0] || row.id.slice(0, 19), detail: zh ? '查看本地镜像详情' : 'Inspect local image', type: zh ? '镜像' : 'Images', run: () => { close(); void navigate({ to: '/images', search: { node: nodeID }, hash: encodeURIComponent(row.id) }) } }))
    rules.data?.forEach(r => push({ id: r.id, label: r.name, detail: zh ? '通知规则' : 'Notification rule', type: zh ? '通知规则' : 'Notification rules', run: () => { close(); void navigate({ to: '/settings', hash: 'notifications?tab=rules' }) } }))

    containers.data?.forEach((row) => {
      for (const tab of ['events', 'monitoring'] as const) push({ id: `${tab}-${row.id}`, label: `${row.name} · ${tab === 'events' ? zh ? '查看事件' : 'View events' : zh ? '查看监控' : 'View monitoring'}`, detail: zh ? '容器排查' : 'Container inspection', type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: tab }) } })
      push({ id: `logs-${row.id}`, label: zh ? `打开 ${row.name} 日志` : `Open ${row.name} logs`, detail: row.image, type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: 'logs' }) } })
      push({ id: `terminal-${row.id}`, label: zh ? `打开 ${row.name} 终端` : `Open ${row.name} terminal`, detail: row.image, type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: 'terminal' }) } })
      push({
        id: `restart-${row.id}`,
        label: zh ? `重启 ${row.name}` : `Restart ${row.name}`,
        detail: zh ? '容器操作' : 'Container action',
        type: zh ? '容器操作' : 'Container actions',
        run: () => {
          void confirmDialog({ title: zh ? `重启 ${row.name}？` : `Restart ${row.name}?`, description: zh ? '容器主进程将收到重启信号并重新启动。' : 'The container will be restarted.', confirmLabel: zh ? '重启' : 'Restart' }).then((confirmed) => {
            if (!confirmed) return
            close()
            void api(nodePath(nodeID, `/containers/${row.id}/restart`), { method: 'POST' }).then(() => {
              void queryClient.invalidateQueries({ queryKey: ['containers', nodeID] })
              void queryClient.invalidateQueries({ queryKey: ['container-runtime', nodeID] })
            })
          })
        },
      })
      if (row.state === 'running') {
        push({
          id: `stop-${row.id}`,
          label: `${zh ? '停止' : 'Stop'} ${row.name}`,
          detail: zh ? '容器操作' : 'Container action',
          type: zh ? '容器操作' : 'Container actions',
          run: () => {
            void confirmDialog({ title: zh ? `停止 ${row.name}？` : `Stop ${row.name}?`, description: zh ? '容器将收到正常停止信号。' : 'The container will receive a graceful stop signal.', confirmLabel: zh ? '停止' : 'Stop' }).then((confirmed) => {
              if (!confirmed) return
              close()
              void api(nodePath(nodeID, `/containers/${row.id}/stop`), { method: 'POST' }).then(() => {
                void queryClient.invalidateQueries({ queryKey: ['containers', nodeID] })
                void queryClient.invalidateQueries({ queryKey: ['container-runtime', nodeID] })
              })
            })
          },
        })
      }
    })
    return [...byType.entries()]
  }, [nodes.data, rules.data, containers.data, projects.data, deliveries.data, images.data, close, navigate, zh, nodeID, queryClient, setCurrentNodeID])

  return <CommandDialog
    open={open}
    onOpenChange={(next) => { if (!next) close() }}
    title={zh ? '命令中心' : 'Command center'}
    description={zh ? '搜索节点、容器、项目、镜像或操作' : 'Search nodes, containers, projects, images, or actions'}
  >
    <CommandInput placeholder={zh ? '搜索节点、容器、项目、镜像或操作' : 'Search nodes, containers, projects, images, or actions'} />
    <CommandList>
      <CommandEmpty>{zh ? '没有匹配的命令或资源' : 'No matching command or resource'}</CommandEmpty>
      {groups.map(([type, results], index) => (
        <div key={type}>
          {index > 0 && <CommandSeparator />}
          <CommandGroup heading={`${type} · ${results.length}`}>
            {results.map((row) => (
              <CommandItem key={row.id} value={`${row.label} ${row.detail}`} onSelect={row.run} className="flex-col items-start gap-0">
                <span className="text-sm font-medium">{row.label}</span>
                {row.detail && <span className="text-xs text-muted-foreground">{row.detail}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        </div>
      ))}
    </CommandList>
  </CommandDialog>
}
