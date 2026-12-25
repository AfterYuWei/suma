import { useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, ArrowUpRight, CheckCheck, CheckCircle2, ChevronDown, Info, Lightbulb, Search, Settings, X } from 'lucide-react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '../../components/ui/button'
import { Badge } from '../../components/ui/badge'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../../components/ui/input-group'
import { ListPagination } from '../../components/ui/list-pagination'
import { LoadingState } from '../../components/ui/loading-state'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Spinner } from '../../components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { TooltipHint } from '../../components/ui/tooltip-hint'
import { ResourceFrame } from '../../pages/images'
import { api, ApiError } from '../../lib/api'
import { useDateTime } from '../../lib/time-zone'
import { useI18n } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import type { ListPageSize } from '../../stores/ui'
import { cn } from '@/lib/utils'
import { ErrorText } from './common'
import { notificationCategoryOptions, relativeNotificationTime, useOpsText } from './helpers'
import type { InboxPage, NotificationEvent } from './types'
import { compactResource, notificationCard, presentNotification } from './presentation'

const filters = ['all', 'unread', 'ongoing'] as const
type InboxFilter = typeof filters[number]
const diagnosticTypes = new Set(['container.oom', 'container.exited', 'container.restart_loop', 'container.unhealthy', 'node.offline', 'agent.error'])

