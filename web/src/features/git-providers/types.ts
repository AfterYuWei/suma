export type GitProviderType = 'github' | 'gitlab' | 'cnb'

export interface GitProviderConnection {
  id: number
  provider_type: GitProviderType
  name: string
  app_record_id?: number
  base_url: string
  allow_private: boolean
  installation_id?: number
  external_account_id?: string
  external_account_login?: string
  external_account_type?: string
  token_fingerprint?: string
  status: 'connected' | 'error' | string
  last_error?: string
  last_verified_at?: string
  last_used_at?: string
  created_at: string
  updated_at: string
  authorized_node_ids: string[]
  used_by: number
  app_slug?: string
  app_html_url?: string
  has_custom_ca: boolean
}

export interface GitProviderBrief {
  id: number
  provider_type: GitProviderType
  name: string
  account_login?: string
  base_url?: string
  status: string
}

export interface TokenConnectionInput {
  provider_type: 'gitlab' | 'cnb'
  name: string
  base_url: string
  token: string
  allow_private: boolean
  custom_ca: string
  authorized_node_ids: string[]
}

export interface ConnectionUpdateInput {
  name: string
  base_url?: string
  token?: string
  allow_private?: boolean
  custom_ca?: string
  authorized_node_ids: string[]
}

export interface ManifestStartInput {
  name?: string
  target_org?: string
  authorized_node_ids?: string[]
}

export interface ManifestStartResult {
  action_url: string
  manifest: string
}

export interface RemoteRepository {
  id: string
  name: string
  full_name: string
  namespace: string
  clone_url: string
  web_url?: string
  default_branch: string
  private: boolean
  archived: boolean
  description?: string
  updated_at?: string
}

export interface RepoPage {
  items: RemoteRepository[]
  page: number
  per_page: number
  has_more: boolean
  total?: number
}

export interface RemoteCommit {
  sha: string
  short_sha: string
  title: string
  author?: string
  authored_at?: string
}

export interface RepoRefList {
  default_branch: string
  branches: string[]
  tags: string[]
  commits?: RemoteCommit[]
}

export interface ComposeDiscovery {
  compose_files: string[]
  environment_files: string[]
  truncated: boolean
}

export interface RemoteFileContent {
  path: string
  ref?: string
  content: string
  truncated: boolean
}

export function providerLabel(type: GitProviderType, zh: boolean): string {
  if (type === 'github') return 'GitHub'
  if (type === 'gitlab') return zh ? 'GitLab' : 'GitLab'
  return 'CNB'
}

export function formatProviderConnectionLabel(
  conn: Pick<GitProviderConnection, 'name' | 'provider_type' | 'external_account_login'>,
  zh: boolean,
): string {
  const name = conn.name.trim() || providerLabel(conn.provider_type, zh)
  const login = conn.external_account_login?.trim()
  return login ? `${name} · @${login}` : name
}

export function gitlabTokenPrefillURL(baseURL: string): string {
  const clean = (baseURL.trim() || 'https://gitlab.com').replace(/\/+$/, '')
  return `${clean}/-/user_settings/personal_access_tokens?name=SUMA+GitOps&scopes=read_api,read_repository`
}

export function suggestDeliveryProjectName(repoName: string): string {
  const normalized = repoName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, 128)
  return normalized
}

export function providerErrorText(code: string, zh: boolean): string {
  switch (code) {
    case 'auth_required':
      return zh ? '登录状态已失效，请重新登录后再完成 GitHub 授权。' : 'Your session expired. Sign in again before completing GitHub authorization.'
    case 'state_invalid':
      return zh ? '授权会话已过期或已被使用，请重新发起连接。' : 'Authorization session expired or was already used. Start again.'
    case 'install_cancelled':
      return zh ? '未完成 GitHub App 仓库安装授权。' : 'GitHub App installation was not completed.'
    case 'manifest_failed':
      return zh ? '创建 GitHub App 失败，请确认控制端可出站访问 api.github.com。' : 'Failed to create the GitHub App. Verify outbound access to api.github.com.'
    default:
      return zh ? 'GitHub 授权未能完成，请重试。' : 'GitHub authorization did not complete. Please try again.'
  }
}
