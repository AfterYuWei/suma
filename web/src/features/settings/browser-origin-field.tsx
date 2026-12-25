import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Input } from '../../components/ui/input'
import { useI18n } from '../../lib/i18n'
import { validBrowserOrigin } from './browser-origin'

export function BrowserOriginField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { language } = useI18n()
  const zh = language === 'zh-CN'
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  const invalid = !validBrowserOrigin(value, currentOrigin)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="settings-security.browser_origin"
          aria-label={zh ? '浏览器来源' : 'Browser origin'}
          className="min-w-48 flex-1"
          value={value}
          onChange={event => onChange(event.target.value)}
          placeholder={currentOrigin || 'https://suma.example.com'}
          spellCheck={false}
          aria-invalid={invalid}
        />
        <Button type="button" size="sm" variant="outline" disabled={!currentOrigin} onClick={() => onChange(currentOrigin)}>
          {zh ? '使用当前来源' : 'Use current origin'}
        </Button>
        <InlineHelp label={zh ? '浏览器来源' : 'browser origin'}>
          {zh
            ? '留空时自动按当前访问地址校验；GitHub App 授权回调需填写此项，且须与当前浏览器访问来源一致（不含路径）。'
            : 'Leave blank for automatic host matching. Required for GitHub App callbacks and must match the current browser origin without a path.'}
        </InlineHelp>
      </div>
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          {zh
            ? `须与当前页面访问来源一致（${currentOrigin}），或留空。`
            : `Must match the current page origin (${currentOrigin}), or leave blank.`}
        </p>
      )}
    </div>
  )
}
