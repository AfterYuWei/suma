import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Cloud, GitBranch, GitCommitHorizontal, Lock, RefreshCw, Search, Tag, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Spinner } from '../../components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { cn } from '../../lib/utils'
import type { GitRepositoryConfiguration } from '../delivery/types'
import { GitProviderIcon } from './provider-icon'
import {
  gitProviderConnectionsQuery,
  providerRefsQuery,
  providerRepositoriesQuery,
} from './queries'
import {
  formatProviderConnectionLabel,
  suggestDeliveryProjectName,
  type RemoteRepository,
} from './types'

export function ProviderRepoPicker({
  zh,
  repository,
  onSelectRepository,
  onSuggestProjectName,
}: {
  zh: boolean
  repository: GitRepositoryConfiguration
  onSelectRepository: (connectionID: number, repo: RemoteRepository) => void
  onSuggestProjectName?: (suggested: string) => void
}) {
  const connections = useQuery(gitProviderConnectionsQuery)
  const list = connections.data ?? []
  const firstConnectionID = connections.data?.[0]?.id ?? 0
  const propConnectionID = repository.authentication.source === 'provider' && repository.authentication.connection_id
    ? repository.authentication.connection_id
    : 0
  const hasSelectedRepo = repository.authentication.source === 'provider' && Boolean(repository.clone_url)

  const [connectionID, setConnectionID] = useState<number>(propConnectionID || firstConnectionID)
  const [pickerOpen, setPickerOpen] = useState<boolean>(() => !hasSelectedRepo)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [refreshToken, setRefreshToken] = useState(0)
  const [selectedRepoPrivate, setSelectedRepoPrivate] = useState(false)
  const lastPropConnectionID = useRef<number>(propConnectionID)

  useEffect(() => {
    if (propConnectionID > 0 && propConnectionID !== lastPropConnectionID.current) {
      lastPropConnectionID.current = propConnectionID
      setConnectionID(propConnectionID)
    } else if (propConnectionID === 0) {
      lastPropConnectionID.current = 0
      if (firstConnectionID > 0) {
        setConnectionID((current) => (current > 0 ? current : firstConnectionID))
      }
    }
  }, [firstConnectionID, propConnectionID])

  useEffect(() => {
    if (!hasSelectedRepo) {
      setPickerOpen(true)
    }
  }, [hasSelectedRepo])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput)
      setPage(1)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const shouldQueryRepos = connectionID > 0 && (!hasSelectedRepo || pickerOpen)
  const repos = useQuery({
    ...providerRepositoriesQuery(connectionID, debouncedSearch, page, refreshToken),
    enabled: shouldQueryRepos,
  })
  const selectedRepoFullName = repository.remote_repo_full_name || ''

  if (connections.isLoading) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-muted/25 p-3 text-xs text-muted-foreground">
        <Spinner />
        <span>{zh ? '正在加载已连接的 Git 平台…' : 'Loading connected Git platforms…'}</span>
      </div>
    )
  }

  if (list.length === 0) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/25 p-3.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Cloud className="size-4 shrink-0" />
          <span>{zh ? '暂无已连接的 Git 平台' : 'No connected Git platforms'}</span>
        </div>
        <Button type="button" size="xs" variant="outline" className="shrink-0" nativeButton={false} render={<Link to="/authentication" search={{ tab: 'git-providers' }} />}>
          {zh ? '前往认证中心' : 'Authentication Center'}
        </Button>
      </div>
    )
  }

  const activeConnection = list.find((item) => item.id === connectionID)
  const boundConnection = list.find((item) => item.id === propConnectionID) ?? activeConnection
  const connectionItems = list.map((item) => ({
    value: String(item.id),
    label: formatProviderConnectionLabel(item, zh),
  }))

  const handleSelectRepo = (repo: RemoteRepository) => {
    setSelectedRepoPrivate(repo.private)
    onSelectRepository(connectionID, repo)
    setPickerOpen(false)
    if (onSuggestProjectName) {
      const suggested = suggestDeliveryProjectName(repo.name)
      if (suggested) onSuggestProjectName(suggested)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="provider-repo-picker">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label>{zh ? 'Git 平台连接' : 'Git platform connection'}</Label>
        <Select
          items={connectionItems}
          value={connectionID ? String(connectionID) : ''}
          onValueChange={(value) => {
            const nextID = Number(value)
            if (Number.isFinite(nextID) && nextID > 0) {
              setConnectionID(nextID)
              setPage(1)
              setSearchInput('')
              setDebouncedSearch('')
              if (nextID !== propConnectionID) {
                setPickerOpen(true)
              }
            }
          }}
        >
          <SelectTrigger className="w-full min-w-0">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {activeConnection && <GitProviderIcon provider={activeConnection.provider_type} className="size-3.5 shrink-0" />}
              <SelectValue className="truncate" placeholder={zh ? '选择平台连接' : 'Select provider connection'} />
            </span>
          </SelectTrigger>
          <SelectContent>
            {list.map((item) => (
              <SelectItem key={item.id} value={String(item.id)}>
                <span className="flex min-w-0 items-center gap-2">
                  <GitProviderIcon provider={item.provider_type} className="size-3.5 shrink-0" />
                  <span className="truncate">{formatProviderConnectionLabel(item, zh)}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {hasSelectedRepo && !pickerOpen ? (
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-muted/30 px-3 py-2.5" data-testid="selected-provider-repo">
          <div className="flex min-w-0 items-center gap-2.5">
            {boundConnection && <GitProviderIcon provider={boundConnection.provider_type} className="size-4 shrink-0" />}
            <div className="min-w-0 space-y-0.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-sm font-medium text-foreground">
                  {selectedRepoFullName || repository.clone_url}
                </span>
                {selectedRepoPrivate && <Lock className="size-3 shrink-0 text-muted-foreground" />}
              </div>
              {selectedRepoFullName && repository.clone_url && (
                <p className="truncate font-mono text-[11px] text-muted-foreground" title={repository.clone_url}>
                  {repository.clone_url}
                </p>
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={() => {
              if (propConnectionID > 0) setConnectionID(propConnectionID)
              setPickerOpen(true)
            }}
          >
            {zh ? '更换仓库' : 'Change'}
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-2.5 rounded-lg bg-muted/25 p-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={zh ? '按仓库名称或组织搜索…' : 'Search repositories by name or namespace…'}
                className="h-8 pr-7 pl-8 text-xs"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  aria-label={zh ? '清空搜索' : 'Clear search'}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    disabled={repos.isFetching || !connectionID}
                    aria-label={zh ? '刷新仓库列表' : 'Refresh repositories'}
                    onClick={() => setRefreshToken((n) => n + 1)}
                  />
                }
              >
                {repos.isFetching ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
              </TooltipTrigger>
              <TooltipContent>{zh ? '刷新仓库列表' : 'Refresh repositories'}</TooltipContent>
            </Tooltip>
            {hasSelectedRepo && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 shrink-0 px-2 text-xs"
                onClick={() => {
                  if (propConnectionID > 0) setConnectionID(propConnectionID)
                  setPickerOpen(false)
                }}
              >
                {zh ? '取消' : 'Cancel'}
              </Button>
            )}
          </div>

          {repos.isError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{repos.error.message}</AlertDescription>
            </Alert>
          )}

          {repos.isLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
              <Spinner />
              <span>{zh ? '正在读取仓库列表…' : 'Loading repositories…'}</span>
            </div>
          ) : (repos.data?.items.length ?? 0) === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              {zh ? '暂无匹配的仓库' : 'No matching repositories'}
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              <ul className="max-h-52 space-y-1 overflow-y-auto p-0.5">
                {repos.data?.items.map((repo) => {
                  const selected = repository.authentication.source === 'provider'
                    && repository.authentication.connection_id === connectionID
                    && (repository.remote_repo_full_name === repo.full_name || repository.clone_url === repo.clone_url)
                  return (
                    <li key={`${repo.id}-${repo.full_name}`}>
                      <button
                        type="button"
                        onClick={() => handleSelectRepo(repo)}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors',
                          selected
                            ? 'selection-card selection-card-active text-foreground'
                            : 'border-transparent bg-transparent text-foreground hover:bg-background/70 dark:hover:bg-card/50'
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium">{repo.full_name}</span>
                            {repo.private && <Lock className="size-3 shrink-0 text-muted-foreground" />}
                            {repo.archived && <Badge variant="outline" className="text-[10px]">{zh ? '已归档' : 'Archived'}</Badge>}
                          </div>
                          {repo.description && <p className="truncate text-[11px] text-muted-foreground">{repo.description}</p>}
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{repo.default_branch}</span>
                        {selected && <Check className="size-3.5 shrink-0 text-foreground" />}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {(page > 1 || repos.data?.has_more) && (
                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button type="button" size="xs" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    {zh ? '上一页' : 'Previous'}
                  </Button>
                  <span className="text-[11px] text-muted-foreground">{zh ? `第 ${page} 页` : `Page ${page}`}</span>
                  <Button type="button" size="xs" variant="outline" disabled={!repos.data?.has_more} onClick={() => setPage((p) => p + 1)}>
                    {zh ? '下一页' : 'Next'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function ProviderRefPicker({
  zh,
  connectionID,
  repoFullName,
  repoID,
  refType,
  refValue,
  onChange,
}: {
  zh: boolean
  connectionID: number
  repoFullName: string
  repoID: string
  refType: 'branch' | 'tag' | 'commit'
  refValue: string
  onChange: (refType: 'branch' | 'tag' | 'commit', ref: string) => void
}) {
  const refs = useQuery(providerRefsQuery(connectionID, repoFullName, repoID))
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const typeLabelID = useId()
  const refLabelID = useId()

  const branches = useMemo(() => refs.data?.branches ?? [], [refs.data?.branches])
  const tags = useMemo(() => refs.data?.tags ?? [], [refs.data?.tags])
  const commits = useMemo(() => refs.data?.commits ?? [], [refs.data?.commits])
  const defaultBranch = refs.data?.default_branch ?? ''
  const namedOptions = refType === 'tag' ? tags : branches

  const trimmedQuery = query.trim()
  const filteredNamed = useMemo(() => {
    if (!trimmedQuery) return namedOptions
    const needle = trimmedQuery.toLowerCase()
    return namedOptions.filter((item) => item.toLowerCase().includes(needle))
  }, [namedOptions, trimmedQuery])

  const filteredCommits = useMemo(() => {
    if (!trimmedQuery) return commits
    const needle = trimmedQuery.toLowerCase()
    return commits.filter((item) =>
      item.sha.toLowerCase().includes(needle)
      || item.short_sha.toLowerCase().includes(needle)
      || item.title.toLowerCase().includes(needle)
      || (item.author ?? '').toLowerCase().includes(needle)
    )
  }, [commits, trimmedQuery])

  const selectedCommit = useMemo(
    () => (refType === 'commit' ? commits.find((item) => item.sha === refValue || item.short_sha === refValue) : undefined),
    [commits, refType, refValue]
  )

  const exactMatch = refType === 'commit'
    ? trimmedQuery !== '' && commits.some((item) => item.sha === trimmedQuery)
    : trimmedQuery !== '' && namedOptions.some((item) => item === trimmedQuery)

  const handleTypeChange = (nextType: 'branch' | 'tag' | 'commit') => {
    setOpen(false)
    setQuery('')
    if (nextType === 'branch') {
      const nextRef = branches.includes(refValue) ? refValue : (defaultBranch || branches[0] || 'main')
      onChange('branch', nextRef)
      return
    }
    if (nextType === 'tag') {
      const nextRef = tags.includes(refValue) ? refValue : (tags[0] || '')
      onChange('tag', nextRef)
      return
    }
    const existingCommit = commits.find((item) => item.sha === refValue)
    const nextSHA = existingCommit?.sha || (/^[0-9a-f]{40}$/i.test(refValue) ? refValue : (commits[0]?.sha || ''))
    onChange('commit', nextSHA)
  }

  const pickRef = (nextRef: string) => {
    onChange(refType, nextRef)
    setOpen(false)
    setQuery('')
  }

  const refFieldLabel = refType === 'commit'
    ? 'Commit'
    : refType === 'tag'
      ? (zh ? '标签' : 'Tag')
      : (zh ? '分支' : 'Branch')

  const refPlaceholder = refType === 'commit'
    ? (zh ? '选择最近提交或输入 Commit SHA' : 'Select a commit or enter SHA')
    : refType === 'tag'
      ? (zh ? '选择或输入标签' : 'Select or enter tag')
      : (zh ? '选择或输入分支' : 'Select or enter branch')

  const availableCount = refType === 'commit' ? commits.length : namedOptions.length

  return (
    <div className="grid gap-3 sm:grid-cols-[156px_minmax(0,1fr)]" data-testid="provider-ref-picker">
      <div className="flex flex-col gap-1.5">
        <div className="flex min-h-6 items-center gap-x-1 whitespace-nowrap">
          <Label id={typeLabelID}>{zh ? '引用类型' : 'Reference type'}</Label>
          <InlineHelp label={zh ? '引用类型' : 'Reference type'}>
            {zh ? '同步时将引用解析为具体 Commit。' : 'Sync resolves the reference to a specific commit.'}
          </InlineHelp>
        </div>
        <Select
          items={[{ value: 'branch', label: 'Branch' }, { value: 'tag', label: 'Tag' }, { value: 'commit', label: 'Commit' }]}
          value={refType}
          onValueChange={(value) => handleTypeChange(value as 'branch' | 'tag' | 'commit')}
        >
          <SelectTrigger className="w-full" aria-labelledby={typeLabelID}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="branch">Branch</SelectItem>
            <SelectItem value="tag">Tag</SelectItem>
            <SelectItem value="commit">Commit</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-h-6 items-center justify-between gap-2">
          <Label id={refLabelID}>{refFieldLabel}</Label>
          {availableCount > 0 && (
            <span className="text-[11px] text-muted-foreground">
              {refType === 'commit'
                ? (zh ? `最近 ${availableCount} 条提交` : `${availableCount} recent`)
                : (zh ? `${availableCount} 个可选` : `${availableCount} available`)}
            </span>
          )}
        </div>

        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen)
            if (!nextOpen) setQuery('')
          }}
        >
          <PopoverTrigger
            render={
              <button
                type="button"
                role="combobox"
                aria-expanded={open}
                aria-labelledby={refLabelID}
                className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-transparent pr-2 pl-2.5 text-sm transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50"
              />
            }
          >
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {refType === 'commit'
                ? <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                : refType === 'tag'
                  ? <Tag className="size-3.5 shrink-0 text-muted-foreground" />
                  : <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />}
              {refType === 'commit' ? (
                refValue ? (
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    <span className="shrink-0 font-mono text-xs text-foreground">
                      {selectedCommit?.short_sha || (refValue.length > 8 ? refValue.slice(0, 8) : refValue)}
                    </span>
                    {selectedCommit?.title && (
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {selectedCommit.title}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="min-w-0 truncate text-left text-xs text-muted-foreground">
                    {refPlaceholder}
                  </span>
                )
              ) : (
                <>
                  <span className={cn('min-w-0 truncate text-left font-mono text-xs', !refValue && 'font-sans text-muted-foreground')}>
                    {refValue || refPlaceholder}
                  </span>
                  {refType === 'branch' && refValue && refValue === defaultBranch && (
                    <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px] font-normal">
                      {zh ? '默认' : 'default'}
                    </Badge>
                  )}
                </>
              )}
            </span>
            {refs.isFetching
              ? <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
              : <ChevronDown className="size-4 shrink-0 text-muted-foreground" />}
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={4}
            className="w-(--anchor-width) min-w-[260px] max-w-[min(32rem,calc(100vw-2rem))] gap-2 p-2"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedQuery) {
                    e.preventDefault()
                    if (refType === 'commit') {
                      pickRef(filteredCommits[0]?.sha ?? trimmedQuery)
                    } else {
                      pickRef(filteredNamed[0] ?? trimmedQuery)
                    }
                  }
                }}
                placeholder={refType === 'commit'
                  ? (zh ? '搜索提交标题、短 SHA 或粘贴完整 SHA…' : 'Search commit title, short SHA, or paste full SHA…')
                  : refType === 'tag'
                    ? (zh ? '搜索或输入标签名…' : 'Search or enter tag…')
                    : (zh ? '搜索或输入分支名…' : 'Search or enter branch…')}
                className="h-7 pr-6 pl-7 text-xs"
                autoFocus
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={zh ? '清空搜索' : 'Clear search'}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>

            {refs.isLoading ? (
              <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                <span>{zh ? '正在获取远端引用…' : 'Loading remote refs…'}</span>
              </div>
            ) : (
              <div className="max-h-56 space-y-0.5 overflow-y-auto" role="listbox" aria-labelledby={refLabelID}>
                {refType === 'commit' ? (
                  filteredCommits.map((item) => {
                    const active = item.sha === refValue
                    return (
                      <button
                        key={item.sha}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => pickRef(item.sha)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                          active && 'bg-accent/70 font-medium text-accent-foreground'
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="shrink-0 font-mono text-foreground">{item.short_sha}</span>
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {item.title || (zh ? '（无提交标题）' : '(no commit title)')}
                          </span>
                        </span>
                        {active && <Check className="size-3.5 shrink-0 text-primary" />}
                      </button>
                    )
                  })
                ) : (
                  filteredNamed.map((item) => {
                    const active = item === refValue
                    return (
                      <button
                        key={item}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => pickRef(item)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                          active && 'bg-accent/70 font-medium text-accent-foreground'
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-mono">{item}</span>
                          {refType === 'branch' && item === defaultBranch && (
                            <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px] font-normal">
                              {zh ? '默认' : 'default'}
                            </Badge>
                          )}
                        </span>
                        {active && <Check className="size-3.5 shrink-0 text-primary" />}
                      </button>
                    )
                  })
                )}

                {((refType === 'commit' && filteredCommits.length === 0) || (refType !== 'commit' && filteredNamed.length === 0)) && !trimmedQuery && (
                  <p className="px-2 py-2.5 text-xs text-muted-foreground">
                    {refs.isError
                      ? (zh ? '无法拉取远端引用列表，请直接输入名称。' : 'Unable to load remote refs; enter a value above.')
                      : refType === 'commit'
                        ? (zh ? '未获取到提交记录，可在上方粘贴完整 Commit SHA。' : 'No commits loaded; paste a full Commit SHA above.')
                        : refType === 'tag'
                          ? (zh ? '当前仓库暂无 Tag，可在上方输入标签名。' : 'No tags found; enter a tag name above.')
                          : (zh ? '未找到分支，可在上方输入分支名。' : 'No branches found; enter a branch name above.')}
                  </p>
                )}

                {trimmedQuery && !exactMatch && (
                  <button
                    type="button"
                    onClick={() => pickRef(trimmedQuery)}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-primary transition-colors hover:bg-accent"
                  >
                    <span className="truncate font-mono">
                      {refType === 'commit'
                        ? (zh ? `使用自定义 Commit：${trimmedQuery}` : `Use custom commit: ${trimmedQuery}`)
                        : refType === 'tag'
                          ? (zh ? `使用自定义标签：${trimmedQuery}` : `Use custom tag: ${trimmedQuery}`)
                          : (zh ? `使用自定义分支：${trimmedQuery}` : `Use custom branch: ${trimmedQuery}`)}
                    </span>
                  </button>
                )}
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
