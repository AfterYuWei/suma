import type { ReactNode } from 'react'
import { CircleAlert, CircleQuestionMark } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Button } from './button'
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from './popover'

export function InlineHelp({ label, variant = 'help', children }: { label: string; variant?: 'help' | 'notice'; children: ReactNode }) {
  const { language } = useI18n()
  const title = language === 'zh-CN' ? `${label}说明` : `About ${label}`
  const Icon = variant === 'notice' ? CircleAlert : CircleQuestionMark
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={120}
        aria-label={title}
        render={<Button type="button" variant="ghost" size="icon-xs" className="cursor-help text-muted-foreground [@media(pointer:coarse)]:size-8" />}
      >
        <Icon aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent side="top" className="w-max max-w-[min(20rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed wrap-anywhere">
        <PopoverTitle className="sr-only">{title}</PopoverTitle>
        <PopoverDescription className="text-popover-foreground">{children}</PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
