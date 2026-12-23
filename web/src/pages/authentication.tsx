import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Cloud, GitBranch, KeyRound, Pencil, Plus, Search, Server, ShieldCheck, Trash2, X } from 'lucide-react'
import { Children, useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { NodeMultiSelect } from '../components/docker/node-multi-select'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Button } from '../components/ui/button'
import { InlineHelp } from '../components/ui/inline-help'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { ListShell } from '../components/ui/list-shell'
import { ListPagination } from '../components/ui/list-pagination'
import { useListPagination } from '../components/ui/use-list-pagination'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Spinner } from '../components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { Textarea } from '../components/ui/textarea'
import type { GitAuthType, GitCredential, GitCredentialInput } from '../features/delivery/types'
import { GitProviderManager } from '../features/git-providers/provider-manager'
import { api } from '../lib/api'
import { useI18n } from '../lib/i18n'
import type { DockerNode } from '../lib/nodes'
import { confirmDialog } from '../stores/dialog'
import { toast } from '../stores/toast'
import { ResourceFrame } from './images'

type Tab = 'git-providers' | 'git' | 'registries' | 'docker-tls'
type RegistryAuthType = 'basic' | 'token'
interface RegistryCredential { id: number; name: string; server_address: string; auth_type: RegistryAuthType; username?: string; fingerprint?: string; created_at: string; updated_at: string; last_used_at?: string; authorized_node_ids: string[] }
interface RegistryInput { name: string; server_address: string; auth_type: RegistryAuthType; username: string; secret: string; authorized_node_ids: string[] }
interface TLSCredential { id: number; name: string; fingerprint: string; authorized_node_ids: string[]; created_at: string; updated_at: string }
interface TLSInput { name: string; ca: string; certificate: string; private_key: string; authorized_node_ids: string[] }

const emptyGit = (): GitCredentialInput => ({ name: '', auth_type: 'http_token', username: '', secret: '', private_key: '', passphrase: '', known_hosts: '', custom_ca: '', authorized_node_ids: [] })
const emptyRegistry = (): RegistryInput => ({ name: '', server_address: '', auth_type: 'basic', username: '', secret: '', authorized_node_ids: [] })
const emptyTLS = (): TLSInput => ({ name: '', ca: '', certificate: '', private_key: '', authorized_node_ids: [] })

