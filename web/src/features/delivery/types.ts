import type { GitProviderBrief } from '../git-providers/types'

export type GitRefType = 'branch' | 'tag' | 'commit'
export type ReconcileMode = 'observe' | 'manual' | 'auto'
export type GitAuthType = 'none' | 'http_token' | 'http_basic' | 'ssh_key'

export interface DeliveryProject {
  automation_version?: number
	automation_enabled: boolean
  id: number
  name: string
  deployment_name?: string
  configured: boolean
  repository_url?: string
  git_ref?: string
  desired_commit?: string
  observed_commit?: string
  active_release_id?: number
  created_at: string
  updated_at: string
	node_ids: string[]
  latest_publication?: PublicationSummary
}

export interface GitRepositoryConfiguration {
  clone_url: string
  ref_type: GitRefType
  ref: string
  remote_repo_id?: string
  remote_repo_full_name?: string
  authentication: GitAuthentication
  compose_files: string[]
  environment_file: string
  environment_files?: string[]
}

export interface GitConnectionInput {
  repository: Pick<GitRepositoryConfiguration, 'clone_url' | 'ref_type' | 'ref' | 'authentication'>
  node_ids: string[]
}

export type PublicationSummary = { id: number; status: string; commit_sha: string }
export type DeliveryRuntimeSummary = { total: number; known: number; healthy: number; unpublished: number; degraded: boolean }

export interface GitConnectionResult {
  commit_sha?: string
  ref_checked: boolean
}

export type GitCredentialSource = 'none' | 'center' | 'project' | 'provider'
export interface GitAuthentication {
  source: GitCredentialSource
  credential_id?: number
  connection_id?: number
  credential?: GitCredentialInput
  summary?: Pick<GitCredential, 'name' | 'auth_type' | 'username' | 'fingerprint'>
  provider_summary?: GitProviderBrief
  save_to_center?: boolean
}

export interface CDEnvironmentVariable {
  name: string
  value?: string
  has_value?: boolean
}

export interface CDConfiguration {
	initial_application_required?: boolean
  automation_version?: number
  environment?: CDEnvironmentVariable[]
	automation_enabled: boolean
  timer_enabled?: boolean
  next_run_at?: string
  last_run_at?: string
  last_trigger_error?: string
  configured: boolean
  repository: GitRepositoryConfiguration
  reconcile_mode: ReconcileMode
  sync_interval_seconds: number
  desired_commit: string
  observed_commit: string
  active_release_id?: number
  auto_rollback: boolean
  deployment_timeout: number
  webhook_enabled: boolean
  webhook_id?: string
  webhook_secret?: string
	node_ids: string[]
	registry_credential_ids: number[]
}

export interface CDConfigureInput {
  expected_automation_version?: number
  environment?: CDEnvironmentVariable[]
	automation_enabled: boolean
  timer_enabled?: boolean
  repository: GitRepositoryConfiguration
  reconcile_mode: ReconcileMode
  sync_interval_seconds: number
  auto_rollback: boolean
  deployment_timeout: number
  webhook_enabled: boolean
  webhook_secret: string
	node_ids: string[]
	registry_credential_ids: number[]
}

export interface CreatedDeliveryProject extends DeliveryProject {
  configuration: CDConfiguration
}

export interface CDDrift {
  drifted: boolean
  status: 'healthy' | 'degraded' | 'unknown'
  desired_commit: string
  observed_commit: string
  active_commit: string
  active_release_id?: number
  reason?: string
  reason_code?: string
  runtime_healthy: boolean
  checked_at: string
  nodes: CDNodeDrift[]
}

export interface CDNodeDrift {
	runtime_available?: boolean
	runtime_healthy?: boolean
	health_checks?: number
	runtime_containers?: number
  node_id: string
  node_name: string
  status: 'healthy' | 'degraded' | 'unknown'
  drifted: boolean
  active_release_id?: number
  active_commit?: string
  reason_code?: string
  reason?: string
  health_summary?: string
  checked_at: string
}