function statusPresentation(status: string) {
  switch (status) {
    case 'critical':
    case 'error':
      return { Icon: AlertCircle, badge: 'bg-red-500/12 text-red-600 dark:text-red-400', accent: 'border-l-red-500/80' }
    case 'warning':
    case 'pending':
      return { Icon: AlertTriangle, badge: 'bg-amber-500/12 text-amber-600 dark:text-amber-400', accent: 'border-l-amber-500/80' }
    case 'recovered':
    case 'success':
      return { Icon: CheckCircle2, badge: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400', accent: 'border-l-emerald-500/80' }
    default:
      return { Icon: Info, badge: 'bg-sky-500/12 text-sky-600 dark:text-sky-400', accent: 'border-l-sky-500/80' }
  }
}

export function NotificationInbox() {
  const t = useOpsText()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { language } = useI18n()
  const location = useLocation()
  const eventID = location.hash
  const searchFilter = new URLSearchParams(location.searchStr).get('filter')
  const initialFilter: InboxFilter = searchFilter === 'unread' || searchFilter === 'ongoing' ? searchFilter : 'all'
  const [filter, setFilter] = useState<InboxFilter>(initialFilter)
  const [category, setCategory] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState<ListPageSize>(20)

  useEffect(() => {
    if (searchFilter === 'unread' || searchFilter === 'ongoing' || searchFilter === 'all') {
      setFilter(searchFilter)
      setPage(0)
    }
  }, [searchFilter])

  const clearPinnedHash = () => {
    if (eventID) void navigate({ to: '/notifications', hash: '', replace: true })
  }

  useEffect(() => {
    const trimmed = search.trim()
    if (!trimmed) {
      setDebouncedSearch('')
      return
    }
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 200)
    return () => clearTimeout(timer)
  }, [search])

  const queryParams = new URLSearchParams({
    filter,
    page: String(page + 1),
    page_size: String(pageSize),
  })
  if (category !== 'all') queryParams.set('category', category)
  if (debouncedSearch) queryParams.set('q', debouncedSearch)

  const query = useQuery({
    queryKey: ['notification-inbox', filter, category, debouncedSearch, page, pageSize],
    queryFn: ({ signal }) => api<InboxPage>(`/notifications/inbox?${queryParams.toString()}`, { signal }),
    refetchInterval: page === 0 ? 5000 : false,
  })
  const onPage = query.data?.items.some(item => item.id === eventID) ?? false
  const linked = useQuery({
    queryKey: ['notification-inbox', 'event', eventID],
    queryFn: ({ signal }) => api<NotificationEvent>(`/notifications/inbox/${encodeURIComponent(eventID)}`, { signal }),
    enabled: !!eventID && !onPage && !query.isPending,
    retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status === 404),
  })
  const read = useMutation({
    mutationFn: (id: string | undefined) => api(id === undefined ? '/notifications/inbox/read-all' : `/notifications/inbox/${encodeURIComponent(id)}/read`, { method: 'POST' }),
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
      if (id === undefined) toast.success(t('已将全部消息标为已读', 'All messages marked as read'))
    },
  })
  const total = query.data?.total ?? query.data?.items.length ?? 0
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  useEffect(() => {
    if (query.data && page >= pageCount) setPage(pageCount - 1)
  }, [query.data, page, pageCount])
  const linkedAvailable = onPage || linked.data?.id === eventID
  useEffect(() => {
    if (!linkedAvailable || !eventID) return
    const frame = requestAnimationFrame(() => {
      const article = document.getElementById(eventID)
      article?.focus({ preventScroll: true })
      article?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [eventID, linkedAvailable])

  const filterLabels: Record<InboxFilter, string> = { all: t('全部', 'All'), unread: t('未读', 'Unread'), ongoing: t('持续异常', 'Ongoing faults') }
  const categoryItems = notificationCategoryOptions(language)
  const unreadCount = query.data?.unread ?? 0
  const ongoingCount = query.data?.ongoing ?? 0
  const hasSecondaryFilter = category !== 'all' || !!debouncedSearch
  const visibleItems = query.data?.items ?? []

  const resetFilters = () => {
    setFilter('all')
    setCategory('all')
    setSearch('')
    setDebouncedSearch('')
    setPage(0)
  }

  const renderMessage = (event: NotificationEvent) => (
    <InboxMessage
      key={event.id}
      event={event}
      highlighted={!!eventID && event.id === eventID}
      marking={read.isPending}
      markRead={() => read.mutate(event.id)}
    />
  )

  return <ResourceFrame
    title={t('站内消息', 'Inbox')}
    detail={query.data ? `${query.data.unread} ${t('条未读', 'unread')}` : ''}
    action={<div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" aria-busy={read.isPending && read.variables === undefined} disabled={!query.data?.unread || read.isPending} onClick={() => read.mutate(undefined)}>
        {read.isPending && read.variables === undefined ? <Spinner aria-hidden="true" /> : <CheckCheck />}
        {t('全部已读', 'Mark all read')}
      </Button>
      <Button variant="outline" nativeButton={false} render={<Link to="/settings" hash="notifications" />}>
        <Settings />
        {t('通知设置', 'Notification settings')}
      </Button>
    </div>}
  >
    <div className="space-y-3">
      <ErrorText error={query.error || read.error} />
      {eventID && !onPage && !query.isPending && <section className="space-y-2 rounded-lg border border-border/70 bg-surface/50 p-3" aria-label={t('链接指向的消息', 'Linked message')}>
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t('定位的消息', 'Linked message')}</span>
          <Button variant="ghost" size="xs" className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={clearPinnedHash}>
            <X className="size-3" />
            {t('关闭', 'Dismiss')}
          </Button>
        </div>
        {linked.isPending ? <LoadingState label={t('正在加载链接消息', 'Loading linked message')} rows={1} embedded />
          : linked.isError ? <p role="alert" className="rounded-md bg-surface p-3 text-sm">{linked.error instanceof ApiError && linked.error.status === 404 ? t('找不到这条消息。', 'This message was not found.') : linked.error.message}</p>
          : renderMessage(linked.data)}
      </section>}
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={filter} onValueChange={value => { const next = filters.find(item => item === value); if (next) { setFilter(next); setPage(0); clearPinnedHash() } }}>
          <TabsList>
            {filters.map(value => {
              const count = value === 'unread' ? unreadCount : value === 'ongoing' ? ongoingCount : 0
              return (
                <TabsTrigger key={value} value={value} className="gap-1.5">
                  <span>{filterLabels[value]}</span>
                  {count > 0 && (
                    <span className={cn(
                      'rounded-full px-1.5 py-0.2 text-[11px] font-medium tabular-nums leading-4',
                      value === 'ongoing' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-muted text-muted-foreground',
                    )}>
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <Select items={categoryItems} value={category} onValueChange={(value) => { if (value) { setCategory(String(value)); setPage(0); clearPinnedHash() } }}>
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={t('消息类别', 'Message category')}><SelectValue /></SelectTrigger>
            <SelectContent align="end">
              {categoryItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <InputGroup className="w-full sm:w-64">
            <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
            <InputGroupInput value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); clearPinnedHash() }} placeholder={t('搜索消息、节点或资源…', 'Search messages, nodes, or resources…')} aria-label={t('搜索站内消息', 'Search inbox')} />
            {!!search && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={t('清空搜索', 'Clear search')} onClick={() => { setSearch(''); setDebouncedSearch(''); setPage(0) }}><X /></InputGroupButton></InputGroupAddon>}
          </InputGroup>
        </div>
      </div>
      {query.isPending ? <LoadingState label={t('正在加载消息', 'Loading messages')} rows={3} embedded /> : query.data && <>
        <div className="space-y-2">
          {visibleItems.map(renderMessage)}
        </div>
        {!visibleItems.length && (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-surface py-12 text-center">
            <p className="text-sm text-muted-foreground">
              {hasSecondaryFilter ? t('没有匹配的消息', 'No matching messages') : filter === 'all' ? t('暂无消息', 'Your inbox is empty') : filter === 'unread' ? t('没有未读消息', 'No unread messages') : t('没有持续异常', 'No ongoing faults')}
            </p>
            {(hasSecondaryFilter || filter !== 'all') && (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                {t('查看全部消息', 'Show all messages')}
              </Button>
            )}
          </div>
        )}
        {total > 0 && <ListPagination total={total} page={page} pageCount={pageCount} pageSize={pageSize} setPage={setPage} setPageSize={size => { setPageSize(size); setPage(0) }} zh={language === 'zh-CN'} />}
      </>}
    </div>
  </ResourceFrame>
}

function InboxMessage({ event: e, highlighted, marking, markRead }: { event: NotificationEvent; highlighted: boolean; marking: boolean; markRead: () => void }) {
  const t = useOpsText()
  const { formatDateTime } = useDateTime()
  const { language } = useI18n()
  const display = presentNotification(e, language)
  const { Icon, badge, accent } = statusPresentation(display.status)
  const fullTime = formatDateTime(e.time)
  const relTime = relativeNotificationTime(e.time, language, fullTime)
  const meta = [e.node_name || compactResource(e.node_id || ''), display.subject].filter(Boolean)

  // Show structured human-readable diagnosis and troubleshooting advice for known fault types,
  // while keeping raw event payloads collapsed in "Original details".
  let detailNote = ''
  let adviceNote = ''
  if (diagnosticTypes.has(e.type)) {
    const card = notificationCard(e, language, '')
    const statusLabel = t('状态说明', 'Status details')
    const adviceLabel = t('建议排查', 'Suggested checks')
    detailNote = card.fields.find(field => field.label === statusLabel)?.value || ''
    adviceNote = card.fields.find(field => field.label === adviceLabel)?.value || ''
  }

  const handleLinkClick = () => {
    if (!e.read && !marking) markRead()
  }

  const hasContainerLink = !!e.node_id && !!e.resource_id && e.type.startsWith('container.')
  const hasNodeLink = !!e.node_id && (e.type.startsWith('node.') || e.type.startsWith('agent.') || e.type.startsWith('tls.'))
  const hasDeliveryRecordLink = !!e.delivery_task_id
  const hasDeliveryProjectLink = !hasDeliveryRecordLink && e.type.startsWith('cd.') && !!e.project
  const hasImageLink = !!e.node_id && e.type.startsWith('image.')
  const hasCleanupLink = e.type.startsWith('cleanup.')
  const hasNotificationLink = e.type.startsWith('notification.')
  const hasTaskLink = !!e.task_id
  const hasAnyLink = hasContainerLink || hasNodeLink || hasDeliveryRecordLink || hasDeliveryProjectLink || hasImageLink || hasCleanupLink || hasNotificationLink || hasTaskLink

  return <article
    id={e.id}
    data-event-id={e.id}
    tabIndex={-1}
    className={cn(
      'scroll-mt-4 rounded-lg bg-surface p-3.5 transition-colors hover:bg-surface/85 sm:p-4',
      !e.read && `border-l-2 ${accent}`,
      highlighted && 'ring-1 ring-ring/60',
    )}
  >
    <div className="flex items-start gap-3">
      <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md', badge)}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {!e.read && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-sky-500" />}
              <h3 className={cn('break-words text-sm', e.read ? 'font-medium text-foreground/85' : 'font-semibold text-foreground')}>
                {display.title}
              </h3>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              {meta.length > 0 && <span className="break-words">{meta.join(' · ')}</span>}
              {meta.length > 0 && <span aria-hidden="true">·</span>}
              <TooltipHint content={fullTime}>
                <time dateTime={e.time} className="tabular-nums">{relTime}</time>
              </TooltipHint>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {!!e.occurrences && (
              <Badge variant="secondary" className={cn(
                e.resolved_at
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
              )}>
                {e.resolved_at ? t('已恢复', 'Recovered') : t('持续异常', 'Ongoing fault')}
              </Badge>
            )}
            {e.severity === 'critical' && <Badge variant="destructive">{t('紧急', 'Urgent')}</Badge>}
            {!e.read && <Button size="sm" variant="outline" disabled={marking} onClick={markRead}>{t('标为已读', 'Mark read')}</Button>}
          </div>
        </div>

        {(display.summary || detailNote) && (
          <p className="break-words text-sm text-muted-foreground">
            {display.summary && detailNote && !detailNote.includes(display.summary)
              ? `${display.summary} · ${detailNote}`
              : detailNote || display.summary}
          </p>
        )}

        {adviceNote && (
          <p className="flex items-start gap-1.5 rounded-md bg-background/50 px-2.5 py-1.5 text-xs text-muted-foreground">
            <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
            <span className="break-words">{adviceNote}</span>
          </p>
        )}

        {!!e.occurrences && (
          <p className="break-words text-xs tabular-nums text-muted-foreground">
            {t(`累计 ${e.occurrences} 次`, `${e.occurrences} observations`)}
            {e.resolved_at ? ` · ${t('恢复于', 'Recovered at')} ${formatDateTime(e.resolved_at)}` : e.last_occurred_at ? ` · ${t('最近发生', 'Last observed')} ${formatDateTime(e.last_occurred_at)}` : ''}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs">
          {hasAnyLink && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 [&_a]:inline-flex [&_a]:items-center [&_a]:gap-0.5 [&_a]:text-foreground/85 [&_a]:underline [&_a]:decoration-foreground/30 [&_a]:underline-offset-4 [&_a]:hover:text-foreground [&_a]:hover:decoration-foreground">
              {hasContainerLink && <Link to="/containers/$containerId" params={{ containerId: e.resource_id }} search={{ node: e.node_id }} hash="events" onClick={handleLinkClick}>{t('查看容器事件', 'View container events')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasNodeLink && <Link to="/nodes" search={{ node: e.node_id }} onClick={handleLinkClick}>{t('查看节点信息', 'View node information')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasDeliveryRecordLink && <Link to="/continuous-delivery" search={{ view: 'records', task: e.delivery_task_id }} onClick={handleLinkClick}>{t('查看发布记录', 'View publication record')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasDeliveryProjectLink && <Link to="/continuous-delivery/$projectName" params={{ projectName: e.project! }} onClick={handleLinkClick}>{t('查看持续交付', 'View delivery project')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasImageLink && <Link to="/images" search={{ node: e.node_id }} onClick={handleLinkClick}>{t('查看镜像', 'View images')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasCleanupLink && <Link to="/settings" hash="cleanup" onClick={handleLinkClick}>{t('查看存储清理', 'View storage cleanup')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasNotificationLink && <Link to="/settings" hash="notifications?tab=deliveries" onClick={handleLinkClick}>{t('查看发送记录', 'View deliveries')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
              {hasTaskLink && <Link to="/tasks" hash={e.task_id} onClick={handleLinkClick}>{t('查看任务', 'View task')}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
            </div>
          )}
        </div>

        <details className="group text-xs text-muted-foreground">
          <summary className="inline-flex w-fit cursor-pointer list-none items-center gap-1 select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            <span>{t('原始详情', 'Original details')}</span>
          </summary>
          <div className="mt-2 space-y-1.5 rounded-md bg-muted/70 p-3 font-mono text-[11px]">
            <p className="break-words text-foreground/90">{e.title}</p>
            <p className="whitespace-pre-wrap break-words">{e.message}</p>
            {e.resource_id && <p className="break-all">{t('资源：', 'Resource: ')}{e.resource_id}</p>}
          </div>
        </details>
      </div>
    </div>
  </article>
}
