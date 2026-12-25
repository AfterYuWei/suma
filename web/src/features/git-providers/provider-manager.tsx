import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CheckCircle2, Cloud, ExternalLink, Pencil, RefreshCw, ShieldAlert, Trash2, AlertTriangle } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { NodeMultiSelect } from '../../components/docker/node-multi-select'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { InlineHelp } from '../../components/ui/inline-help'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { ListPagination } from '../../components/ui/list-pagination'
import { ListShell } from '../../components/ui/list-shell'
import { RadioGroup, RadioGroupItem } from '../../components/ui/radio-group'
import { Spinner } from '../../components/ui/spinner'
import { Switch } from '../../components/ui/switch'
import { Textarea } from '../../components/ui/textarea'
import { TooltipHint } from '../../components/ui/tooltip-hint'
import { useListPagination } from '../../components/ui/use-list-pagination'
import { api } from '../../lib/api'
import type { DockerNode } from '../../lib/nodes'
import { confirmDialog } from '../../stores/dialog'
import { toast } from '../../stores/toast'
import { GitProviderIcon } from './provider-icon'
import { gitProviderConnectionsQuery } from './queries'
import {
  gitlabTokenPrefillURL,
  providerErrorText,
  providerLabel,
  type ConnectionUpdateInput,
  type GitProviderConnection,
  type GitProviderType,
  type ManifestStartInput,
  type ManifestStartResult,
  type TokenConnectionInput,
} from './types'

const hasPEM = (value: string) => /-----BEGIN [A-Z0-9 ]+-----[\s\S]+-----END [A-Z0-9 ]+-----/.test(value.trim())

