import { MoreHorizontal, Plus, Send } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { ListShell } from '../../components/ui/list-shell'
import { ListPagination } from '../../components/ui/list-pagination'
import { StatusBadge } from '../../components/ui/status-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table'
import { TooltipHint } from '../../components/ui/tooltip-hint'
import { useListPagination } from '../../components/ui/use-list-pagination'
import { useI18n } from '../../lib/i18n'
import { useDateTime } from '../../lib/time-zone'
import { EmptyState } from '../../pages/images'
import { channelPlatforms, channelSubscriptionCount, useOpsText } from './helpers'
import type { Channel } from './types'

export function ChannelList({ channels, search, pending, onCreate, onEdit, onSubscription, onTest, onToggle, onRemove }: {
  channels: Channel[]
  search: string
  pending: boolean
  onCreate: () => void
  onEdit: (channel: Channel) => void
  onSubscription: (channel: Channel) => void
  onTest: (channel: Channel) => void
  onToggle: (channel: Channel) => void
  onRemove: (channel: Channel) => void
}) {
  const t = useOpsText(), { language } = useI18n(), { formatDateTime } = useDateTime()
  const zh = language === 'zh-CN', platforms = channelPlatforms(language)
  const query = search.trim().toLowerCase()
  const platformName = (channel: Channel) => platforms.find(([id]) => id === channel.provider)?.[1] || channel.provider
  const filtered = channels.filter(channel => `${channel.name} ${channel.provider} ${platformName(channel)}`.toLowerCase().includes(query))
  const pagination = useListPagination(filtered, query)

  if (filtered.length === 0) return <EmptyState
    icon={<Send />}
    title={channels.length === 0 ? t('暂无通知渠道', 'No notification channels') : t('暂无匹配的通知渠道', 'No matching notification channels')}
    detail={channels.length === 0 ? t('添加飞书、Telegram 或 Webhook 渠道，实时接收容器异常、节点离线与发布告警。', 'Add a Feishu, Telegram, or Webhook channel to receive container, node, and delivery alerts.') : undefined}
    action={channels.length === 0 ? <Button size="sm" onClick={onCreate}><Plus data-icon="inline-start" />{t('配置首个渠道', 'Configure first channel')}</Button> : undefined}
  />

  return <>
    <ListShell>
      <Table aria-label={t('通知渠道列表', 'Notification channels')}>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-48 pl-3">{t('渠道', 'Channel')}</TableHead>
            <TableHead className="w-40">{t('平台', 'Platform')}</TableHead>
            <TableHead className="w-40">{t('订阅与目标', 'Subscriptions')}</TableHead>
            <TableHead className="w-24">{t('状态', 'Status')}</TableHead>
            <TableHead className="min-w-44">{t('最近投递', 'Last delivery')}</TableHead>
            <TableHead className="w-16 pr-3 text-right">{t('操作', 'Actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pagination.items.map(channel => {
            const subCount = channelSubscriptionCount(channel)
            const targetCount = channel.config.targets?.length || 0
            const isFeishu = channel.provider === 'feishu_app'
            return <TableRow key={channel.id}>
              <TableCell className="max-w-72 pl-3 whitespace-normal">
                <button type="button" onClick={() => onEdit(channel)} className="-ml-2 flex max-w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                  <Send className="size-[18px] shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{channel.name}</span>
                </button>
              </TableCell>
              <TableCell className="text-muted-foreground">{platformName(channel)}</TableCell>
              <TableCell className="whitespace-normal">
                <div className="flex flex-wrap items-center gap-1.5">
                  {subCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => onSubscription(channel)}
                      className="cursor-pointer text-xs text-foreground/85 underline decoration-foreground/30 underline-offset-4 hover:text-foreground hover:decoration-foreground"
                    >
                      {t(`${subCount} 条规则`, `${subCount} rules`)}
                    </button>
                  ) : (
                    <TooltipHint content={t('未订阅任何规则，暂不会自动推送通知；点击前往订阅', 'No rules subscribed yet; click to configure subscriptions')}>
                      <button type="button" onClick={() => onSubscription(channel)} className="cursor-pointer text-left">
                        <StatusBadge tone="warning">{t('未订阅规则', 'No rules')}</StatusBadge>
                      </button>
                    </TooltipHint>
                  )}
                  {isFeishu && (
                    <span className="text-xs text-muted-foreground">
                      {targetCount > 0 ? t(`· ${targetCount} 个会话`, `· ${targetCount} chats`) : t('· 未选会话', '· No chats')}
                    </span>
                  )}
                </div>
              </TableCell>
              <TableCell><StatusBadge tone={channel.enabled ? 'success' : 'neutral'}>{channel.enabled ? t('启用', 'Enabled') : t('停用', 'Paused')}</StatusBadge></TableCell>
              <TableCell className="max-w-xs whitespace-normal">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm text-muted-foreground">{channel.last_sent_at ? formatDateTime(channel.last_sent_at) : t('尚未发送', 'No deliveries yet')}</span>
                  {channel.last_error && (
                    <TooltipHint content={channel.last_error}>
                      <StatusBadge tone="critical" className="cursor-help">{t('投递异常', 'Delivery error')}</StatusBadge>
                    </TooltipHint>
                  )}
                </div>
              </TableCell>
              <TableCell className="pr-3 text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={pending} aria-label={t(`渠道操作 ${channel.name}`, `Channel actions ${channel.name}`)}><MoreHorizontal /></Button>} />
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onEdit(channel)}>{t('编辑', 'Edit')}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onSubscription(channel)}>{t('订阅设置', 'Subscriptions')}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onTest(channel)}>{t('发送测试', 'Send test')}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onToggle(channel)}>{channel.enabled ? t('暂停', 'Pause') : t('启用', 'Enable')}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => onRemove(channel)}>{t('删除', 'Delete')}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          })}
        </TableBody>
      </Table>
    </ListShell>
    <ListPagination {...pagination} zh={zh} />
  </>
}
