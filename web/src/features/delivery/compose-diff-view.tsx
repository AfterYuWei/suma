import { useState } from 'react'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/utils'
import type { UnifiedDiffResult } from './compose-diff'

export function ComposeDiffDetails({ diff, summary, defaultOpen = false, zh }: { diff: UnifiedDiffResult; summary: string; defaultOpen?: boolean; zh: boolean }) {
  const [mode, setMode] = useState<'diff' | 'full'>('diff')
  const hasPrevious = !!diff.beforeText
  return (
    <details open={defaultOpen || undefined} className="text-xs" data-testid="compose-diff-details">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-muted-foreground">
        <span>{summary}</span>
        {diff.hasChanges ? (
          <span className="font-mono text-[11px]">
            {diff.added > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{diff.added}</span>}
            {diff.added > 0 && diff.removed > 0 && ' '}
            {diff.removed > 0 && <span className="text-red-600 dark:text-red-400">-{diff.removed}</span>}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{zh ? '配置无文本差异' : 'No text changes'}</span>
        )}
      </summary>
      <div className="mt-2.5 space-y-2">
        {hasPrevious && (
          <div className="flex items-center gap-1.5">
            <Button type="button" size="xs" variant={mode === 'diff' ? 'secondary' : 'ghost'} onClick={() => setMode('diff')}>
              {zh ? '仅看变更' : 'Changes only'}
            </Button>
            <Button type="button" size="xs" variant={mode === 'full' ? 'secondary' : 'ghost'} onClick={() => setMode('full')}>
              {zh ? '完整配置（YAML）' : 'Full YAML'}
            </Button>
          </div>
        )}
        {mode === 'full' || !hasPrevious ? (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-5">
            {diff.afterText || (zh ? '无配置内容' : 'Empty configuration')}
          </pre>
        ) : !diff.hasChanges ? (
          <p className="rounded-md bg-muted/40 p-3 text-muted-foreground">{zh ? '与上次成功发布的 Compose 配置完全一致。' : 'Identical to the last successful Compose configuration.'}</p>
        ) : (
          <div className="max-h-72 overflow-auto rounded-md bg-muted/40 font-mono text-[11px] leading-5">
            {diff.lines.map((line, index) => (
              line.type === 'skip' ? (
                <div key={index} className="bg-muted/60 px-3 py-0.5 text-center text-muted-foreground">
                  {zh ? `⋯ 省略 ${line.skipped} 行未变更配置 ⋯` : `⋯ ${line.skipped} unchanged lines ⋯`}
                </div>
              ) : (
                <div
                  key={index}
                  className={cn(
                    'flex gap-2 whitespace-pre-wrap break-all px-2.5 py-0.5',
                    line.type === 'add' && 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                    line.type === 'remove' && 'bg-red-500/12 text-red-700 dark:text-red-300',
                  )}
                >
                  <span className="w-4 shrink-0 select-none text-center opacity-70">
                    {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                  </span>
                  <span className="min-w-0 flex-1">{line.text}</span>
                </div>
              )
            ))}
          </div>
        )}
      </div>
    </details>
  )
}
