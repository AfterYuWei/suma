import { useQuery } from '@tanstack/react-query'
import { ChevronDown, KeyRound, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { registryCredentialsQuery } from './settings-input'

const EMPTY_ROWS: NonNullable<ReturnType<typeof useRegistryCredentials>['data']> = []

function useRegistryCredentials() {
  return useQuery(registryCredentialsQuery)
}

export function RegistryCredentialSelector({
  nodeIDs,
  value,
  zh,
  onChange,
  maxVisibleTags = 6,
}: {
  nodeIDs: string[]
  value: number[]
  zh: boolean
  onChange: (value: number[]) => void
  maxVisibleTags?: number
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | 'selected'>('all')
  const [tagsExpanded, setTagsExpanded] = useState(false)

  const registries = useRegistryCredentials()
  const rows = registries.data ?? EMPTY_ROWS
  const selectedSet = useMemo(() => new Set(value), [value])
  const rowByID = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const unavailable = useMemo(() => value.filter((id) => !rowByID.has(id)), [value, rowByID])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return rows.filter((row) => {
      if (scope === 'selected' && !selectedSet.has(row.id)) return false
      if (!term) return true
      return `${row.name} ${row.server_address}`.toLowerCase().includes(term)
    })
  }, [rows, query, scope, selectedSet])

  const filteredIDs = useMemo(() => filtered.map((row) => row.id), [filtered])
  const filteredSelectedCount = useMemo(
    () => filtered.reduce((count, row) => count + (selectedSet.has(row.id) ? 1 : 0), 0),
    [filtered, selectedSet]
  )
  const allFilteredSelected = filteredIDs.length > 0 && filteredIDs.every((id) => selectedSet.has(id))

  if (registries.isPending) {
    return <p role="status" className="text-sm text-muted-foreground">{zh ? '正在加载凭据…' : 'Loading credentials…'}</p>
  }
  if (registries.isError && !registries.data) {
    return <p role="alert" className="text-sm text-destructive">{registries.error.message}</p>
  }

  const toggle = (id: number) => {
    onChange(selectedSet.has(id) ? value.filter((item) => item !== id) : [...value, id])
  }

  const selectVisible = () => {
    if (filteredIDs.length === 0) return
    const next = [...value]
    const seen = new Set(value)
    for (const id of filteredIDs) {
      if (!seen.has(id)) {
        seen.add(id)
        next.push(id)
      }
    }
    onChange(next)
  }

  const clearVisible = () => {
    if (filteredSelectedCount === 0) return
    const visibleSet = new Set(filteredIDs)
    onChange(value.filter((id) => !visibleSet.has(id)))
  }

  const clearAll = () => {
    onChange([])
    setTagsExpanded(false)
  }

  const needsNodeGrant = (authorizedNodeIDs?: string[] | null) =>
    nodeIDs.some((id) => !(authorizedNodeIDs || []).includes(id))

  const visibleTags = tagsExpanded ? value : value.slice(0, maxVisibleTags)
  const hiddenTagCount = Math.max(0, value.length - visibleTags.length)

  return (
    <div className="flex w-full min-w-0 flex-col gap-2" data-slot="registry-credential-select">
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (!nextOpen) {
            setQuery('')
            setScope('all')
          }
        }}
      >
        <PopoverTrigger
          type="button"
          aria-label={zh ? '镜像仓库凭据' : 'Registry credentials'}
          className="flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-3 py-1.5 text-sm transition-colors outline-none select-none hover:bg-muted/30 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
            {value.length === 0 ? (
              <span className="truncate text-muted-foreground">
                {zh ? '选择镜像仓库凭据（可选）…' : 'Select registry credentials (optional)…'}
              </span>
            ) : (
              <span className="truncate">
                <span className="font-medium text-foreground">
                  {zh ? `已选 ${value.length} 个凭据` : `${value.length} credential${value.length === 1 ? '' : 's'} selected`}
                </span>
                {rows.length > 0 && <span className="ml-1.5 text-xs text-muted-foreground">/ {rows.length}</span>}
              </span>
            )}
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180'
            )}
          />
        </PopoverTrigger>

        <PopoverContent
          align="start"
          side="bottom"
          sideOffset={4}
          className="w-(--anchor-width) min-w-[260px] max-w-(--available-width) gap-0 overflow-hidden p-0"
        >
          <div className="flex flex-col gap-2 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={zh ? '搜索凭据名称或仓库地址…' : 'Search by name or registry address…'}
                className="h-8 pr-7 pl-8 text-xs"
              />
              {query && (
                <button
                  type="button"
                  aria-label={zh ? '清除搜索' : 'Clear search'}
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-0.5 text-xs transition-colors',
                  scope === 'all'
                    ? 'bg-primary/15 font-medium text-foreground'
                    : 'bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                )}
              >
                {zh ? '全部' : 'All'}
              </button>
              <button
                type="button"
                onClick={() => setScope('selected')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-0.5 text-xs transition-colors',
                  scope === 'selected'
                    ? 'bg-primary/15 font-medium text-foreground'
                    : 'bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                )}
              >
                {zh ? `已选 (${value.length})` : `Selected (${value.length})`}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 bg-muted/25 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">
              {zh ? `当前 ${filtered.length} 个凭据` : `${filtered.length} credential${filtered.length === 1 ? '' : 's'}`}
            </span>
            <div className="flex items-center gap-2">
              {filteredIDs.length > 0 && !allFilteredSelected && (
                <button
                  type="button"
                  onClick={selectVisible}
                  className="cursor-pointer font-medium text-primary hover:underline"
                >
                  {zh ? '全选当前' : 'Select visible'}
                </button>
              )}
              {filteredSelectedCount > 0 && (
                <button
                  type="button"
                  onClick={clearVisible}
                  className="cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {zh ? '取消当前' : 'Clear visible'}
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 space-y-0.5 overflow-y-auto overscroll-contain p-1.5">
            {unavailable.length > 0 && (
              <div className="mb-1.5 rounded-md bg-amber-500/8 p-1">
                <p className="px-1.5 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  {zh ? '不可用的既有凭据（请取消选择）' : 'Unavailable credentials (deselect to remove)'}
                </p>
                <div className="space-y-0.5">
                  {unavailable.map((id) => (
                    <label
                      key={id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/50"
                    >
                      <Checkbox checked onCheckedChange={() => toggle(id)} />
                      <span className="min-w-0 flex-1 truncate">
                        {zh ? `凭据 #${id} 不可用` : `Credential #${id} unavailable`}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {filtered.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                {rows.length === 0
                  ? zh
                    ? '没有镜像仓库凭据'
                    : 'No registry credentials'
                  : scope === 'selected'
                    ? zh
                      ? '尚未选择凭据'
                      : 'No credentials selected'
                    : zh
                      ? '没有匹配的凭据'
                      : 'No matching credentials'}
              </p>
            ) : (
              filtered.map((row) => {
                const checked = selectedSet.has(row.id)
                const missingGrant = needsNodeGrant(row.authorized_node_ids)
                return (
                  <label
                    key={row.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/50',
                      checked && 'bg-primary/8'
                    )}
                  >
                    <Checkbox checked={checked} onCheckedChange={() => toggle(row.id)} />
                    <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                    {missingGrant && (
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {zh ? '待授权' : 'Grant needed'}
                      </Badge>
                    )}
                    <span className="max-w-[140px] shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                      {row.server_address}
                    </span>
                  </label>
                )
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2 bg-muted/25 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">
              {zh ? `共选 ${value.length} 个` : `${value.length} selected`}
            </span>
            <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>
              {zh ? '完成' : 'Done'}
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {value.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTags.map((id) => {
            const row = rowByID.get(id)
            const missingGrant = row ? needsNodeGrant(row.authorized_node_ids) : true
            const label = row ? row.name : zh ? `凭据 #${id} 不可用` : `Credential #${id} unavailable`
            return (
              <span
                key={id}
                title={
                  row
                    ? missingGrant
                      ? `${row.name} · ${row.server_address} · ${zh ? '目标节点待授权' : 'Target node access needed'}`
                      : `${row.name} · ${row.server_address}`
                    : label
                }
                className={cn(
                  'inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-xs',
                  !row || missingGrant
                    ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                    : 'bg-muted/55 text-foreground'
                )}
              >
                <span className="max-w-[160px] truncate font-medium">{label}</span>
                {row && (
                  <span className="max-w-[120px] truncate font-mono text-[11px] text-muted-foreground">
                    {row.server_address}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={zh ? `移除凭据 ${label}` : `Remove credential ${label}`}
                  onClick={() => toggle(id)}
                  className="shrink-0 cursor-pointer rounded-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            )
          })}
          {hiddenTagCount > 0 && (
            <button
              type="button"
              onClick={() => setTagsExpanded(true)}
              className="cursor-pointer rounded-md bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              +{hiddenTagCount}
            </button>
          )}
          {tagsExpanded && value.length > maxVisibleTags && (
            <button
              type="button"
              onClick={() => setTagsExpanded(false)}
              className="cursor-pointer rounded-md bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              {zh ? '收起' : 'Collapse'}
            </button>
          )}
          <button
            type="button"
            onClick={clearAll}
            className="ml-auto cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {zh ? '清空' : 'Clear'}
          </button>
        </div>
      )}
    </div>
  )
}