export function GitProviderManager({
  zh,
  search,
  nodes,
  createOpen,
  onCreateOpenChange,
  callbackNotice,
  onClearCallbackNotice,
}: {
  zh: boolean
  search: string
  nodes: DockerNode[]
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
  callbackNotice?: { connected?: string; error?: string }
  onClearCallbackNotice?: () => void
}) {
  const client = useQueryClient()
  const connections = useQuery(gitProviderConnectionsQuery)
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Record<string, string>>('/settings') })
  const [editing, setEditing] = useState<GitProviderConnection | null>(null)
  const [verifyingID, setVerifyingID] = useState<number | null>(null)

  useEffect(() => {
    if (callbackNotice?.connected) {
      toast.success(zh ? 'GitHub 平台连接已授权完成' : 'GitHub provider connected')
      void client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
      onClearCallbackNotice?.()
    } else if (callbackNotice?.error) {
      toast.error(zh ? 'GitHub 授权未完成' : 'GitHub authorization incomplete', providerErrorText(callbackNotice.error, zh))
      onClearCallbackNotice?.()
    }
  }, [callbackNotice?.connected, callbackNotice?.error, client, onClearCallbackNotice, zh])

  const term = search.trim().toLowerCase()
  const filtered = useMemo(
    () =>
      (connections.data ?? []).filter((row) =>
        `${row.name} ${row.provider_type} ${row.external_account_login || ''} ${row.base_url}`.toLowerCase().includes(term)
      ),
    [connections.data, term]
  )
  const pagination = useListPagination(filtered, term)

  const verify = useMutation({
    mutationFn: (id: number) => api<GitProviderConnection>(`/git-providers/connections/${id}/verify`, { method: 'POST' }),
    onMutate: (id) => setVerifyingID(id),
    onSuccess: (row) => {
      toast.success(zh ? `连接“${row.name}”验证通过` : `Verified "${row.name}"`)
      void client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
    },
    onError: (err) => {
      toast.error(zh ? '连接验证失败' : 'Verification failed', err instanceof Error ? err.message : String(err))
      void client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
    },
    onSettled: () => setVerifyingID(null),
  })

  const remove = async (row: GitProviderConnection) => {
    if (row.used_by > 0) {
      await confirmDialog({
        title: zh ? '平台连接正在使用' : 'Provider connection in use',
        description: zh
          ? `“${row.name}”正被 ${row.used_by} 个持续交付项目引用，请先在对应项目中更换认证来源。`
          : `"${row.name}" is referenced by ${row.used_by} delivery project(s). Switch those projects first.`,
        confirmLabel: zh ? '知道了' : 'Got it',
      })
      return
    }
    const ok = await confirmDialog({
      title: zh ? '删除 Git 平台连接？' : 'Delete Git provider connection?',
      description: zh ? `将移除“${row.name}”及其节点授权，不会修改远端仓库或代码平台数据。` : `Remove "${row.name}" and its node grants. Remote repositories will not be changed.`,
      confirmLabel: zh ? '删除' : 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await api(`/git-providers/connections/${row.id}`, { method: 'DELETE' })
      toast.success(zh ? '平台连接已删除' : 'Provider connection deleted')
      await client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
    } catch (error) {
      toast.error(zh ? '删除平台连接失败' : 'Failed to delete provider connection', error instanceof Error ? error.message : String(error))
    }
  }

  const browserOrigin = (settings.data?.['security.browser_origin'] || '').trim()

  return (
    <div className="flex w-full flex-col gap-4" data-testid="git-provider-manager">
      {filtered.length === 0 ? (
        <div className="flex w-full flex-col items-center gap-2 rounded-lg bg-surface py-10 text-center">
          <Cloud className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{zh ? '暂无已连接的 Git 平台' : 'No Git platforms connected'}</p>
        </div>
      ) : (
        <>
          <ListShell>
            <ul className="flex w-full flex-col space-y-1 text-sm">
              {pagination.items.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-surface/80"
                >
                  <span className="shrink-0 text-muted-foreground">
                    {row.status === 'connected' ? <CheckCircle2 className="size-[18px] text-emerald-500" /> : <ShieldAlert className="size-[18px] text-destructive" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <TooltipHint content={providerLabel(row.provider_type, zh)} className="shrink-0 items-center">
                          <GitProviderIcon provider={row.provider_type} label={providerLabel(row.provider_type, zh)} />
                        </TooltipHint>
                        <p className="truncate font-medium">{row.name}</p>
                      </span>
                      {row.status !== 'connected' && (
                        <TooltipHint content={row.last_error || undefined}>
                          <Badge variant="destructive" className={row.last_error ? 'cursor-help text-[11px]' : 'text-[11px]'}>
                            {zh ? '连接异常' : 'Error'}
                          </Badge>
                        </TooltipHint>
                      )}
                      {row.provider_type === 'gitlab' && row.base_url.startsWith('http://') && (
                        <Badge variant="outline" className="text-[11px]">HTTP</Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {[
                        row.base_url,
                        row.external_account_login ? `@${row.external_account_login}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                    {zh ? `授权 ${row.authorized_node_ids?.length || 0} 个节点` : `${row.authorized_node_ids?.length || 0} node grants`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={zh ? '验证连接' : 'Verify connection'}
                      disabled={verifyingID === row.id}
                      onClick={() => verify.mutate(row.id)}
                    >
                      {verifyingID === row.id ? <Spinner /> : <RefreshCw />}
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={zh ? '编辑' : 'Edit'} onClick={() => setEditing(row)}>
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={zh ? '删除' : 'Remove'}
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => void remove(row)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </ListShell>
          <ListPagination {...pagination} zh={zh} />
        </>
      )}

      {createOpen && (
        <CreateProviderDialog
          zh={zh}
          nodes={nodes}
          browserOrigin={browserOrigin}
          close={() => onCreateOpenChange(false)}
          onCreated={() => {
            onCreateOpenChange(false)
            void client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
          }}
        />
      )}

      {editing && (
        <EditProviderDialog
          zh={zh}
          nodes={nodes}
          connection={editing}
          close={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            void client.invalidateQueries({ queryKey: gitProviderConnectionsQuery.queryKey })
          }}
        />
      )}
    </div>
  )
}

function submitGitHubManifestForm(actionURL: string, manifest: string) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = actionURL
  form.style.display = 'none'
  const input = document.createElement('input')
  input.type = 'hidden'
  input.name = 'manifest'
  input.value = manifest
  form.appendChild(input)
  document.body.appendChild(form)
  form.submit()
}

function CreateProviderDialog({
  zh,
  nodes,
  browserOrigin,
  close,
  onCreated,
}: {
  zh: boolean
  nodes: DockerNode[]
  browserOrigin: string
  close: () => void
  onCreated: () => void
}) {
  const [provider, setProvider] = useState<GitProviderType>('github')
  const [name, setName] = useState('')
  const [targetOrg, setTargetOrg] = useState('')
  const [gitlabMode, setGitlabMode] = useState<'cloud' | 'self_hosted'>('cloud')
  const [baseURL, setBaseURL] = useState('https://gitlab.com')
  const [token, setToken] = useState('')
  const [allowPrivate, setAllowPrivate] = useState(false)
  const [customCA, setCustomCA] = useState('')
  const [nodeIDs, setNodeIDs] = useState<string[]>([])
  const [validationError, setValidationError] = useState('')

  const effectiveGitLabURL = gitlabMode === 'cloud' ? 'https://gitlab.com' : baseURL.trim()
  const isPlainHTTPGitLab = provider === 'gitlab' && gitlabMode === 'self_hosted' && /^http:\/\//i.test(effectiveGitLabURL)
  const isHTTPSGitLab = provider === 'gitlab' && gitlabMode === 'self_hosted' && /^https:\/\//i.test(effectiveGitLabURL)

  const startGitHub = useMutation({
    mutationFn: (payload: ManifestStartInput) =>
      api<ManifestStartResult>('/git-providers/github/manifest/start', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (result) => {
      submitGitHubManifestForm(result.action_url, result.manifest)
    },
  })

  const createToken = useMutation({
    mutationFn: (payload: TokenConnectionInput) =>
      api<GitProviderConnection>('/git-providers/connections', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (row) => {
      toast.success(zh ? `已连接 ${providerLabel(row.provider_type, zh)}：${row.name}` : `Connected ${providerLabel(row.provider_type, zh)}: ${row.name}`)
      onCreated()
    },
  })

  const pending = startGitHub.isPending || createToken.isPending
  const error = validationError || startGitHub.error?.message || createToken.error?.message

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setValidationError('')
    if (provider === 'github') {
      if (!browserOrigin) {
        setValidationError(zh ? '请先在「系统设置」中配置对外访问来源（security.browser_origin）。' : 'Configure security.browser_origin in Settings before connecting GitHub.')
        return
      }
      startGitHub.mutate({
        name: name.trim(),
        target_org: targetOrg.trim(),
        authorized_node_ids: nodeIDs,
      })
      return
    }
    if (!name.trim()) {
      setValidationError(zh ? '请填写连接名称。' : 'Enter a connection name.')
      return
    }
    if (!token.trim()) {
      setValidationError(zh ? '请填写访问令牌（Access Token）。' : 'Enter an access token.')
      return
    }
    if (provider === 'gitlab') {
      if (!/^https?:\/\//i.test(effectiveGitLabURL)) {
        setValidationError(zh ? 'GitLab 地址需以 http:// 或 https:// 开头。' : 'GitLab URL must start with http:// or https://.')
        return
      }
      if (isHTTPSGitLab && customCA.trim() && !hasPEM(customCA)) {
        setValidationError(zh ? '自定义 CA 需为有效的 PEM 证书格式。' : 'Custom CA must be valid PEM format.')
        return
      }
      createToken.mutate({
        provider_type: 'gitlab',
        name: name.trim(),
        base_url: effectiveGitLabURL,
        token: token.trim(),
        allow_private: gitlabMode === 'self_hosted' ? allowPrivate : false,
        custom_ca: isHTTPSGitLab ? customCA.trim() : '',
        authorized_node_ids: nodeIDs,
      })
      return
    }
    createToken.mutate({
      provider_type: 'cnb',
      name: name.trim(),
      base_url: 'https://api.cnb.cool',
      token: token.trim(),
      allow_private: false,
      custom_ca: '',
      authorized_node_ids: nodeIDs,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) close() }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[540px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle>{zh ? '连接 Git 平台' : 'Connect Git platform'}</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
            <div className="space-y-2">
              <Label>{zh ? '选择代码平台' : 'Platform'}</Label>
              <RadioGroup
                value={provider}
                onValueChange={(value) => {
                  setProvider(value as GitProviderType)
                  setValidationError('')
                  startGitHub.reset()
                  createToken.reset()
                }}
                className="grid grid-cols-3 gap-2"
              >
                {(['github', 'gitlab', 'cnb'] as GitProviderType[]).map((item) => (
                  <label
                    key={item}
                    className={`selection-card flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ${provider === item ? 'selection-card-active text-foreground' : 'bg-muted/25 text-muted-foreground'}`}
                  >
                    <RadioGroupItem value={item} />
                    <GitProviderIcon provider={item} />
                    <span className="font-medium">{providerLabel(item, zh)}</span>
                  </label>
                ))}
              </RadioGroup>
            </div>

            {provider === 'github' && (
              <>
                {!browserOrigin && (
                  <Alert variant="destructive">
                    <AlertTitle>{zh ? '尚未配置回调地址' : 'Callback origin not configured'}</AlertTitle>
                    <AlertDescription className="flex flex-wrap items-center gap-2">
                      <span>
                        {zh
                          ? 'GitHub App 授权需要复用系统设置中的「浏览器来源（security.browser_origin）」作为回调地址。'
                          : 'GitHub App authorization reuses security.browser_origin from Settings as the callback origin.'}
                      </span>
                      <Button type="button" size="xs" variant="outline" nativeButton={false} render={<Link to="/settings" onClick={close} />}>
                        {zh ? '前往系统设置' : 'Open Settings'}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                <div className="rounded-lg bg-muted/25 p-3 text-xs text-muted-foreground">
                  {zh
                    ? '授权将在 GitHub 创建私有只读 GitHub App（仅 Contents/Metadata 只读权限，不启用 Webhook）并配置授权仓库范围。'
                    : 'Creates a private read-only GitHub App (Contents/Metadata read-only, webhooks disabled) and configures repository access.'}
                </div>
                <FormField label={zh ? '连接名称（可选）' : 'Connection name (optional)'} hint={zh ? '留空时自动使用 GitHub 账号名命名。' : 'Defaults to your GitHub account login when left blank.'}>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="GitHub (work)" />
                </FormField>
                <FormField label={zh ? 'GitHub 组织名（可选）' : 'GitHub organization (optional)'} hint={zh ? '留空为个人账号创建；填写组织 slug 则在目标组织下创建。' : 'Leave blank for your personal account, or enter an organization slug.'}>
                  <Input value={targetOrg} onChange={(e) => setTargetOrg(e.target.value)} placeholder="my-org" />
                </FormField>
              </>
            )}

            {provider === 'gitlab' && (
              <>
                <div className="space-y-2">
                  <Label>{zh ? 'GitLab 实例类型' : 'GitLab instance'}</Label>
                  <RadioGroup
                    value={gitlabMode}
                    onValueChange={(value) => {
                      const next = value as 'cloud' | 'self_hosted'
                      setGitlabMode(next)
                      setBaseURL(next === 'cloud' ? 'https://gitlab.com' : '')
                      setAllowPrivate(next === 'self_hosted')
                    }}
                    className="grid grid-cols-2 gap-2"
                  >
                    <label className={`selection-card flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs ${gitlabMode === 'cloud' ? 'selection-card-active text-foreground' : 'bg-muted/25 text-muted-foreground'}`}>
                      <RadioGroupItem value="cloud" />
                      <span>GitLab.com</span>
                    </label>
                    <label className={`selection-card flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs ${gitlabMode === 'self_hosted' ? 'selection-card-active text-foreground' : 'bg-muted/25 text-muted-foreground'}`}>
                      <RadioGroupItem value="self_hosted" />
                      <span>{zh ? '私有化自部署' : 'Self-hosted'}</span>
                    </label>
                  </RadioGroup>
                </div>

                <FormField label={zh ? '连接名称' : 'Connection name'}>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder={gitlabMode === 'cloud' ? 'GitLab.com' : 'Corp GitLab'} />
                </FormField>

                {gitlabMode === 'self_hosted' && (
                  <FormField
                    label={zh ? 'GitLab 实例地址' : 'GitLab instance URL'}
                    hint={zh ? '请显式携带 http:// 或 https:// 协议，例如 https://gitlab.corp.local 或 http://10.0.0.12:8929。' : 'Include http:// or https:// explicitly, e.g. https://gitlab.corp.local or http://10.0.0.12:8929.'}
                  >
                    <Input required value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder="https://gitlab.corp.local" />
                  </FormField>
                )}

                {isPlainHTTPGitLab && (
                  <Alert>
                    <AlertTriangle className="size-4" />
                    <AlertTitle>{zh ? '明文 HTTP 传输提示' : 'Plaintext HTTP warning'}</AlertTitle>
                    <AlertDescription>
                      {zh
                        ? '当前地址使用 http://，Access Token 与仓库拉取将明文传输，建议仅在受信任的私网或 Tailscale 环境中使用。'
                        : 'This URL uses http://. Access tokens and Git fetches will travel unencrypted; use only on trusted private or Tailscale networks.'}
                    </AlertDescription>
                  </Alert>
                )}

                {gitlabMode === 'self_hosted' && (
                  <label className="flex items-center justify-between gap-3 rounded-lg bg-muted/25 px-3 py-2.5 text-xs">
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">{zh ? '允许私网 / 回环地址' : 'Allow private / loopback networks'}</span>
                      <span className="text-muted-foreground">{zh ? '内网 IP 或局域网域名解析到私网地址时需要开启。' : 'Enable when your self-hosted GitLab resolves to a private IP.'}</span>
                    </span>
                    <Switch checked={allowPrivate} onCheckedChange={setAllowPrivate} />
                  </label>
                )}

                <FormField
                  label="Access Token"
                  hint={zh ? '仅需只读权限：read_api 与 read_repository。' : 'Read-only scopes required: read_api and read_repository.'}
                >
                  <div className="flex flex-col gap-2">
                    <Input type="password" autoComplete="new-password" required value={token} onChange={(e) => setToken(e.target.value)} placeholder="glpat-..." />
                    {/^https?:\/\/[^/]+/i.test(effectiveGitLabURL) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="self-start"
                        nativeButton={false}
                        render={<a href={gitlabTokenPrefillURL(effectiveGitLabURL)} target="_blank" rel="noreferrer" />}
                      >
                        <ExternalLink data-icon="inline-start" />
                        {zh ? '前往 GitLab 创建只读令牌' : 'Create read-only token on GitLab'}
                      </Button>
                    )}
                  </div>
                </FormField>

                {isHTTPSGitLab && (
                  <FormField label={zh ? '自定义 CA 证书 PEM（可选）' : 'Custom CA PEM (optional)'} hint={zh ? '私有化 HTTPS 使用自签证书时填写根证书 PEM，系统始终校验 TLS。' : 'Provide the root CA PEM for self-signed HTTPS; TLS verification is never skipped.'}>
                    <Textarea rows={4} value={customCA} onChange={(e) => setCustomCA(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" />
                  </FormField>
                )}
              </>
            )}

            {provider === 'cnb' && (
              <>
                <div className="rounded-lg bg-muted/25 p-3 text-xs text-muted-foreground">
                  {zh
                    ? '通过 CNB OpenAPI（https://api.cnb.cool）读取账号下仓库、分支与 Compose 文件。请在 CNB「个人设置 → 访问令牌」勾选只读权限：account-profile、account-engage、repo-basic-info、repo-code（如需读取 Tag，再勾选 repo-release）。'
                    : 'Uses CNB OpenAPI (https://api.cnb.cool) to browse repositories, refs, and Compose files. In CNB personal settings, grant read-only scopes: account-profile, account-engage, repo-basic-info, and repo-code (add repo-release for tags).'}
                </div>
                <FormField label={zh ? '连接名称' : 'Connection name'}>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="CNB" />
                </FormField>
                <FormField
                  label="Access Token"
                  hint={zh
                    ? '需勾选只读权限：account-profile、account-engage、repo-basic-info、repo-code（可选 repo-release 用于读取 Tag）。拉取代码时自动使用 cnb 用户名认证。'
                    : 'Requires read-only scopes: account-profile, account-engage, repo-basic-info, and repo-code (optional repo-release for tags). Clones automatically authenticate with the cnb username.'}
                >
                  <div className="flex flex-col gap-2">
                    <Input type="password" autoComplete="new-password" required value={token} onChange={(e) => setToken(e.target.value)} placeholder="CNB Access Token" />
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="self-start"
                      nativeButton={false}
                      render={<a href="https://cnb.cool/profile/token" target="_blank" rel="noreferrer" />}
                    >
                      <ExternalLink data-icon="inline-start" />
                      {zh ? '前往 CNB 访问令牌设置' : 'Open CNB token settings'}
                    </Button>
                  </div>
                </FormField>
              </>
            )}

            <ProviderNodeGrantSelector zh={zh} nodes={nodes} value={nodeIDs} onChange={setNodeIDs} />
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          </div>

          <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 bg-surface px-4 py-3 sm:px-6">
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              {zh ? '取消' : 'Cancel'}
            </Button>
            <Button type="submit" disabled={pending || (provider === 'github' && !browserOrigin)}>
              {pending && <Spinner />}
              {provider === 'github'
                ? (zh ? '前往 GitHub 授权' : 'Authorize on GitHub')
                : (zh ? '验证并连接' : 'Verify & connect')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditProviderDialog({
  zh,
  nodes,
  connection,
  close,
  onSaved,
}: {
  zh: boolean
  nodes: DockerNode[]
  connection: GitProviderConnection
  close: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(connection.name)
  const [baseURL, setBaseURL] = useState(connection.base_url)
  const [token, setToken] = useState('')
  const [allowPrivate, setAllowPrivate] = useState(connection.allow_private)
  const [customCA, setCustomCA] = useState('')
  const [clearCA, setClearCA] = useState(false)
  const [nodeIDs, setNodeIDs] = useState<string[]>(connection.authorized_node_ids ?? [])
  const [validationError, setValidationError] = useState('')

  const isGitLab = connection.provider_type === 'gitlab'
  const isHTTP = isGitLab && /^http:\/\//i.test(baseURL.trim())

  const update = useMutation({
    mutationFn: (payload: ConnectionUpdateInput) =>
      api<GitProviderConnection>(`/git-providers/connections/${connection.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      toast.success(zh ? '平台连接已更新' : 'Provider connection updated')
      onSaved()
    },
  })

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setValidationError('')
    if (!name.trim()) {
      setValidationError(zh ? '请填写连接名称。' : 'Enter a connection name.')
      return
    }
    if (isGitLab && !/^https?:\/\//i.test(baseURL.trim())) {
      setValidationError(zh ? 'GitLab 地址需以 http:// 或 https:// 开头。' : 'GitLab URL must start with http:// or https://.')
      return
    }
    if (isGitLab && !isHTTP && customCA.trim() && !hasPEM(customCA)) {
      setValidationError(zh ? '自定义 CA 需为有效的 PEM 证书格式。' : 'Custom CA must be valid PEM format.')
      return
    }
    const payload: ConnectionUpdateInput = {
      name: name.trim(),
      authorized_node_ids: nodeIDs,
    }
    if (isGitLab) {
      payload.base_url = baseURL.trim()
      payload.allow_private = allowPrivate
      if (clearCA) payload.custom_ca = ''
      else if (customCA.trim()) payload.custom_ca = customCA.trim()
    }
    if ((isGitLab || connection.provider_type === 'cnb') && token.trim()) {
      payload.token = token.trim()
    }
    update.mutate(payload)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !update.isPending) close() }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
        <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
          <DialogTitle>{zh ? '编辑 Git 平台连接' : 'Edit Git provider connection'}</DialogTitle>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
            <FormField label={zh ? '名称' : 'Name'}>
              <Input required value={name} onChange={(e) => setName(e.target.value)} />
            </FormField>

            {connection.provider_type === 'github' && connection.app_slug && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/25 px-3 py-2.5">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium">{zh ? '授权仓库范围' : 'Authorized repositories'}</p>
                  <p className="text-xs text-muted-foreground">
                    {zh ? '在 GitHub 调整此 App 可访问的仓库列表。' : 'Manage which repositories this GitHub App can access.'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  nativeButton={false}
                  render={<a href={`https://github.com/apps/${encodeURIComponent(connection.app_slug)}/installations/new`} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLink data-icon="inline-start" />
                  {zh ? '管理授权' : 'Manage'}
                </Button>
              </div>
            )}

            {isGitLab && (
              <>
                <FormField label={zh ? 'GitLab 实例地址' : 'GitLab instance URL'} hint={connection.used_by > 0 ? (zh ? '正被项目引用时不可更改实例地址。' : 'Instance URL cannot change while referenced by projects.') : undefined}>
                  <Input required disabled={connection.used_by > 0} value={baseURL} onChange={(e) => setBaseURL(e.target.value)} />
                </FormField>
                <label className="flex items-center justify-between gap-3 rounded-lg bg-muted/25 px-3 py-2 text-xs">
                  <span>{zh ? '允许私网 / 回环地址' : 'Allow private / loopback networks'}</span>
                  <Switch checked={allowPrivate} onCheckedChange={setAllowPrivate} />
                </label>
                {!isHTTP && (
                  <FormField label={zh ? '自定义 CA 证书 PEM（可选）' : 'Custom CA PEM (optional)'} hint={connection.has_custom_ca ? (zh ? '已保存自定义 CA；留空保留原值。' : 'Custom CA saved; leave blank to preserve.') : undefined}>
                    <Textarea rows={3} disabled={clearCA} value={customCA} onChange={(e) => setCustomCA(e.target.value)} />
                    {connection.has_custom_ca && (
                      <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <Checkbox checked={clearCA} onCheckedChange={(v) => setClearCA(!!v)} />
                        <span>{zh ? '清除已保存的自定义 CA' : 'Clear saved custom CA'}</span>
                      </label>
                    )}
                  </FormField>
                )}
              </>
            )}

            {(isGitLab || connection.provider_type === 'cnb') && (
              <FormField
                label="Access Token"
                hint={
                  connection.provider_type === 'cnb'
                    ? (zh
                      ? '留空保留原令牌；填写新令牌将在保存前重新校验连通性。需只读权限：account-profile、account-engage、repo-basic-info、repo-code（可选 repo-release）。'
                      : 'Leave empty to preserve; a new token is verified before saving. Requires read-only scopes: account-profile, account-engage, repo-basic-info, and repo-code (optional repo-release).')
                    : (zh
                      ? '留空保留原令牌；填写新令牌将在保存前重新校验连通性。'
                      : 'Leave empty to preserve; a new token is verified before saving.')
                }
              >
                <Input type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} />
              </FormField>
            )}

            <ProviderNodeGrantSelector zh={zh} nodes={nodes} value={nodeIDs} onChange={setNodeIDs} />
            {(validationError || update.error) && (
              <Alert variant="destructive"><AlertDescription>{validationError || update.error?.message}</AlertDescription></Alert>
            )}
          </div>
          <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 bg-surface px-4 py-3 sm:px-6">
            <Button type="button" variant="outline" disabled={update.isPending} onClick={close}>{zh ? '取消' : 'Cancel'}</Button>
            <Button type="submit" disabled={update.isPending}>{update.isPending && <Spinner />}{zh ? '保存' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FormField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-1">
        <Label>{label}</Label>
        {hint && <InlineHelp label={label}>{hint}</InlineHelp>}
      </div>
      {children}
    </div>
  )
}

function ProviderNodeGrantSelector({ zh, nodes, value, onChange }: { zh: boolean; nodes: DockerNode[]; value: string[]; onChange: (value: string[]) => void }) {
  return (
    <NodeMultiSelect
      zh={zh}
      nodes={nodes}
      value={value}
      onChange={onChange}
      label={zh ? '节点授权' : 'Node grants'}
      placeholder={zh ? '选择要授权的节点…' : 'Select nodes to authorize…'}
    />
  )
}