export function AuthenticationPage() {
  const { language } = useI18n(); const zh = language === 'zh-CN'
  const navigate = useNavigate()
  const routeSearch = useSearch({ strict: false }) as { tab?: Tab; connected?: string; provider_error?: string }
  const client = useQueryClient()
  const [tab, setTab] = useState<Tab>(routeSearch.tab ?? 'git-providers')
  const [search, setSearch] = useState('')
  const [providerCreateOpen, setProviderCreateOpen] = useState(false)
  useEffect(() => {
    if (routeSearch.tab) setTab(routeSearch.tab)
  }, [routeSearch.tab])
  const clearCallbackNotice = useCallback(() => {
    void navigate({ to: '/authentication', search: { tab: 'git-providers' }, replace: true })
  }, [navigate])
  const [editingGit, setEditingGit] = useState<GitCredential | null>(null); const [gitInput, setGitInput] = useState<GitCredentialInput>(emptyGit); const [gitOpen, setGitOpen] = useState(false); const [gitValidationError, setGitValidationError] = useState('')
  const [editingRegistry, setEditingRegistry] = useState<RegistryCredential | null>(null); const [registryInput, setRegistryInput] = useState<RegistryInput>(emptyRegistry); const [registryOpen, setRegistryOpen] = useState(false); const [registryValidationError, setRegistryValidationError] = useState('')
  const [editingTLS, setEditingTLS] = useState<TLSCredential | null>(null); const [tlsInput, setTLSInput] = useState<TLSInput>(emptyTLS); const [tlsOpen, setTLSOpen] = useState(false); const [tlsValidationError, setTLSValidationError] = useState('')
  const git = useQuery({ queryKey: ['git-credentials'], queryFn: () => api<GitCredential[]>('/credentials/git') })
  const registries = useQuery({ queryKey: ['registry-credentials'], queryFn: () => api<RegistryCredential[]>('/credentials/registries') })
  const tls = useQuery({ queryKey: ['docker-tls-credentials'], queryFn: () => api<TLSCredential[]>('/credentials/docker-tls') })
  const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes') })
  const saveGit = useMutation({ mutationFn: (value: GitCredentialInput) => api<GitCredential>(editingGit ? `/credentials/git/${editingGit.id}` : '/credentials/git', { method: editingGit ? 'PUT' : 'POST', body: JSON.stringify(value) }), onSuccess: () => { toast.success(editingGit ? (zh ? 'Git 凭据已更新' : 'Git credential updated') : (zh ? 'Git 凭据已创建' : 'Git credential created')); void client.invalidateQueries({ queryKey: ['git-credentials'] }); setGitOpen(false) } })
  const saveRegistry = useMutation({ mutationFn: (value: RegistryInput) => api<RegistryCredential>(editingRegistry ? `/credentials/registries/${editingRegistry.id}` : '/credentials/registries', { method: editingRegistry ? 'PUT' : 'POST', body: JSON.stringify(value) }), onSuccess: () => { toast.success(editingRegistry ? (zh ? '镜像仓库凭据已更新' : 'Registry credential updated') : (zh ? '镜像仓库凭据已创建' : 'Registry credential created')); void client.invalidateQueries({ queryKey: ['registry-credentials'] }); setRegistryOpen(false) } })
  const saveTLS = useMutation({ mutationFn: (value: TLSInput) => api<TLSCredential>(editingTLS ? `/credentials/docker-tls/${editingTLS.id}` : '/credentials/docker-tls', { method: editingTLS ? 'PUT' : 'POST', body: JSON.stringify(value) }), onSuccess: () => { toast.success(editingTLS ? (zh ? 'TLS 凭据已更新' : 'TLS credential updated') : (zh ? 'TLS 凭据已创建' : 'TLS credential created')); void client.invalidateQueries({ queryKey: ['docker-tls-credentials'] }); setTLSOpen(false) } })
  const term = search.trim().toLowerCase()
  const filteredGit = useMemo(() => git.data?.filter((row) => `${row.name} ${row.auth_type} ${row.username || ''} ${row.fingerprint || ''}`.toLowerCase().includes(term)) || [], [git.data, term])
  const filteredRegistries = useMemo(() => registries.data?.filter((row) => `${row.name} ${row.server_address} ${row.auth_type} ${row.username || ''}`.toLowerCase().includes(term)) || [], [registries.data, term])
  const filteredTLS = useMemo(() => tls.data?.filter((row) => `${row.name} ${row.fingerprint}`.toLowerCase().includes(term)) || [], [tls.data, term])
  const create = () => tab === 'git-providers' ? setProviderCreateOpen(true) : tab === 'git' ? (setEditingGit(null), setGitInput(emptyGit()), setGitValidationError(''), saveGit.reset(), setGitOpen(true)) : tab === 'registries' ? (setEditingRegistry(null), setRegistryInput(emptyRegistry()), setRegistryValidationError(''), saveRegistry.reset(), setRegistryOpen(true)) : (setEditingTLS(null), setTLSInput(emptyTLS()), setTLSValidationError(''), saveTLS.reset(), setTLSOpen(true))
  const removeGit = async (row: GitCredential) => { if (row.used_by) { await confirmDialog({ title: zh ? '凭据正在使用' : 'Credential in use', description: zh ? `“${row.name}”正被 ${row.used_by} 个项目使用，请先在项目中更换认证来源。` : `“${row.name}” is used by ${row.used_by} project(s). Change those projects first.`, confirmLabel: zh ? '知道了' : 'Got it' }); return } if (!await confirmDialog({ title: zh ? '删除 Git 凭据？' : 'Delete Git credential?', description: zh ? `将永久删除“${row.name}”。` : `Permanently delete “${row.name}”.`, confirmLabel: zh ? '删除' : 'Delete', danger: true })) return; try { await api(`/credentials/git/${row.id}`, { method: 'DELETE' }); toast.success(zh ? 'Git 凭据已删除' : 'Git credential deleted'); await client.invalidateQueries({ queryKey: ['git-credentials'] }) } catch (error) { toast.error(zh ? '删除凭据失败' : 'Failed to delete credential', error instanceof Error ? error.message : String(error)) } }
  const removeRegistry = async (row: RegistryCredential) => { if (!await confirmDialog({ title: zh ? '删除镜像仓库凭据？' : 'Delete registry credential?', description: zh ? `将永久删除“${row.name}”。` : `Permanently delete “${row.name}”.`, confirmLabel: zh ? '删除' : 'Delete', danger: true })) return; try { await api(`/credentials/registries/${row.id}`, { method: 'DELETE' }); toast.success(zh ? '镜像仓库凭据已删除' : 'Registry credential deleted'); await client.invalidateQueries({ queryKey: ['registry-credentials'] }) } catch (error) { toast.error(zh ? '删除凭据失败' : 'Failed to delete credential', error instanceof Error ? error.message : String(error)) } }
  const removeTLS = async (row: TLSCredential) => {
    const referencedNodes = (nodes.data ?? []).filter((node) => node.tls_credential_id === row.id)
    if (referencedNodes.length > 0 || row.authorized_node_ids.length > 0) {
      await confirmDialog({
        title: zh ? '凭据正在使用' : 'Credential in use',
        description: referencedNodes.length > 0
          ? (zh ? `“${row.name}”正被节点（${referencedNodes.map((n) => n.name).join('、')}）引用，请先取消节点引用和全部授权。` : `“${row.name}” is referenced by node(s) (${referencedNodes.map((n) => n.name).join(', ')}). Detach node references and grants first.`)
          : (zh ? `“${row.name}”已授权给 ${row.authorized_node_ids.length} 个节点，请先编辑凭据取消全部节点授权后再删除。` : `“${row.name}” is granted to ${row.authorized_node_ids.length} node(s). Revoke all node grants before deleting.`),
        confirmLabel: zh ? '知道了' : 'Got it',
      })
      return
    }
    if (!await confirmDialog({ title: zh ? '删除 Docker TLS 凭据？' : 'Delete Docker TLS credential?', description: zh ? `将永久删除“${row.name}”。` : `Permanently delete “${row.name}”.`, confirmLabel: zh ? '删除' : 'Delete', danger: true })) return
    try {
      await api(`/credentials/docker-tls/${row.id}`, { method: 'DELETE' })
      toast.success(zh ? 'TLS 凭据已删除' : 'TLS credential deleted')
      await client.invalidateQueries({ queryKey: ['docker-tls-credentials'] })
    } catch (error) {
      toast.error(zh ? '删除凭据失败' : 'Failed to delete credential', error instanceof Error ? error.message : String(error))
    }
  }
  const hasPEM = (value: string) => /-----BEGIN [A-Z0-9 ]+-----[\s\S]+-----END [A-Z0-9 ]+-----/.test(value.trim())
  const submitGit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!gitInput.name.trim()) { setGitValidationError(zh ? '请填写凭据名称。' : 'Enter a credential name.'); return }
    if (!editingGit && (gitInput.auth_type === 'http_token' || gitInput.auth_type === 'http_basic') && !gitInput.secret?.trim()) { setGitValidationError(zh ? '请填写访问令牌或密码。' : 'Enter a token or password.'); return }
    if (!editingGit && gitInput.auth_type === 'ssh_key' && !gitInput.private_key?.trim()) { setGitValidationError(zh ? '请填写 SSH 私钥。' : 'Enter an SSH private key.'); return }
    if (gitInput.custom_ca?.trim() && !hasPEM(gitInput.custom_ca)) { setGitValidationError(zh ? '自定义 CA 需为有效的 PEM 证书格式。' : 'Custom CA must be valid PEM format.'); return }
    setGitValidationError('')
    saveGit.mutate({ ...gitInput, name: gitInput.name.trim() })
  }
  const submitRegistry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!registryInput.name.trim()) { setRegistryValidationError(zh ? '请填写凭据名称。' : 'Enter a credential name.'); return }
    if (!registryInput.server_address.trim()) { setRegistryValidationError(zh ? '请填写镜像仓库地址。' : 'Enter a registry server address.'); return }
    if (!editingRegistry && !registryInput.secret.trim()) { setRegistryValidationError(zh ? '请填写密码或访问令牌。' : 'Enter a password or access token.'); return }
    setRegistryValidationError('')
    saveRegistry.mutate({ ...registryInput, name: registryInput.name.trim(), server_address: registryInput.server_address.trim() })
  }
  const submitTLS = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!tlsInput.name.trim()) { setTLSValidationError(zh ? '请填写凭据名称。' : 'Enter a credential name.'); return }
    const anyPEMEntered = Boolean(tlsInput.ca.trim() || tlsInput.certificate.trim() || tlsInput.private_key.trim())
    if (!editingTLS || anyPEMEntered) {
      if (!hasPEM(tlsInput.ca)) { setTLSValidationError(zh ? 'CA PEM 格式无效，需包含 BEGIN/END PEM 块。' : 'CA must be a valid PEM block.'); return }
      if (!hasPEM(tlsInput.certificate)) { setTLSValidationError(zh ? '客户端证书 PEM 格式无效，需包含 BEGIN/END PEM 块。' : 'Client certificate must be a valid PEM block.'); return }
      if (!hasPEM(tlsInput.private_key)) { setTLSValidationError(zh ? '客户端私钥 PEM 格式无效，需包含 BEGIN/END PEM 块。' : 'Client private key must be a valid PEM block.'); return }
    }
    setTLSValidationError('')
    saveTLS.mutate({ ...tlsInput, name: tlsInput.name.trim() })
  }

  return <ResourceFrame title={zh ? '认证中心' : 'Authentication Center'} action={<Button onClick={create}><Plus data-icon="inline-start" />{tab === 'git-providers' ? (zh ? '连接平台' : 'Connect platform') : (zh ? '新增凭据' : 'New credential')}</Button>}>
    <div className="flex w-full flex-col gap-5">
      <div className="flex w-full min-w-0 flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="max-w-full">
          <TabsList className="max-w-full flex-wrap justify-start gap-1 min-h-8 group-data-horizontal/tabs:h-auto">
            <TabsTrigger value="git-providers" className="flex-none"><Cloud className="size-4" />{zh ? 'Git 平台' : 'Git platforms'}</TabsTrigger>
            <TabsTrigger value="git" className="flex-none"><GitBranch className="size-4" />{zh ? 'Git 凭据' : 'Git credentials'}</TabsTrigger>
            <TabsTrigger value="registries" className="flex-none"><Server className="size-4" />{zh ? '镜像仓库' : 'Registries'}</TabsTrigger>
            <TabsTrigger value="docker-tls" className="flex-none"><ShieldCheck className="size-4" />Docker TLS</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tab === 'git-providers' ? (zh ? '搜索平台连接' : 'Search connections') : (zh ? '搜索凭据' : 'Search credentials')} className="pr-8 pl-8" />
          {search && <Button variant="ghost" size="icon-xs" aria-label={zh ? '清除搜索' : 'Clear search'} className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground" onClick={() => setSearch('')}><X className="size-3.5" /></Button>}
        </div>
      </div>
      {tab === 'git-providers' && <GitProviderManager zh={zh} search={search} nodes={nodes.data || []} createOpen={providerCreateOpen} onCreateOpenChange={setProviderCreateOpen} callbackNotice={{ connected: routeSearch.connected, error: routeSearch.provider_error }} onClearCallbackNotice={clearCallbackNotice} />}
      {tab === 'git' && <CredentialList empty={filteredGit.length === 0} zh={zh}>{filteredGit.map((row) => <CredentialRow key={row.id} zh={zh} icon={<KeyRound className="size-[18px]" />} title={row.name} detail={`${gitAuthLabel(row.auth_type, zh)}${row.username ? ` · ${row.username}` : ''}${row.fingerprint ? ` · ${row.fingerprint}` : ''}`} meta={zh ? `授权 ${row.authorized_node_ids?.length || 0} 个节点` : `${row.authorized_node_ids?.length || 0} node grants`} onEdit={() => { setEditingGit(row); setGitInput({ ...emptyGit(), name: row.name, auth_type: row.auth_type, username: row.username || '', authorized_node_ids: row.authorized_node_ids || [] }); setGitValidationError(''); saveGit.reset(); setGitOpen(true) }} onRemove={() => void removeGit(row)} />)}</CredentialList>}
      {tab === 'registries' && <CredentialList empty={filteredRegistries.length === 0} zh={zh}>{filteredRegistries.map((row) => <CredentialRow key={row.id} zh={zh} icon={<Server className="size-[18px]" />} title={row.name} detail={`${row.server_address} · ${row.auth_type === 'basic' ? (zh ? '账号密码' : 'Username/password') : 'Token'}`} meta={zh ? `授权 ${row.authorized_node_ids?.length || 0} 个节点` : `${row.authorized_node_ids?.length || 0} node grants`} onEdit={() => { setEditingRegistry(row); setRegistryInput({ ...emptyRegistry(), name: row.name, server_address: row.server_address, auth_type: row.auth_type, username: row.username || '', authorized_node_ids: row.authorized_node_ids || [] }); setRegistryValidationError(''); saveRegistry.reset(); setRegistryOpen(true) }} onRemove={() => void removeRegistry(row)} />)}</CredentialList>}
      {tab === 'docker-tls' && <CredentialList empty={filteredTLS.length === 0} zh={zh}>{filteredTLS.map((row) => <CredentialRow key={row.id} zh={zh} icon={<ShieldCheck className="size-[18px]" />} title={row.name} detail={row.fingerprint} meta={zh ? `授权 ${row.authorized_node_ids.length} 个节点` : `${row.authorized_node_ids.length} node grants`} onEdit={() => { setEditingTLS(row); setTLSInput({ ...emptyTLS(), name: row.name, authorized_node_ids: row.authorized_node_ids }); setTLSValidationError(''); saveTLS.reset(); setTLSOpen(true) }} onRemove={() => void removeTLS(row)} />)}</CredentialList>}
      {gitOpen && <GitEditor zh={zh} nodes={nodes.data || []} editing={editingGit} input={gitInput} setInput={(next) => { setGitValidationError(''); setGitInput(next) }} close={() => setGitOpen(false)} submit={submitGit} error={gitValidationError || saveGit.error?.message} pending={saveGit.isPending} />}
      {registryOpen && <RegistryEditor zh={zh} nodes={nodes.data || []} editing={editingRegistry} input={registryInput} setInput={(next) => { setRegistryValidationError(''); setRegistryInput(next) }} close={() => setRegistryOpen(false)} submit={submitRegistry} error={registryValidationError || saveRegistry.error?.message} pending={saveRegistry.isPending} />}
      {tlsOpen && <TLSEditor zh={zh} nodes={nodes.data || []} editing={editingTLS} input={tlsInput} setInput={(next) => { setTLSValidationError(''); setTLSInput(next) }} close={() => setTLSOpen(false)} submit={submitTLS} error={tlsValidationError || saveTLS.error?.message} pending={saveTLS.isPending} />}
    </div>
  </ResourceFrame>
}