export interface DeliveryDeploymentAttempt {
  id: number
  deployment_id: number
  operation: 'deploy' | 'retry' | 'manual_rollback' | 'auto_rollback' | 'rollback_failed'
  target_release_id: number
  task_id?: string
  status: string
  failure_reason?: string
  health_summary?: string
  started_at?: string
  finished_at?: string
  created_at: string
  progress?: number
  message?: string
}

export interface DeliveryRelease {
  latest_record_id?: number
  id: number
  project_id: number
  repository_url: string
  git_ref: string
  commit_sha: string
  commit_message: string
  commit_author: string
  config_hash: string
  image_references: string
  task_id?: string
  status: string
  trigger_type: string
  trigger_actor: string
  previous_release_id?: number
  compose_files: string
  approved_by?: number
  approved_by_name?: string
  approved_at?: string
  started_at?: string
  finished_at?: string
  failure_reason?: string
  health_summary?: string
  created_at: string
  updated_at: string
  deployments?: { id: number; node_id: string; node_name: string; task_id?: string; status: string; previous_release_id?: number; failure_reason?: string; rollback_result?: string; health_summary?: string; started_at?: string; finished_at?: string; progress?: number; message?: string; attempts?: DeliveryDeploymentAttempt[] }[]
  remediation: {
    source_record_id?: number
    retry_failed_node_ids: string[]
    rollback_failed_node_ids: string[]
  }
}

export interface GitCredential {
  id: number
  name: string
  auth_type: GitAuthType
  username?: string
  fingerprint?: string
  created_at: string
  updated_at: string
  last_used_at?: string
  used_by: number
	authorized_node_ids: string[]
}

export interface GitCredentialInput {
  name: string
  auth_type: GitAuthType
  username: string
  secret: string
  private_key: string
  passphrase: string
  known_hosts: string
  custom_ca: string
  fingerprint?: string
	authorized_node_ids?: string[]
}

export const defaultRepository = (): GitRepositoryConfiguration => ({
  clone_url: '',
  ref_type: 'branch',
  ref: 'main',
  authentication: { source: 'none' },
  compose_files: ['compose.yml'],
  environment_file: '',
  environment_files: [],
})

export function repositoryEnvironmentFiles(
  repository?: Pick<GitRepositoryConfiguration, 'environment_file' | 'environment_files'>,
): string[] {
  if (!repository) return []
  if (Array.isArray(repository.environment_files) && repository.environment_files.length > 0) {
    return repository.environment_files.map((item) => item.trim()).filter(Boolean)
  }
  const single = repository.environment_file?.trim() || ''
  return single ? [single] : []
}

export function normalizedCDConfiguration(configuration: CDConfiguration): CDConfiguration {
  const envFiles = repositoryEnvironmentFiles(configuration.repository)
  return {
    ...configuration,
    environment: configuration.environment ?? [],
    automation_enabled: configuration.automation_enabled !== false,
    timer_enabled: configuration.timer_enabled !== false,
    repository: {
      ...defaultRepository(),
      ...configuration.repository,
      authentication: configuration.repository?.authentication || { source: 'none' },
      compose_files: configuration.repository?.compose_files?.length ? configuration.repository.compose_files : ['compose.yml'],
      environment_file: envFiles[0] ?? '',
      environment_files: envFiles,
    },
    reconcile_mode: configuration.reconcile_mode || 'manual',
    sync_interval_seconds: configuration.sync_interval_seconds || 300,
    deployment_timeout: configuration.deployment_timeout || 120,
	node_ids: configuration.node_ids ?? ['local'],
	registry_credential_ids: configuration.registry_credential_ids || [],
  }
}

export function shortCommit(value?: string) {
  return value ? value.slice(0, 8) : '—'
}

export function reconcileModeLabel(mode: ReconcileMode, zh: boolean) {
  if (mode === 'auto') return zh ? '自动发布' : 'Automatic publishing'
  if (mode === 'observe') return zh ? '仅检查' : 'Checks only'
  return zh ? '手动确认' : 'Manual confirmation'
}

export function formatPollInterval(seconds: number, zh: boolean) {
  if (seconds % 3600 === 0 && seconds >= 3600) {
    const hours = seconds / 3600
    return zh ? `每 ${hours} 小时` : `Every ${hours}h`
  }
  if (seconds % 60 === 0 && seconds >= 60) {
    const minutes = seconds / 60
    return zh ? `每 ${minutes} 分钟` : `Every ${minutes}m`
  }
  return zh ? `每 ${seconds} 秒` : `Every ${seconds}s`
}

