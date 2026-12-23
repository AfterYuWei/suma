import { useEffect, useState } from 'react'
import { CheckCheck, Search, X } from 'lucide-react'
import { Link, useLocation } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '../../components/ui/button'
import { Badge } from '../../components/ui/badge'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../../components/ui/input-group'
import { ListPagination } from '../../components/ui/list-pagination'
import { LoadingState } from '../../components/ui/loading-state'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Spinner } from '../../components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { ResourceFrame } from '../../pages/images'
import { api, ApiError } from '../../lib/api'
import { useDateTime } from '../../lib/time-zone'
import { useI18n } from '../../lib/i18n'
import type { ListPageSize } from '../../stores/ui'
import { ErrorText } from './common'
import { useOpsText } from './helpers'
import type { InboxPage, NotificationEvent } from './types'
import { compactResource, presentNotification } from './presentation'

const filters = ['all', 'unread', 'ongoing'] as const
type InboxFilter = typeof filters[number]
const containerFaults = new Set(['container.oom', 'container.exited', 'container.restart_loop', 'container.unhealthy'])
const nodeFaults = new Set(['node.offline', 'agent.error'])

export function NotificationInbox() {
  const t = useOpsText()
  const client = useQueryClient()
  const { language } = useI18n()
  const eventID = useLocation({ select: location => location.hash })
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [category, setCategory] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState<ListPageSize>(20)
  const query = useQuery({
    queryKey: ['notification-inbox', filter, page, pageSize],
    queryFn: ({ signal }) => api<InboxPage>(`/notifications/inbox?filter=${filter}&page=${page + 1}&page_size=${pageSize}`, { signal }),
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
    onSuccess: () => client.invalidateQueries({ queryKey: ['notification-inbox'] }),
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
  const categoryItems = [
    { value: 'all', label: t('全部类别', 'All categories') },
    { value: 'container', label: t('容器', 'Containers') },
    { value: 'node', label: t('节点与 Agent', 'Nodes & Agent') },
    { value: 'delivery', label: t('持续交付', 'Delivery') },
    { value: 'image', label: t('镜像更新', 'Image updates') },
  ]
  const searchTerm = search.trim().toLowerCase()
  const visibleItems = (query.data?.items ?? []).filter((item) => {
    if (category === 'container' && !item.type.startsWith('container.')) return false
    if (category === 'node' && !(item.type.startsWith('node.') || item.type.startsWith('agent.'))) return false
    if (category === 'delivery' && !(item.type.startsWith('cd.') || item.type.startsWith('delivery.'))) return false
    if (category === 'image' && !item.type.startsWith('image.')) return false
    if (!searchTerm) return true
    const display = presentNotification(item, language)
    return `${display.title} ${display.subject} ${display.summary} ${item.title} ${item.message} ${item.node_name ?? ''} ${item.resource_id ?? ''}`.toLowerCase().includes(searchTerm)
  })
  const renderMessage = (event: NotificationEvent) => <InboxMessage key={event.id} event={event} marking={read.isPending} markRead={() => read.mutate(event.id)} />
  return <ResourceFrame title={t('站内消息', 'Inbox')} detail={query.data ? `${query.data.unread} ${t('条未读', 'unread')}` : ''} action={<div className="flex flex-wrap items-center gap-2">
    <Button variant="outline" aria-busy={read.isPending && read.variables === undefined} disabled={!query.data?.unread || read.isPending} onClick={() => read.mutate(undefined)}>{read.isPending && read.variables === undefined ? <Spinner aria-hidden="true" /> : <CheckCheck />}{t('全部已读', 'Mark all read')}</Button>
    <Button variant="outline" nativeButton={false} render={<Link to="/settings" hash="notifications" />}>{t('通知设置', 'Notification settings')}</Button>
  </div>}>
    <div className="space-y-3">
      <ErrorText error={query.error || read.error} />
      {eventID && !onPage && !query.isPending && <section className="space-y-2" aria-label={t('链接指向的消息', 'Linked message')}>
        {linked.isPending ? <LoadingState label={t('正在加载链接消息', 'Loading linked message')} rows={1} embedded />
          : linked.isError ? <p role="alert" className="rounded-md bg-surface p-3 text-sm">{linked.error instanceof ApiError && linked.error.status === 404 ? t('找不到这条消息。', 'This message was not found.') : linked.error.message}</p>
          : renderMessage(linked.data)}
      </section>}
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={filter} onValueChange={value => { const next = filters.find(item => item === value); if (next) { setFilter(next); setPage(0) } }}>
          <TabsList>{filters.map(value => <TabsTrigger key={value} value={value}>{filterLabels[value]}</TabsTrigger>)}</TabsList>
        </Tabs>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select items={categoryItems} value={category} onValueChange={(value) => { if (value) setCategory(String(value)) }}>
            <SelectTrigger size="sm" className="w-36" aria-label={t('消息类别', 'Message category')}><SelectValue /></SelectTrigger>
            <SelectContent align="end">
              {categoryItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <InputGroup className="w-52 sm:w-64">
            <InputGroupAddon align="inline-start"><Search /></InputGroupAddon>
            <InputGroupInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('搜索消息、节点或资源…', 'Search messages, nodes, or resources…')} aria-label={t('搜索站内消息', 'Search inbox')} />
            {!!search && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label={t('清空搜索', 'Clear search')} onClick={() => setSearch('')}><X /></InputGroupButton></InputGroupAddon>}
          </InputGroup>
        </div>
      </div>
      {query.isPending ? <LoadingState label={t('正在加载消息', 'Loading messages')} rows={3} embedded /> : query.data && <>
        {visibleItems.map(renderMessage)}
        {!visibleItems.length && <p className="py-10 text-center text-sm text-muted-foreground">{searchTerm || category !== 'all' ? t('没有匹配的消息', 'No matching messages') : filter === 'all' ? t('暂无消息', 'Your inbox is empty') : filter === 'unread' ? t('没有未读消息', 'No unread messages') : t('没有持续异常', 'No ongoing faults')}</p>}
        {total > 0 && <ListPagination total={total} page={page} pageCount={pageCount} pageSize={pageSize} setPage={setPage} setPageSize={size => { setPageSize(size); setPage(0) }} zh={language === 'zh-CN'} />}
      </>}
    </div>
  </ResourceFrame>
}

function InboxMessage({ event: e, marking, markRead }: { event: NotificationEvent; marking: boolean; markRead: () => void }) {
  const t = useOpsText()
  const { formatDateTime } = useDateTime()
  const { language } = useI18n()
  const display = presentNotification(e, language)
  const context = [e.node_name || compactResource(e.node_id || ''), display.subject, formatDateTime(e.time)].filter(Boolean)
  return <article id={e.id} data-event-id={e.id} tabIndex={-1} className="scroll-mt-4 space-y-2 rounded-md bg-surface p-4">
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1"><h3 className={`break-words text-sm ${e.read ? '' : 'font-semibold'}`}>{display.title}</h3><p className="break-words text-xs text-muted-foreground">{context.join(' · ')}</p></div>
      {!!e.occurrences && <Badge variant="secondary">{e.resolved_at ? t('已恢复', 'Recovered') : t('持续异常', 'Ongoing fault')}</Badge>}
      {e.severity === 'critical' && <Badge variant="destructive">{t('紧急', 'Urgent')}</Badge>}
      {!e.read && <Button size="sm" variant="outline" disabled={marking} onClick={markRead}>{t('标为已读', 'Mark read')}</Button>}
    </div>
    {display.summary && <p className="break-words text-sm text-muted-foreground">{display.summary}</p>}
    {!!e.occurrences && <p className="break-words text-xs text-muted-foreground">{t(`累计 ${e.occurrences} 次`, `${e.occurrences} observations`)}{e.resolved_at ? ` · ${t('恢复于', 'Recovered at')} ${formatDateTime(e.resolved_at)}` : e.last_occurred_at ? ` · ${t('最近发生', 'Last observed')} ${formatDateTime(e.last_occurred_at)}` : ''}</p>}
    <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs [&_a]:underline [&_a]:underline-offset-2">
      {e.node_id && e.resource_id && containerFaults.has(e.type) && <Link to="/containers/$containerId" params={{ containerId: e.resource_id }} search={{ node: e.node_id }} hash="events">{t('查看容器事件', 'View container events')}</Link>}
      {e.node_id && nodeFaults.has(e.type) && <Link to="/nodes" search={{ node: e.node_id }}>{t('查看节点信息', 'View node information')}</Link>}
      {e.delivery_task_id && <Link to="/continuous-delivery" search={{ view: 'records', task: e.delivery_task_id }}>{t('查看发布记录', 'View publication record')}</Link>}
      {e.task_id && <Link to="/tasks" hash={e.task_id}>{t('查看任务', 'View task')}</Link>}
    </div>
    <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer select-none">{t('原始详情', 'Original details')}</summary><div className="mt-2 space-y-2 rounded-md bg-muted p-3"><p className="break-words">{e.title}</p><p className="whitespace-pre-wrap break-words">{e.message}</p>{e.resource_id && <p className="break-all">{t('资源：', 'Resource: ')}{e.resource_id}</p>}</div></details>
  </article>
}