function CredentialList({ empty, zh, children }: { empty: boolean; zh: boolean; children: ReactNode }) {
  const pagination = useListPagination(Children.toArray(children))
  return empty ? <EmptyHint icon={<ShieldCheck className="size-6" />} title={zh ? '暂无匹配的凭据' : 'No matching credentials'} /> : <><ListShell><ul className="flex w-full flex-col space-y-1 text-sm">{pagination.items}</ul></ListShell><ListPagination {...pagination} zh={zh} /></>
}
function EmptyHint({ icon, title }: { icon: ReactNode; title: string }) { return <div className="flex w-full flex-col items-center gap-1.5 rounded-lg bg-surface py-10 text-center"><span className="text-muted-foreground">{icon}</span><p className="text-sm font-medium">{title}</p></div> }
function CredentialRow({ zh, icon, title, detail, meta, onEdit, onRemove }: { zh: boolean; icon: ReactNode; title: string; detail: string; meta: string; onEdit: () => void; onRemove: () => void }) {
  return <li className="flex items-center gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-surface/80">
    <span className="shrink-0 text-muted-foreground">{icon}</span>
    <div className="min-w-0 flex-1">
      <p className="truncate font-medium">{title}</p>
      <p className="truncate text-xs text-muted-foreground">{detail}</p>
    </div>
    <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{meta}</span>
    <Button variant="ghost" size="icon-sm" aria-label={zh ? '编辑' : 'Edit'} onClick={onEdit}><Pencil /></Button>
    <Button variant="ghost" size="icon-sm" aria-label={zh ? '删除' : 'Remove'} className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={onRemove}><Trash2 /></Button>
  </li>
}
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="flex flex-col gap-1.5">
    <div className="flex flex-wrap items-center gap-x-1">
      <Label>{label}</Label>
      {hint && <InlineHelp label={label}>{hint}</InlineHelp>}
    </div>
    {children}
  </div>
}
function EditorShell({ title, close, submit, error, pending, children }: { title: string; close: () => void; submit: (event: FormEvent<HTMLFormElement>) => void; error?: string; pending: boolean; children: ReactNode }) {
  const isZh = /[\u4e00-\u9fff]/.test(title)
  const saveLabel = isZh ? '保存' : 'Save'
  const cancelLabel = isZh ? '取消' : 'Cancel'
  return <Dialog open onOpenChange={(open) => { if (!open) close() }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
      <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12">
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
          {children}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
        <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 bg-surface px-4 py-3 sm:px-6">
          <Button type="button" variant="outline" disabled={pending} onClick={close}>{cancelLabel}</Button>
          <Button type="submit" disabled={pending}>{pending && <Spinner />}{saveLabel}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
const gitTypeItems: { value: GitAuthType; label: string }[] = [
  { value: 'http_token', label: 'HTTPS token' },
  { value: 'http_basic', label: 'HTTPS basic' },
  { value: 'ssh_key', label: 'SSH key' },
  { value: 'none', label: 'None' },
]
function GitEditor({ zh, nodes, editing, input, setInput, close, submit, error, pending }: { zh: boolean; nodes: DockerNode[]; editing: GitCredential | null; input: GitCredentialInput; setInput: React.Dispatch<React.SetStateAction<GitCredentialInput>>; close: () => void; submit: (event: FormEvent<HTMLFormElement>) => void; error?: string; pending: boolean }) {
  const set = <K extends keyof GitCredentialInput>(key: K, value: GitCredentialInput[K]) => setInput((current) => ({ ...current, [key]: value }))
  return <EditorShell title={editing ? (zh ? '编辑 Git 凭据' : 'Edit Git credential') : (zh ? '新增 Git 凭据' : 'New Git credential')} close={close} submit={submit} error={error} pending={pending}>
    <Field label={zh ? '名称' : 'Name'}><Input required value={input.name} onChange={(event) => set('name', event.target.value)} /></Field>
    <Field label={zh ? '认证类型' : 'Authentication type'}>
      <Select items={gitTypeItems} value={input.auth_type} onValueChange={(value) => set('auth_type', value as GitAuthType)}>
        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{gitTypeItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>
    {(input.auth_type === 'http_token' || input.auth_type === 'http_basic') && <>
      <Field label={input.auth_type === 'http_basic' ? (zh ? '用户名' : 'Username') : (zh ? '用户名（可选）' : 'Username (optional)')}><Input value={input.username} onChange={(event) => set('username', event.target.value)} /></Field>
      <Field label={input.auth_type === 'http_token' ? 'Token' : (zh ? '密码' : 'Password')} hint={editing ? (zh ? '留空保留原值' : 'Leave empty to preserve') : undefined}>
        <Input type="password" autoComplete="new-password" value={input.secret} onChange={(event) => set('secret', event.target.value)} />
      </Field>
    </>}
    {input.auth_type === 'ssh_key' && <>
      <Field label={zh ? 'SSH 私钥' : 'SSH private key'} hint={editing ? (zh ? '留空保留原值' : 'Leave empty to preserve') : undefined}><Textarea rows={5} value={input.private_key} onChange={(event) => set('private_key', event.target.value)} /></Field>
      <Field label="known_hosts"><Textarea rows={4} value={input.known_hosts} onChange={(event) => set('known_hosts', event.target.value)} /></Field>
      <Field label={zh ? '私钥密码（可选）' : 'Passphrase (optional)'}><Input type="password" value={input.passphrase} onChange={(event) => set('passphrase', event.target.value)} /></Field>
    </>}
    <Field label={zh ? '自定义 CA（可选）' : 'Custom CA (optional)'}><Textarea rows={4} value={input.custom_ca} onChange={(event) => set('custom_ca', event.target.value)} /></Field>
    <NodeGrantSelector zh={zh} nodes={nodes} value={input.authorized_node_ids || []} onChange={(value) => set('authorized_node_ids', value)} />
  </EditorShell>
}

function RegistryEditor({ zh, nodes, editing, input, setInput, close, submit, error, pending }: { zh: boolean; nodes: DockerNode[]; editing: RegistryCredential | null; input: RegistryInput; setInput: React.Dispatch<React.SetStateAction<RegistryInput>>; close: () => void; submit: (event: FormEvent<HTMLFormElement>) => void; error?: string; pending: boolean }) {
  const set = <K extends keyof RegistryInput>(key: K, value: RegistryInput[K]) => setInput((current) => ({ ...current, [key]: value }))
  const authTypes = [{value:'basic',label:zh ? '用户名 + 密码／访问令牌' : 'Username + password / access token'},{value:'token',label:zh ? 'Docker 身份令牌' : 'Docker identity token'}]
  return <EditorShell title={editing ? (zh ? '编辑镜像仓库凭据' : 'Edit registry credential') : (zh ? '新增镜像仓库凭据' : 'New registry credential')} close={close} submit={submit} error={error} pending={pending}>
    <Field label={zh ? '名称' : 'Name'}><Input aria-label={zh ? '名称' : 'Name'} required value={input.name} onChange={(event) => set('name', event.target.value)} /></Field>
    <Field label={zh ? '仓库地址' : 'Registry address'} hint="host[:port]"><Input aria-label={zh ? '仓库地址' : 'Registry address'} required value={input.server_address} onChange={(event) => set('server_address', event.target.value)} placeholder="registry.example.com:5000" /></Field>
    <Field label={zh ? '认证类型' : 'Authentication type'} hint={zh ? '访问令牌通常填在密码栏；Docker 身份令牌使用单独的选项。CNB 用户名填 cnb。' : 'Most access tokens go in the password field. Choose the separate option for Docker identity tokens. For CNB, use cnb as the username.'}>
      <Select items={authTypes} value={input.auth_type} onValueChange={(value) => set('auth_type', value as RegistryAuthType)}>
        <SelectTrigger aria-label={zh ? '认证类型' : 'Authentication type'} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {authTypes.map(item=><SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
    {input.auth_type === 'basic' && <Field label={zh ? '用户名' : 'Username'}><Input aria-label={zh ? '用户名' : 'Username'} value={input.username} onChange={(event) => set('username', event.target.value)} /></Field>}
    <Field label={input.auth_type === 'basic' ? (zh ? '密码或访问令牌' : 'Password or access token') : (zh ? 'Docker 身份令牌' : 'Docker identity token')} hint={editing ? (zh ? '认证方式不变时，留空保留原值' : 'Leave empty to preserve when authentication type is unchanged') : undefined}>
      <Input aria-label={input.auth_type === 'basic' ? (zh ? '密码或访问令牌' : 'Password or access token') : (zh ? 'Docker 身份令牌' : 'Docker identity token')} type="password" autoComplete="new-password" value={input.secret} onChange={(event) => set('secret', event.target.value)} />
    </Field>
    <NodeGrantSelector zh={zh} nodes={nodes} value={input.authorized_node_ids} onChange={(value) => set('authorized_node_ids', value)} />
  </EditorShell>
}

function TLSEditor({ zh, nodes, editing, input, setInput, close, submit, error, pending }: { zh: boolean; nodes: DockerNode[]; editing: TLSCredential | null; input: TLSInput; setInput: React.Dispatch<React.SetStateAction<TLSInput>>; close: () => void; submit: (event: FormEvent<HTMLFormElement>) => void; error?: string; pending: boolean }) {
  const set = <K extends keyof TLSInput>(key: K, value: TLSInput[K]) => setInput((current) => ({ ...current, [key]: value }))
  const preserve = editing ? (zh ? '留空保留原值' : 'Leave all empty to preserve') : undefined
  return <EditorShell title={editing ? (zh ? '编辑 Docker TLS 凭据' : 'Edit Docker TLS credential') : (zh ? '新增 Docker TLS 凭据' : 'New Docker TLS credential')} close={close} submit={submit} error={error} pending={pending}>
    <Field label={zh ? '名称' : 'Name'}><Input required value={input.name} onChange={(event) => set('name', event.target.value)} /></Field>
    <Field label="CA PEM" hint={preserve}><Textarea rows={5} value={input.ca} onChange={(event) => set('ca', event.target.value)} /></Field>
    <Field label={zh ? '客户端证书 PEM' : 'Client certificate PEM'} hint={preserve}><Textarea rows={5} value={input.certificate} onChange={(event) => set('certificate', event.target.value)} /></Field>
    <Field label={zh ? '客户端私钥 PEM' : 'Client private key PEM'} hint={preserve}><Textarea rows={5} value={input.private_key} onChange={(event) => set('private_key', event.target.value)} /></Field>
    <NodeGrantSelector zh={zh} nodes={nodes} value={input.authorized_node_ids} onChange={(value) => set('authorized_node_ids', value)} />
  </EditorShell>
}

function NodeGrantSelector({ zh, nodes, value, onChange }: { zh: boolean; nodes: DockerNode[]; value: string[]; onChange: (value: string[]) => void }) {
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
function gitAuthLabel(value: GitAuthType, zh: boolean) { if (value === 'http_token') return 'HTTPS token'; if (value === 'http_basic') return zh ? 'HTTPS 用户名/密码' : 'HTTPS basic'; if (value === 'ssh_key') return 'SSH key'; return zh ? '无需认证' : 'No authentication' }
