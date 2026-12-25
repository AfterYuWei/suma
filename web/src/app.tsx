import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Link, Outlet, RouterProvider, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { Compass } from 'lucide-react'
import { lazy, Suspense, type ComponentType } from 'react'
import { AppShell } from './components/shell/app-shell'
import { NodeResourceRoute } from './components/shell/node-resource-route'
import { Button } from './components/ui/button'
import { EmptyState } from './components/ui/empty-state'
import { ApiError } from './lib/api'
import { useI18n } from './lib/i18n'
import { routeNodeSearch } from './lib/nodes'
import { TimeZoneProvider } from './features/settings/time-zone-provider'
import { AuthGate } from './features/auth/auth-gate'
import { OverviewPage } from './pages/overview'
import { ContainersPage } from './pages/containers'
import { ImagesPage } from './pages/images'
import { NetworksPage } from './pages/networks'
import { VolumesPage } from './pages/volumes'
import { TasksPage } from './pages/tasks'
import { AuditLogsPage } from './pages/audit-logs'
import { ComposePage } from './pages/compose'
import { ContinuousDeliveryPage } from './pages/continuous-delivery'
import { NotificationInbox } from './features/notifications/inbox'
import { SettingsPage } from './pages/settings'
import { AuthenticationPage } from './pages/authentication'
import { NodesPage } from './pages/nodes'
import { AccountPage } from './pages/account'
import { AppDialog } from './components/ui/app-dialog'
import { Toaster } from './components/ui/toaster'
import { Spinner } from './components/ui/spinner'
import { TooltipProvider } from './components/ui/tooltip'

const MonitoringHistoryPage = lazy(() => import('./features/monitoring/history').then(module => ({ default: module.MonitoringHistoryPage })))
const MonitoringHistoryDetailPage = lazy(() => import('./features/monitoring/history').then(module => ({ default: module.MonitoringHistoryDetailPage })))
const ContainerDetailPage = lazy(() => import('./pages/container-detail').then((module) => ({ default: module.ContainerDetailPage })))
const ContainerCreatePage = lazy(() => import('./pages/container-create').then(module => ({ default: module.ContainerCreatePage })))
const ComposeDetailPage = lazy(() => import('./pages/compose-detail').then((module) => ({ default: module.ComposeDetailPage })))
const ProjectCreatePage = lazy(() => import('./pages/project-create').then((module) => ({ default: module.ProjectCreatePage })))
const ProjectTakeoverPage = lazy(() => import('./pages/project-takeover').then((module) => ({ default: module.ProjectTakeoverPage })))
const ContinuousDeliveryDetailPage = lazy(() => import('./pages/continuous-delivery-detail').then((module) => ({ default: module.ContinuousDeliveryDetailPage })))
const ContinuousDeliveryCreatePage = lazy(() => import('./pages/continuous-delivery-create').then((module) => ({ default: module.ContinuousDeliveryCreatePage })))
function DeferredFallback() {
  const { language } = useI18n()
  return <div role="status" className="grid min-h-72 place-items-center gap-2 text-muted-foreground"><Spinner /><span className="text-sm">{language === 'zh-CN' ? '正在加载模块' : 'Loading module'}</span></div>
}
const deferred = (Component: ComponentType, nodeScope?: 'resource' | 'detail') => () => {
  const content = <Suspense fallback={<DeferredFallback />}><Component /></Suspense>
  return nodeScope ? <NodeResourceRoute pinLegacy={nodeScope === 'detail'}>{content}</NodeResourceRoute> : content
}

