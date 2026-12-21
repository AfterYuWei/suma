import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { InlineHelp } from '../../components/ui/inline-help'
import { useI18n } from '../../lib/i18n'
import { systemTimeZone, validTimeZone } from '../../lib/date-time'

const zones = [...new Set(['UTC', systemTimeZone(), ...(Intl.supportedValuesOf?.('timeZone') || [])])].sort()

export function TimeZoneField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const automatic = value === 'system'
  return <div className="flex flex-col gap-1.5">
    <div className="flex flex-wrap items-center gap-2">
      <Input id="settings-general.timezone" aria-label={zh ? '时区' : 'Timezone'} className="min-w-48 flex-1" value={automatic ? systemTimeZone() : value} onChange={event => onChange(event.target.value)} list="suma-time-zones" required aria-invalid={!automatic && !validTimeZone(value)} />
      <datalist id="suma-time-zones">{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
      <Button type="button" size="sm" variant="outline" onClick={() => onChange('system')}>{zh ? '使用系统时区' : 'Use system timezone'}</Button>
      <InlineHelp label={zh ? '时区' : 'timezone'}>{zh ? '支持 IANA 时区（如 Asia/Shanghai），仅影响界面展示时间。' : 'IANA timezone (e.g. Asia/Shanghai) for UI display times only.'}</InlineHelp>
    </div>
    {!automatic && !validTimeZone(value) && <p role="alert" className="text-xs text-destructive">{zh ? '请输入有效的 IANA 时区。' : 'Enter a valid IANA timezone.'}</p>}
    {automatic && <p className="text-xs text-muted-foreground">{zh ? '跟随当前设备' : 'Following this device'}</p>}
  </div>
}