export function parseStringList(value?: string) {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function repositoryName(value: string) {
  const clean = value.replace(/\.git$/, '').replace(/\/$/, '')
  const separator = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf(':'))
  return separator >= 0 ? clean.slice(separator + 1) : clean
}

export interface DeliveryRecord {
	images_pinned?: boolean
  id: number
  project_id: number
  release_id: number
  source_record_id?: number
  legacy_release_id?: number
  operation: 'deploy' | 'retry' | 'manual_rollback' | 'auto_rollback' | 'rollback_failed'
  actor_name: string
  trigger_type: string
  task_id?: string
  status: string
  failure_reason?: string
  health_summary?: string
  snapshot_complete: boolean
  snapshot_note?: string
  config_hash: string
  image_references: string
  compose_files: string
  environment_file: string
  environment_files?: string
  environment: CDEnvironmentVariable[]
  node_ids: string[]
  registry_credential_ids: number[]
  git_credential_id?: number
  deployment_timeout: number
  auto_rollback: boolean
  commit_sha: string
  commit_message: string
  started_at?: string
  finished_at?: string
  created_at: string
  attempts: (DeliveryDeploymentAttempt & { node_id: string; node_name: string; previous_record_id?: number; target_record_id?: number })[]
}
export interface DeliveryRecordPage {
  items: DeliveryRecord[]
  total: number
  page: number
  page_size: number
  counts: Record<string, number>
}

export function recordEnvironmentFiles(record: Pick<DeliveryRecord, 'environment_file' | 'environment_files'>): string[] {
  const parsed = parseStringList(record.environment_files).map((item) => item.trim()).filter(Boolean)
  if (parsed.length > 0) return parsed
  const single = record.environment_file?.trim() || ''
  return single ? [single] : []
}

export function recordOperationLabel(operation: string, zh: boolean) {
  const labels: Record<string, [string, string]> = { check: ['检查', 'Check'], deploy: ['发布', 'Deploy'], retry: ['重试', 'Retry'], manual_rollback: ['回滚', 'Roll back'], auto_rollback: ['自动回滚', 'Automatic rollback'], rollback_failed: ['失败节点回滚', 'Roll back failed nodes'], start: ['启动', 'Start'], stop: ['停止', 'Stop'], restart: ['重启', 'Restart'], detach: ['转为手动', 'Return to manual'] }
  return labels[operation]?.[zh ? 0 : 1] || operation
}

export interface DeliveryHistoryRecord {
  id: string
  source: 'continuous_delivery' | 'project_cd'
  record_id: number
  project_name: string
  project_id: number
  release_id?: number
  node_id?: string
  node_name?: string
  node_exists: boolean
  node_ids: string[]
  operation: string
  status: string
  actor_name: string
  task_id: string
  source_record_id?: number
  commit_sha: string
  config_hash: string
  failure_reason: string
  created_at: string
  finished_at?: string
}

export interface DeliveryHistoryPage {
  items: DeliveryHistoryRecord[]
  total: number
  page: number
  page_size: number
}

export function publicationFailed(status: string | undefined) {
  return status === 'failed' || status === 'partial_failed' || status === 'interrupted' || status === 'rollback_failed'
}

export function publicationRunning(status: string | undefined) {
  return status !== undefined && ['pending', 'running', 'validating', 'pulling', 'deploying', 'verifying', 'rolling_back'].includes(status)
}

export function summarizeRuntime(nodes: CDDrift['nodes']): DeliveryRuntimeSummary {
  let known = 0, healthy = 0, unpublished = 0
  let degraded = false
  for (const node of nodes) {
    if (node.runtime_available) {
      known++
      if (node.runtime_healthy) healthy++
      degraded ||= node.drifted || !node.runtime_healthy
    } else if (node.reason_code === 'no_active_release') {
      unpublished++
    }
  }
  return { total: nodes.length, known, healthy, unpublished, degraded }
}
