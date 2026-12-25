import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { NodeMultiSelect } from '../../components/docker/node-multi-select'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { api } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import type { DockerNode, NodeGroup } from '../../lib/nodes'
import { toast } from '../../stores/toast'
import { Check, Choice, ErrorText, Field } from './common'
import { notificationCategoryLabel, notificationCategoryOrder, severityLabel, toggle, useOpsText } from './helpers'
import type { Catalog, Rule, RuleConfig } from './types'

const newRule = (): RuleConfig => ({ events: [], severities: [], node_ids: [], group_ids: [], projects: [] })

export function RuleEditor({ row, onDone, onCancel }: { row?: Rule; onDone: (rule: Rule) => void; onCancel?: () => void }) {
 const t = useOpsText(), { language } = useI18n(), client = useQueryClient()
 const presetOptions: [string, string][] = [
  ['custom', t('自定义', 'Custom')],
  ['security', t('账户安全', 'Account security')],
  ['important', t('重要异常', 'Important incidents')],
  ['images', t('镜像拉取', 'Image pulls')],
  ['delivery', t('发布动态', 'Delivery updates')],
  ['cleanup', t('清理报告', 'Cleanup reports')],
 ]
 const [preset, setPreset] = useState('custom')
 const [name, setName] = useState(row?.name || '')
 const [autoNamed, setAutoNamed] = useState(false)
 const [cfg, setCfg] = useState<RuleConfig>(() => ({
  ...newRule(), ...row?.config,
  severities: row?.config.severities || [], node_ids: row?.config.node_ids || [], group_ids: row?.config.group_ids || [], projects: row?.config.projects || [],
 }))
 const update = <K extends keyof RuleConfig>(key: K, value: RuleConfig[K]) => setCfg(prev => ({ ...prev, [key]: value }))
 const catalog = useQuery({ queryKey: ['notification-catalog'], queryFn: () => api<Catalog>('/notifications/catalog') })
 const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes') }), groups = useQuery({ queryKey: ['node-groups'], queryFn: () => api<NodeGroup[]>('/node-groups') })
 const save = useMutation({
  mutationFn: () => api<Rule>(`/notifications/rules${row ? `/${row.id}` : ''}`, { method: row ? 'PUT' : 'POST', body: JSON.stringify({ name, version: row?.version || 0, config: cfg }) }),
  onSuccess: rule => {
   void client.invalidateQueries({ queryKey: ['notification-rules'] })
   toast.success(t('通知规则已保存', 'Notification rule saved'))
   onDone(rule)
  },
 })

 const eventsByCategory = (() => {
  const all = catalog.data?.events || []
  const grouped = new Map<string, Catalog['events']>()
  for (const cat of notificationCategoryOrder) grouped.set(cat, [])
  for (const item of all) {
   const bucket = grouped.get(item.category) ?? []
   bucket.push(item)
   grouped.set(item.category, bucket)
  }
  return Array.from(grouped.entries()).filter(([, list]) => list.length > 0)
 })()

 const toggleCategory = (types: string[]) => {
  const allSelected = types.every(type => cfg.events.includes(type))
  if (allSelected) {
   update('events', cfg.events.filter(type => !types.includes(type)))
  } else {
   update('events', Array.from(new Set([...cfg.events, ...types])))
  }
 }

 const activeScopeCount = (cfg.severities.length > 0 ? 1 : 0) + (cfg.node_ids.length > 0 ? 1 : 0) + (cfg.group_ids.length > 0 ? 1 : 0) + (cfg.projects.length > 0 ? 1 : 0)

 return <form className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" onSubmit={e => { e.preventDefault(); save.mutate() }}>
  <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-5"><fieldset disabled={save.isPending} className="min-w-0 space-y-4">
   <div className="grid gap-4 sm:grid-cols-2">
    <Field label={t('规则名称', 'Rule name')}>
     <Input value={name} onChange={e => { setName(e.target.value); setAutoNamed(false) }} placeholder={t('例如：生产异常告警', 'e.g. Production incidents')} required />
    </Field>
    <Choice label={t('使用预设', 'Use preset')} value={preset} options={presetOptions} onChange={key => {
     setPreset(key)
     if (catalog.data?.presets[key]) {
      update('events', catalog.data.presets[key])
      const label = presetOptions.find(([id]) => id === key)?.[1] || key
      if (!name.trim() || autoNamed) { setName(label); setAutoNamed(true) }
     }
    }} />
   </div>

   <details open className="group">
    <summary className="mb-2 flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
     <span>{t('事件', 'Events')} · {cfg.events.length}</span>
     <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
    </summary>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
     <p className="text-xs text-muted-foreground">{t('勾选触发通知的事件，消息正文由订阅模板决定。', 'Select events to trigger notifications; templates control message text.')}</p>
     {cfg.events.length > 0 && (
      <Button type="button" variant="ghost" size="xs" className="h-6 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => { update('events', []); setPreset('custom') }}>
       {t('清空已选', 'Clear all')}
      </Button>
     )}
    </div>
    <div className="space-y-2.5">
     {eventsByCategory.map(([category, items]) => {
      const types = items.map(item => item.type)
      const selectedCount = types.filter(type => cfg.events.includes(type)).length
      const allSelected = selectedCount === types.length
      return (
       <div key={category} className="space-y-2 rounded-lg bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
         <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-foreground">{notificationCategoryLabel(category, language)}</span>
          <span className="text-[11px] tabular-nums text-muted-foreground">{selectedCount} / {types.length}</span>
         </div>
         <Button type="button" variant="ghost" size="xs" className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => { toggleCategory(types); setPreset('custom') }}>
          {allSelected ? t('取消全选', 'Deselect all') : t('全选', 'Select all')}
         </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
         {items.map(e => (
          <Check key={e.type} label={t(e.title, e.title_en)} checked={cfg.events.includes(e.type)} onChange={() => { update('events', toggle(cfg.events, e.type)); setPreset('custom') }} />
         ))}
        </div>
       </div>
      )
     })}
    </div>
   </details>

   <details className="group rounded-lg bg-surface px-3.5 py-2.5">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-sm select-none [&::-webkit-details-marker]:hidden">
     <div className="flex items-center gap-2">
      <span className="font-medium">{t('筛选范围（可选）', 'Filter scope (optional)')}</span>
      {activeScopeCount > 0 && <span className="rounded-full bg-background/70 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">{t(`已设 ${activeScopeCount} 项`, `${activeScopeCount} active`)}</span>}
     </div>
     <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
    </summary>
    <div className="pt-3">
     <section aria-label={t('规则范围', 'Rule scope')} className="space-y-3">
      <h3 className="sr-only">{t('规则范围', 'Rule scope')}</h3>
      <p className="text-xs text-muted-foreground">{t('不选表示不限；节点与节点分组取并集，再与其他条件同时匹配。', 'Leave empty for all. Selected nodes and groups union together, then intersect with other filters.')}</p>
      <Field label={t('严重程度（不选为全部）', 'Severity (none = all)')}>
       <div className="flex flex-wrap gap-3">
        {['info', 'warning', 'error', 'critical'].map(v => <Check key={v} label={severityLabel(v, language)} checked={cfg.severities.includes(v)} onChange={() => update('severities', toggle(cfg.severities, v))} />)}
       </div>
      </Field>
      <Field label={t('节点（不选为全部）', 'Nodes (none = all)')}>
       <NodeMultiSelect zh={language === 'zh-CN'} nodes={nodes.data || []} groups={groups.data || []} value={cfg.node_ids} onChange={next => update('node_ids', next)} placeholder={t('不限节点（点击选择指定节点）', 'All nodes (click to filter specific nodes)')} triggerAriaLabel={t('选择规则节点', 'Select rule nodes')} />
      </Field>
      {!!groups.data?.length && (
       <Field label={t('节点组（与节点范围取并集）', 'Node groups (combined with selected nodes)')}>
        <div className="flex flex-wrap gap-x-4 gap-y-2">{groups.data.map(g => <Check key={g.id} label={g.name} checked={cfg.group_ids.includes(g.id)} onChange={() => update('group_ids', cfg.group_ids.includes(g.id) ? cfg.group_ids.filter(id => id !== g.id) : [...cfg.group_ids, g.id])} />)}</div>
       </Field>
      )}
      <Field label={t('项目名称（逗号分隔）', 'Project names (comma separated)')}>
       <Input value={cfg.projects.join(', ')} placeholder="gateway-prod, web-app" onChange={e => update('projects', e.target.value.split(',').map(v => v.trim()).filter(Boolean))} />
      </Field>
     </section>
    </div>
   </details>

   <p className="text-xs text-muted-foreground">{t('在订阅中勾选保存后生效，仅影响新事件。', 'Applies to new events once selected and saved in a subscription.')}</p>
   <ErrorText error={save.error || catalog.error || nodes.error || groups.error} />
  </fieldset></div>
  <div className="flex shrink-0 items-center justify-end gap-2 bg-surface px-5 py-3">
   {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={save.isPending}>{t('返回订阅', 'Back to subscriptions')}</Button>}
   <Button type="submit" disabled={save.isPending || !name.trim() || !cfg.events.length}>{t('保存规则', 'Save rule')}</Button>
  </div>
 </form>
}
