import { MonitoringSettings } from '../features/monitoring/settings'
import { NotificationSettings } from '../features/notifications/notification-settings'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { validBrowserOrigin } from '../features/settings/browser-origin'
import { BrowserOriginField } from '../features/settings/browser-origin-field'
import { TimeZoneField } from '../features/settings/time-zone-field'
import { validTimeZone } from '../lib/date-time'
import { StorageCleanup } from '../features/cleanup/storage-cleanup'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '../components/ui/loading-state'
import { Button } from '../components/ui/button'
import { InlineHelp } from '../components/ui/inline-help'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { RadioGroup, RadioGroupItem } from '../components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Spinner } from '../components/ui/spinner'
import { api } from '../lib/api'
import { useI18n, type TranslationKey } from '../lib/i18n'
import { toast } from '../stores/toast'
import { type Language, type Theme, useUIStore } from '../stores/ui'
import { ResourceFrame } from './images'

const sections: [TranslationKey, [string, TranslationKey][]][] = [
  ['general', [['general.server_name', 'serverName'], ['general.timezone', 'timezone']]],
  ['security', [['security.browser_origin', 'browserOrigin']]],
  ['compose', [['docker.compose_command', 'composeCommand']]],
  ['storage', [['storage.compose_root', 'composeRoot'], ['storage.data_root', 'dataRoot'], ['storage.backup_root', 'backupRoot']]],
  ['registry', [['registry.default', 'defaultRegistry']]],
]

export function SettingsPage() {
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const hash = useLocation({ select: location => location.hash })
  const navigate = useNavigate()
  const section = hash.split('?')[0]
  const tab = ['cleanup', 'notifications', 'monitoring'].includes(section) ? section : 'general'
  return <ResourceFrame title={t('settings')}>
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-6">
      <Tabs value={tab} onValueChange={value => { void navigate({ to: '/settings', hash: value === 'general' ? '' : value }) }}><TabsList className="max-w-full justify-start overflow-x-auto"><TabsTrigger value="general">{zh ? '常规设置' : 'General settings'}</TabsTrigger><TabsTrigger value="monitoring">{zh ? '监控' : 'Monitoring'}</TabsTrigger><TabsTrigger value="cleanup">{zh ? '存储清理' : 'Storage cleanup'}</TabsTrigger><TabsTrigger value="notifications">{zh ? '通知渠道' : 'Notification channels'}</TabsTrigger></TabsList></Tabs>
      {tab === 'monitoring' ? <MonitoringSettings /> : tab === 'notifications' ? <NotificationSettings /> : tab === 'cleanup' ? <StorageCleanup /> : <GeneralSettings />}
    </div>
  </ResourceFrame>
}

