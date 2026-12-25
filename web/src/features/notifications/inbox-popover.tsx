import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, AlertTriangle, ArrowRight, Bell, Check, CheckCheck, CheckCircle2, Info, Settings } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Spinner } from '../../components/ui/spinner'
import { TooltipHint } from '../../components/ui/tooltip-hint'
import { api } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useDateTime } from '../../lib/time-zone'
import { toast } from '../../stores/toast'
import { cn } from '@/lib/utils'
import { relativeNotificationTime, useOpsText } from './helpers'
import { compactResource, presentNotification } from './presentation'
import type { InboxPage, NotificationEvent } from './types'

function statusIcon(status: string) {
  switch (status) {
    case 'critical':
    case 'error':
      return { Icon: AlertCircle, tone: 'text-red-600 dark:text-red-400 bg-red-500/12' }
    case 'warning':
    case 'pending':
      return { Icon: AlertTriangle, tone: 'text-amber-600 dark:text-amber-400 bg-amber-500/12' }
    case 'recovered':
    case 'success':
      return { Icon: CheckCircle2, tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12' }
    default:
      return { Icon: Info, tone: 'text-sky-600 dark:text-sky-400 bg-sky-500/12' }
  }
}

export function InboxPopover() {
  const t = useOpsText()
  const { language } = useI18n()
  const { formatDateTime } = useDateTime()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'all' | 'unread'>('all')

  const summary = useQuery({
    queryKey: ['notification-inbox', 'summary'],
    queryFn: ({ signal }) => api<InboxPage>('/notifications/inbox?filter=all&page=1&page_size=1', { signal }),
    refetchInterval: 10_000,
  })

  const preview = useQuery({
    queryKey: ['notification-inbox', 'popover', tab],
    queryFn: ({ signal }) => api<InboxPage>(`/notifications/inbox?filter=${tab}&page=1&page_size=6`, { signal }),
    enabled: open,
    refetchInterval: open ? 5_000 : false,
  })

  const markRead = useMutation({
    mutationFn: (id: string | undefined) => api(id === undefined ? '/notifications/inbox/read-all' : `/notifications/inbox/${encodeURIComponent(id)}/read`, { method: 'POST' }),
    onMutate: (id) => {
      client.setQueryData<InboxPage>(['notification-inbox', 'summary'], prev => prev ? {
        ...prev,
        unread: id === undefined ? 0 : Math.max(0, prev.unread - 1),
      } : prev)
    },
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
      if (id === undefined) toast.success(t('已将全部消息标为已读', 'All messages marked as read'))
    },
    onError: (error) => {
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
      toast.error(t('更新消息状态失败', 'Failed to update message status'), error instanceof Error ? error.message : String(error))
    },
  })

  // Always prefer the always-active summary query when closed so stale popover cache never pins an old badge count.
  const unread = open ? (preview.data?.unread ?? summary.data?.unread ?? 0) : (summary.data?.unread ?? 0)
  const ongoing = open ? (preview.data?.ongoing ?? summary.data?.ongoing ?? 0) : (summary.data?.ongoing ?? 0)
  const badgeText = unread > 99 ? '99+' : String(unread)
  const items = preview.data?.items ?? []

  const openEvent = (event: NotificationEvent) => {
    if (!event.read) markRead.mutate(event.id)
    setOpen(false)
    void navigate({ to: '/notifications', hash: event.id })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipHint content={unread ? t(`站内消息（${unread} 条未读）`, `Inbox (${unread} unread)`) : t('站内消息', 'Inbox')}>
        <PopoverTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('站内消息', 'Inbox')}
              className="relative"
            />
          }
        >
          <Bell />
          {unread > 0 && (
            <span
              className={cn(
                'pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-medium tabular-nums leading-none',
                ongoing > 0 ? 'bg-destructive text-destructive-foreground' : 'bg-foreground text-background',
              )}
            >
              {badgeText}
            </span>
          )}
        </PopoverTrigger>
      </TooltipHint>

      <PopoverContent align="end" sideOffset={6} initialFocus={false} className="w-[min(360px,calc(100vw-1rem))] gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-sm font-medium">{t('站内消息', 'Inbox')}</span>
            {unread > 0 && (
              <span className="rounded-full bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                {t(`${unread} 未读`, `${unread} unread`)}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {unread > 0 && (
              <Button
                variant="ghost"
                size="xs"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                disabled={markRead.isPending}
                onClick={() => markRead.mutate(undefined)}
              >
                {markRead.isPending && markRead.variables === undefined ? <Spinner className="size-3" /> : <CheckCheck className="size-3.5" />}
                {t('全部已读', 'Read all')}
              </Button>
            )}
            <TooltipHint content={t('通知设置', 'Notification settings')}>
              <Button
                variant="ghost"
                size="icon-xs"
                className="size-7 text-muted-foreground hover:text-foreground"
                aria-label={t('通知设置', 'Notification settings')}
                nativeButton={false}
                render={<Link to="/settings" hash="notifications" onClick={() => setOpen(false)} />}
              >
                <Settings className="size-3.5" />
              </Button>
            </TooltipHint>
          </div>
        </div>

        <div className="flex items-center gap-1 px-3 pb-2">
          {(['all', 'unread'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                tab === value ? 'bg-surface text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'all' ? t('全部', 'All') : t('仅未读', 'Unread')}
            </button>
          ))}
          {ongoing > 0 && (
            <Link
              to="/notifications"
              search={{ filter: 'ongoing' }}
              onClick={() => setOpen(false)}
              className="ml-auto rounded-md bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
            >
              {t(`${ongoing} 项持续异常`, `${ongoing} ongoing`)}
            </Link>
          )}
        </div>

        <div className="max-h-96 overflow-y-auto overscroll-contain px-2 pb-2">
          {preview.isPending ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Spinner className="size-3.5" />
              <span>{t('正在加载消息…', 'Loading messages…')}</span>
            </div>
          ) : preview.isError ? (
            <p role="alert" className="px-2 py-6 text-center text-xs text-destructive">
              {preview.error instanceof Error ? preview.error.message : String(preview.error)}
            </p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-8 text-center">
              <CheckCircle2 className="size-5 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">
                {tab === 'unread' ? t('所有消息均已处理', 'All caught up') : t('暂无站内消息', 'No messages yet')}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {items.map((event) => {
                const display = presentNotification(event, language)
                const { Icon, tone } = statusIcon(display.status)
                const meta = [event.node_name || compactResource(event.node_id || ''), display.subject].filter(Boolean).join(' · ')
                const relTime = relativeNotificationTime(event.time, language, formatDateTime(event.time))
                return (
                  <div
                    key={event.id}
                    className={cn(
                      'group relative flex items-start gap-2.5 rounded-md px-2.5 py-2 transition-colors hover:bg-surface',
                      !event.read && 'bg-surface/65',
                    )}
                  >
                    <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md', tone)}>
                      <Icon className="size-3.5" aria-hidden="true" />
                    </span>
                    <button
                      type="button"
                      onClick={() => openEvent(event)}
                      className="min-w-0 flex-1 cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center gap-1.5">
                        {!event.read && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-sky-500" />}
                        <span className={cn('truncate text-xs', event.read ? 'text-foreground/85' : 'font-semibold text-foreground')}>
                          {display.title}
                        </span>
                        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground" title={formatDateTime(event.time)}>
                          {relTime}
                        </span>
                      </div>
                      {meta && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{meta}</p>}
                      {display.summary && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{display.summary}</p>}
                    </button>
                    {!event.read && (
                      <TooltipHint content={t('标为已读', 'Mark read')}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="mt-0.5 size-6 shrink-0 opacity-60 text-muted-foreground transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-background hover:text-foreground"
                          aria-label={t(`标为已读 ${display.title}`, `Mark read ${display.title}`)}
                          disabled={markRead.isPending}
                          onClick={(e) => {
                            e.stopPropagation()
                            markRead.mutate(event.id)
                          }}
                        >
                          <Check className="size-3.5" />
                        </Button>
                      </TooltipHint>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="bg-surface/80 p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-full justify-between px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            nativeButton={false}
            render={<Link to="/notifications" onClick={() => setOpen(false)} />}
          >
            <span>{t('查看全部站内消息', 'View all notifications')}</span>
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
