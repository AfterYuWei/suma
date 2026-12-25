import { ArrowRight, ChevronLeft, ChevronRight, Eye, FileCode2, FileText, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Spinner } from '../../components/ui/spinner'

function moveItem(list: string[], from: number, to: number): string[] {
  if (to < 0 || to >= list.length || from === to) return list
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

export function EnvPriorityChain({ files, zh }: { files: string[]; zh: boolean }) {
  const cleaned = files.map((item) => item.trim()).filter(Boolean)
  if (cleaned.length === 0) return null
  return (
    <div
      className="flex flex-wrap items-center gap-1 rounded-md bg-muted/25 px-2.5 py-1.5 text-[11px] text-muted-foreground"
      data-testid="env-priority-chain"
    >
      <span>{zh ? '覆盖优先级（低 → 高）：' : 'Override order (low → high):'}</span>
      {cleaned.map((file, index) => (
        <span key={`${file}-${index}`} className="inline-flex items-center gap-1">
          <span className="font-mono text-foreground/85">
            {cleaned.length > 1 ? `${index + 1}. ${file}` : file}
          </span>
          <ArrowRight className="size-3 shrink-0 text-muted-foreground/70" />
        </span>
      ))}
      <span className="font-medium text-foreground">
        {zh ? '手动环境变量（最高）' : 'Manual variables (highest)'}
      </span>
    </div>
  )
}

export function ProviderComposeFileTags({
  zh,
  files,
  detected,
  loading,
  onAdd,
  onRemove,
  onReorder,
  onPreview,
}: {
  zh: boolean
  files: string[]
  detected: string[]
  loading: boolean
  onAdd: (filePath: string) => void
  onRemove: (filePath: string) => void
  onReorder?: (next: string[]) => void
  onPreview: (filePath: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [customPath, setCustomPath] = useState('')

  const selected = files.map((item) => item.trim()).filter(Boolean)
  const unselectedDetected = detected.filter((item) => !selected.includes(item))

  const submitCustom = () => {
    const trimmed = customPath.trim()
    if (!trimmed) return
    onAdd(trimmed)
    setCustomPath('')
    setOpen(false)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5" data-testid="provider-compose-tags">
        {selected.map((file, index) => (
          <span
            key={file}
            className="inline-flex max-w-full items-center gap-0.5 rounded-md border border-border bg-card py-1 pr-1 pl-2 text-xs shadow-2xs dark:border-foreground/15 dark:shadow-none"
          >
            <button
              type="button"
              onClick={() => onPreview(file)}
              title={zh ? '点击预览文件内容' : 'Click to preview file'}
              className="inline-flex min-w-0 items-center gap-1.5 pr-0.5 font-mono text-foreground transition-colors hover:text-primary"
            >
              {selected.length > 1 && (
                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-primary/15 font-sans text-[10px] font-medium text-primary">
                  {index + 1}
                </span>
              )}
              <FileCode2 className="size-3.5 shrink-0 text-primary/80" />
              <span className="truncate">{file}</span>
            </button>
            {onReorder && selected.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={zh ? `前移 ${file}` : `Move ${file} earlier`}
                  onClick={() => onReorder(moveItem(selected, index, index - 1))}
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-30"
                >
                  <ChevronLeft className="size-3" />
                </button>
                <button
                  type="button"
                  disabled={index === selected.length - 1}
                  aria-label={zh ? `后移 ${file}` : `Move ${file} later`}
                  onClick={() => onReorder(moveItem(selected, index, index + 1))}
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-30"
                >
                  <ChevronRight className="size-3" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={zh ? `移除 ${file}` : `Remove ${file}`}
              onClick={() => onRemove(file)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}

        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen)
            if (!nextOpen) setCustomPath('')
          }}
        >
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-7 gap-1 border-dashed px-2 text-xs text-muted-foreground hover:text-foreground"
              />
            }
          >
            <Plus className="size-3.5" />
            {zh ? '添加' : 'Add'}
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={4} className="w-72 gap-2.5 p-2.5">
            {unselectedDetected.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {zh ? '仓库内探测到' : 'Detected in repository'}
                </p>
                <div className="max-h-40 space-y-0.5 overflow-y-auto">
                  {unselectedDetected.map((file) => (
                    <div key={file} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onAdd(file)
                          setOpen(false)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-xs transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        <Plus className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{file}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={zh ? `预览 ${file}` : `Preview ${file}`}
                        onClick={() => {
                          setOpen(false)
                          onPreview(file)
                        }}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <Eye className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {zh ? '手动输入相对路径' : 'Enter relative path'}
              </p>
              <div className="flex items-center gap-1.5">
                <Input
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      submitCustom()
                    }
                  }}
                  placeholder="deploy/compose.override.yml"
                  className="h-7 font-mono text-xs"
                  autoFocus={unselectedDetected.length === 0}
                />
                <Button type="button" size="xs" disabled={!customPath.trim()} onClick={submitCustom}>
                  {zh ? '添加' : 'Add'}
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {loading ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          {zh ? '正在探测仓库 Compose 文件…' : 'Detecting Compose files…'}
        </span>
      ) : unselectedDetected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="detected-compose-files">
          <span className="text-[11px] text-muted-foreground">{zh ? '可添加：' : 'Available:'}</span>
          {unselectedDetected.map((file) => (
            <button
              key={file}
              type="button"
              onClick={() => onAdd(file)}
              className="inline-flex items-center gap-1 rounded-md bg-muted/40 px-2 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground"
            >
              <Plus className="size-3" />
              <span>{file}</span>
            </button>
          ))}
        </div>
      ) : selected.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {zh ? '请至少选择或添加一个 Compose 文件（点击已选标签可预览内容）。' : 'Select or add at least one Compose file (click a tag to preview).'}
        </p>
      ) : null}
    </div>
  )
}

export function ProviderEnvFileTags({
  zh,
  files,
  detected,
  onChange,
  onPreview,
}: {
  zh: boolean
  files: string[]
  detected: string[]
  onChange: (next: string[]) => void
  onPreview: (filePath: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [customPath, setCustomPath] = useState('')

  const selected = files.map((item) => item.trim()).filter(Boolean)
  const unselectedDetected = detected.filter((item) => !selected.includes(item))

  const addFile = (filePath: string) => {
    const trimmed = filePath.trim()
    if (!trimmed || selected.includes(trimmed)) return
    onChange([...selected, trimmed])
  }

  const removeFile = (filePath: string) => {
    onChange(selected.filter((item) => item !== filePath))
  }

  const submitCustom = () => {
    const trimmed = customPath.trim()
    if (!trimmed) return
    addFile(trimmed)
    setCustomPath('')
    setOpen(false)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5" data-testid="provider-env-tags">
        {selected.map((file, index) => (
          <span
            key={file}
            className="inline-flex max-w-full items-center gap-0.5 rounded-md border border-border bg-card py-1 pr-1 pl-2 text-xs shadow-2xs dark:border-foreground/15 dark:shadow-none"
          >
            <button
              type="button"
              onClick={() => onPreview(file)}
              title={zh ? '点击预览文件内容' : 'Click to preview file'}
              className="inline-flex min-w-0 items-center gap-1.5 pr-0.5 font-mono text-foreground transition-colors hover:text-primary"
            >
              {selected.length > 1 && (
                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-primary/15 font-sans text-[10px] font-medium text-primary">
                  {index + 1}
                </span>
              )}
              <FileText className="size-3.5 shrink-0 text-primary/80" />
              <span className="truncate">{file}</span>
            </button>
            {selected.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={zh ? `降低 ${file} 优先级` : `Move ${file} earlier`}
                  onClick={() => onChange(moveItem(selected, index, index - 1))}
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-30"
                >
                  <ChevronLeft className="size-3" />
                </button>
                <button
                  type="button"
                  disabled={index === selected.length - 1}
                  aria-label={zh ? `提高 ${file} 优先级` : `Move ${file} later`}
                  onClick={() => onChange(moveItem(selected, index, index + 1))}
                  className="inline-flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:opacity-30"
                >
                  <ChevronRight className="size-3" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={zh ? `移除 ${file}` : `Remove ${file}`}
              onClick={() => removeFile(file)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}

        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen)
            if (!nextOpen) setCustomPath('')
          }}
        >
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-7 gap-1 border-dashed px-2 text-xs text-muted-foreground hover:text-foreground"
              />
            }
          >
            <Plus className="size-3.5" />
            {zh ? '添加' : 'Add'}
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={4} className="w-72 gap-2.5 p-2.5">
            {unselectedDetected.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {zh ? '仓库内探测到（后添加优先级更高）' : 'Detected in repository (later overrides earlier)'}
                </p>
                <div className="max-h-40 space-y-0.5 overflow-y-auto">
                  {unselectedDetected.map((file) => (
                    <div key={file} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          addFile(file)
                          setOpen(false)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-xs transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        <Plus className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{file}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={zh ? `预览 ${file}` : `Preview ${file}`}
                        onClick={() => {
                          setOpen(false)
                          onPreview(file)
                        }}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <Eye className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {zh ? '手动输入相对路径' : 'Enter relative path'}
              </p>
              <div className="flex items-center gap-1.5">
                <Input
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      submitCustom()
                    }
                  }}
                  placeholder="env/production.env"
                  className="h-7 font-mono text-xs"
                  autoFocus={unselectedDetected.length === 0}
                />
                <Button type="button" size="xs" disabled={!customPath.trim()} onClick={submitCustom}>
                  {zh ? '添加' : 'Add'}
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {unselectedDetected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="detected-env-files">
          <span className="text-[11px] text-muted-foreground">{zh ? '可添加：' : 'Available:'}</span>
          {unselectedDetected.map((file) => (
            <button
              key={file}
              type="button"
              onClick={() => addFile(file)}
              className="inline-flex items-center gap-1 rounded-md bg-muted/40 px-2 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground"
            >
              <Plus className="size-3" />
              <span>{file}</span>
            </button>
          ))}
        </div>
      )}

      <EnvPriorityChain files={selected} zh={zh} />
    </div>
  )
}
