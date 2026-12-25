import { useI18n } from '../../lib/i18n'
import type { Catalog, Channel, RuleConfig, Subscription } from './types'
export function useOpsText() { const { language } = useI18n(); return (zh: string, en: string) => language === 'zh-CN' ? zh : en }
export function toggle(values: string[], value: string) { return values.includes(value) ? values.filter(v => v !== value) : [...values, value] }

export function channelPlatforms(language: string): [string, string][] {
 return [['feishu_app', language === 'zh-CN' ? '飞书应用机器人' : 'Feishu application bot'], ['telegram', 'Telegram'], ['webhook', 'Webhook']]
}
export function defaultSubscription(timezone: string): Subscription {
 return { rule_ids: [], policy: { mode: 'immediate', timezone, digest_hour: 9, quiet_start: '', quiet_end: '', template: '', fallback_id: '', fallback_chat_id: '' } }
}
export function normalizeSubscription(value: Subscription | undefined, timezone: string): Subscription {
 const defaults = defaultSubscription(timezone)
 return { rule_ids: value?.rule_ids || [], policy: { ...defaults.policy, ...value?.policy } }
}
export function ruleSummary(config: RuleConfig, catalog: Catalog | undefined, language: string) {
 const events = config.events.map(type => { const entry = catalog?.events.find(event => event.type === type); return entry ? language === 'zh-CN' ? entry.title : entry.title_en : type }).join('、')
 const zh = language === 'zh-CN'
 const scope = [config.severities?.map(level => severityLabel(level, language)).join(' / '), config.node_ids?.length || config.group_ids?.length ? zh ? `${config.node_ids?.length || 0} 个节点 / ${config.group_ids?.length || 0} 个节点组` : `${config.node_ids?.length || 0} nodes / ${config.group_ids?.length || 0} groups` : zh ? '不限节点范围' : 'Any node scope', config.projects?.join('、')].filter(Boolean).join(' · ')
 return { events, scope }
}

export const notificationCategoryOrder = ['containers', 'nodes', 'delivery', 'images', 'security', 'cleanup', 'tasks', 'notifications'] as const
export type NotificationCategory = typeof notificationCategoryOrder[number]

export function notificationCategoryLabel(category: string, language: string): string {
 const zh = language === 'zh-CN'
 const labels: Record<string, [string, string]> = {
  containers: ['容器与项目', 'Containers & Projects'],
  nodes: ['节点与证书', 'Nodes & Certificates'],
  delivery: ['持续交付', 'Delivery'],
  images: ['镜像', 'Images'],
  security: ['账户与安全', 'Account & Security'],
  cleanup: ['存储清理', 'Storage Cleanup'],
  tasks: ['任务中心', 'Tasks'],
  notifications: ['通知渠道', 'Notification Channels'],
 }
 const pair = labels[category]
 return pair ? (zh ? pair[0] : pair[1]) : category
}

export function notificationCategoryOptions(language: string) {
 const zh = language === 'zh-CN'
 return [
  { value: 'all', label: zh ? '全部类别' : 'All categories' },
  ...notificationCategoryOrder.map(value => ({ value, label: notificationCategoryLabel(value, language) })),
 ]
}

export function severityLabel(level: string, language: string): string {
 const zh = language === 'zh-CN'
 const labels: Record<string, [string, string]> = {
  info: ['信息', 'Info'],
  warning: ['警告', 'Warning'],
  error: ['错误', 'Error'],
  critical: ['紧急', 'Critical'],
 }
 const pair = labels[level]
 return pair ? (zh ? pair[0] : pair[1]) : level
}

export function channelSubscriptionCount(channel: Channel): number {
 const ids = new Set<string>(channel.config.subscription?.rule_ids || [])
 for (const target of channel.config.targets || []) {
  for (const id of target.subscription_override?.rule_ids || []) ids.add(id)
 }
 return ids.size
}

export function relativeNotificationTime(value: string | undefined, language: string, fallback: string): string {
 if (!value) return fallback
 const timestamp = Date.parse(value)
 if (!Number.isFinite(timestamp)) return fallback
 const diffSeconds = Math.floor((Date.now() - timestamp) / 1000)
 const zh = language === 'zh-CN'
 if (diffSeconds < 0 || diffSeconds > 7 * 86400) return fallback
 if (diffSeconds < 60) return zh ? '刚刚' : 'Just now'
 const minutes = Math.floor(diffSeconds / 60)
 if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes}m ago`
 const hours = Math.floor(minutes / 60)
 if (hours < 24) return zh ? `${hours} 小时前` : `${hours}h ago`
 const days = Math.floor(hours / 24)
 return zh ? `${days} 天前` : `${days}d ago`
}