function GeneralSettings() {
  const client = useQueryClient()
  const { theme, setTheme, language, setLanguage } = useUIStore()
  const { t } = useI18n()
  const query = useQuery({ queryKey: ['settings'], queryFn: () => api<Record<string, string>>('/settings') })
  const save = useMutation({
    mutationFn: (values: Record<string, string>) => api<Record<string, string>>('/settings', { method: 'PUT', body: JSON.stringify(values) }),
    onSuccess: (saved) => {
      client.setQueryData(['settings'], saved)
      setValues(saved)
      void client.invalidateQueries({ queryKey: ['settings'] })
      toast.success(t('settingsSaved'))
    },
    onError: (error) => {
      toast.error(language === 'zh-CN' ? '保存设置失败' : 'Failed to save settings', error.message)
    },
  })
  const [values, setValues] = useState<Record<string, string> | null>(null)
  const initializedRef = useRef(false)
  useEffect(() => {
    // 只在首次拿到数据时初始化草稿，后续刷新不覆盖用户正在编辑的内容（与原 Semi Form initValues 行为一致）。
    if (query.data && !initializedRef.current) {
      initializedRef.current = true
      setValues(query.data)
    }
  }, [query.data])
  if (!values) return <LoadingState label={t('loading')} rows={6} />
  const update = (key: string, value: string) => setValues((previous) => previous ? { ...previous, [key]: value } : previous)
  const timezoneInvalid = values['general.timezone'] !== 'system' && !validTimeZone(values['general.timezone'] || '')
  const originInvalid = !validBrowserOrigin(values['security.browser_origin'] || '')
  const submit = () => {
    if (timezoneInvalid || originInvalid) return
    const payload = Object.fromEntries(
      Object.entries(values)
        .filter(([key]) => !key.startsWith('security.') || key === 'security.browser_origin')
        .map(([key, value]) => [key, key === 'security.browser_origin' ? value.trim() : value]),
    )
    save.mutate(payload)
  }

  return <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-8">
      <section className="flex w-full flex-col gap-4">
        <h3 className="text-sm font-medium">{t('appearance')}</h3>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-start gap-2">
            <span className="text-sm font-medium">{t('language')}</span>
            <Select<Language> value={language} onValueChange={(next) => { if (next !== null) setLanguage(next) }}>
              <SelectTrigger aria-label={t('language')} className="w-44"><SelectValue>{language === 'zh-CN' ? t('chinese') : t('english')}</SelectValue></SelectTrigger>
              <SelectContent>
                <SelectItem value="zh-CN">{t('chinese')}</SelectItem>
                <SelectItem value="en-US">{t('english')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col items-start gap-2">
            <span className="text-sm font-medium">{t('chooseTheme')}</span>
            <RadioGroup value={theme} onValueChange={(next) => setTheme(next as Theme)} className="inline-grid w-fit grid-flow-col gap-0.5 rounded-lg bg-muted p-0.5">
              {([['dark', t('dark')], ['light', t('light')], ['system', t('systemTheme')]] as [Theme, string][]).map(([value, label]) => (
                <div key={value} className="relative">
                  <RadioGroupItem value={value} className="peer absolute inset-0 z-10 size-auto cursor-pointer rounded-md border-0 opacity-0" aria-label={label} />
                  <span className={cn(
                    'pointer-events-none block rounded-md border border-transparent px-3 py-1 text-sm font-medium transition-all peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50',
                    theme === value
                      ? 'bg-card text-foreground shadow-sm dark:border-input dark:bg-input/30'
                      : 'text-muted-foreground peer-hover:text-foreground',
                  )}>{label}</span>
                </div>
              ))}
            </RadioGroup>
          </div>
        </div>
      </section>

      <form onSubmit={(event) => { event.preventDefault(); submit() }} className="flex w-full flex-col gap-8">
        {sections.map(([section, fields]) => (
          <section key={section} className="flex w-full flex-col gap-4">
            <div className="flex items-center gap-1">
              <h3 className="text-sm font-medium">{t(section)}</h3>
              {section === 'security' && <InlineHelp label={t('security')}>{t('automaticSecurity')}</InlineHelp>}
            </div>
            <div className="grid items-start gap-x-6 gap-y-4 md:grid-cols-2">
              {fields.map(([key, label]) => (
                <div key={key} className="flex flex-col gap-1.5">
                  <Label htmlFor={`settings-${key}`}>{t(label)}</Label>
                  {key === 'general.timezone'
                    ? <TimeZoneField value={values[key] || 'system'} onChange={value => update(key, value)} />
                    : key === 'security.browser_origin'
                      ? <BrowserOriginField value={values[key] ?? ''} onChange={value => update(key, value)} />
                      : <Input id={`settings-${key}`} value={values[key] ?? ''} onChange={(event) => update(key, event.target.value)} />}
                </div>
              ))}
            </div>
          </section>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || timezoneInvalid || originInvalid}>{save.isPending ? <Spinner className="size-4" /> : <Save className="size-4" />}{t('saveChanges')}</Button>
          {save.isError && <span className="text-sm text-destructive">{save.error.message}</span>}
        </div>
      </form>
    </div>
}
