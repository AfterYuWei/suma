import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Search, Server, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '@/lib/api'
import {
  filterNodesByGroup,
  type DockerNode,
  type NodeGroup,
  type NodeGroupFilter,
} from '@/lib/nodes'
import { cn } from '@/lib/utils'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import {
  filterSelectableNodes,
  mergeSelectedNodeIDs,
  subtractSelectedNodeIDs,
  type NodeSelectScope,
} from './node-multi-select-utils'

const EMPTY_GROUPS: NodeGroup[] = []

function nodeStatusDotClass(status: DockerNode['status'] | undefined) {
  if (status === 'online') return 'bg-emerald-500'
  if (status === 'offline' || status === 'incompatible') return 'bg-destructive'
  if (status === 'pairing') return 'bg-amber-500'
  return 'bg-muted-foreground/45'
}

export interface NodeMultiSelectProps {
  nodes: DockerNode[]
  value: string[]
  onChange: (next: string[]) => void
  zh: boolean
  groups?: NodeGroup[]
  label?: string
  placeholder?: string
  emptyMessage?: string
  enabledOnly?: boolean
  externalGroupFilter?: NodeGroupFilter
  showStatus?: boolean
  maxVisibleTags?: number
  disabled?: boolean
  triggerAriaLabel?: string
  className?: string
}

