import { useEffect, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Sparkles, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Input } from '../../components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { ErrorState } from '../../components/ui/error-state'
import { LoadingState } from '../../components/ui/loading-state'
import { api } from '../../lib/api'
import { confirmDialog } from '../../stores/dialog'
import { toast } from '../../stores/toast'
import { ErrorText } from './common'
import { channelSubscriptionCount, useOpsText } from './helpers'
import { RuleEditor } from './rule-editor'
import { ChannelEditor } from './channel-editor'
import { ChannelList } from './channel-list'
import { DeliveryList } from './delivery-list'
import { RuleList } from './rule-list'
import type { Catalog, Channel, Delivery, Rule } from './types'

type ActionPayload = { path: string; method?: string; body?: unknown; successMessage?: string }

export function NotificationSettings() {
 const t = useOpsText(), client = useQueryClient()
 const hash = useLocation({ select: location => location.hash }), requestedTab = new URLSearchParams(hash.split('?')[1] || '').get('tab'), initialTab = requestedTab === 'rules' || requestedTab === 'deliveries' ? requestedTab : 'channels'
 const [channelSearch, setChannelSearch] = useState(''), [ruleSearch, setRuleSearch] = useState(''), [deliverySearch, setDeliverySearch] = useState('')
 const [channelView, setChannelView] = useState<'connection' | 'subscriptions'>('connection')
 const [tab, setTab] = useState(initialTab), [editing, setEditing] = useState<Channel | 'new' | null>(null), [ruleEdit, setRuleEdit] = useState<Rule | 'new' | null>(null)
 useEffect(() => setTab(initialTab), [initialTab])
 const channels = useQuery({ queryKey: ['notification-channels'], queryFn: () => api<Channel[]>('/notifications/channels'), refetchInterval: 10000 })
 const rules = useQuery({ queryKey: ['notification-rules'], queryFn: () => api<Rule[]>('/notifications/rules') })
 const deliveries = useQuery({ queryKey: ['notification-deliveries'], queryFn: () => api<Delivery[]>('/notifications/deliveries'), enabled: tab === 'deliveries', refetchInterval: 5000 })
 const catalog = useQuery({ queryKey: ['notification-catalog'], queryFn: () => api<Catalog>('/notifications/catalog'), enabled: tab === 'rules' })
 const search = tab === 'channels' ? channelSearch : tab === 'rules' ? ruleSearch : deliverySearch
 const setSearch = tab === 'channels' ? setChannelSearch : tab === 'rules' ? setRuleSearch : setDeliverySearch
 const searchLabel = tab === 'channels' ? t('搜索通知渠道', 'Search notification channels') : tab === 'rules' ? t('搜索通知规则', 'Search notification rules') : t('搜索发送记录', 'Search notification deliveries')
 const placeholder = tab === 'channels' ? t('搜索渠道或平台', 'Search channels or platforms') : tab === 'rules' ? t('搜索规则、事件或渠道', 'Search rules, events or channels') : t('搜索渠道、目标、规则或状态', 'Search channels, recipients, rules or status')
 const listPending = channels.isPending || tab === 'rules' && (rules.isPending || catalog.isPending) || tab === 'deliveries' && deliveries.isPending
 const listError = channels.error || (tab === 'rules' ? rules.error || catalog.error : tab === 'deliveries' ? deliveries.error : undefined)
 const action = useMutation({
  mutationFn: ({ path, method = 'POST', body }: ActionPayload) => api(path, { method, body: body ? JSON.stringify(body) : undefined }),
  onSuccess: (_data, variables) => {
   void client.invalidateQueries({ queryKey: ['notification-channels'] })
   void client.invalidateQueries({ queryKey: ['notification-rules'] })
   void client.invalidateQueries({ queryKey: ['notification-deliveries'] })
   if (variables.successMessage) toast.success(variables.successMessage)
  },
 })
 const remove = async (path: string, name: string) => {
  const isChannel = path.includes('/channels/')
  if (await confirmDialog({
   title: t(`删除 ${name}？`, `Delete ${name}?`),
   description: isChannel ? t('待发送消息将停止投递，已发现的接收会话将移除。', 'Pending deliveries stop and discovered recipient chats are removed.') : t('解除此规则的所有订阅。已排队消息保留原配置继续发送。', 'Remove all subscriptions to this rule. Queued messages keep their original configuration.'),
   danger: true,
   confirmLabel: t('删除', 'Delete'),
  })) {
   action.mutate({ path, method: 'DELETE', successMessage: isChannel ? t('通知渠道已删除', 'Notification channel deleted') : t('通知规则已删除', 'Notification rule deleted') })
  }
 }
 const unsubscribedChannel = (channels.data || []).find(channel => channel.enabled && channelSubscriptionCount(channel) === 0)

 return <section className="space-y-4">
  <div className="flex flex-wrap items-center gap-3">
   <Tabs value={tab} onValueChange={setTab}><TabsList><TabsTrigger value="channels">{t('渠道', 'Channels')}</TabsTrigger><TabsTrigger value="rules">{t('通知规则', 'Rules')}</TabsTrigger><TabsTrigger value="deliveries">{t('发送记录', 'Deliveries')}</TabsTrigger></TabsList></Tabs>
   <InlineHelp label={t('通知订阅', 'notification subscriptions')}>{t('在渠道中订阅规则。同一事件只向同一目标投递一次，站内消息独立保留。', 'Subscribe to rules in each channel. Each event is delivered once per recipient. Inbox events are retained independently.')}</InlineHelp>
   <div className="ml-auto flex w-full items-center justify-end gap-2 sm:w-auto">
    <div className="relative min-w-0 flex-1 sm:w-64">
     <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
     <Input value={search} onChange={event => setSearch(event.target.value)} aria-label={searchLabel} placeholder={placeholder} className="pr-8 pl-8" />
     {search && <Button variant="ghost" size="icon-xs" aria-label={t('清除搜索', 'Clear search')} className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground" onClick={() => setSearch('')}><X className="size-3.5" /></Button>}
    </div>
    {tab !== 'deliveries' && <Button size="sm" className="shrink-0" onClick={() => tab === 'channels' ? (setChannelView('connection'), setEditing('new')) : setRuleEdit('new')}><Plus data-icon="inline-start" />{tab === 'channels' ? t('添加通知渠道', 'Add channel') : t('添加规则', 'Add rule')}</Button>}
   </div>
  </div>
  {tab === 'channels' && unsubscribedChannel && !listPending && !listError && (
   <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3.5 py-2.5 text-xs">
    <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
     <Sparkles className="size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
     <span className="break-words">
      {t(`渠道「${unsubscribedChannel.name}」尚未订阅通知规则，目前不会自动推送告警。`, `Channel "${unsubscribedChannel.name}" has no subscribed rules yet and won't send alerts automatically.`)}
     </span>
    </div>
    <Button variant="outline" size="xs" className="shrink-0" onClick={() => { setChannelView('subscriptions'); setEditing(unsubscribedChannel) }}>
     {t('去订阅规则', 'Subscribe rules')}
    </Button>
   </div>
  )}
  <ErrorText error={action.error} />
  {listPending ? <LoadingState compact rows={4} label={t('正在加载通知列表', 'Loading notifications')} /> : listError ? <ErrorState description={listError.message} /> : <>
  {tab === 'channels' && <ChannelList
   channels={channels.data || []}
   search={search}
   pending={action.isPending}
   onCreate={() => { setChannelView('connection'); setEditing('new') }}
   onEdit={row => { setChannelView('connection'); setEditing(row) }}
   onSubscription={row => { setChannelView('subscriptions'); setEditing(row) }}
   onTest={row => row.provider === 'feishu_app' ? (setChannelView('connection'), setEditing(row)) : action.mutate({ path: `/notifications/channels/${row.id}/test`, successMessage: t('测试消息已发送', 'Test message sent') })}
   onToggle={row => action.mutate({ path: `/notifications/channels/${row.id}`, method: 'PUT', body: { name: row.name, provider: row.provider, enabled: !row.enabled, version: row.version, config: row.config }, successMessage: row.enabled ? t('已暂停该渠道', 'Channel paused') : t('已启用该渠道', 'Channel enabled') })}
   onRemove={row => { void remove(`/notifications/channels/${row.id}`, row.name) }}
  />}
  {tab === 'rules' && <RuleList rules={rules.data || []} channels={channels.data || []} catalog={catalog.data} search={search} pending={action.isPending} onCreate={() => setRuleEdit('new')} onEdit={setRuleEdit} onSubscription={channel => { setChannelView('subscriptions'); setEditing(channel) }} onRemove={row => { void remove(`/notifications/rules/${row.id}`, row.name) }} />}
  {tab === 'deliveries' && <DeliveryList deliveries={deliveries.data || []} channels={channels.data || []} search={search} pending={action.isPending} onResend={row => action.mutate({ path: `/notifications/deliveries/${row.id}/resend`, successMessage: t('已加入重发队列', 'Queued for resend') })} />}
  </>}
  <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null) }}><DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"><DialogHeader className="shrink-0 px-5 pt-4 pb-2 pr-12"><DialogTitle>{t('配置通知渠道', 'Configure channel')}</DialogTitle></DialogHeader>{editing && <ChannelEditor key={editing === 'new' ? 'new' : editing.id} row={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} initialView={channelView} />}</DialogContent></Dialog>
  <Dialog open={ruleEdit !== null} onOpenChange={open => { if (!open) setRuleEdit(null) }}><DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"><DialogHeader className="shrink-0 px-5 pt-4 pb-2 pr-12"><DialogTitle>{t('通知规则', 'Notification rule')}</DialogTitle></DialogHeader>{ruleEdit && <RuleEditor key={ruleEdit === 'new' ? 'new' : ruleEdit.id} row={ruleEdit === 'new' ? undefined : ruleEdit} onDone={() => setRuleEdit(null)} />}</DialogContent></Dialog>
 </section>
}