const rootRoute = createRootRoute({ component: () => <AuthGate><TimeZoneProvider><AppShell><Outlet /></AppShell></TimeZoneProvider></AuthGate> })
const overviewRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: OverviewPage })
const containersRoute = createRoute({ getParentRoute: () => rootRoute, path: '/containers', component: () => <NodeResourceRoute><ContainersPage /></NodeResourceRoute>, validateSearch: routeNodeSearch, beforeLoad: ({ location }) => { if (location.hash === 'monitoring-history') throw redirect({ to: '/monitoring-history', hash: '', replace: true }) } })
const monitoringHistoryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/monitoring-history', component: deferred(MonitoringHistoryPage) })
const monitoringHistoryDetailRoute = createRoute({ getParentRoute: () => rootRoute, path: '/monitoring-history/$instanceId', component: deferred(MonitoringHistoryDetailPage), validateSearch: (search: Record<string, unknown>): { compare?: string } => ({ compare: typeof search.compare === 'string' ? search.compare : undefined }), remountDeps: ({ params }) => params.instanceId })
const legacyMonitoringHistoryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/containers/history/$instanceId', validateSearch: (search: Record<string, unknown>): { compare?: string } => ({ compare: typeof search.compare === 'string' ? search.compare : undefined }), beforeLoad: ({ params, search }) => { throw redirect({ to: '/monitoring-history/$instanceId', params: { instanceId: params.instanceId }, search, replace: true }) } })
const containerDetailRoute = createRoute({ getParentRoute: () => rootRoute, path: '/containers/$containerId', component: deferred(ContainerDetailPage, 'detail'), validateSearch: routeNodeSearch, remountDeps: ({ params }) => params.containerId })
const containerCreateRoute = createRoute({ getParentRoute: () => rootRoute, path: '/containers/new', component: deferred(ContainerCreatePage, 'resource'), validateSearch: routeNodeSearch })
const imagesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/images', component: () => <NodeResourceRoute><ImagesPage /></NodeResourceRoute>, validateSearch: routeNodeSearch })
const networksRoute = createRoute({ getParentRoute: () => rootRoute, path: '/networks', component: () => <NodeResourceRoute><NetworksPage /></NodeResourceRoute>, validateSearch: routeNodeSearch })
const volumesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/volumes', component: () => <NodeResourceRoute><VolumesPage /></NodeResourceRoute>, validateSearch: routeNodeSearch })
const tasksRoute = createRoute({ getParentRoute: () => rootRoute, path: '/tasks', component: TasksPage, validateSearch: (search: Record<string, unknown>): { tab?: string } => ({ tab: typeof search.tab === 'string' && ['schedules', 'records'].includes(search.tab) ? search.tab : undefined }) })
const auditRoute = createRoute({ getParentRoute: () => rootRoute, path: '/audit-logs', component: AuditLogsPage })
const projectsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects', component: () => <NodeResourceRoute><ComposePage /></NodeResourceRoute>, validateSearch: routeNodeSearch })
const projectCreateRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/new', component: deferred(ProjectCreatePage, 'resource'), validateSearch: routeNodeSearch })
const projectSearch = (search: Record<string, unknown>): { node?: string; task?: string; action?: string; view?: 'cd' } => ({ ...routeNodeSearch(search), view: search.view === 'cd' ? 'cd' : undefined, task: typeof search.task === 'string' ? search.task : undefined, action: typeof search.action === 'string' ? search.action : undefined })
const projectDetailRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/$backend/$projectName', component: deferred(ComposeDetailPage, 'detail'), validateSearch: projectSearch, remountDeps: ({ params }) => [params.backend, params.projectName] })
const projectTakeoverRoute = createRoute({ getParentRoute: () => rootRoute, path: '/projects/$backend/$projectName/takeover', component: deferred(ProjectTakeoverPage, 'detail'), validateSearch: routeNodeSearch, remountDeps: ({ params }) => [params.backend, params.projectName] })
const composeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/compose', beforeLoad: () => { throw redirect({ to: '/projects' }) } })
const composeDetailRoute = createRoute({ getParentRoute: () => rootRoute, path: '/compose/$projectName', validateSearch: projectSearch, beforeLoad: ({ params, search, location }) => { throw redirect({ to: '/projects/$backend/$projectName', params: { backend: 'compose', projectName: params.projectName }, search, hash: location.hash, replace: true }) } })
const continuousDeliveryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/continuous-delivery', component: ContinuousDeliveryPage, validateSearch: (search: Record<string, unknown>): {view?: 'records'; task?: string} => ({view: search.view === 'records' ? 'records' : undefined, task: typeof search.task === 'string' && search.task.length <= 64 ? search.task : undefined}) })
const continuousDeliveryCreateRoute = createRoute({ getParentRoute: () => rootRoute, path: '/continuous-delivery/new/project', component: deferred(ContinuousDeliveryCreatePage) })
const continuousDeliveryDetailRoute = createRoute({ getParentRoute: () => rootRoute, path: '/continuous-delivery/$projectName', component: deferred(ContinuousDeliveryDetailPage), validateSearch: (search: Record<string, unknown>): { view?: 'records'; record?: number } => {
  if (search.view !== 'records') return {}
  const record = typeof search.record === 'number' || typeof search.record === 'string' ? Number(search.record) : 0
  return { view: 'records', record: Number.isSafeInteger(record) && record > 0 ? record : undefined }
}, remountDeps: ({ params }) => params.projectName })
const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  component: NotificationInbox,
  validateSearch: (search: Record<string, unknown>): { filter?: 'all' | 'unread' | 'ongoing' } => ({
    filter: typeof search.filter === 'string' && ['all', 'unread', 'ongoing'].includes(search.filter)
      ? (search.filter as 'all' | 'unread' | 'ongoing')
      : undefined,
  }),
})
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: SettingsPage })
const authenticationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/authentication',
  component: AuthenticationPage,
  validateSearch: (search: Record<string, unknown>): { tab?: 'git-providers' | 'git' | 'registries' | 'docker-tls'; connected?: string; provider_error?: string } => ({
    tab: typeof search.tab === 'string' && ['git-providers', 'git', 'registries', 'docker-tls'].includes(search.tab) ? (search.tab as 'git-providers' | 'git' | 'registries' | 'docker-tls') : undefined,
    connected: typeof search.connected === 'string' ? search.connected : undefined,
    provider_error: typeof search.provider_error === 'string' ? search.provider_error : undefined,
  }),
})
const nodesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/nodes', component: NodesPage, validateSearch: routeNodeSearch })
const accountRoute = createRoute({ getParentRoute: () => rootRoute, path: '/account', component: AccountPage })
function NotFoundPage() {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  return <EmptyState
    icon={<Compass className="size-5" />}
    title={zh ? '页面不存在' : 'Page not found'}
    detail={zh ? '访问的地址无效或已被移除。' : 'The page you requested does not exist or has moved.'}
    action={<Button nativeButton={false} render={<Link to="/" />}>{zh ? '返回概览' : 'Back to overview'}</Button>}
  />
}

const router = createRouter({
  routeTree: rootRoute.addChildren([overviewRoute, containersRoute, monitoringHistoryRoute, monitoringHistoryDetailRoute, legacyMonitoringHistoryRoute, containerCreateRoute, containerDetailRoute, imagesRoute, networksRoute, volumesRoute, tasksRoute, auditRoute, projectsRoute, projectCreateRoute, projectDetailRoute, projectTakeoverRoute, composeRoute, composeDetailRoute, continuousDeliveryRoute, continuousDeliveryCreateRoute, continuousDeliveryDetailRoute, authenticationRoute, nodesRoute, settingsRoute, accountRoute, notificationsRoute]),
  defaultNotFoundComponent: NotFoundPage,
})
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: (failureCount, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 1,
    },
  },
})

declare module '@tanstack/react-router' { interface Register { router: typeof router } }

export function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><RouterProvider router={router} /><AppDialog /><Toaster /></TooltipProvider></QueryClientProvider>
}
