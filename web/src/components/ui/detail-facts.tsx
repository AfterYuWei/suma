import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface FactEntry {
  label: ReactNode
  value: ReactNode
  mono?: boolean
  tone?: 'default' | 'warning' | 'critical'
  span?: 'full'
  key?: string
}

const toneClass = {
  default: '',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
}

const empty = (value: ReactNode) => value == null || value === '' ? '—' : value

/**
 * Label-above-value facts. Columns follow the width of the containing panel
 * (container queries), so the same content reads well in a 520px popover and
 * on a full-width detail page.
 */
export function FactGrid({ entries, columns = 3, className }: { entries: FactEntry[]; columns?: 2 | 3 | 4; className?: string }) {
  const grid = columns === 2
    ? '@[17.5rem]:grid-cols-2'
    : columns === 3
      ? '@[17.5rem]:grid-cols-2 @[23rem]:grid-cols-3'
      : '@[17.5rem]:grid-cols-2 @[28rem]:grid-cols-3 @[42rem]:grid-cols-4'
  return <div className={cn('@container min-w-0', className)}>
    <dl className={cn('grid min-w-0 grid-cols-1 gap-x-5 gap-y-3 text-xs', grid)}>
      {entries.map((entry, index) => <div key={entry.key ?? (typeof entry.label === 'string' ? entry.label : index)} className={cn('min-w-0', entry.span === 'full' && 'col-span-full')}>
        <dt className="text-muted-foreground">{entry.label}</dt>
        <dd className={cn('mt-0.5 min-w-0 font-medium [overflow-wrap:anywhere]', entry.mono && 'font-mono font-normal', toneClass[entry.tone ?? 'default'])}>{empty(entry.value)}</dd>
      </div>)}
    </dl>
  </div>
}

/** Two-column key/value list for narrow sheets and popovers; values share one left edge. */
export function FactRowList({ entries, className }: { entries: FactEntry[]; className?: string }) {
  return <dl className={cn('grid min-w-0 grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs', className)}>
    {entries.map((entry, index) => <div key={entry.key ?? (typeof entry.label === 'string' ? entry.label : index)} className="contents">
      <dt className="text-muted-foreground">{entry.label}</dt>
      <dd className={cn('min-w-0 [overflow-wrap:anywhere]', entry.mono && 'font-mono', toneClass[entry.tone ?? 'default'])}>{empty(entry.value)}</dd>
    </div>)}
  </dl>
}

/** One quiet line of secondary metadata, separated by dots. */
export function MetaStrip({ items, className }: { items: ReactNode[]; className?: string }) {
  const visible = items.filter(item => item != null && item !== '' && item !== false)
  if (!visible.length) return null
  return <p className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]', className)}>
    {visible.map((item, index) => <span key={index} className="inline-flex min-w-0 items-center gap-1.5">{index > 0 && <span aria-hidden="true">·</span>}{item}</span>)}
  </p>
}

/** Section heading row: title on the left, status/aside on the right. */
export function FactHeader({ title, aside, className }: { title: ReactNode; aside?: ReactNode; className?: string }) {
  return <div className={cn('flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1', className)}>
    <h3 className="text-sm font-medium">{title}</h3>
    {aside && <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">{aside}</div>}
  </div>
}

/** Highlighted notice block for anomalies; only rendered when something needs attention. */
export function FactNotice({ tone, title, children, className }: { tone: 'critical' | 'notice'; title?: ReactNode; children?: ReactNode; className?: string }) {
  return <div className={cn('min-w-0 rounded-md px-3 py-2 text-xs [overflow-wrap:anywhere]', tone === 'critical' ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-background/50 text-foreground', className)}>
    {title && <p className="font-medium">{title}</p>}
    {children && <div className={cn(title && 'mt-1', tone === 'notice' && 'text-muted-foreground')}>{children}</div>}
  </div>
}