export function NodeMultiSelect({
  nodes,
  value,
  onChange,
  zh,
  groups: groupsProp,
  label,
  placeholder,
  emptyMessage,
  enabledOnly = false,
  externalGroupFilter,
  showStatus = true,
  maxVisibleTags = 6,
  disabled = false,
  triggerAriaLabel,
  className,
}: NodeMultiSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<NodeSelectScope>('all')
  const [tagsExpanded, setTagsExpanded] = useState(false)

  const groupsQuery = useQuery({
    queryKey: ['node-groups'],
    queryFn: () => api<NodeGroup[]>('/node-groups'),
    enabled: groupsProp === undefined,
    staleTime: 60_000,
  })
  const groups = groupsProp ?? groupsQuery.data ?? EMPTY_GROUPS

  const nodeByID = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const selectedSet = useMemo(() => new Set(value), [value])

  const baseNodes = useMemo(
    () => (externalGroupFilter ? filterNodesByGroup(nodes, externalGroupFilter) : nodes),
    [externalGroupFilter, nodes]
  )
  const selectable = useMemo(
    () => (enabledOnly ? baseNodes.filter((node) => node.enabled) : baseNodes),
    [baseNodes, enabledOnly]
  )

  const availableGroups = useMemo(() => {
    if (externalGroupFilter && externalGroupFilter !== 'all' && externalGroupFilter !== 'default') {
      return []
    }
    const selectableIDsByGroup = new Map<number, number>()
    for (const node of selectable) {
      for (const gid of node.group_ids || []) {
        selectableIDsByGroup.set(gid, (selectableIDsByGroup.get(gid) ?? 0) + 1)
      }
    }
    return groups.filter((group) => (selectableIDsByGroup.get(group.id) ?? 0) > 0)
  }, [externalGroupFilter, groups, selectable])

  const activeScope: NodeSelectScope =
    scope.startsWith('group:') && !availableGroups.some((group) => `group:${group.id}` === scope) ? 'all' : scope

  const { preservedSelected, visible, visiblePreserved } = useMemo(
    () =>
      filterSelectableNodes({
        nodes,
        selectedIDs: value,
        query,
        scope: activeScope,
        enabledOnly,
        externalGroupFilter,
      }),
    [nodes, value, query, activeScope, enabledOnly, externalGroupFilter]
  )

  const preservedIDSet = useMemo(() => new Set(preservedSelected.map((node) => node.id)), [preservedSelected])

  const toggle = (id: string) => {
    if (disabled) return
    onChange(selectedSet.has(id) ? value.filter((item) => item !== id) : [...value, id])
  }

  const visibleSelectableIDs = useMemo(
    () => visible.filter((node) => !enabledOnly || node.enabled).map((node) => node.id),
    [visible, enabledOnly]
  )
  const visibleSelectedCount = useMemo(
    () => visible.reduce((count, node) => count + (selectedSet.has(node.id) ? 1 : 0), 0),
    [visible, selectedSet]
  )
  const allVisibleSelected =
    visibleSelectableIDs.length > 0 && visibleSelectableIDs.every((id) => selectedSet.has(id))

  const handleSelectVisible = () => {
    if (disabled || visibleSelectableIDs.length === 0) return
    onChange(mergeSelectedNodeIDs(value, visibleSelectableIDs))
  }

  const handleClearVisible = () => {
    if (disabled || visibleSelectedCount === 0) return
    onChange(subtractSelectedNodeIDs(value, visible.map((node) => node.id)))
  }

  const handleClearAll = () => {
    if (disabled || value.length === 0) return
    onChange([])
    setTagsExpanded(false)
  }

  const visibleTags = tagsExpanded ? value : value.slice(0, maxVisibleTags)
  const hiddenTagCount = Math.max(0, value.length - visibleTags.length)

  const defaultPlaceholder = zh ? '选择节点…' : 'Select nodes…'
  const effectiveAriaLabel = triggerAriaLabel || label || (zh ? '选择节点' : 'Select nodes')

  const renderNodeRow = (node: DockerNode, preserved = false) => {
    const checked = selectedSet.has(node.id)
    return (
      <label
        key={node.id}
        className={cn(
          'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/50',
          checked && 'bg-primary/8'
        )}
      >
        <Checkbox checked={checked} onCheckedChange={() => toggle(node.id)} disabled={disabled} />
        {showStatus && (
          <span
            aria-hidden="true"
            className={cn('size-1.5 shrink-0 rounded-full', nodeStatusDotClass(node.status))}
          />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
        {preserved && (
          <Badge variant="outline" className="shrink-0 text-[10px]">
            {!node.enabled ? (zh ? '已停用' : 'Disabled') : zh ? '筛选外' : 'Outside filter'}
          </Badge>
        )}
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{node.connection_type}</span>
      </label>
    )
  }

  return (
    <div className={cn('flex w-full min-w-0 flex-col gap-2', className)} data-slot="node-multi-select">
      {label && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{label}</span>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              {zh ? `已选 ${value.length} / ${selectable.length}` : `${value.length} / ${selectable.length} selected`}
            </span>
            {value.length > 0 && !disabled && (
              <button
                type="button"
                onClick={handleClearAll}
                className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {zh ? '清空' : 'Clear'}
              </button>
            )}
          </div>
        </div>
      )}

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
          disabled={disabled}
          aria-label={effectiveAriaLabel}
          className={cn(
            'flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-3 py-1.5 text-sm transition-colors outline-none select-none hover:bg-muted/30 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50'
          )}
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            <Server className="size-3.5 shrink-0 text-muted-foreground" />
            {value.length === 0 ? (
              <span className="truncate text-muted-foreground">{placeholder || defaultPlaceholder}</span>
            ) : (
              <span className="truncate">
                <span className="font-medium text-foreground">
                  {zh ? `已选 ${value.length} 个节点` : `${value.length} node${value.length === 1 ? '' : 's'} selected`}
                </span>
                {!label && selectable.length > 0 && (
                  <span className="ml-1.5 text-xs text-muted-foreground">/ {selectable.length}</span>
                )}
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
          className="w-(--anchor-width) min-w-[260px] max-w-[min(var(--available-width),32rem)] gap-0 overflow-hidden p-0"
        >
          <div className="flex flex-col gap-2 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={zh ? '搜索节点名称、ID 或类型…' : 'Search by name, ID, or type…'}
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
                  activeScope === 'all'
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
                  activeScope === 'selected'
                    ? 'bg-primary/15 font-medium text-foreground'
                    : 'bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                )}
              >
                {zh ? `已选 (${value.length})` : `Selected (${value.length})`}
              </button>
              {availableGroups.map((group) => {
                const key = `group:${group.id}` as const
                const active = activeScope === key
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setScope(key)}
                    className={cn(
                      'max-w-[140px] cursor-pointer truncate rounded-md px-2 py-0.5 text-xs transition-colors',
                      active
                        ? 'bg-primary/15 font-medium text-foreground'
                        : 'bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                    )}
                    title={group.name}
                  >
                    {group.name}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 bg-muted/25 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">
              {zh ? `当前 ${visible.length} 个节点` : `${visible.length} node${visible.length === 1 ? '' : 's'}`}
            </span>
            <div className="flex items-center gap-2">
              {visibleSelectableIDs.length > 0 && !allVisibleSelected && (
                <button
                  type="button"
                  onClick={handleSelectVisible}
                  className="cursor-pointer font-medium text-primary hover:underline"
                >
                  {zh ? '全选当前' : 'Select visible'}
                </button>
              )}
              {visibleSelectedCount > 0 && (
                <button
                  type="button"
                  onClick={handleClearVisible}
                  className="cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {zh ? '取消当前' : 'Clear visible'}
                </button>
              )}
            </div>
          </div>

          <div className="max-h-60 space-y-0.5 overflow-y-auto overscroll-contain p-1.5">
            {visiblePreserved.length > 0 && (
              <div className="mb-1.5 rounded-md bg-amber-500/8 p-1">
                <p className="px-1.5 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  {zh ? '筛选外或已停用的既有目标（取消勾选前保持）' : 'Retained targets outside filter or disabled'}
                </p>
                <div className="space-y-0.5">{visiblePreserved.map((node) => renderNodeRow(node, true))}</div>
              </div>
            )}

            {visible.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                {nodes.length === 0
                  ? emptyMessage || (zh ? '暂无可用节点' : 'No nodes available')
                  : activeScope === 'selected'
                    ? zh
                      ? '尚未选择节点'
                      : 'No nodes selected'
                    : zh
                      ? '没有匹配的节点'
                      : 'No matching nodes'}
              </p>
            ) : (
              visible.map((node) => renderNodeRow(node, preservedIDSet.has(node.id)))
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
            const node = nodeByID.get(id)
            const preserved = preservedIDSet.has(id)
            const displayName = node?.name ?? id
            return (
              <span
                key={id}
                className={cn(
                  'inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-xs',
                  preserved
                    ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
                    : 'bg-muted/55 text-foreground'
                )}
              >
                {showStatus && node && (
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', nodeStatusDotClass(node.status))}
                  />
                )}
                <span className="max-w-[180px] truncate">{displayName}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={zh ? `移除节点 ${displayName}` : `Remove node ${displayName}`}
                    onClick={() => toggle(id)}
                    className="shrink-0 cursor-pointer rounded-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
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
          {!label && !disabled && (
            <button
              type="button"
              onClick={handleClearAll}
              className="ml-auto cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {zh ? '清空' : 'Clear'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
