import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, Cloud, FileCode2, Lock, RefreshCw, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Spinner } from '../../components/ui/spinner'
import type { GitRepositoryConfiguration } from '../delivery/types'
import {
  gitProviderConnectionsQuery,
  providerComposeFilesQuery,
  providerRefsQuery,
  providerRepositoriesQuery,
} from './queries'
import { providerLabel, suggestDeliveryProjectName, type RemoteRepository } from './types'

export function ProviderRepoPicker({
  zh,
  repository,
  composeFiles,
  onSelectRepository,
  onSelectRef,
  onApplyComposeFile,
  onApplyEnvFile,
  onSuggestProjectName,
}: {
  zh: boolean
  repository: GitRepositoryConfiguration
  composeFiles: string[]
  onSelectRepository: (connectionID: number, repo: RemoteRepository) => void
  onSelectRef: (refType: 'branch' | 'tag', ref: string) => void
  onApplyComposeFile: (filePath: string) => void
  onApplyEnvFile: (filePath: string) => void
  onSuggestProjectName?: (suggested: string) => void
}) {
  const connections = useQuery(gitProviderConnectionsQuery)
  const list = connections.data ?? []
  const firstConnectionID = connections.data?.[0]?.id ?? 0
  const propConnectionID = repository.authentication.source === 'provider' && repository.authentication.connection_id
    ? repository.authentication.connection_id
    : 0

  const [connectionID, setConnectionID] = useState<number>(propConnectionID || firstConnectionID)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [refreshToken, setRefreshToken] = useState(0)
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
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput)
      setPage(1)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const repos = useQuery(providerRepositoriesQuery(connectionID, debouncedSearch, page, refreshToken))
  const selectedRepoFullName = repository.remote_repo_full_name || ''
  const selectedRepoID = repository.remote_repo_id || ''
  const refs = useQuery(providerRefsQuery(propConnectionID, selectedRepoFullName, selectedRepoID))
  const discovery = useQuery(
    providerComposeFilesQuery(
      propConnectionID,
      selectedRepoFullName,
      selectedRepoID,
      repository.ref_type === 'commit' ? '' : repository.ref
    )
  )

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

  const connectionItems = list.map((item) => ({
    value: String(item.id),
    label: `${item.name} (${providerLabel(item.provider_type, zh)}${item.external_account_login ? ` · @${item.external_account_login}` : ''})`,
  }))

  const handleSelectRepo = (repo: RemoteRepository) => {
    onSelectRepository(connectionID, repo)
    if (onSuggestProjectName) {
      const suggested = suggestDeliveryProjectName(repo.name)
      if (suggested) onSuggestProjectName(suggested)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg bg-muted/25 p-3" data-testid="provider-repo-picker">
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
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
              }
            }}
          >
            <SelectTrigger className="w-full min-w-0"><SelectValue className="truncate" placeholder={zh ? '选择平台连接' : 'Select provider connection'} /></SelectTrigger>
            <SelectContent>
              {connectionItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={repos.isFetching || !connectionID}
          onClick={() => setRefreshToken((n) => n + 1)}
        >
          {repos.isFetching ? <Spinner /> : <RefreshCw data-icon="inline-start" />}
          {zh ? '刷新仓库' : 'Refresh'}
        </Button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder={zh ? '按仓库名称或组织搜索…' : 'Search repositories by name or namespace…'}
          className="h-8 pl-8 text-xs"
        />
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
          <ul className="max-h-52 space-y-1 overflow-y-auto pr-1">
            {repos.data?.items.map((repo) => {
              const selected = repository.authentication.source === 'provider'
                && repository.authentication.connection_id === connectionID
                && (repository.remote_repo_full_name === repo.full_name || repository.clone_url === repo.clone_url)
              return (
                <li key={`${repo.id}-${repo.full_name}`}>
                  <button
                    type="button"
                    onClick={() => handleSelectRepo(repo)}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${selected ? 'bg-primary/15 text-foreground ring-1 ring-primary/40' : 'bg-background/60 text-foreground hover:bg-surface'}`}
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
                    {selected && <Check className="size-3.5 shrink-0 text-primary" />}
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

      {repository.authentication.source === 'provider' && Boolean(repository.clone_url) && (
        <div className="space-y-2.5 rounded-md bg-background/60 p-2.5 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-foreground">
                {zh ? '已选仓库：' : 'Selected repository: '}
                <span className="font-mono">{selectedRepoFullName || repository.clone_url}</span>
              </div>
              {selectedRepoFullName && repository.clone_url && (
                <p className="break-all font-mono text-[11px] text-muted-foreground">{repository.clone_url}</p>
              )}
            </div>
            {refs.isFetching && <Spinner />}
          </div>

          {refs.data && (refs.data.branches.length > 0 || refs.data.tags.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground">{zh ? '快捷选择引用：' : 'Quick refs:'}</span>
              {refs.data.branches.slice(0, 8).map((branch) => {
                const active = repository.ref_type === 'branch' && repository.ref === branch
                return (
                  <Button
                    key={`b-${branch}`}
                    type="button"
                    size="xs"
                    variant={active ? 'secondary' : 'outline'}
                    onClick={() => onSelectRef('branch', branch)}
                  >
                    {branch}
                  </Button>
                )
              })}
              {refs.data.tags.slice(0, 4).map((tag) => {
                const active = repository.ref_type === 'tag' && repository.ref === tag
                return (
                  <Button
                    key={`t-${tag}`}
                    type="button"
                    size="xs"
                    variant={active ? 'secondary' : 'outline'}
                    onClick={() => onSelectRef('tag', tag)}
                  >
                    tag:{tag}
                  </Button>
                )
              })}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <FileCode2 className="size-3.5" />
              <span>{zh ? '自动探测的 Compose / 环境文件' : 'Detected Compose & env files'}</span>
              {discovery.isFetching && <Spinner />}
            </div>
            {discovery.data && discovery.data.compose_files.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {discovery.data.compose_files.map((file) => {
                  const applied = composeFiles.includes(file)
                  return (
                    <Button
                      key={file}
                      type="button"
                      size="xs"
                      variant={applied ? 'secondary' : 'outline'}
                      onClick={() => onApplyComposeFile(file)}
                    >
                      {applied && <Check className="size-3" />}
                      <span className="font-mono">{file}</span>
                    </Button>
                  )
                })}
              </div>
            ) : !discovery.isFetching ? (
              <p className="text-[11px] text-muted-foreground">
                {zh ? '未探测到 Compose 文件' : 'No Compose files detected'}
              </p>
            ) : null}

            {discovery.data && discovery.data.environment_files.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-muted-foreground">{zh ? '环境文件候选：' : 'Env candidates:'}</span>
                {discovery.data.environment_files.map((file) => (
                  <Button
                    key={file}
                    type="button"
                    size="xs"
                    variant={repository.environment_file === file ? 'secondary' : 'outline'}
                    onClick={() => onApplyEnvFile(file)}
                  >
                    <span className="font-mono">{file}</span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
