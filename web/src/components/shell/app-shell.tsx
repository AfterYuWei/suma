import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import {
  Bell, Activity, Boxes, ChartNoAxesCombined, CircleGauge, Container, FileClock, FolderTree, GitPullRequest,
  HardDrive, KeyRound, Layers3, Network, PanelLeftClose,
  LogOut, PanelLeftOpen, Search, Server, Settings, UserRound,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { api, demoMode } from '../../lib/api'
import type { User } from '../../features/auth/types'
import { useI18n, type TranslationKey } from '../../lib/i18n'
import { defaultDockerNode, filterNodesByGroup, groupFilterID, routeNodeSearch, type DockerNode, type NodeGroup, type NodeGroupFilter } from '../../lib/nodes'
import { useUIStore } from '../../stores/ui'
import { toast } from '../../stores/toast'
import { LogoMark } from '../ui/logo-mark'
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue,
} from '../ui/select'
import { Separator } from '../ui/separator'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { ThemeToggle } from '../ui/theme-toggle'
import { TooltipHint } from '../ui/tooltip-hint'
import { UserAvatar } from '../ui/user-avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { Inbox } from '../../features/notifications/types'
import { CommandPalette } from './command-palette'

const navigationSections = [
  { key: 'docker', label: 'Docker', rawLabel: false, items: [{ label: 'containers', path: '/containers', icon: Container }, { label: 'projects', path: '/projects', icon: Layers3 }, { label: 'images', path: '/images', icon: Boxes }, { label: 'networks', path: '/networks', icon: Network }, { label: 'volumes', path: '/volumes', icon: HardDrive }] },
  { key: 'operations', label: 'operations', rawLabel: true, items: [{ label: 'continuousDelivery', path: '/continuous-delivery', icon: GitPullRequest }, { label: 'authenticationCenter', path: '/authentication', icon: KeyRound }, { label: 'monitoringHistory', path: '/monitoring-history', icon: ChartNoAxesCombined }, { label: 'tasks', path: '/tasks', icon: Activity }, { label: 'auditLogs', path: '/audit-logs', icon: FileClock }] },
  { key: 'system', label: 'system', rawLabel: true, items: [{ label: 'nodes', path: '/nodes', icon: Server }, { label: 'settings', path: '/settings', icon: Settings }] },
] as const

interface NavEntry { key: string; label: string; icon: typeof Container }
interface NavSection { key: string; label: string; items: NavEntry[] }

/** Latency tiers shared by trigger and items: dot + text color. */
function latencyTone(node: DockerNode) {
  if (node.status !== 'online' || node.last_latency_ms == null) {
    return { dot: 'bg-muted-foreground/60 text-muted-foreground/60', text: 'text-muted-foreground/60' }
  }
  if (node.last_latency_ms < 150) return { dot: 'bg-emerald-500 text-emerald-600 dark:text-emerald-400', text: 'text-emerald-600 dark:text-emerald-400' }
  if (node.last_latency_ms < 500) return { dot: 'bg-amber-500 text-amber-600 dark:text-amber-400', text: 'text-amber-600 dark:text-amber-400' }
  return { dot: 'bg-red-500 text-red-600 dark:text-red-400', text: 'text-red-600 dark:text-red-400' }
}

