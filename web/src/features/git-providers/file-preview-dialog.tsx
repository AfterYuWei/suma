import { useQuery } from '@tanstack/react-query'
import { Check, Copy, Eye, EyeOff, FileCode2, FileText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Spinner } from '../../components/ui/spinner'
import { maskCompose, maskEnvironment } from '../compose/document'
import { providerFileQuery } from './queries'

export interface PreviewFileTarget {
  path: string
  kind: 'compose' | 'env'
}

export function ProviderFilePreviewDialog({
  zh,
  connectionID,
  repoFullName,
  repoID,
  refValue,
  file,
  onClose,
}: {
  zh: boolean
  connectionID: number
  repoFullName: string
  repoID: string
  refValue: string
  file: PreviewFileTarget | null
  onClose: () => void
}) {
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setRevealed(false)
    setCopied(false)
  }, [file?.path, refValue])

  const query = useQuery({
    ...providerFileQuery(connectionID, repoFullName, repoID, refValue, file?.path ?? ''),
    enabled: Boolean(file) && connectionID > 0 && Boolean(repoFullName || repoID),
  })

  if (!file) return null

  const rawContent = query.data?.content ?? ''
  const maskedContent = file.kind === 'env' ? maskEnvironment(rawContent) : maskCompose(rawContent)
  const hasMaskedSecrets = maskedContent !== rawContent
  const displayedContent = revealed ? rawContent : maskedContent
  const shortRef = /^[0-9a-f]{40}$/i.test(refValue) ? refValue.slice(0, 8) : refValue

  const copyContent = async () => {
    try {
      await navigator.clipboard.writeText(displayedContent)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]">
        <DialogHeader className="shrink-0 px-4 py-3.5 pr-12 sm:px-5 sm:pr-12">
          <DialogTitle className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            {file.kind === 'env'
              ? <FileText className="size-4 shrink-0 text-muted-foreground" />
              : <FileCode2 className="size-4 shrink-0 text-muted-foreground" />}
            <span className="truncate font-mono">{file.path}</span>
            {shortRef && (
              <Badge variant="secondary" className="h-5 shrink-0 font-mono text-[11px] font-normal">
                {shortRef}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4 pb-4 sm:px-5 sm:pb-5">
          {query.isLoading ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted/25 px-3 py-6 text-xs text-muted-foreground">
              <Spinner />
              <span>{zh ? '正在从 Git 平台读取文件内容…' : 'Loading file content from Git platform…'}</span>
            </div>
          ) : query.isError ? (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{query.error.message}</AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {file.kind === 'env'
                    ? (zh ? '只读预览（敏感变量值默认脱敏）' : 'Read-only preview (sensitive values masked by default)')
                    : (zh ? '只读预览' : 'Read-only preview')}
                  {query.data?.truncated && (zh ? ' · 文件较大，已截断显示前 256 KB' : ' · Truncated to first 256 KB')}
                </span>
                <div className="flex items-center gap-1.5">
                  {hasMaskedSecrets && (
                    <Button type="button" variant="ghost" size="xs" onClick={() => setRevealed((v) => !v)}>
                      {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      {revealed ? (zh ? '隐藏敏感值' : 'Mask values') : (zh ? '显示敏感值' : 'Reveal values')}
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="xs" onClick={() => void copyContent()}>
                    {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copied ? (zh ? '已复制' : 'Copied') : (zh ? '复制' : 'Copy')}
                  </Button>
                </div>
              </div>
              <pre
                data-testid="provider-file-preview-content"
                className="min-h-0 flex-1 overflow-auto rounded-lg bg-muted/30 p-3.5 font-mono text-xs leading-relaxed text-foreground"
              >
                {displayedContent || (zh ? '（空文件）' : '(empty file)')}
              </pre>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
