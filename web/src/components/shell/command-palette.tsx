import { useContainerViewStore } from '../../stores/container-view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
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
interface Result { id: string; label: string; detail: string; keywords?: string; type: string; run: () => void }

export function CommandPalette({ open, close, nodeID }: { open: boolean; close: () => void; nodeID: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { setCurrentNodeID, resolvedDark, setTheme } = useUIStore()
  const [search, setSearch] = useState('')
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes'), enabled: open })
  const containers = useQuery({ queryKey: ['containers', nodeID], queryFn: () => api<ContainerSummary[]>(nodePath(nodeID, '/containers')), enabled: open && !!nodeID })
  const projects = useQuery({ queryKey: ['projects', nodeID], queryFn: () => api<Project[]>(nodePath(nodeID, '/projects')), enabled: open && !!nodeID })
  const deliveries = useQuery({ queryKey: ['delivery-projects'], queryFn: () => api<Project[]>('/delivery-projects'), enabled: open })
  const rules = useQuery({ queryKey: ['notification-rules'], queryFn: () => api<{id: string; name: string}[]>('/notifications/rules'), enabled: open })
  const images = useQuery({ queryKey: ['images', nodeID], queryFn: () => api<Image[]>(nodePath(nodeID, '/images')), enabled: open && !!nodeID })
  const activeNodeName = nodes.data?.find((node) => node.id === nodeID)?.name ?? nodeID

  const groups = useMemo(() => {
    const byType = new Map<string, Result[]>()
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const matches = (result: Result) => {
      if (tokens.length === 0) return true
      const haystack = `${result.label} ${result.detail} ${result.keywords ?? ''} ${result.type}`.toLowerCase()
      return tokens.every((token) => haystack.includes(token))
    }
    const push = (result: Result) => {
      if (!matches(result)) return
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
        keywords: `node 节点 ${node.id} ${node.name} ${node.connection_type}`,
        type: zh ? '节点' : 'Nodes',
        run: () => {
          close()
          if (!active) void setCurrentNodeID(node.id)
        },
      })
    })

    ;[
      { id: 'overview', label: zh ? '打开概览' : 'Open overview', detail: zh ? '舰队与节点总览' : 'Fleet and node overview', keywords: 'overview home dashboard 概览 总览 首页', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/' }) } },
      { id: 'abnormal-containers', label: zh ? '查看异常容器' : 'View abnormal containers', detail: zh ? '容器诊断' : 'Container diagnostics', keywords: 'abnormal unhealthy containers 异常 容器 诊断', type: zh ? '操作' : 'Actions', run: () => { useContainerViewStore.getState().update(nodeID, { diagnostic: 'abnormal', search: '', states: [], health: [], source: '', project: '' }); close(); void navigate({ to: '/containers', search: { node: nodeID } }) } },
      { id: 'containers', label: zh ? '打开容器' : 'Open containers', detail: zh ? '当前节点容器列表' : 'Containers on current node', keywords: 'containers docker 容器', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/containers', search: { node: nodeID } }) } },
      { id: 'create-container', label: zh ? '新增容器' : 'New container', detail: zh ? '当前节点' : 'Current node', keywords: 'create new container 新增 创建 容器', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/containers/new', search: { node: nodeID } }) } },
      { id: 'open-projects', label: zh ? '打开项目' : 'Open projects', detail: zh ? 'Compose 项目列表' : 'Compose projects list', keywords: 'projects compose stacks 项目 编排', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/projects', search: { node: nodeID } }) } },
      { id: 'projects', label: zh ? '创建项目' : 'Create project', detail: zh ? '可视化或 Compose 配置' : 'Visual or Compose configuration', keywords: 'new create project compose 新建 创建 项目', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/projects/new', search: { node: nodeID } }) } },
      { id: 'continuous-delivery', label: zh ? '打开持续交付' : 'Open continuous delivery', detail: zh ? 'Git 发布与回滚' : 'Git releases and rollback', keywords: 'cd continuous delivery deploy release 持续交付 发布', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/continuous-delivery' }) } },
      { id: 'pull', label: zh ? '打开镜像 / 拉取镜像' : 'Open images / pull image', detail: zh ? 'Docker 镜像管理' : 'Docker image management', keywords: 'images pull registry 镜像 拉取', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/images', search: { node: nodeID } }) } },
      { id: 'networks', label: zh ? '打开网络' : 'Open networks', detail: zh ? 'Docker 网络管理' : 'Docker network management', keywords: 'networks bridge subnet 网络', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/networks', search: { node: nodeID } }) } },
      { id: 'volumes', label: zh ? '打开存储卷' : 'Open volumes', detail: zh ? '持久化存储卷管理' : 'Persistent volume management', keywords: 'volumes storage disk 存储卷 卷', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/volumes', search: { node: nodeID } }) } },
      { id: 'tasks', label: zh ? '打开任务中心' : 'Open Task Center', detail: zh ? '执行中任务、自动化与历史' : 'Active tasks, automations, and history', keywords: 'tasks schedules cron jobs 任务中心 定时任务', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/tasks' }) } },
      { id: 'audit-logs', label: zh ? '打开审计日志' : 'Open Audit Logs', detail: zh ? '关键操作留痕记录' : 'Security and operation audit trail', keywords: 'audit logs history 审计日志 操作记录', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/audit-logs' }) } },
      { id: 'nodes', label: zh ? '打开节点管理' : 'Open node management', detail: zh ? '多节点引擎接入与分组' : 'Multi-node engines and groups', keywords: 'nodes host engine agent group 节点 管理', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/nodes' }) } },
      { id: 'authentication', label: zh ? '打开认证中心' : 'Open Authentication Center', detail: zh ? 'Git、镜像仓库与 TLS 凭据' : 'Git, registry, and TLS credentials', keywords: 'auth credentials git tls token 认证中心 凭据', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/authentication' }) } },
      { id: 'inbox', label: zh ? '打开站内消息' : 'Open notifications inbox', detail: zh ? '告警与系统消息通知' : 'Alerts and system notifications', keywords: 'notifications inbox alerts 通知 站内消息 告警', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/notifications' }) } },
      { id: 'settings', label: zh ? '打开系统设置' : 'Open system settings', detail: zh ? '常规、时区、语言与通知' : 'General, timezone, language, and notifications', keywords: 'settings preferences timezone language 设置 系统设置', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings' }) } },
      { id: 'storage-cleanup', label: zh ? '打开存储清理' : 'Open storage cleanup', detail: zh ? '定时策略、预览与历史' : 'Schedules, preview and history', keywords: 'cleanup prune storage 存储清理 清理 设置', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'cleanup' }) } },
      { id: 'monitoring-settings', label: zh ? '打开监控设置' : 'Open monitoring settings', detail: zh ? '监控采样与数据保留策略' : 'Collection and retention policies', keywords: 'monitoring settings metrics 监控设置 设置', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'monitoring' }) } },
      { id: 'monitoring-history', label: zh ? '查看容器监控历史' : 'View container monitoring history', detail: zh ? '历史指标趋势与跨容器对比' : 'Historical metrics and comparison', keywords: 'monitoring history metrics charts 监控历史 监控', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/monitoring-history' }) } },
      { id: 'notifications', label: zh ? '打开通知渠道' : 'Open notification channels', detail: zh ? '飞书、Telegram 与 Webhook 渠道' : 'Feishu, Telegram, and Webhook channels', keywords: 'notification channels webhook feishu telegram 通知渠道 通知设置 设置', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/settings', hash: 'notifications' }) } },
      { id: 'account', label: zh ? '打开账户设置' : 'Open account settings', detail: zh ? '头像、资料、密码与两步验证' : 'Avatar, profile, password, and 2FA', keywords: 'account profile password 2fa passkey 账户设置 设置', type: zh ? '操作' : 'Actions', run: () => { close(); void navigate({ to: '/account' }) } },
      { id: 'toggle-theme', label: resolvedDark ? (zh ? '切换为浅色主题' : 'Switch to light theme') : (zh ? '切换为深色主题' : 'Switch to dark theme'), detail: zh ? '外观主题' : 'Appearance', keywords: 'theme dark light appearance 主题 深色 浅色', type: zh ? '操作' : 'Actions', run: () => { setTheme(resolvedDark ? 'light' : 'dark'); close() } },
    ].forEach(push)

    // Prioritize primary entity navigation (Projects, CD, Containers, Images) above sub-actions.
    projects.data?.forEach((row) => push({ id: `project-${row.backend}-${row.name}`, label: row.name, detail: row.backend === 'compose' ? 'Compose Project' : 'Swarm Stack', keywords: `project compose 项目 ${row.name}`, type: zh ? '项目' : 'Projects', run: () => { close(); void navigate({ to: '/projects/$backend/$projectName', params: { backend: row.backend, projectName: row.name }, search: { node: nodeID } }) } }))
    deliveries.data?.forEach((row) => push({ id: `delivery-${row.name}`, label: row.name, detail: zh ? '持续交付项目' : 'Continuous delivery project', keywords: `cd delivery 持续交付 ${row.name}`, type: zh ? '持续交付' : 'Continuous Delivery', run: () => { close(); void navigate({ to: '/continuous-delivery/$projectName', params: { projectName: row.name } }) } }))
    containers.data?.forEach((row) => {
      push({ id: `container-${row.id}`, label: row.name, detail: `${row.state} · ${row.image}`, keywords: `container 容器 ${row.name} ${row.image}`, type: zh ? '容器' : 'Containers', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID } }) } })
    })
    images.data?.forEach((row) => push({ id: `image-${row.id}`, label: row.tags?.[0] || row.id.slice(0, 19), detail: zh ? '查看本地镜像详情' : 'Inspect local image', keywords: `image 镜像 ${(row.tags ?? []).join(' ')}`, type: zh ? '镜像' : 'Images', run: () => { close(); void navigate({ to: '/images', search: { node: nodeID }, hash: encodeURIComponent(row.id) }) } }))
    rules.data?.forEach(r => push({ id: r.id, label: r.name, detail: zh ? '通知规则' : 'Notification rule', keywords: `notification rule 通知规则 ${r.name}`, type: zh ? '通知规则' : 'Notification rules', run: () => { close(); void navigate({ to: '/settings', hash: 'notifications?tab=rules' }) } }))

    containers.data?.forEach((row) => {
      for (const tab of ['events', 'monitoring'] as const) push({ id: `${tab}-${row.id}`, label: `${row.name} · ${tab === 'events' ? zh ? '查看事件' : 'View events' : zh ? '查看监控' : 'View monitoring'}`, detail: zh ? '容器排查' : 'Container inspection', keywords: `${row.name} ${tab}`, type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: tab }) } })
      push({ id: `logs-${row.id}`, label: zh ? `打开 ${row.name} 日志` : `Open ${row.name} logs`, detail: row.image, keywords: `logs 日志 ${row.name}`, type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: 'logs' }) } })
      push({ id: `terminal-${row.id}`, label: zh ? `打开 ${row.name} 终端` : `Open ${row.name} terminal`, detail: row.image, keywords: `terminal shell 终端 ${row.name}`, type: zh ? '容器操作' : 'Container actions', run: () => { close(); void navigate({ to: '/containers/$containerId', params: { containerId: row.id }, search: { node: nodeID }, hash: 'terminal' }) } })
      push({
        id: `restart-${row.id}`,
        label: zh ? `重启 ${row.name}` : `Restart ${row.name}`,
        detail: zh ? '容器操作' : 'Container action',
        keywords: `restart 重启 ${row.name}`,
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
          keywords: `stop 停止 ${row.name}`,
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
  }, [search, nodes.data, rules.data, containers.data, projects.data, deliveries.data, images.data, close, navigate, zh, nodeID, queryClient, setCurrentNodeID, resolvedDark, setTheme])

  return <CommandDialog
    open={open}
    shouldFilter={false}
    onOpenChange={(next) => { if (!next) { setSearch(''); close() } }}
    title={zh ? '命令中心' : 'Command center'}
    description={zh ? '搜索节点、容器、项目、镜像或操作' : 'Search nodes, containers, projects, images, or actions'}
  >
    <CommandInput value={search} onValueChange={setSearch} placeholder={zh ? '搜索节点、容器、项目、镜像或操作…' : 'Search nodes, containers, projects, images, or actions…'} />
    <CommandList>
      {groups.length === 0 && <CommandEmpty>{zh ? '没有匹配的命令或资源' : 'No matching command or resource'}</CommandEmpty>}
      {groups.map(([type, results], index) => (
        <div key={type}>
          {index > 0 && <CommandSeparator />}
          <CommandGroup heading={`${type} · ${results.length}`}>
            {results.map((row) => (
              <CommandItem key={row.id} value={row.id} onSelect={row.run} className="flex-col items-start gap-0">
                <span className="text-sm font-medium">{row.label}</span>
                {row.detail && <span className="text-xs text-muted-foreground">{row.detail}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        </div>
      ))}
    </CommandList>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
      <span className="truncate">{zh ? `当前资源范围：${activeNodeName}` : `Resource scope: ${activeNodeName}`}</span>
      <span className="hidden items-center gap-2 sm:inline-flex">
        <span>↑↓ {zh ? '选择' : 'Select'}</span>
        <span>Enter {zh ? '执行' : 'Run'}</span>
        <span>Esc {zh ? '关闭' : 'Close'}</span>
      </span>
    </div>
  </CommandDialog>
}