export function AppShell({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { commandOpen, setCommandOpen, sidebarOpen, toggleSidebar, language, currentNodeID, setCurrentNodeID, syncRoutedNode, currentGroupFilter, setCurrentGroupFilter } = useUIStore()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const { t } = useI18n()
  const zh = language === 'zh-CN'
  const location = useRouterState({ select: state => state.resolvedLocation ?? state.location })
  const pathname = location.pathname
  const nodeDestination = pathname === '/nodes' ? '/nodes'
    : /^\/containers(?:\/|$)/.test(pathname) ? '/containers'
    : /^\/projects(?:\/|$)/.test(pathname) ? '/projects'
    : pathname === '/images' ? '/images'
    : pathname === '/networks' ? '/networks'
    : pathname === '/volumes' ? '/volumes' : undefined
  const isOverviewRoute = pathname === '/'
  const isNodesRoute = pathname === '/nodes'
  const isNodeScopedRoute = /^\/(?:containers|projects|images|networks|volumes)(?:\/|$)/.test(pathname)
    || pathname === '/tasks'
    || pathname === '/audit-logs'
  const showGroupFilter = isOverviewRoute || isNodesRoute || isNodeScopedRoute
  const showNodeSelector = isNodeScopedRoute
  const isGlobalRoute = !showGroupFilter && !showNodeSelector
  const routedNodeID = nodeDestination ? routeNodeSearch(location.search).node : undefined
  useEffect(() => { setMobileNavOpen(false) }, [pathname])
  const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes'), refetchInterval: 30_000 })
  const groups = useQuery({ queryKey: ['node-groups'], queryFn: () => api<NodeGroup[]>('/node-groups') })
  const inbox = useQuery({ queryKey: ['notification-inbox', 'summary'], queryFn: ({ signal }) => api<Inbox>('/notifications/inbox?page_size=1', { signal }), refetchInterval: 10000 })
 const session = useQuery({ queryKey: ['session'], queryFn: () => api<User>('/auth/session') })

  const routedNode = nodes.data?.find(node => node.id === routedNodeID && node.enabled)
  const effectiveNodeID = routedNode?.id ?? currentNodeID
  useEffect(() => {
    if (routedNode) {
      // The router has already accepted navigation through the draft blockers.
      syncRoutedNode(routedNode.id)
    } else if (routedNodeID === undefined && nodes.data) {
      const fallback = defaultDockerNode(nodes.data, currentNodeID)
      if (fallback && fallback.id !== currentNodeID) void setCurrentNodeID(fallback.id)
    }
  }, [nodes.data, currentNodeID, routedNode, routedNodeID, setCurrentNodeID, syncRoutedNode])

  const selectNode = (node: string) => {
    if (nodeDestination && routedNodeID !== undefined) {
      if (node !== routedNodeID) void navigate({ to: nodeDestination, search: { node } })
    } else {
      void setCurrentNodeID(node)
    }
  }

  useEffect(() => {
    if (!groups.data) return
    if (currentGroupFilter === 'default') {
      const seeded = groups.data.find((group) => group.is_default)
      setCurrentGroupFilter(seeded ? `group:${seeded.id}` : 'all')
      return
    }
    const selectedID = groupFilterID(currentGroupFilter)
    if (currentGroupFilter !== 'all' && selectedID == null) {
      setCurrentGroupFilter('all')
      return
    }
    if (selectedID != null && !groups.data.some((group) => group.id === selectedID)) setCurrentGroupFilter('all')
  }, [groups.data, currentGroupFilter, setCurrentGroupFilter])

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen(!commandOpen)
      }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [commandOpen, setCommandOpen])

  const selectedPath = pathname === '/'
    ? '/'
    : navigationSections.map((section) => section.items.find((item) => pathname.startsWith(item.path))?.path).find(Boolean) ?? ''

  const sections: NavSection[] = [
    { key: 'overview', label: '', items: [{ key: '/', label: t('overview'), icon: CircleGauge }] },
    ...navigationSections.map((section) => ({
      key: section.key,
      label: section.rawLabel ? t(section.label as TranslationKey) : 'Docker',
      items: section.items.map(({ label, path, icon }) => ({ key: path, label: t(label as TranslationKey), icon })),
    })),
  ]

  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' })
      queryClient.setQueryData(['session'], null)
      void navigate({ to: '/', replace: true })
    } catch (error) {
      toast.error(zh ? '退出登录失败' : 'Failed to sign out', error instanceof Error ? error.message : String(error))
    }
  }

  const NavLink = ({ entry, collapsed }: { entry: NavEntry; collapsed: boolean }) => {
    const Icon = entry.icon
    const active = selectedPath === entry.key
    return (
      <Button
        variant="ghost"
        size="sm"
        className={cn(
          'w-full font-normal text-muted-foreground hover:text-foreground',
          collapsed ? 'justify-center px-0' : 'justify-start gap-2',
          active && 'bg-card font-medium text-foreground shadow-2xs hover:bg-card dark:bg-surface dark:shadow-none dark:hover:bg-surface aria-expanded:bg-surface aria-expanded:text-foreground'
        )}
        data-active={active}
        aria-current={active ? 'page' : undefined}
        onClick={() => { if (pathname === entry.key) setMobileNavOpen(false) }}
        nativeButton={false}
         render={<Link to={entry.key as never} />}
      >
        <Icon />
        <span className={collapsed ? 'sr-only' : undefined}>{entry.label}</span>
      </Button>
    )
  }

  const navigation = (mobile = false) => {
    const collapsed = !sidebarOpen && !mobile
    return (
      <div className={cn('flex flex-col', mobile ? 'min-h-0 flex-1 overflow-hidden' : 'h-full')}>
        <div className={cn('flex h-12 shrink-0 items-center gap-2 px-3', mobile && 'pr-12', collapsed && 'justify-center px-0')}>
          <LogoMark className="size-6" />
          {!collapsed && <span className="text-sm font-semibold">SUMA</span>}
        </div>
        <nav aria-label={zh ? '主导航' : 'Primary navigation'} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {sections.map((section, index) => (
            <div key={section.key}>
              {index > 0 && <Separator className="my-2 opacity-60" />}
              {section.label && !collapsed ? (
                <p className="px-2 py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {section.label}
                </p>
              ) : (
                <div className="h-1" />
              )}
              <div className="flex flex-col gap-0.5">
                {section.items.map((entry) => <NavLink key={entry.key} collapsed={collapsed} entry={{ ...entry, icon: entry.icon as unknown as typeof Container }} />)}
              </div>
            </div>
          ))}
        </nav>
        {!mobile && (
          <div className="p-2">
            <Button
              variant="ghost"
              size="sm"
              className={cn('w-full font-normal text-muted-foreground', collapsed ? 'justify-center px-0' : 'justify-start gap-2')}
              onClick={toggleSidebar}
            >
              {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              <span className={collapsed ? 'sr-only' : undefined}>{collapsed ? (zh ? '展开菜单' : 'Expand') : (zh ? '收起菜单' : 'Collapse')}</span>
            </Button>
          </div>
        )}
      </div>
    )
  }

  const currentNode = nodes.data?.find((node) => node.id === effectiveNodeID)
  const filteredNodes = filterNodesByGroup(nodes.data ?? [], currentGroupFilter)
  const currentOutsideFilter = currentNode != null && !filteredNodes.some((node) => node.id === currentNode.id)
  const selectedGroup = groups.data?.find((group) => group.id === groupFilterID(currentGroupFilter))

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <aside className="hidden shrink-0 overflow-hidden transition-all lg:block" style={{ width: sidebarOpen ? 200 : 60 }}>
        {navigation()}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 px-3 md:px-4">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={zh ? '打开导航' : 'Open navigation'}
            onClick={() => setMobileNavOpen(true)}
          >
            <PanelLeftOpen />
          </Button>

          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            {showGroupFilter && (
              <Select<NodeGroupFilter> value={currentGroupFilter} onValueChange={(value) => value && setCurrentGroupFilter(value)}>
                <SelectTrigger aria-label={zh ? '节点分组筛选' : 'Node group filter'} className="w-9 shrink-0 px-2 [&>svg:last-child]:hidden sm:w-44 sm:pl-2.5 sm:[&>svg:last-child]:block">
                  <FolderTree className="shrink-0 text-muted-foreground" />
                  <SelectValue className="hidden sm:flex">
                    <span className="truncate">{currentGroupFilter === 'all' ? (zh ? '全部分组' : 'All groups') : selectedGroup?.name ?? (zh ? '加载中' : 'Loading')}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="min-w-40">
                  <SelectGroup>
                    <SelectLabel>{zh ? '节点分组筛选' : 'Node group filter'}</SelectLabel>
                    <SelectItem value="all">{zh ? '全部分组' : 'All groups'}</SelectItem>
                  </SelectGroup>
                  {(groups.data ?? []).length > 0 && <SelectSeparator />}
                  {(groups.data ?? []).map((group) => <SelectItem key={group.id} value={`group:${group.id}`}>{`${group.name} · ${group.node_count}`}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {showNodeSelector && (
              <Select value={effectiveNodeID} onValueChange={value => { if (value) selectNode(String(value)) }}>
                <SelectTrigger aria-label={zh ? '当前 Docker 节点' : 'Current Docker node'} className="min-w-0 max-w-40 flex-1 sm:w-56 sm:max-w-none sm:flex-none">
                  <SelectValue>
                    {currentNode && (
                      <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                        <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full bg-current', latencyTone(currentNode).dot)} />
                        <span className="truncate">{currentNode.name}</span>
                        {currentOutsideFilter && <span className="hidden shrink-0 text-[10px] text-amber-600 sm:inline dark:text-amber-400">{zh ? '筛选外' : 'outside'}</span>}
                        <span className={cn('ml-auto hidden shrink-0 font-mono text-xs leading-none tabular-nums sm:inline', latencyTone(currentNode).text)}>
                          {currentNode.status === 'online' && currentNode.last_latency_ms != null ? `${currentNode.last_latency_ms}ms` : zh ? '离线' : 'offline'}
                        </span>
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {currentOutsideFilter && currentNode && <SelectGroup>
                    <SelectLabel>{zh ? '当前节点 · 分组外' : 'Current node · outside filter'}</SelectLabel>
                    <SelectItem value={currentNode.id} disabled={!currentNode.enabled}>{currentNode.name}</SelectItem>
                  </SelectGroup>}
                  {currentOutsideFilter && filteredNodes.length > 0 && <SelectSeparator />}
                  {filteredNodes.length > 0 && <SelectGroup>
                    <SelectLabel>{zh ? '分组内节点' : 'Filtered nodes'}</SelectLabel>
                    {filteredNodes.map((node) => {
                    const tone = latencyTone(node)
                    return (
                      <SelectItem key={node.id} value={node.id} disabled={!node.enabled}>
                        <span className="flex w-full items-center gap-2">
                          <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full bg-current', tone.dot)} />
                          <span className="min-w-0 whitespace-normal wrap-anywhere">{`${node.name} · ${node.connection_type.toUpperCase()}`}</span>
                          <span className={cn('ml-auto shrink-0 font-mono text-xs leading-none tabular-nums', tone.text)}>
                            {node.status === 'online' && node.last_latency_ms != null ? `${node.last_latency_ms}ms` : zh ? '离线' : 'offline'}
                          </span>
                        </span>
                      </SelectItem>
                    )
                    })}
                  </SelectGroup>}
                  {filteredNodes.length === 0 && <div className="px-2 py-3 text-center text-xs text-muted-foreground">{zh ? '此分组下暂无节点' : 'No nodes in this group'}</div>}
                </SelectContent>
              </Select>
            )}
            {isGlobalRoute && <Badge variant="secondary" className="shrink-0 font-normal text-muted-foreground">{zh ? '全局视图' : 'Global view'}</Badge>}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            {demoMode && <Badge variant="secondary" className="hidden sm:inline-flex">{zh ? '演示模式' : 'Demo mode'}</Badge>}
            <TooltipHint content={`${t('searchCommand')} (⌘K / Ctrl+K)`}><Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 px-2 text-muted-foreground"
              aria-label={t('searchCommand')}
              onClick={() => setCommandOpen(true)}
            >
              <Search className="size-4" />
              <kbd className="hidden rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-block">⌘K</kbd>
            </Button></TooltipHint>
            <TooltipHint content={zh ? (inbox.data?.unread ? `站内消息（${inbox.data.unread} 条未读）` : '站内消息') : (inbox.data?.unread ? `Inbox (${inbox.data.unread} unread)` : 'Inbox')}>
              <Button size="icon-sm" variant="ghost" aria-label={zh ? '站内消息' : 'Inbox'} nativeButton={false} render={<Link to="/notifications" />} className="relative"><Bell />{!!inbox.data?.unread && <span className="absolute -top-1 -right-1 rounded bg-foreground px-1 text-[10px] text-background">{inbox.data.unread}</span>}</Button>
            </TooltipHint>
            <ThemeToggle />
            {session.data && <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="h-9 gap-2 px-1.5 sm:px-2" aria-label={zh ? '用户菜单' : 'User menu'} />}>
                <UserAvatar user={session.data} className="size-7" />
                <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">{session.data.nickname || session.data.username}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex flex-col gap-0.5">
                    <span className="truncate text-sm text-foreground">{session.data.nickname || session.data.username}</span>
                    <span className="truncate font-normal">{session.data.email || session.data.username}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => void navigate({ to: '/account' })}><UserRound />{zh ? '账户设置' : 'Account settings'}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void logout()}><LogOut />{t('signOut')}</DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
        </header>

        <main className="min-h-0 min-w-0 flex-1 px-2 pb-2 md:px-3 md:pb-3">
          <div className="h-full overflow-y-auto rounded-lg bg-card px-3 py-3.5 md:px-4 md:py-4">{children}</div>
        </main>
      </div>

      <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xs flex-col gap-0 overflow-hidden p-0 sm:max-w-xs">
          <DialogTitle className="sr-only">{zh ? '主导航' : 'Primary navigation'}</DialogTitle>
          {navigation(true)}
        </DialogContent>
      </Dialog>
      <CommandPalette nodeID={effectiveNodeID} open={commandOpen} close={() => setCommandOpen(false)} />
    </div>
  )
}
