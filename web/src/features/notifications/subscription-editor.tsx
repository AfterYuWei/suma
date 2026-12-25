import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Plus } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Input } from '../../components/ui/input'
import { LoadingState } from '../../components/ui/loading-state'
import { api } from '../../lib/api'
import { systemTimeZone, validTimeZone } from '../../lib/date-time'
import { useI18n } from '../../lib/i18n'
import { useDateTime } from '../../lib/time-zone'
import { Check, Choice, ErrorText, Field } from './common'
import { ruleSummary, toggle, useOpsText } from './helpers'
import type { Catalog, Channel, DeliveryPolicy, Rule, Subscription } from './types'
import { defaultNotificationText, eventActionLabel, notificationCard, notificationTimestamp, templateExample } from './presentation'
import { MessagePreview } from './message-preview'

const supportedTimeZones = [...new Set(['UTC', systemTimeZone(), ...(Intl.supportedValuesOf?.('timeZone') || [])])].sort()

export function SubscriptionEditor({ value, channels, channelID, provider, language, publicURL, onChange, onCreate }: {
 value: Subscription; channels: Channel[]; channelID?: string; provider: string; language: string; publicURL: string; onChange: (value: Subscription) => void; onCreate: () => void
}) {
 const t = useOpsText(), { language: uiLanguage } = useI18n(), { timeZone: currentTimeZone } = useDateTime(), tzListID = useId()
 const [search, setSearch] = useState(''), [previewType, setPreviewType] = useState('')
 const rules = useQuery({ queryKey: ['notification-rules'], queryFn: () => api<Rule[]>('/notifications/rules') })
 const catalog = useQuery({ queryKey: ['notification-catalog'], queryFn: () => api<Catalog>('/notifications/catalog') })
 const query = search.trim().toLowerCase(), policy = value.policy
 const filtered = (rules.data || []).filter(rule => { const summary = ruleSummary(rule.config, catalog.data, uiLanguage); return `${rule.name} ${summary.events} ${summary.scope}`.toLowerCase().includes(query) })
 const update = <K extends keyof DeliveryPolicy>(key: K, next: DeliveryPolicy[K]) => onChange({ ...value, policy: { ...policy, [key]: next } })
 const fallback = channels.find(channel => channel.id === policy.fallback_id)
 const missing = value.rule_ids.filter(id => rules.data && !rules.data.some(rule => rule.id === id))
 const sampleType = previewType || rules.data?.find(rule => value.rule_ids.includes(rule.id))?.config.events[0] || 'container.oom'
 const example = templateExample(sampleType, language)
 const tzValid = validTimeZone(policy.timezone)
 let time = '', customTime = ''
 try {
  time = notificationTimestamp(example.time, policy.timezone)
  customTime = `${time}:00`
 } catch { time = customTime = t('请输入有效的 IANA 时区', 'Enter a valid IANA timezone') }
 const variables: Record<string, string> = { title: example.title, message: example.message, node: example.node_name, resource: example.resource_id, time: customTime, url: `${publicURL.replace(/\/$/, '')}/notifications#example` }
 const template = policy.template
 const clean = template.replace(/{{(title|message|node|resource|time|url)}}/g, '')
 const unsupported = clean.includes('{{') || clean.includes('}}')
 const preview = template ? template.replace(/{{(title|message|node|resource|time|url)}}/g, (_, field: string) => variables[field]) : defaultNotificationText(example, language, time)

 const setMuteHours = (hours: number) => {
  update('muted_until', new Date(Date.now() + hours * 3_600_000).toISOString())
 }

 return <div className="min-w-0 space-y-5">
  <section aria-label={t('订阅规则', 'Subscribed rules')} className="space-y-2">
   <div className="flex items-center justify-between gap-2">
    <div className="flex items-center gap-1">
     <h3 className="text-sm font-medium">{t('订阅规则', 'Subscribed rules')} <span className="font-normal tabular-nums text-muted-foreground">{value.rule_ids.length}</span></h3>
     <InlineHelp label={t('订阅规则', 'subscribed rules')}>{t('至少选择一条规则才会自动投递。同一事件命中多条规则也只投递一次。', 'Select at least one rule to deliver notifications automatically. Events matching multiple rules are delivered once.')}</InlineHelp>
    </div>
    <Button type="button" variant="outline" size="sm" onClick={onCreate}><Plus className="size-3.5" />{t('新建规则', 'New rule')}</Button>
   </div>
   {value.rule_ids.length === 0 && (
    <p className="text-xs text-amber-700 dark:text-amber-300">
     {t('尚未勾选任何规则，保存后暂不会自动推送通知。', 'No rules selected yet; automatic notifications stay off until you select at least one rule.')}
    </p>
   )}
   {(rules.data || []).length > 0 && <Input aria-label={t('搜索可订阅规则', 'Search available rules')} placeholder={t('搜索规则、事件或范围', 'Search rules, events or scope')} value={search} onChange={event => setSearch(event.target.value)} />}
   <ErrorText error={rules.error || catalog.error} />
   {rules.isPending ? <LoadingState compact rows={3} label={t('正在加载规则', 'Loading rules')} /> : <div className="max-h-64 space-y-1 overflow-y-auto rounded-md bg-surface px-3">
    {filtered.map(rule => { const summary = ruleSummary(rule.config, catalog.data, uiLanguage); return <div key={rule.id} className="space-y-1 py-2.5"><Check label={rule.name} checked={value.rule_ids.includes(rule.id)} onChange={() => onChange({ ...value, rule_ids: toggle(value.rule_ids, rule.id) })} /><p className="pl-5 text-xs break-words text-muted-foreground">{summary.events}</p><p className="pl-5 text-xs break-words text-muted-foreground">{summary.scope}</p></div> })}
    {!filtered.length && <p className="py-3 text-xs text-muted-foreground">{rules.data?.length ? t('无匹配规则。', 'No matching rules.') : t('暂无可用规则。', 'No rules available.')}</p>}
    {missing.map(id => <div key={id} className="py-2.5 text-destructive"><Check label={t(`规则已删除：${id}`, `Deleted rule: ${id}`)} checked onChange={() => onChange({ ...value, rule_ids: value.rule_ids.filter(value => value !== id) })} /></div>)}
   </div>}
  </section>

  <section aria-label={t('发送策略', 'Delivery policy')} className="section-surface space-y-3">
   <div className="flex items-center gap-1">
    <h3 className="text-sm font-medium">{t('发送策略', 'Delivery policy')}</h3>
    <InlineHelp label={t('发送策略', 'delivery policy')}>{t('同一故障只通知一次，恢复和再次发生时分别通知。', 'Each fault, recovery and recurrence sends one notification.')}</InlineHelp>
   </div>
   <div className="grid items-start gap-3 sm:grid-cols-2">
    <Choice label={t('发送频率', 'Frequency')} value={policy.mode} options={[['immediate', t('即时', 'Immediate')], ['merge', t('五分钟合并', 'Merge over 5 minutes')], ['daily', t('每日摘要', 'Daily digest')]]} onChange={next => update('mode', next as DeliveryPolicy['mode'])} />
    <div className="min-w-0 space-y-1.5">
     <Field label={t('订阅时区', 'Subscription timezone')} hint={t('同时用于静默、每日摘要和消息中的时间。', 'Used for quiet hours, daily digests and timestamps in messages.')}>
      <Input value={policy.timezone} list={tzListID} aria-invalid={!tzValid} onChange={event => update('timezone', event.target.value)} />
     </Field>
     <datalist id={tzListID}>{supportedTimeZones.map(zone => <option key={zone} value={zone} />)}</datalist>
     <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
      {!tzValid ? <span className="text-destructive">{t('请输入有效的 IANA 时区（如 Asia/Shanghai）。', 'Enter a valid IANA timezone (e.g. Asia/Shanghai).')}</span> : <span className="text-muted-foreground">{t('支持搜索或选择 IANA 时区', 'Search or pick an IANA timezone')}</span>}
      {policy.timezone !== currentTimeZone && (
       <Button type="button" variant="ghost" size="xs" className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground" onClick={() => update('timezone', currentTimeZone)}>
        {t('使用当前时区', 'Use current')}
       </Button>
      )}
     </div>
    </div>
   </div>
   {policy.mode === 'daily' && <Field label={t('摘要小时（0–23）', 'Digest hour (0–23)')}><Input type="number" min={0} max={23} value={policy.digest_hour} onChange={event => update('digest_hour', Number(event.target.value))} /></Field>}
   <details className="group">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm select-none [&::-webkit-details-marker]:hidden">
     <span>{t('静默与备用投递', 'Quiet hours and fallback')}</span>
     <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
    </summary>
    <div className="space-y-3 pt-3">
     <p className="text-xs text-muted-foreground">{t('固定静默延后普通消息，临时静默跳过新投递；critical 与 CD 待审核不受静默影响。', 'Quiet hours defer normal alerts; temporary mute skips new ones. Critical and CD approvals bypass both.')}</p>
     <div className="grid grid-cols-2 gap-3"><Field label={t('静默开始', 'Quiet start')}><Input type="time" value={policy.quiet_start} onChange={event => update('quiet_start', event.target.value)} /></Field><Field label={t('静默结束', 'Quiet end')}><Input type="time" value={policy.quiet_end} onChange={event => update('quiet_end', event.target.value)} /></Field></div>
     <div className="space-y-1.5">
      <Field label={t('临时静默至', 'Mute until')}><Input type="datetime-local" value={policy.muted_until ? new Date(new Date(policy.muted_until).getTime() - new Date(policy.muted_until).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''} onChange={event => update('muted_until', event.target.value ? new Date(event.target.value).toISOString() : null)} /></Field>
      <div className="flex flex-wrap items-center gap-1.5">
       {([1, 8, 24] as const).map(hours => (
        <Button key={hours} type="button" variant="outline" size="xs" className="h-6 px-2 text-xs" onClick={() => setMuteHours(hours)}>
         {t(`静默 ${hours} 小时`, `Mute ${hours}h`)}
        </Button>
       ))}
       {policy.muted_until && (
        <Button type="button" variant="ghost" size="xs" className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => update('muted_until', null)}>
         {t('取消静默', 'Clear mute')}
        </Button>
       )}
      </div>
     </div>
     <Choice label={t('备用渠道', 'Fallback destination')} value={policy.fallback_id || 'none'} options={[['none', t('无', 'None')], ...channels.filter(channel => channel.id !== channelID).map(channel => [channel.id, channel.name] as [string, string])]} onChange={next => onChange({ ...value, policy: { ...policy, fallback_id: next === 'none' ? '' : next, fallback_chat_id: '' } })} />
     {fallback?.provider === 'feishu_app' && <Choice label={t('备用接收目标', 'Fallback recipient')} value={policy.fallback_chat_id || 'none'} options={[['none', t('选择目标', 'Select recipient')], ...(fallback.config.targets || []).map(target => [target.chat_id, `${target.name} · ${target.chat_id}`] as [string, string])]} onChange={next => update('fallback_chat_id', next === 'none' ? '' : next)} />}
     {policy.fallback_id && <p className="text-xs text-muted-foreground">{t('主目标重试失败后立即转发至此备用渠道，自动去重。', 'Forwards immediately if the primary destination fails retries (deduplicated).')}</p>}
    </div>
   </details>
  </section>

  <details className="group rounded-lg bg-surface px-3.5 py-2.5">
   <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-sm select-none [&::-webkit-details-marker]:hidden">
    <span className="font-medium">{t('消息模板与预览', 'Message template and preview')}</span>
    <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
   </summary>
   <div className="space-y-3 pt-3">
    <div className="flex flex-wrap gap-1 rounded-md bg-background/60 p-1" role="group" aria-label={t('预览场景', 'Preview scenario')}>{[['container.exited', t('退出', 'Exit')], ['container.oom', t('内存不足', 'OOM')], ['container.recovered', t('恢复', 'Recovery')], ['cd.completed', t('结果', 'Result')], ['auth.new_ip', t('安全', 'Security')]].map(([type, label]) => <Button key={type} type="button" size="sm" variant={sampleType === type ? 'secondary' : 'ghost'} aria-pressed={sampleType === type} onClick={() => setPreviewType(type)}>{label}</Button>)}</div>
    <Field label={t('消息模板（可选）', 'Message template (optional)')} hint={t('默认样式包含状态、资源、节点和时间，容器异常附排查建议；填写后使用自定义正文。', 'The default includes status, resource, node and time with container diagnostics; enter text to override.')}><textarea className="min-h-24 w-full rounded-md border bg-transparent p-2 font-mono text-xs" value={policy.template} maxLength={4000} onChange={event => update('template', event.target.value)} placeholder={t('留空使用平台默认样式', 'Leave blank for the platform default')} /></Field>
    {!!policy.template && <Button type="button" size="sm" variant="outline" onClick={() => update('template', '')}>{t('恢复默认', 'Restore default')}</Button>}
    <details className="text-xs text-muted-foreground"><summary className="w-fit cursor-pointer select-none">{t('可用字段', 'Available fields')}</summary><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pt-2">{[['title', t('事件标题', 'Event title')], ['message', t('事件描述', 'Event description')], ['node', t('节点名称，可能为空', 'Node name; may be empty')], ['resource', t('资源 ID，可能为空', 'Resource ID; may be empty')], ['time', t('事件时间，使用订阅时区', 'Event time in the subscription timezone')], ['url', t('事件详情链接', 'Event detail link')]].map(([field, label]) => <div key={field} className="contents"><dt className="font-mono text-muted-foreground">{`{{${field}}}`}</dt><dd className="min-w-0 break-words">{label}</dd></div>)}</dl></details>
    {unsupported && <ErrorText error={t('模板包含不支持的占位符，仅支持上面六个字段。', 'The template contains unsupported placeholders. Only the six fields above are supported.')} />}
    <p className="text-xs text-muted-foreground">{t('示例预览，不会发送通知；实际样式以平台客户端为准', 'Sample preview; no notification is sent. Appearance may vary by client.')}</p>
    <MessagePreview provider={provider} card={notificationCard(example, language, time)} text={preview} custom={!!template} language={language} url={publicURL ? `${publicURL.replace(/\/$/, '')}/notifications#example` : ''} actionLabel={eventActionLabel(example, language)} />
   </div>
  </details>
 </div>
}
