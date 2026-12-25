import {mockReleasePlans, mockPlanNode} from './mock-release-plans'
import type {ProjectCDConfiguration,ProjectCDRecord} from '../features/project-cd/queries'
import { createMonitoringMock } from '../features/monitoring/mock'
import type { Instance } from '../features/monitoring/types'
import { mockNotifications, persistMockNotifications } from '../features/notifications/mock'
import { validTimeZone } from './date-time'
import { operationsDemo, demoProjectLogStream } from './mock-operations'
import type { LogEvent } from '../features/project-logs/types'
import { composeProblems, configKeys, configValue } from '../features/compose/document'
import { createMockCleanup } from './mock-cleanup'
import { createMockTaskCenter } from './mock-task-center'
import { configuration as cleanupConfiguration, type Policy as CleanupPolicy } from '../features/cleanup/types'
import type { TaskRecord } from '../features/task-center/types'
import type { User } from '../features/auth/types'
import type { Project, ProjectSummary, ProjectTakeoverDraft, ShadowAssessment, ShadowPreviewSession, ShadowPreviewStatus } from '../features/compose/types'
import type { ContainerDetail, ContainerDiagnostics, ContainerMetrics, ContainerSummary } from '../features/containers/types'
import { containerCreateRequest, type ContainerCreateDraft, type CreateContainerRequest } from '../features/containers/create'
import type { GitProviderConnection, RemoteRepository } from '../features/git-providers/types'
import type { CDConfiguration, CDConfigureInput, CDDrift, DeliveryProject, DeliveryRecord, DeliveryRelease, DeliveryHistoryRecord, GitCredential } from '../features/delivery/types'
import type { DockerNode, NodeGroup } from './nodes'
import { ApiError, type DemoCredentials, type DemoStream } from './api'

export const demoCredentials: DemoCredentials = { username: 'admin', password: 'admin123' }

const now = '2026-08-29T08:30:00.000Z'
const earlier = '2026-08-29T07:42:00.000Z'
const sessionKey = 'suma-demo-session'
const fleetOverviewRefreshSeconds = 10
let fleetOverviewTick = 0
const demoFileTrees = new Map<string, Map<string, { type: 'file' | 'directory'; content: string }>>()
const demoFileHistory = new Map<string, { id: number; content: string; created_at: string; baseline: boolean }[]>()
const demoFileHash = (value: string) => `demo-${value.length}-${value.split('').reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0)}`

const user: User = { id: 1, username: 'admin', nickname: 'Demo Admin', email: 'admin@suma.demo', has_avatar: false, two_factor_enabled: false }
let demoRecoveryCodesRemaining = 0

const nodes: DockerNode[] = [
  { id: 'local', name: 'homelab-01', connection_type: 'unix', endpoint: 'unix:///var/run/docker.sock', tls_mode: 'disabled', enabled: true, engine_id: 'engine-homelab', engine_version: '28.3.3', status: 'online', last_latency_ms: 12, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 2] },
  { id: 'edge-hk', name: 'edge-hk', connection_type: 'tcp', endpoint: 'tcp://10.20.0.8:2376', tls_mode: 'required', tls_credential_id: 1, enabled: true, engine_id: 'engine-edge-hk', engine_version: '28.3.3', status: 'online', last_latency_ms: 46, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 3, 4] },
  { id: 'nas-prod', name: 'nas-prod', connection_type: 'unix', endpoint: 'unix:///var/run/docker.sock', tls_mode: 'disabled', enabled: true, engine_id: 'engine-nas-prod', engine_version: '27.5.1', status: 'online', last_latency_ms: 21, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 2] },
  { id: 'agent-tokyo', name: 'tokyo-agent', connection_type: 'agent', endpoint: 'agent://agent-tokyo', tls_mode: 'disabled', enabled: true, engine_id: 'engine-tokyo-agent', engine_version: '28.3.3', status: 'online', agent_version: '0.1.2', agent_connected_at: earlier, last_latency_ms: 68, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 3, 4] },
  { id: 'agent-sg', name: 'sg-worker', connection_type: 'agent', endpoint: 'agent://agent-sg', tls_mode: 'disabled', enabled: true, engine_id: 'engine-sg-worker', engine_version: '28.2.0', status: 'online', agent_version: '0.1.2', agent_connected_at: earlier, last_latency_ms: 82, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 3, 4] },
  { id: 'tcp-staging', name: 'staging-vps', connection_type: 'tcp', endpoint: 'tcp://100.64.0.19:2375', tls_mode: 'disabled', enabled: true, engine_id: 'engine-staging-vps', engine_version: '28.1.1', status: 'online', last_latency_ms: 35, last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 4] },
  { id: 'agent-eu', name: 'eu-backup', connection_type: 'agent', endpoint: 'agent://agent-eu', tls_mode: 'disabled', enabled: true, engine_id: 'engine-eu-backup', engine_version: '28.0.4', status: 'offline', agent_version: '0.1.2', agent_connected_at: earlier, last_error: 'Agent disconnected', last_checked_at: now, created_at: earlier, updated_at: now, group_ids: [1, 4] },
  { id: 'agent-lab', name: 'lab-pairing', connection_type: 'agent', endpoint: 'agent://agent-lab', tls_mode: 'disabled', enabled: false, status: 'pairing', agent_enrollment: { node_id: 'agent-lab', expires_at: new Date(Date.now() + 8 * 60_000).toISOString() }, created_at: now, updated_at: now, group_ids: [1, 2] },
  { id: 'node-retired', name: 'archive-box', connection_type: 'tcp', endpoint: 'tcp://10.20.0.99:2376', tls_mode: 'required', tls_credential_id: 2, enabled: false, engine_id: 'engine-archive-box', engine_version: '26.1.4', status: 'offline', last_error: 'Docker node is disabled', last_checked_at: earlier, created_at: earlier, updated_at: now, group_ids: [1] },
]

const mockCleanup = createMockCleanup(nodes)

const nodeGroups: NodeGroup[] = [
  { id: 1, name: 'Default', description: 'Default node group', is_default: true, node_count: 9, created_at: earlier, updated_at: now },
  { id: 2, name: 'HomeLab', description: 'Local home infrastructure', is_default: false, node_count: 3, created_at: earlier, updated_at: now },
  { id: 3, name: 'Edge', description: 'Remote edge engines', is_default: false, node_count: 3, created_at: earlier, updated_at: now },
  { id: 4, name: 'Production', description: 'Production delivery targets', is_default: false, node_count: 5, created_at: earlier, updated_at: now },
]
const syncNodeGroupCounts = () => nodeGroups.forEach((group) => { group.node_count = nodes.filter((node) => node.group_ids.includes(group.id)).length })

const makeContainer = (id: string, name: string, image: string, state: string, cpu: number, memory: number, labels: Record<string, string>, ports: ContainerSummary['ports']): ContainerSummary => ({
  id: id.repeat(64).slice(0, 64), name, image, command: '/docker-entrypoint.sh', created: earlier, state, status: state === 'running' ? `Up 6 hours${name === 'gateway' ? ' (healthy)' : name === 'immich-server' ? ' (unhealthy)' : ''}` : 'Exited (0) 2 hours ago', ports, networks: [{ name: labels['com.docker.compose.project'] ? `${labels['com.docker.compose.project']}_default` : 'bridge', ip_address: state === 'running' ? `172.22.0.${parseInt(id, 16) + 2}` : undefined }], labels, cpu_percent: state === 'running' ? cpu : 0, memory_bytes: state === 'running' ? memory : 0, uptime_seconds: state === 'running' ? 21_840 : 0,
})

const containerMetricsEpoch = Date.now()

const containerSets: Record<string, ContainerSummary[]> = {
  local: [
    makeContainer('a', 'gateway', 'ghcr.io/afteryuwei/gateway:1.8.2', 'running', 4.7, 188_743_680, { 'com.docker.compose.project': 'gateway-prod', 'com.docker.compose.service': 'gateway' }, [{ private_port: 8080, public_port: 8080, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('b', 'gateway-db', 'postgres:17-alpine', 'running', 2.1, 386_924_544, { 'com.docker.compose.project': 'gateway-prod', 'com.docker.compose.service': 'database' }, [{ private_port: 5432, type: 'tcp' }]),
    makeContainer('c', 'immich-server', 'ghcr.io/immich-app/immich-server:v1.138.0', 'running', 12.8, 1_126_400_000, { 'com.docker.compose.project': 'media-stack', 'com.docker.compose.service': 'server' }, [{ private_port: 2283, public_port: 2283, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('d', 'redis-cache', 'redis:8-alpine', 'running', 0.8, 73_400_320, { 'com.docker.compose.project': 'media-stack', 'com.docker.compose.service': 'redis' }, [{ private_port: 6379, type: 'tcp' }]),
    makeContainer('e', 'legacy-worker', 'ghcr.io/example/worker:2026.07', 'exited', 0, 0, { 'com.docker.compose.project': 'legacy-tools', 'com.docker.compose.service': 'worker' }, []),
    makeContainer('8', 'edge-portal-web', 'ghcr.io/suma-demo/edge-portal:2.3.0', 'running', 3.4, 152_043_520, { 'com.docker.compose.project': 'edge-portal', 'com.docker.compose.service': 'web' }, [{ private_port: 8080, public_port: 8090, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('9', 'edge-portal-api', 'ghcr.io/suma-demo/edge-portal-api:2.3.0', 'running', 5.2, 214_958_080, { 'com.docker.compose.project': 'edge-portal', 'com.docker.compose.service': 'api' }, [{ private_port: 3000, type: 'tcp' }]),
    makeContainer('0', 'obs-prometheus', 'prom/prometheus:v3.2.1', 'running', 2.9, 318_767_104, { 'com.docker.compose.project': 'observability-stack', 'com.docker.compose.service': 'prometheus' }, [{ private_port: 9090, public_port: 9090, type: 'tcp', ip: '127.0.0.1' }]),
  ],
  'edge-hk': [
    makeContainer('f', 'edge-proxy', 'caddy:2.10-alpine', 'running', 3.2, 96_468_992, { 'com.docker.compose.project': 'edge-stack', 'com.docker.compose.service': 'proxy' }, [{ private_port: 443, public_port: 443, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('1', 'edge-api', 'ghcr.io/afteryuwei/api:2.4.1', 'running', 8.6, 244_318_208, { 'com.docker.compose.project': 'edge-stack', 'com.docker.compose.service': 'api' }, [{ private_port: 3000, type: 'tcp' }]),
    makeContainer('2', 'uptime-agentless', 'louislam/uptime-kuma:1', 'running', 1.4, 164_626_432, {}, [{ private_port: 3001, public_port: 3001, type: 'tcp', ip: '127.0.0.1' }]),
    makeContainer('3', 'old-proxy', 'nginx:1.27-alpine', 'exited', 0, 0, {}, []),
    makeContainer('8', 'edge-portal-web', 'ghcr.io/suma-demo/edge-portal:2.3.0', 'running', 2.8, 146_800_640, { 'com.docker.compose.project': 'edge-portal', 'com.docker.compose.service': 'web' }, [{ private_port: 8080, public_port: 8090, type: 'tcp', ip: '0.0.0.0' }]),
  ],
  'nas-prod': [
    makeContainer('4', 'media-indexer', 'ghcr.io/example/indexer:4.2', 'running', 7.4, 534_773_760, { 'com.docker.compose.project': 'media-stack', 'com.docker.compose.service': 'indexer' }, []),
    makeContainer('5', 'minio', 'minio/minio:RELEASE.2026-08-13', 'running', 3.9, 427_819_008, { 'com.docker.compose.project': 'storage-stack', 'com.docker.compose.service': 'minio' }, [{ private_port: 9000, public_port: 9000, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('6', 'backup-index', 'postgres:17-alpine', 'running', 1.7, 293_601_280, { 'com.docker.compose.project': 'storage-stack', 'com.docker.compose.service': 'database' }, [{ private_port: 5432, type: 'tcp' }]),
    makeContainer('7', 'transcoder', 'ghcr.io/example/transcoder:6.1', 'exited', 0, 0, { 'com.docker.compose.project': 'media-stack', 'com.docker.compose.service': 'transcoder' }, []),
  ],
  'agent-tokyo': [
    makeContainer('a1', 'edge-portal-web', 'ghcr.io/suma-demo/edge-portal:2.3.0', 'running', 4.1, 161_480_704, { 'com.docker.compose.project': 'edge-portal', 'com.docker.compose.service': 'web' }, [{ private_port: 8080, public_port: 8090, type: 'tcp', ip: '0.0.0.0' }]),
    makeContainer('a2', 'edge-portal-api', 'ghcr.io/suma-demo/edge-portal-api:2.3.0', 'running', 6.3, 230_686_720, { 'com.docker.compose.project': 'edge-portal', 'com.docker.compose.service': 'api' }, [{ private_port: 3000, type: 'tcp' }]),
    makeContainer('a3', 'tokyo-caddy', 'caddy:2.10-alpine', 'running', 1.9, 88_080_384, {}, [{ private_port: 443, public_port: 443, type: 'tcp', ip: '0.0.0.0' }]),
  ],
  'agent-sg': [
    makeContainer('b1', 'sg-queue-worker', 'ghcr.io/suma-demo/worker:3.1.4', 'running', 9.2, 268_435_456, { 'com.docker.compose.project': 'worker-pool', 'com.docker.compose.service': 'worker' }, []),
    makeContainer('b2', 'sg-redis', 'redis:8-alpine', 'running', 1.1, 67_108_864, { 'com.docker.compose.project': 'worker-pool', 'com.docker.compose.service': 'redis' }, [{ private_port: 6379, type: 'tcp' }]),
  ],
  'tcp-staging': [
    makeContainer('c1', 'staging-api', 'ghcr.io/suma-demo/staging-api:main', 'running', 2.4, 178_257_920, { 'com.docker.compose.project': 'staging-app', 'com.docker.compose.service': 'api' }, [{ private_port: 8080, public_port: 18080, type: 'tcp', ip: '0.0.0.0' }]),
  ],
}

const mockMonitoring = createMonitoringMock(() => Object.entries(containerSets).flatMap(([nodeID, rows], nodeIndex) => rows.map(row => ({ id: String(nodeIndex+1).padStart(4,'0')+row.id.slice(4), node_id: nodeID, engine_id: nodes.find(n=>n.id===nodeID)?.engine_id ?? ('demo-engine-'+nodeID), container_id: row.id, node_name: nodes.find(n=>n.id===nodeID)?.name ?? nodeID, name: row.name, image: row.image, project: row.labels['com.docker.compose.project'] ?? '', service: row.labels['com.docker.compose.service'] ?? '', first_seen: new Date(Date.now()-3*86400_000).toISOString(), last_seen: new Date().toISOString() } satisfies Instance))))
const projectCapabilities: ProjectSummary['capabilities'] = ['view', 'edit', 'deploy', 'stop', 'restart', 'update', 'delete', 'services', 'logs']
const projects: ProjectSummary[] = [
  { ref: { backend: 'compose', scope: { kind: 'engine', id: 'local' }, native_name: 'gateway-prod' }, backend: 'compose', scope: { kind: 'engine', id: 'local' }, node_id: 'local', name: 'gateway-prod', native_name: 'gateway-prod', managed: true, source: 'managed', capabilities: projectCapabilities, service_count: 2, instance_count: 2, status: 'running', created_at: earlier, updated_at: now },
  { ref: { backend: 'compose', scope: { kind: 'engine', id: 'local' }, native_name: 'media-stack' }, backend: 'compose', scope: { kind: 'engine', id: 'local' }, node_id: 'local', name: 'media-stack', native_name: 'media-stack', managed: true, source: 'managed', capabilities: projectCapabilities, service_count: 3, instance_count: 3, status: 'running', created_at: earlier, updated_at: now },
  { ref: { backend: 'compose', scope: { kind: 'engine', id: 'local' }, native_name: 'legacy-tools' }, backend: 'compose', scope: { kind: 'engine', id: 'local' }, node_id: 'local', name: 'legacy-tools', native_name: 'legacy-tools', managed: false, source: 'external', capabilities: ['view', 'services', 'logs', 'takeover', 'cleanup'], service_count: 1, instance_count: 1, status: 'stopped', created_at: earlier, updated_at: now },
  { ref: { backend: 'compose', scope: { kind: 'engine', id: 'local' }, native_name: 'edge-portal' }, backend: 'compose', scope: { kind: 'engine', id: 'local' }, node_id: 'local', name: 'edge-portal', native_name: 'edge-portal', delivery_project_name: 'edge-portal', managed: false, source: 'external', capabilities: ['view', 'services', 'logs'], service_count: 2, instance_count: 2, status: 'running', declared_service_names: ['web', 'api'], created_at: earlier, updated_at: now },
  { ref: { backend: 'compose', scope: { kind: 'engine', id: 'local' }, native_name: 'observability-stack' }, backend: 'compose', scope: { kind: 'engine', id: 'local' }, node_id: 'local', name: 'observability-stack', native_name: 'observability-stack', managed: true, source: 'managed', deployment_mode: 'cd', capabilities: projectCapabilities, service_count: 1, instance_count: 1, status: 'running', declared_service_names: ['prometheus'], created_at: earlier, updated_at: now },
]

for (const project of projects) if (project.managed) project.declared_service_names = [...new Set(containerSets.local.filter(row => row.labels['com.docker.compose.project'] === project.name).map(row => row.labels['com.docker.compose.service']).filter(Boolean))]

const projectConfigurations = new Map<string, Project>()
const projectCDConfigurations = new Map<string,ProjectCDConfiguration>()
const projectCDRecords = new Map<string,ProjectCDRecord[]>()
const projectCDValues = new Map<string,Record<string,string>>()
projectCDConfigurations.set('local/observability-stack', {
  configured: true,
  enabled: true,
  revision: 2,
  repository: {
    clone_url: 'https://github.com/suma-demo/observability.git',
    ref_type: 'branch',
    ref: 'main',
    remote_repo_id: 'gh-2',
    remote_repo_full_name: 'suma-demo/observability',
    authentication: { source: 'provider', connection_id: 1, summary: { name: 'GitHub (suma-demo)', auth_type: 'http_token', username: 'suma-demo' } },
    compose_files: ['compose.yml'],
    environment_file: '.env',
  },
  environment: [{ name: 'PROM_RETENTION', has_value: true }],
  registry_credential_ids: [1],
  deployment_timeout: 120,
  sync_interval_seconds: 300,
  automation_enabled: true,
  timer_enabled: true,
  reconcile_mode: 'manual',
  auto_rollback: true,
  initial_application_required: false,
  webhook_enabled: false,
  last_run_at: earlier,
  next_run_at: new Date(Date.now() + 240_000).toISOString(),
  applied: {
    id: 901,
    operation: 'apply',
    status: 'succeeded',
    task_id: 'task-obs-apply-1',
    actor: 'admin',
    revision: 2,
    commit_sha: 'b2c91a44e0f10000000000000000000000000000',
    commit_message: 'chore: upgrade prometheus v3.2.1',
    config_hash: 'obs-cfg-hash-1',
    created_at: earlier,
    failure_reason: '',
    images_pinned: true,
  },
  candidate: {
    id: 902,
    operation: 'check',
    status: 'succeeded',
    task_id: 'task-obs-check-2',
    actor: 'system',
    revision: 2,
    commit_sha: 'f91d8c22a4e70000000000000000000000000000',
    commit_message: 'feat: add node-exporter scrape job',
    config_hash: 'obs-cfg-hash-2',
    created_at: now,
    failure_reason: '',
    images_pinned: true,
  },
})
projectCDRecords.set('local/observability-stack', [
  projectCDConfigurations.get('local/observability-stack')!.candidate!,
  projectCDConfigurations.get('local/observability-stack')!.applied!,
])
projectCDValues.set('local/observability-stack', { PROM_RETENTION: '15d' })
let projectRevision = 0
const projectDetail = (row: ProjectSummary): Project => ({ ...row, path: `/srv/compose/${row.name}`, can_manage: row.managed, config_files: ['compose.yml'], services: row.service_count, containers: row.instance_count, compose: 'services:\n' + (row.declared_service_names ?? ['app']).map(name => `  ${name}:\n    image: ghcr.io/example/${row.name}:latest\n    restart: unless-stopped\n`).join(''), environment: 'APP_ENV=production\n', metadata: { origin: row.managed ? 'created' : 'takeover', claimed_at: earlier, last_deployed_at: now } })

const images = [
  { id: `sha256:${'1'.repeat(64)}`, tags: ['ghcr.io/afteryuwei/gateway:1.8.2'], digests: ['sha256:7e992d8a'], size: 186_646_528, created: earlier, containers: 1, architecture: 'amd64', os: 'linux', author: 'SUMA Demo', docker_version: '28.3.3', layers: ['sha256:base', 'sha256:app'] },
  { id: `sha256:${'2'.repeat(64)}`, tags: ['postgres:17-alpine'], digests: ['sha256:39b2c10e'], size: 274_726_912, created: earlier, containers: 2, architecture: 'amd64', os: 'linux', author: 'PostgreSQL Global Development Group', docker_version: '28.3.3', layers: ['sha256:alpine', 'sha256:postgres'] },
  { id: `sha256:${'3'.repeat(64)}`, tags: ['redis:8-alpine'], digests: ['sha256:81f11d42'], size: 58_720_256, created: earlier, containers: 1, architecture: 'amd64', os: 'linux', author: 'Redis', docker_version: '28.3.3', layers: ['sha256:alpine', 'sha256:redis'] },
  { id: `sha256:${'4'.repeat(64)}`, tags: ['caddy:2.10-alpine'], digests: ['sha256:555f73aa'], size: 72_351_744, created: earlier, containers: 0, architecture: 'amd64', os: 'linux', author: 'Caddy', docker_version: '28.3.3', layers: ['sha256:alpine', 'sha256:caddy'] },
]

const networks = [
  { id: 'network-gateway', name: 'gateway-prod_default', driver: 'bridge', scope: 'local', ipv6: false, internal: false, ipam: [{ subnet: '172.22.0.0/16', gateway: '172.22.0.1' }], containers: 2, attached_containers: [{ id: containerSets.local[0].id, name: 'gateway', ipv4_address: '172.22.0.3/16', ipv6_address: '' }, { id: containerSets.local[1].id, name: 'gateway-db', ipv4_address: '172.22.0.2/16', ipv6_address: '' }] },
  { id: 'network-media', name: 'media-stack_default', driver: 'bridge', scope: 'local', ipv6: false, internal: false, ipam: [{ subnet: '172.23.0.0/16', gateway: '172.23.0.1' }], containers: 2, attached_containers: [] },
  { id: 'network-bridge', name: 'bridge', driver: 'bridge', scope: 'local', ipv6: false, internal: false, ipam: [{ subnet: '172.17.0.0/16', gateway: '172.17.0.1' }], containers: 0, attached_containers: [] },
]

const volumes = [
  { name: 'gateway-prod_db-data', driver: 'local', mountpoint: '/var/lib/docker/volumes/gateway-prod_db-data/_data', created_at: earlier, used_by: [containerSets.local[1].id], size: 1_876_541_440 },
  { name: 'media-stack_library', driver: 'local', mountpoint: '/var/lib/docker/volumes/media-stack_library/_data', created_at: earlier, used_by: [containerSets.local[2].id], size: 6_442_450_944 },
  { name: 'old-cache', driver: 'local', mountpoint: '/var/lib/docker/volumes/old-cache/_data', created_at: earlier, used_by: [], size: 94_371_840 },
]

const tasks: TaskRecord[] = [
  { id: 'task-release-190', scope: 'control_plane', type: 'cd.deploy', name: 'Deploy edge-portal release #190', status: 'success', progress: 100, message: 'Health gate passed on 3 nodes', triggered_by: 'manual', params: { project: 'edge-portal', release_id: 190 }, result: { project: 'edge-portal', release_id: 190, record_id: 1190 }, created_at: '2026-08-29T08:22:00.000Z', finished_at: '2026-08-29T08:23:05.000Z' },
  { id: 'task-release-189', scope: 'control_plane', type: 'cd.deploy', name: 'Deploy edge-portal release #189', status: 'failed', progress: 100, message: '1/3 nodes failed health gate (tokyo-agent)', triggered_by: 'webhook', params: { project: 'edge-portal', release_id: 189 }, result: { project: 'edge-portal', release_id: 189, record_id: 1189 }, created_at: '2026-08-29T07:55:00.000Z', finished_at: '2026-08-29T07:56:40.000Z' },
  { id: 'task-release-184', scope: 'control_plane', type: 'cd.deploy', name: 'Deploy gateway-prod release #184', status: 'success', progress: 100, message: 'Health gate passed on 2 nodes', triggered_by: 'webhook', params: { project: 'gateway-prod', release_id: 184 }, result: { project: 'gateway-prod', release_id: 184, record_id: 1184 }, created_at: '2026-08-29T08:14:00.000Z', finished_at: '2026-08-29T08:15:12.000Z' },
  { id: 'task-pull-183', scope: 'node', node_id: 'local', node_name: 'homelab-01', type: 'image.pull', name: 'Pull ghcr.io/afteryuwei/gateway:1.8.2', status: 'success', progress: 100, message: 'Image pulled', triggered_by: 'manual', params: { reference: 'ghcr.io/afteryuwei/gateway:1.8.2' }, created_at: '2026-08-29T07:52:00.000Z', finished_at: '2026-08-29T07:52:40.000Z' },
  { id: 'task-pull-failed', scope: 'node', node_id: 'agent-tokyo', node_name: 'tokyo-agent', type: 'image.pull', name: 'Pull registry.cn-hangzhou.aliyuncs.com/team/api:2.4', status: 'failed', progress: 100, message: 'unauthorized: registry credential not granted to node', triggered_by: 'manual', params: { reference: 'registry.cn-hangzhou.aliyuncs.com/team/api:2.4' }, created_at: '2026-08-29T07:45:00.000Z', finished_at: '2026-08-29T07:45:08.000Z' },
  { id: 'task-prune-182', scope: 'node', node_id: 'local', node_name: 'homelab-01', type: 'system.cleanup', name: 'Docker system prune', status: 'success', progress: 100, message: 'Reclaimed 768 MB', triggered_by: 'manual', created_at: '2026-08-28T22:30:00.000Z', finished_at: '2026-08-28T22:30:18.000Z' },
]
const createdContainerIDs = new Map<string, string>()
const createdContainerDetails = new Map<string, ContainerDetail>()

const audits = [
  { id: 18, scope: 'node', node_id: 'local', node_name: 'homelab-01', user_id: 1, action: 'container.restart', resource_type: 'container', resource_name: containerSets.local[0].id, ip: '192.168.1.36', result: 'success', created_at: '2026-08-29T08:25:00.000Z' },
  { id: 17, scope: 'node', node_id: 'local', node_name: 'homelab-01', user_id: 1, action: 'project.deploy', resource_type: 'project', resource_name: 'gateway-prod', ip: '192.168.1.36', result: 'success', task_id: 'task-release-184', created_at: '2026-08-29T08:14:00.000Z' },
  { id: 16, scope: 'control_plane', user_id: 1, action: 'node.test', resource_type: 'node', resource_name: 'edge-hk', ip: '192.168.1.36', result: 'success', created_at: '2026-08-29T07:58:00.000Z' },
  { id: 15, scope: 'node', node_id: 'local', node_name: 'homelab-01', user_id: 1, action: 'image.pull', resource_type: 'image', resource_name: 'ghcr.io/afteryuwei/gateway:1.8.2', ip: '192.168.1.36', result: 'success', task_id: 'task-pull-183', created_at: '2026-08-29T07:52:00.000Z' },
]

const deliveryProjects: DeliveryProject[] = [
  { id: 1, name: 'gateway-prod', deployment_name: 'gateway-prod', configured: true, automation_enabled: true, repository_url: 'https://github.com/example/gateway.git', git_ref: 'main', desired_commit: '7a31f0c87aa1', observed_commit: '7a31f0c87aa1', active_release_id: 184, created_at: earlier, updated_at: now, node_ids: ['local', 'edge-hk'] },
  { id: 2, name: 'media-stack', deployment_name: 'media-stack', configured: true, automation_enabled: true, repository_url: 'https://github.com/example/media-stack.git', git_ref: 'stable', desired_commit: 'f4c9a82e10d2', observed_commit: 'f4c9a82e10d2', active_release_id: 181, created_at: earlier, updated_at: now, node_ids: ['local', 'nas-prod'] },
  { id: 3, name: 'edge-portal', deployment_name: 'edge-portal', configured: true, automation_enabled: true, repository_url: 'https://github.com/suma-demo/gateway-stack.git', git_ref: 'main', desired_commit: '9f42e1b8c304', observed_commit: 'c83a1d77b902', active_release_id: 190, created_at: earlier, updated_at: now, node_ids: ['local', 'edge-hk', 'agent-tokyo'] },
  { id: 4, name: 'billing-audit', deployment_name: 'billing-audit', configured: true, automation_enabled: true, repository_url: 'http://10.0.0.12:8929/platform/billing-deploy.git', git_ref: 'main', desired_commit: '4e1209ab7c33', observed_commit: '', created_at: earlier, updated_at: now, node_ids: ['local', 'tcp-staging'] },
]

const deliveryConfigurations = new Map<string, CDConfiguration>()
const deliveryRecords = new Map<string, DeliveryRecord[]>()
const deliveryEnvironments = new Map<string, Record<string, string>>([
  ['edge-portal', { PORTAL_DOMAIN: 'portal.suma.demo', JWT_SECRET: 'demo-jwt-secret-value' }],
])
const cdConfiguration = (name: string): CDConfiguration => {
  if (name === 'edge-portal') {
    return {
      configured: true,
      automation_enabled: true,
      repository: {
        clone_url: 'https://github.com/suma-demo/gateway-stack.git',
        ref_type: 'branch',
        ref: 'main',
        remote_repo_id: 'gh-1',
        remote_repo_full_name: 'suma-demo/gateway-stack',
        authentication: { source: 'provider', connection_id: 1, summary: { name: 'GitHub (suma-demo)', auth_type: 'http_token', username: 'suma-demo' } },
        compose_files: ['compose.yml', 'compose.prod.yml'],
        environment_file: '.env',
      },
      environment: [{ name: 'PORTAL_DOMAIN', has_value: true }, { name: 'JWT_SECRET', has_value: true }],
      reconcile_mode: 'manual',
      sync_interval_seconds: 300,
      desired_commit: '9f42e1b8c304',
      observed_commit: 'c83a1d77b902',
      active_release_id: 190,
      auto_rollback: true,
      deployment_timeout: 180,
      webhook_enabled: true,
      webhook_id: 'demo-edge-portal',
      webhook_secret: '',
      node_ids: ['local', 'edge-hk', 'agent-tokyo'],
      registry_credential_ids: [1, 3],
    }
  }
  if (name === 'billing-audit') {
    return {
      configured: true,
      automation_enabled: true,
      repository: {
        clone_url: 'http://10.0.0.12:8929/platform/billing-deploy.git',
        ref_type: 'branch',
        ref: 'main',
        remote_repo_id: '42',
        remote_repo_full_name: 'platform/billing-deploy',
        authentication: { source: 'provider', connection_id: 2, summary: { name: 'Corp GitLab (HTTP)', auth_type: 'http_token', username: 'ops-bot' } },
        compose_files: ['compose.yml'],
        environment_file: '',
      },
      reconcile_mode: 'observe',
      sync_interval_seconds: 600,
      desired_commit: '4e1209ab7c33',
      observed_commit: '',
      initial_application_required: true,
      auto_rollback: false,
      deployment_timeout: 120,
      webhook_enabled: false,
      webhook_secret: '',
      last_trigger_error: 'GitLab rate limit exceeded (429); retrying on next interval',
      node_ids: ['local', 'tcp-staging'],
      registry_credential_ids: [5],
    }
  }
  return {
    configured: true,
    automation_enabled: true,
    repository: { clone_url: `https://github.com/example/${name}.git`, ref_type: 'branch', ref: name === 'gateway-prod' ? 'main' : 'stable', authentication: { source: 'center', credential_id: 1, summary: { name: 'GitHub Demo', auth_type: 'http_token', username: 'suma-demo' } }, compose_files: ['compose.yml'], environment_file: '.env' },
    reconcile_mode: name === 'gateway-prod' ? 'auto' : 'manual',
    sync_interval_seconds: 300,
    desired_commit: name === 'gateway-prod' ? '7a31f0c87aa1' : 'f4c9a82e10d2',
    observed_commit: name === 'gateway-prod' ? '7a31f0c87aa1' : 'f4c9a82e10d2',
    active_release_id: name === 'gateway-prod' ? 184 : 181,
    auto_rollback: true,
    deployment_timeout: 180,
    webhook_enabled: true,
    webhook_id: `demo-${name}`,
    webhook_secret: '',
    node_ids: name === 'gateway-prod' ? ['local', 'edge-hk'] : ['local', 'nas-prod'],
    registry_credential_ids: [1],
  }
}

const releases: DeliveryRelease[] = [
  { id: 191, project_id: 3, repository_url: 'https://github.com/suma-demo/gateway-stack.git', git_ref: 'main', commit_sha: '9f42e1b8c304', commit_message: 'feat: add edge rate-limit middleware', commit_author: 'Demo Maintainer', config_hash: 'cfg-191', image_references: JSON.stringify(['ghcr.io/suma-demo/edge-portal:2.4.0', 'ghcr.io/suma-demo/edge-portal-api:2.4.0']), status: 'awaiting_approval', trigger_type: 'webhook', trigger_actor: 'github', previous_release_id: 190, compose_files: JSON.stringify(['compose.yml', 'compose.prod.yml']), created_at: now, updated_at: now, remediation: { retry_failed_node_ids: [], rollback_failed_node_ids: [] }, deployments: [] },
  { id: 190, project_id: 3, repository_url: 'https://github.com/suma-demo/gateway-stack.git', git_ref: 'main', commit_sha: 'c83a1d77b902', commit_message: 'feat: enable gzip compression on portal', commit_author: 'Demo Maintainer', config_hash: 'cfg-190', image_references: JSON.stringify(['ghcr.io/suma-demo/edge-portal:2.3.0', 'ghcr.io/suma-demo/edge-portal-api:2.3.0']), task_id: 'task-release-190', status: 'succeeded', trigger_type: 'manual', trigger_actor: 'admin', previous_release_id: 189, compose_files: JSON.stringify(['compose.yml', 'compose.prod.yml']), approved_by: 1, approved_by_name: user.username, approved_at: now, started_at: now, finished_at: now, health_summary: '3/3 targets healthy', created_at: now, updated_at: now, remediation: { retry_failed_node_ids: [], rollback_failed_node_ids: [] }, deployments: [{ id: 10, node_id: 'local', node_name: 'homelab-01', status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, attempts: [{ id: 10, deployment_id: 10, operation: 'deploy', target_release_id: 190, status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, created_at: now }] }, { id: 11, node_id: 'edge-hk', node_name: 'edge-hk', status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, attempts: [{ id: 11, deployment_id: 11, operation: 'deploy', target_release_id: 190, status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, created_at: now }] }, { id: 12, node_id: 'agent-tokyo', node_name: 'tokyo-agent', status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, attempts: [{ id: 12, deployment_id: 12, operation: 'deploy', target_release_id: 190, status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, created_at: now }] }] },
  { id: 189, project_id: 3, repository_url: 'https://github.com/suma-demo/gateway-stack.git', git_ref: 'main', commit_sha: '6d10b4a2e511', commit_message: 'chore: bump portal base image', commit_author: 'Demo Maintainer', config_hash: 'cfg-189', image_references: JSON.stringify(['ghcr.io/suma-demo/edge-portal:2.2.9']), task_id: 'task-release-189', status: 'partial_failed', failure_reason: '1/3 nodes failed health gate (tokyo-agent)', trigger_type: 'webhook', trigger_actor: 'github', compose_files: JSON.stringify(['compose.yml', 'compose.prod.yml']), started_at: earlier, finished_at: earlier, health_summary: '2/3 targets healthy', created_at: earlier, updated_at: earlier, remediation: { retry_failed_node_ids: ['agent-tokyo'], rollback_failed_node_ids: ['agent-tokyo'] }, deployments: [{ id: 13, node_id: 'local', node_name: 'homelab-01', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 13, deployment_id: 13, operation: 'deploy', target_release_id: 189, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }, { id: 14, node_id: 'edge-hk', node_name: 'edge-hk', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 14, deployment_id: 14, operation: 'deploy', target_release_id: 189, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }, { id: 15, node_id: 'agent-tokyo', node_name: 'tokyo-agent', status: 'failed', failure_reason: 'Container edge-portal-api health check timed out after 30s', health_summary: 'unhealthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 15, deployment_id: 15, operation: 'deploy', target_release_id: 189, status: 'failed', failure_reason: 'Container edge-portal-api health check timed out after 30s', health_summary: 'unhealthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }] },
  { id: 184, project_id: 1, repository_url: 'https://github.com/example/gateway.git', git_ref: 'main', commit_sha: '7a31f0c87aa1', commit_message: 'feat: expose fleet overview', commit_author: 'Demo Maintainer', config_hash: 'cfg-184', image_references: JSON.stringify(['ghcr.io/afteryuwei/gateway:1.8.2']), task_id: 'task-release-184', status: 'succeeded', trigger_type: 'webhook', trigger_actor: 'github', previous_release_id: 183, compose_files: JSON.stringify(['compose.yml']), approved_by: 1, approved_by_name: user.username, approved_at: now, started_at: now, finished_at: now, health_summary: '2/2 targets healthy', created_at: now, updated_at: now, remediation: { retry_failed_node_ids: [], rollback_failed_node_ids: [] }, deployments: [{ id: 1, node_id: 'local', node_name: 'homelab-01', status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, attempts: [{ id: 1, deployment_id: 1, operation: 'deploy', target_release_id: 184, status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, created_at: now }] }, { id: 2, node_id: 'edge-hk', node_name: 'edge-hk', status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, attempts: [{ id: 2, deployment_id: 2, operation: 'deploy', target_release_id: 184, status: 'succeeded', health_summary: 'healthy', started_at: now, finished_at: now, created_at: now }] }] },
  { id: 183, project_id: 1, repository_url: 'https://github.com/example/gateway.git', git_ref: 'main', commit_sha: 'a81d3e90d4c2', commit_message: 'fix: retain proxy headers', commit_author: 'Demo Maintainer', config_hash: 'cfg-183', image_references: JSON.stringify(['ghcr.io/afteryuwei/gateway:1.8.1']), status: 'succeeded', trigger_type: 'manual', trigger_actor: 'admin', compose_files: JSON.stringify(['compose.yml']), started_at: earlier, finished_at: earlier, health_summary: '2/2 targets healthy', created_at: earlier, updated_at: earlier, remediation: { retry_failed_node_ids: [], rollback_failed_node_ids: [] }, deployments: [{ id: 3, node_id: 'local', node_name: 'homelab-01', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 3, deployment_id: 3, operation: 'deploy', target_release_id: 183, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }, { id: 4, node_id: 'edge-hk', node_name: 'edge-hk', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 4, deployment_id: 4, operation: 'deploy', target_release_id: 183, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }] },
  { id: 181, project_id: 2, repository_url: 'https://github.com/example/media-stack.git', git_ref: 'stable', commit_sha: 'f4c9a82e10d2', commit_message: 'Demo media deployment', commit_author: 'Demo Maintainer', config_hash: 'cfg-181', image_references: JSON.stringify(['ghcr.io/immich-app/immich-server:v1.138.0']), status: 'succeeded', trigger_type: 'manual', trigger_actor: 'admin', compose_files: JSON.stringify(['compose.yml']), started_at: earlier, finished_at: earlier, health_summary: 'Demo media services healthy', created_at: earlier, updated_at: earlier, remediation: { retry_failed_node_ids: [], rollback_failed_node_ids: [] }, deployments: [{ id: 5, node_id: 'local', node_name: 'homelab-01', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 5, deployment_id: 5, operation: 'deploy', target_release_id: 181, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }, { id: 6, node_id: 'nas-prod', node_name: 'nas-prod', status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, attempts: [{ id: 6, deployment_id: 6, operation: 'deploy', target_release_id: 181, status: 'succeeded', health_summary: 'healthy', started_at: earlier, finished_at: earlier, created_at: earlier }] }] },
]

const gitCredentials: GitCredential[] = [
  { id: 1, name: 'GitHub Demo', auth_type: 'http_token', username: 'suma-demo', fingerprint: 'sha256:3c92…7ab1', created_at: earlier, updated_at: now, last_used_at: now, used_by: 2, authorized_node_ids: ['local', 'edge-hk', 'nas-prod'] },
  { id: 2, name: 'Deploy SSH Key', auth_type: 'ssh_key', fingerprint: 'SHA256:4F:92:1A:8E:CD', created_at: earlier, updated_at: now, last_used_at: earlier, used_by: 0, authorized_node_ids: ['local', 'agent-tokyo', 'agent-sg'] },
  { id: 3, name: 'Internal Gitea Basic', auth_type: 'http_basic', username: 'ci-reader', fingerprint: 'sha256:9a10…4fe2', created_at: earlier, updated_at: now, used_by: 0, authorized_node_ids: ['local', 'nas-prod'] },
]
const gitProviderConnections: GitProviderConnection[] = [
  {
    id: 1,
    provider_type: 'github',
    name: 'GitHub (suma-demo)',
    app_record_id: 1,
    base_url: 'https://github.com',
    allow_private: false,
    installation_id: 9001,
    external_account_id: '101',
    external_account_login: 'suma-demo',
    external_account_type: 'user',
    status: 'connected',
    last_verified_at: now,
    last_used_at: now,
    created_at: earlier,
    updated_at: now,
    authorized_node_ids: ['local', 'edge-hk', 'agent-tokyo'],
    used_by: 2,
    app_slug: 'suma-gitops-demo',
    app_html_url: 'https://github.com/apps/suma-gitops-demo',
    has_custom_ca: false,
  },
  {
    id: 2,
    provider_type: 'gitlab',
    name: 'Corp GitLab (HTTP)',
    base_url: 'http://10.0.0.12:8929',
    allow_private: true,
    external_account_id: '202',
    external_account_login: 'ops-bot',
    external_account_type: 'user',
    token_fingerprint: 'a1b2c3d4e5f60708',
    status: 'connected',
    last_verified_at: now,
    created_at: earlier,
    updated_at: now,
    authorized_node_ids: ['local', 'tcp-staging'],
    used_by: 1,
    has_custom_ca: false,
  },
  {
    id: 3,
    provider_type: 'cnb',
    name: 'CNB Workspace',
    base_url: 'https://api.cnb.cool',
    allow_private: false,
    external_account_id: '303',
    external_account_login: 'suma-cnb',
    external_account_type: 'user',
    token_fingerprint: '1122334455667788',
    status: 'connected',
    last_verified_at: now,
    created_at: earlier,
    updated_at: now,
    authorized_node_ids: ['local', 'nas-prod'],
    used_by: 0,
    has_custom_ca: false,
  },
  {
    id: 4,
    provider_type: 'gitlab',
    name: 'GitLab Staging (Expired)',
    base_url: 'https://gitlab.staging.internal',
    allow_private: true,
    external_account_id: '209',
    external_account_login: 'deploy-bot',
    external_account_type: 'user',
    token_fingerprint: 'deadbeef12345678',
    status: 'error',
    last_error: 'GitLab verification failed (401): Personal access token expired or revoked',
    last_verified_at: earlier,
    created_at: earlier,
    updated_at: now,
    authorized_node_ids: ['tcp-staging'],
    used_by: 0,
    has_custom_ca: true,
  },
]
const demoProviderRepos: Record<number, RemoteRepository[]> = {
  1: [
    { id: 'gh-1', name: 'gateway-stack', full_name: 'suma-demo/gateway-stack', namespace: 'suma-demo', clone_url: 'https://github.com/suma-demo/gateway-stack.git', web_url: 'https://github.com/suma-demo/gateway-stack', default_branch: 'main', private: true, archived: false, description: 'Edge gateway Compose stack', updated_at: now },
    { id: 'gh-2', name: 'observability', full_name: 'suma-demo/observability', namespace: 'suma-demo', clone_url: 'https://github.com/suma-demo/observability.git', web_url: 'https://github.com/suma-demo/observability', default_branch: 'main', private: false, archived: false, description: 'Metrics & log exporters', updated_at: earlier },
  ],
  2: [
    { id: '42', name: 'billing-deploy', full_name: 'platform/billing-deploy', namespace: 'platform', clone_url: 'http://10.0.0.12:8929/platform/billing-deploy.git', web_url: 'http://10.0.0.12:8929/platform/billing-deploy', default_branch: 'main', private: true, archived: false, description: 'Internal billing services', updated_at: now },
  ],
  3: [
    { id: 'cnb-1', name: 'media-compose', full_name: 'suma-cnb/media-compose', namespace: 'suma-cnb', clone_url: 'https://cnb.cool/suma-cnb/media-compose.git', web_url: 'https://cnb.cool/suma-cnb/media-compose', default_branch: 'main', private: true, archived: false, description: 'CNB hosted compose definitions', updated_at: now },
  ],
  4: [],
}
const registryCredentials = [
  { id: 1, name: 'GHCR Demo', server_address: 'ghcr.io', auth_type: 'token', username: 'suma-demo', fingerprint: 'sha256:8d14…2f09', created_at: earlier, updated_at: now, last_used_at: now, authorized_node_ids: ['local', 'edge-hk', 'nas-prod', 'agent-tokyo'] },
  { id: 2, name: 'Docker Hub Team', server_address: 'index.docker.io', auth_type: 'basic', username: 'sumateam', fingerprint: 'sha256:41aa…9c01', created_at: earlier, updated_at: now, last_used_at: earlier, authorized_node_ids: ['local', 'edge-hk', 'agent-tokyo', 'agent-sg'] },
  { id: 3, name: 'Alibaba ACR', server_address: 'registry.cn-hangzhou.aliyuncs.com', auth_type: 'basic', username: 'acr-puller', fingerprint: 'sha256:7b32…11ef', created_at: earlier, updated_at: now, last_used_at: earlier, authorized_node_ids: ['local', 'edge-hk'] },
  { id: 4, name: 'CNB Registry', server_address: 'docker.cnb.cool', auth_type: 'token', username: 'cnb', fingerprint: 'sha256:5c80…e319', created_at: earlier, updated_at: now, authorized_node_ids: ['local', 'nas-prod', 'agent-tokyo'] },
  { id: 5, name: 'Private Harbor', server_address: 'harbor.internal.local', auth_type: 'basic', username: 'robot$suma', fingerprint: 'sha256:2f08…66ab', created_at: earlier, updated_at: now, authorized_node_ids: ['local', 'tcp-staging'] },
]
const tlsCredentials = [
  { id: 1, name: 'Edge Docker mTLS', fingerprint: 'SHA256:91:42:7A:DE:MO', authorized_node_ids: ['edge-hk'], created_at: earlier, updated_at: now },
  { id: 2, name: 'Archive Cluster mTLS', fingerprint: 'SHA256:38:C0:11:AB:9E', authorized_node_ids: ['node-retired'], created_at: earlier, updated_at: now },
]

const settings = { 'general.server_name': 'SUMA Demo', 'general.timezone': sessionStorage.getItem('suma-demo-timezone') || 'system', 'docker.compose_command': 'docker compose', 'storage.compose_root': '/data/compose', 'storage.data_root': '/data', 'storage.backup_root': '/data/backups', 'security.browser_origin': sessionStorage.getItem('suma-demo-browser-origin') || '', 'security.trusted_proxies': '', 'registry.default': 'ghcr.io' }

const clone = <T,>(value: T): T => structuredClone(value)
const parseBody = (init?: RequestInit): Record<string, unknown> => {
  if (typeof init?.body !== 'string') return {}
  try { return JSON.parse(init.body) as Record<string, unknown> } catch { return {} }
}
const authenticated = () => typeof sessionStorage !== 'undefined' && sessionStorage.getItem(sessionKey) === '1'
const requireSession = () => { if (!authenticated()) throw new ApiError('请先登录演示环境', 40101, 401) }
const wait = () => new Promise((resolve) => setTimeout(resolve, 90))
const nodeContainers = (id: string) => containerSets[id] ?? []

function completedDemoTask(input: Pick<TaskRecord, 'type' | 'name' | 'node_id' | 'params' | 'result' | 'parent_task_id'>): TaskRecord {
  const at = new Date().toISOString()
  const task: TaskRecord = { ...input, id: crypto.randomUUID(), scope: input.node_id ? 'node' : 'control_plane', node_name: nodes.find(node => node.id === input.node_id)?.name, status: 'success', progress: 100, message: 'Demo operation completed', created_at: at, started_at: at, finished_at: at }
  tasks.unshift(task)
  return task
}

function taskReference(task: TaskRecord | undefined, field: 'record_id' | 'release_id'): number | undefined {
  for (const value of [task?.result, task?.params]) {
    if (!value || typeof value !== 'object') continue
    if (field === 'record_id' && 'record_id' in value && typeof value.record_id === 'number') return value.record_id
    if (field === 'release_id' && 'release_id' in value && typeof value.release_id === 'number') return value.release_id
  }
}

function matchesTaskEvidence(row: DeliveryHistoryRecord, taskID: string) {
  if (row.task_id === taskID) return true
  const task = tasks.find(task => task.id === taskID)
  const source = task?.type.startsWith('project.cd.') ? 'project_cd' : task?.type.startsWith('cd.') ? 'continuous_delivery' : undefined
  return row.source === source && row.record_id === taskReference(task, 'record_id')
}

const taskCenter = createMockTaskCenter({
  nodes, tasks,
  validateImage(nodeID, name, params) {
    const project = projects.find(project => project.name === name)
    if (!project || params.auto_apply === true && !project.managed) throw new ApiError('A managed project is required for updates', 22007, 400)
    if (Object.keys(params).some(key => !['project', 'services', 'auto_apply', 'allow_docker_socket'].includes(key)) || params.auto_apply !== undefined && typeof params.auto_apply !== 'boolean' || params.allow_docker_socket !== undefined && typeof params.allow_docker_socket !== 'boolean') throw new ApiError('Invalid image update parameters', 22007, 400)
    if (params.services !== undefined && (!Array.isArray(params.services) || params.services.some(value => typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) || new Set(params.services).size !== params.services.length)) throw new ApiError('Invalid service selection', 22007, 400)
    const configuration = projectConfigurations.get(`${nodeID}/${name}`) ?? projectDetail(project)
    if (params.auto_apply && configuration.compose.includes('/var/run/docker.sock') && params.allow_docker_socket !== true) throw new ApiError('Docker socket mount requires explicit confirmation', 22007, 400)
  },
  change(next, input) {
    if (next.kind === 'cd.sync') {
      const configuration = deliveryConfigurations.get(next.subject), project = deliveryProjects.find(project => project.name === next.subject)
      if (!configuration || !project) throw new ApiError('Delivery project not found', 22005, 404)
      Object.assign(configuration, { automation_enabled: next.enabled, timer_enabled: next.timer_enabled, next_run_at: next.next_run_at, last_run_at: next.last_run_at, last_trigger_error: next.last_error, sync_interval_seconds: next.interval_seconds, automation_version: next.version })
      Object.assign(project, { automation_enabled: next.enabled, automation_version: next.version })
    } else if (next.kind === 'project.cd.check') {
      const configuration = projectCDConfigurations.get(`${next.node_id}/${next.subject}`)
      if (!configuration?.enabled) throw new ApiError('Project CD is not configured', 22005, 404)
      Object.assign(configuration, { automation_enabled: next.enabled, timer_enabled: next.timer_enabled, next_run_at: next.next_run_at, last_run_at: next.last_run_at, last_trigger_error: next.last_error, sync_interval_seconds: next.interval_seconds, revision: configuration.revision + 1 })
    } else if (next.kind === 'system.cleanup' && next.node_id) {
      const policy = mockCleanup.policy(next.node_id), parts = next.cron.split(/\s+/)
      if (parts.length !== 5 || parts[2] !== '*' || parts[3] !== '*' || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1]) || parts[4] !== '*' && !/^[0-6]$/.test(parts[4])) throw new ApiError('Cleanup supports daily or weekly schedules', 22001, 400)
      mockCleanup.savePolicy(next.node_id, { ...cleanupConfiguration(policy), version: policy.version, enabled: next.enabled && next.timer_enabled, schedule: { frequency: parts[4] === '*' ? 'daily' : 'weekly', weekday: parts[4] === '*' ? 0 : Number(parts[4]), hour: Number(parts[1]), minute: Number(parts[0]), timezone: next.timezone }, confirmation_name: input.confirmation_name, authorize: input.authorize })
    }
  },
  run(kind, nodeID, params, taskID) {
    const name = String(params.project)
    if (kind === 'image.update' && nodeID) {
      const selected = Array.isArray(params.services) ? params.services : []
      const projectCD = projectCDConfigurations.get(`${nodeID}/${name}`)
      const services = nodeContainers(nodeID).filter(row => row.labels['com.docker.compose.project'] === name && (!selected.length || selected.includes(row.labels['com.docker.compose.service']))).map(row => ({ service: row.labels['com.docker.compose.service'], reference: row.image, status: projectCD?.enabled ? 'blocked' : 'update_available', reason_code: projectCD?.enabled ? 'managed_by_cd' : undefined, replicas: 1, remote_manifest_digest: `sha256:${'d'.repeat(64)}` }))
      const updated = params.auto_apply ? services.filter(row => row.status === 'update_available').map(row => row.service) : []
      const childID = updated.length ? crypto.randomUUID() : undefined
      if (childID) tasks.unshift({ id: childID, parent_task_id: taskID, type: 'compose.update', name: `Recreate ${name}`, scope: 'node', node_id: nodeID, node_name: nodes.find(node => node.id === nodeID)?.name, status: 'success', progress: 100, message: 'Demo services recreated', params: { project: name }, result: { updated }, created_at: new Date().toISOString(), finished_at: new Date().toISOString() })
      return { project: name, mode: params.auto_apply ? 'auto' : 'check', services, updated, update_task_id: childID, finished_at: new Date().toISOString() }
    }
    if (kind === 'cd.sync') {
      const project = deliveryProjects.find(project => project.name === name), configuration = deliveryConfigurations.get(name)
      if (!project || !configuration?.configured) throw new ApiError('Delivery project not found', 22005, 404)
      const release: DeliveryRelease = { ...structuredClone(releases[0]), id: Math.max(...releases.map(row => row.id), 0) + 1, project_id: project.id, repository_url: configuration.repository.clone_url, git_ref: configuration.repository.ref, commit_sha: 'd'.repeat(40), commit_message: 'Demo candidate checked', task_id: taskID, status: 'awaiting_approval', latest_record_id: undefined, deployments: [], started_at: undefined, approved_at: undefined, approved_by: undefined, approved_by_name: undefined, health_summary: '', created_at: new Date().toISOString(), finished_at: undefined }
      releases.unshift(release)
      return { project: name, operation: 'check', release_id: release.id, trigger: 'manual' }
    }
    if (kind === 'project.cd.check' && nodeID) {
      const key = `${nodeID}/${name}`, configuration = projectCDConfigurations.get(key)
      if (!configuration?.enabled) throw new ApiError('Project CD is not configured', 22005, 404)
      const rows = projectCDRecords.get(key) ?? []
      const record: ProjectCDRecord = { id: Math.max(...rows.map(row => row.id), 0) + 1, operation: 'check', status: 'succeeded', task_id: taskID, actor: user.username, revision: configuration.revision, commit_sha: 'd'.repeat(40), commit_message: 'Demo Git configuration', config_hash: 'e'.repeat(64), created_at: new Date().toISOString(), failure_reason: '' }
      rows.unshift(record); projectCDRecords.set(key, rows); configuration.candidate = record
      return { project: name, operation: 'check', record_id: record.id, commit: record.commit_sha, config_hash: record.config_hash }
    }
    throw new ApiError('Unsupported task kind', 22002, 400)
  },
})

function syncDeliveryRule(name: string, configuration: CDConfiguration, timerEnabled?: boolean) {
  const rule = taskCenter.upsert({ name: `Sync ${name}`, kind: 'cd.sync', subject: name, params: { project: name }, cron: '', timezone: 'UTC', schedule_type: 'interval', interval_seconds: configuration.sync_interval_seconds, enabled: configuration.automation_enabled, ...(timerEnabled !== undefined ? { timer_enabled: timerEnabled } : {}), webhook_enabled: configuration.webhook_enabled })
  configuration.automation_version = rule.version
  configuration.timer_enabled = rule.timer_enabled
  configuration.next_run_at = rule.next_run_at
  configuration.last_run_at = rule.last_run_at
  configuration.last_trigger_error = rule.last_error || configuration.last_trigger_error
  const project = deliveryProjects.find(project => project.name === name)
  if (project) project.automation_version = rule.version
}
function syncProjectRule(nodeID: string, name: string, configuration: ProjectCDConfiguration, timerEnabled?: boolean) {
  if (!configuration.enabled) { taskCenter.archive('project.cd.check', nodeID, name); return }
  const rule = taskCenter.upsert({ name: `Check ${name}`, kind: 'project.cd.check', node_id: nodeID, subject: name, params: { project: name }, cron: '', timezone: 'UTC', schedule_type: 'interval', interval_seconds: configuration.sync_interval_seconds, enabled: configuration.automation_enabled, ...(timerEnabled !== undefined ? { timer_enabled: timerEnabled } : {}), webhook_enabled: configuration.webhook_enabled })
  configuration.timer_enabled = rule.timer_enabled
  configuration.next_run_at = rule.next_run_at
  configuration.last_run_at = rule.last_run_at
  configuration.last_trigger_error = rule.last_error || configuration.last_trigger_error
}
function syncCleanupRule(policy: CleanupPolicy) {
  taskCenter.upsert({ name: `Storage cleanup ${policy.node_id}`, kind: 'system.cleanup', node_id: policy.node_id, params: {}, cron: `${policy.schedule.minute} ${policy.schedule.hour} * * ${policy.schedule.frequency === 'weekly' ? policy.schedule.weekday : '*'}`, timezone: policy.schedule.timezone, schedule_type: 'cron', enabled: policy.enabled, timer_enabled: policy.enabled, next_run_at: policy.next_run_at })
}
for (const project of deliveryProjects) {
  const configuration = cdConfiguration(project.name)
  deliveryConfigurations.set(project.name, configuration); syncDeliveryRule(project.name, configuration)
}
taskCenter.upsert({ name: 'media-stack image check', kind: 'image.update', node_id: 'local', subject: 'media-stack', params: { project: 'media-stack', auto_apply: false }, cron: '0 4 * * *', timezone: 'UTC', schedule_type: 'cron', enabled: false })

function demoRecordForRelease(project: DeliveryProject, release: DeliveryRelease): DeliveryRecord {
  const cfg = deliveryConfigurations.get(project.name)
  return {
    id: release.id + 1000, project_id: project.id, release_id: release.id, operation: 'deploy', actor_name: release.trigger_actor, trigger_type: release.trigger_type, status: release.status,
    failure_reason: release.failure_reason,
    snapshot_complete: true, images_pinned: true, config_hash: release.config_hash, image_references: release.image_references, compose_files: release.compose_files, environment_file: cfg?.repository.environment_file ?? '.env', environment_files: JSON.stringify(cfg?.repository.environment_files ?? (cfg?.repository.environment_file ? [cfg.repository.environment_file] : ['.env'])), environment: cfg?.environment ?? [], node_ids: [...project.node_ids], registry_credential_ids: cfg?.registry_credential_ids ?? [1], deployment_timeout: cfg?.deployment_timeout ?? 180, auto_rollback: cfg?.auto_rollback ?? true, commit_sha: release.commit_sha, commit_message: release.commit_message, created_at: release.created_at,
    task_id: release.task_id, attempts: (release.deployments || []).flatMap(deployment => (deployment.attempts || []).map(attempt => ({ ...attempt, node_id: deployment.node_id, node_name: deployment.node_name }))),
  }
}

function demoPublicationRecords(project: DeliveryProject) {
  const existing = deliveryRecords.get(project.name)
  if (existing) return existing
  const recordRows = releases.filter(release => release.project_id === project.id).map(release => demoRecordForRelease(project, release))
  const projectRecords = recordRows.filter(record => record.status !== 'awaiting_approval')
  deliveryRecords.set(project.name, projectRecords)
  return projectRecords
}

function latestDemoPublication(project: DeliveryProject) {
  const record = demoPublicationRecords(project).find(item => item.operation !== 'auto_rollback')
  return record && { id: record.id, status: record.status, commit_sha: record.commit_sha }
}

function demoDeliveryHistory(): DeliveryHistoryRecord[] {
    const history: DeliveryHistoryRecord[] = []
    for (const [name, records] of deliveryRecords) for (const record of records) history.push({id:`continuous_delivery:${name}:${record.id}`,source:'continuous_delivery',record_id:record.id,project_id:record.project_id,project_name:name,release_id:record.release_id,node_exists:false,node_ids:record.node_ids,operation:record.operation,status:record.status,actor_name:record.actor_name,task_id:record.task_id||'',source_record_id:record.source_record_id,commit_sha:record.commit_sha,config_hash:record.config_hash,failure_reason:record.failure_reason||'',created_at:record.created_at,finished_at:record.finished_at})
    for (const [scope, records] of projectCDRecords) {
      const slash=scope.indexOf('/'),nodeID=scope.slice(0,slash),name=scope.slice(slash+1),node=nodes.find(row=>row.id===nodeID)
      for (const record of records) history.push({id:`project_cd:${scope}:${record.id}`,source:'project_cd',record_id:record.id,project_id:0,project_name:name,node_id:nodeID,node_name:node?.name||nodeID,node_exists:!!node,node_ids:[nodeID],operation:record.operation==='apply'?'deploy':record.operation==='rollback'?'manual_rollback':record.operation,status:record.status,actor_name:record.actor,task_id:record.task_id,commit_sha:record.commit_sha,config_hash:record.config_hash,failure_reason:record.failure_reason,created_at:record.created_at})
    }
    return history
}

export async function demoApi<T>(path: string, init?: RequestInit): Promise<T> {
  await wait()
  const method = (init?.method || 'GET').toUpperCase()
  const url = new URL(path, 'https://demo.suma.local')
  const pathname = decodeURIComponent(url.pathname)
  const body = parseBody(init)

  if (pathname === '/auth/status') return clone({ needs_setup: false }) as T
  if (pathname === '/auth/login' && method === 'POST') {
    if (body.username !== demoCredentials.username || body.password !== demoCredentials.password) throw new ApiError('用户名或密码错误', 40102, 401)
    if (user.two_factor_enabled) return clone({ requires_two_factor: true, challenge_token: 'demo-two-factor-challenge' }) as T
    sessionStorage.setItem(sessionKey, '1')
    return clone({ requires_two_factor: false, user }) as T
  }
  if (pathname === '/auth/two-factor' && method === 'POST') {
    if (body.challenge_token !== 'demo-two-factor-challenge' || body.code !== '123456') throw new ApiError('验证码无效或已过期', 11008, 401)
    sessionStorage.setItem(sessionKey, '1')
    return clone(user) as T
  }
  if (pathname === '/auth/logout' && method === 'POST') { sessionStorage.removeItem(sessionKey); return {} as T }
  if (pathname === '/auth/session') { requireSession(); return clone(user) as T }

  requireSession()
  const centerResult = await taskCenter.handle(pathname, method, body, url)
  if (centerResult !== undefined) return clone(centerResult) as T
  const monitoringResult = mockMonitoring(pathname, method, body, url)
  if (monitoringResult !== undefined) return monitoringResult as T
  const operationsResult = mockNotifications(pathname, method, body, url.searchParams)
 if (operationsResult !== undefined) { persistMockNotifications(); return clone(operationsResult) as T }
 const cleanupResult = mockCleanup.handle(pathname, method, body, url)
  if (cleanupResult !== undefined) {
    const policyWrite = pathname.match(/^\/nodes\/([^/]+)\/cleanup\/policy$/)
    if (policyWrite && method === 'PUT') syncCleanupRule(mockCleanup.policy(policyWrite[1]))
    const runWrite = pathname.match(/^\/nodes\/([^/]+)\/cleanup\/run$/)
    if (runWrite && method === 'POST') {
      const run = mockCleanup.latestRun(runWrite[1])
      if (run?.task_id) {
        tasks.unshift({ id: run.task_id, scope: 'node', node_id: run.node_id, node_name: run.node_name, type: 'system.cleanup', name: 'Docker storage cleanup', status: run.status === 'success' ? 'success' : 'failed', progress: 100, message: run.message, params: { trigger: run.trigger, policy_version: run.policy_version }, result: { run_id: run.id, result: run.result }, created_at: run.created_at, finished_at: run.finished_at })
        taskCenter.record('system.cleanup', run.node_id, '', run.task_id)
      }
    }
    return clone(cleanupResult) as T
  }

  if (pathname === '/account/profile' && method === 'PUT') {
    Object.assign(user, { username: String(body.username || user.username), nickname: String(body.nickname ?? user.nickname), email: String(body.email || user.email) })
    return clone(user) as T
  }
  if (pathname === '/account/password' && method === 'PUT') {
    if (body.current_password !== demoCredentials.password) throw new ApiError('当前密码无效', 11113, 403)
    const nextPassword = String(body.new_password || '')
    if (nextPassword.length < 8 || nextPassword.length > 128) throw new ApiError('新密码长度需为 8–128 个字符', 11114, 400)
    if (nextPassword !== String(body.confirm_password || '')) throw new ApiError('两次输入的新密码不一致', 11114, 400)
    return clone(user) as T
  }
  if (pathname === '/account/passkeys' && method === 'GET') return [] as T
  if (pathname === '/account/two-factor' && method === 'GET') return clone({ enabled: user.two_factor_enabled, recovery_codes_remaining: demoRecoveryCodesRemaining }) as T
  if (pathname === '/account/two-factor/setup' && method === 'POST') {
    if (body.current_password !== demoCredentials.password) throw new ApiError('当前密码无效', 11113, 403)
    return clone({ secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/SUMA:admin@suma.demo?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=SUMA', qr_code_data_url: '' }) as T
  }
  if (pathname === '/account/two-factor/enable' && method === 'POST') {
    if (body.code !== '123456') throw new ApiError('验证码无效或已过期', 11115, 400)
    user.two_factor_enabled = true
    demoRecoveryCodesRemaining = 10
    return clone({ recovery_codes: ['DEMO-1111-AAAA', 'DEMO-2222-BBBB', 'DEMO-3333-CCCC', 'DEMO-4444-DDDD', 'DEMO-5555-EEEE', 'DEMO-6666-FFFF', 'DEMO-7777-GGGG', 'DEMO-8888-HHHH', 'DEMO-9999-JJJJ', 'DEMO-0000-KKKK'] }) as T
  }
  if (pathname === '/account/two-factor/recovery-codes' && method === 'POST') {
    if (body.current_password !== demoCredentials.password || body.code !== '123456') throw new ApiError('密码或验证码无效', 11117, 403)
    demoRecoveryCodesRemaining = 10
    return clone({ recovery_codes: ['NEW1-1111-AAAA', 'NEW2-2222-BBBB', 'NEW3-3333-CCCC', 'NEW4-4444-DDDD', 'NEW5-5555-EEEE', 'NEW6-6666-FFFF', 'NEW7-7777-GGGG', 'NEW8-8888-HHHH', 'NEW9-9999-JJJJ', 'NEW0-0000-KKKK'] }) as T
  }
  if (pathname === '/account/two-factor' && method === 'DELETE') {
    if (body.current_password !== demoCredentials.password || body.code !== '123456') throw new ApiError('密码或验证码无效', 11119, 403)
    user.two_factor_enabled = false
    demoRecoveryCodesRemaining = 0
    return {} as T
  }
  if (pathname.startsWith('/account/')) return clone(user) as T
  if (pathname === '/node-groups' && method === 'GET') return clone(nodeGroups) as T
  if (pathname === '/node-groups' && method === 'POST') {
    const group: NodeGroup = { id: Math.max(0, ...nodeGroups.map((item) => item.id)) + 1, name: String(body.name || ''), description: String(body.description || ''), is_default: false, node_count: 0, created_at: now, updated_at: now }
    nodeGroups.push(group)
    return clone(group) as T
  }
  const groupMatch = pathname.match(/^\/node-groups\/(\d+)$/)
  if (groupMatch) {
    const id = Number(groupMatch[1])
    const index = nodeGroups.findIndex((item) => item.id === id)
    if (index < 0) throw new ApiError('Node group not found', 20305, 404)
    if (method === 'PUT') {
      nodeGroups[index] = { ...nodeGroups[index], name: String(body.name || ''), description: String(body.description || ''), updated_at: now }
      return clone(nodeGroups[index]) as T
    }
    if (method === 'DELETE') {
      nodeGroups.splice(index, 1)
      nodes.forEach((node) => { node.group_ids = node.group_ids.filter((groupID) => groupID !== id) })
      syncNodeGroupCounts()
      return { id } as T
    }
    return clone(nodeGroups[index]) as T
  }
  if (pathname === '/nodes' && method === 'GET') return clone(nodes) as T
  if (pathname === '/agent-enrollments' && method === 'POST') {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
    const existing = nodes.find((item) => item.id === body.node_id)
    const id = existing?.id ?? `${String(body.name || 'agent').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${nodes.length + 1}`
    if (existing) existing.agent_enrollment = { node_id: id, expires_at: expiresAt }
    else nodes.push({ id, name: String(body.name || id), connection_type: 'agent', endpoint: `agent://${id}`, tls_mode: 'disabled', enabled: false, status: 'pairing', created_at: now, updated_at: now, group_ids: Array.isArray(body.group_ids) ? body.group_ids.filter((value): value is number => typeof value === 'number') : [], agent_enrollment: { node_id: id, expires_at: expiresAt } })
    syncNodeGroupCounts()
    return clone({ node_id: id, token: 'a'.repeat(64), expires_at: expiresAt, public_url: 'https://suma.example.com' }) as T
  }
  const agentEnrollmentMatch = pathname.match(/^\/agent-enrollments\/([^/]+)(\/reissue)?$/)
  if (agentEnrollmentMatch && method === 'POST' && agentEnrollmentMatch[2]) {
    const node = nodes.find((item) => item.id === agentEnrollmentMatch[1])
    if (!node) throw new ApiError('Docker node not found', 20004, 404)
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
    node.agent_enrollment = { node_id: node.id, expires_at: expiresAt }
    if (node.connection_type === 'agent') {
      node.status = node.engine_id ? 'offline' : 'pairing'
      node.last_error = node.engine_id ? 'Agent disconnected' : ''
    }
    return clone({ node_id: node.id, token: 'b'.repeat(64), expires_at: expiresAt, public_url: 'https://suma.example.com' }) as T
  }
  if (agentEnrollmentMatch && method === 'DELETE' && !agentEnrollmentMatch[2]) {
    const index = nodes.findIndex((item) => item.id === agentEnrollmentMatch[1])
    if (index < 0) throw new ApiError('Agent enrollment not found', 20504, 404)
    const node = nodes[index]
    const isDraftNew = node.connection_type === 'agent' && !node.engine_id && !node.agent_connected_at
    if (isDraftNew) {
      nodes.splice(index, 1)
      syncNodeGroupCounts()
    } else {
      node.agent_enrollment = undefined
    }
    return clone({ node_id: node.id }) as T
  }
  const agentRevokeMatch = pathname.match(/^\/nodes\/([^/]+)\/agent\/revoke$/)
  if (agentRevokeMatch && method === 'POST') {
    const node = nodes.find((item) => item.id === agentRevokeMatch[1])
    if (!node) throw new ApiError('Docker node not found', 20004, 404)
    node.status = 'offline'
    node.last_error = 'Agent credential revoked'
    node.agent_enrollment = undefined
    return clone({ node_id: node.id }) as T
  }
  if (pathname === '/nodes' && method === 'POST') {
    const id = `${String(body.name || 'node').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${nodes.length + 1}`
    const node: DockerNode = { id, name: String(body.name || id), connection_type: body.connection_type === 'tcp' ? 'tcp' : 'unix', endpoint: String(body.endpoint || 'unix:///var/run/docker.sock'), tls_mode: body.tls_mode === 'required' ? 'required' : 'disabled', tls_credential_id: typeof body.tls_credential_id === 'number' ? body.tls_credential_id : undefined, enabled: body.enabled !== false, status: 'online', last_latency_ms: 18, last_checked_at: now, created_at: now, updated_at: now, group_ids: Array.isArray(body.group_ids) ? body.group_ids.filter((id): id is number => typeof id === 'number') : [] }
    nodes.push(node)
    syncNodeGroupCounts()
    return clone(node) as T
  }
  const nodeRecordMatch = pathname.match(/^\/nodes\/([^/]+)(\/test)?$/)
  if (nodeRecordMatch) {
    const index = nodes.findIndex((item) => item.id === nodeRecordMatch[1])
    if (index < 0) throw new ApiError('Docker node not found', 20004, 404)
    if (nodeRecordMatch[2]) {
      const target = nodes[index]
      if (!target.enabled) throw new ApiError('Docker node is disabled', 20007, 503)
      if (target.status !== 'online') throw new ApiError(target.last_error || 'Agent is offline', 20007, 503)
      return clone(target) as T
    }
    if (method === 'PUT') {
      nodes[index] = { ...nodes[index], ...body, id: nodes[index].id, group_ids: Array.isArray(body.group_ids) ? body.group_ids.filter((id): id is number => typeof id === 'number') : nodes[index].group_ids, updated_at: now } as DockerNode
      syncNodeGroupCounts()
      return clone(nodes[index]) as T
    }
    if (method === 'DELETE') {
      const [removed] = nodes.splice(index, 1)
      taskCenter.archive(undefined, removed.id)
      syncNodeGroupCounts()
      return { id: removed.id } as T
    }
    return clone(nodes[index]) as T
  }

  if (pathname === '/fleet/overview') {
    const refreshTick = fleetOverviewTick++
    const capacity: Record<string, { cpus: number; memory: number }> = {
      local: { cpus: 8, memory: 16 * 1024 ** 3 },
      'edge-hk': { cpus: 4, memory: 8 * 1024 ** 3 },
      'nas-prod': { cpus: 12, memory: 32 * 1024 ** 3 },
      'agent-tokyo': { cpus: 4, memory: 8 * 1024 ** 3 },
      'agent-sg': { cpus: 4, memory: 8 * 1024 ** 3 },
      'tcp-staging': { cpus: 2, memory: 4 * 1024 ** 3 },
      'agent-eu': { cpus: 4, memory: 8 * 1024 ** 3 },
      'agent-lab': { cpus: 2, memory: 4 * 1024 ** 3 },
      'node-retired': { cpus: 4, memory: 8 * 1024 ** 3 },
    }
    const groupID = Number(url.searchParams.get('group_id'))
    const fleetSource = groupID > 0 ? nodes.filter((node) => node.group_ids.includes(groupID)) : nodes
    const fleetNodes = fleetSource.map((node, index) => {
      const online = node.enabled && node.status === 'online'
      const containers = online ? nodeContainers(node.id) : []
      const metricContainers = containers
        .filter((item) => item.state === 'running')
        .map((item, containerIndex) => {
          const sample = refreshTick + index + containerIndex
          const cpuScale = 0.85 + sample % 6 * 0.06
          const memoryScale = 0.99 + sample % 5 * 0.005
          return {
            id: item.id,
            name: item.name,
            image: item.image,
            state: item.state,
            available: true,
            cpu_percent: item.cpu_percent * cpuScale,
            memory_bytes: Math.round(item.memory_bytes * memoryScale),
            network_rx_bytes: (containerIndex + 1) * 768 * 1024 ** 2 + refreshTick * (containerIndex + 1) * 8 * 1024 ** 2,
            network_tx_bytes: (containerIndex + 1) * 256 * 1024 ** 2 + refreshTick * (containerIndex + 1) * 3 * 1024 ** 2,
            block_read_bytes: (containerIndex + 1) * 512 * 1024 ** 2 + refreshTick * (containerIndex + 1) * 2 * 1024 ** 2,
            block_write_bytes: (containerIndex + 1) * 192 * 1024 ** 2 + refreshTick * (containerIndex + 1) * 1024 ** 2,
            uptime_seconds: item.uptime_seconds + refreshTick * fleetOverviewRefreshSeconds,
          }
        })
      return {
        ...node,
        last_checked_at: new Date().toISOString(),
        hostname: node.name,
        os: 'Ubuntu 24.04 LTS',
        os_version: '24.04',
        architecture: 'x86_64',
        kernel_version: '6.8.0-71-generic',
        cpus: capacity[node.id]?.cpus ?? 4,
        memory_total_bytes: capacity[node.id]?.memory ?? 8 * 1024 ** 3,
        containers_running: containers.filter((item) => item.state === 'running').length,
        containers_paused: 0,
        containers_stopped: containers.filter((item) => item.state !== 'running').length,
        images: images.length,
        networks: 5 + index,
        volumes: 8 + index * 3,
        docker_disk_usage_bytes: (18 + index * 7) * 1024 ** 3,
        storage_driver: 'overlay2',
        logging_driver: 'json-file',
        cgroup_driver: 'systemd',
        cgroup_version: '2',
        default_runtime: 'runc',
        live_restore: index !== 1,
        security_options: ['name=apparmor', 'name=seccomp,profile=builtin'],
        metrics_available: online,
        container_cpu_percent: metricContainers.reduce((sum, item) => sum + item.cpu_percent, 0),
        container_memory_bytes: metricContainers.reduce((sum, item) => sum + item.memory_bytes, 0),
        container_network_rx_bytes: metricContainers.reduce((sum, item) => sum + item.network_rx_bytes, 0),
        container_network_tx_bytes: metricContainers.reduce((sum, item) => sum + item.network_tx_bytes, 0),
        container_block_read_bytes: metricContainers.reduce((sum, item) => sum + item.block_read_bytes, 0),
        container_block_write_bytes: metricContainers.reduce((sum, item) => sum + item.block_write_bytes, 0),
        longest_container_uptime_seconds: metricContainers.reduce((longest, item) => Math.max(longest, item.uptime_seconds), 0),
        containers: metricContainers.sort((left, right) => right.memory_bytes - left.memory_bytes),
      }
    })
    return clone({ nodes: fleetNodes }) as T
  }
  if (pathname === '/cd/overview') {
    const overviewProjects = deliveryProjects.map((project) => {
      const config = deliveryConfigurations.get(project.name) || cdConfiguration(project.name)
      const projectReleases = releases.filter((release) => release.project_id === project.id)
      const latestRelease = projectReleases[0]
      const activeRelease = projectReleases.find((release) => release.id === project.active_release_id)
      const awaitingApproval = projectReleases.some((release) => release.status === 'awaiting_approval')
      const drifted = Boolean(project.desired_commit && project.observed_commit && project.desired_commit !== project.observed_commit)
      const known = project.active_release_id ? project.node_ids.filter((id) => nodes.some((n) => n.id === id && n.enabled && n.status === 'online')).length : 0
      const unpublished = project.active_release_id ? 0 : project.node_ids.length
      return {
        name: project.name,
        configured: project.configured,
        automation_enabled: project.automation_enabled,
        repository_url: project.repository_url,
        git_ref: project.git_ref,
        reconcile_mode: config.reconcile_mode,
        node_ids: project.node_ids,
        runtime: { total: project.node_ids.length, known, healthy: known, unpublished, degraded: false },
        latest_publication: latestDemoPublication(project),
        drifted,
        runtime_healthy: known === project.node_ids.length && project.node_ids.length > 0,
        active_release: activeRelease ? { id: activeRelease.id, status: activeRelease.status, commit_sha: activeRelease.commit_sha, trigger_type: activeRelease.trigger_type, created_at: activeRelease.created_at } : undefined,
        latest_release: latestRelease ? { id: latestRelease.id, status: latestRelease.status, commit_sha: latestRelease.commit_sha, trigger_type: latestRelease.trigger_type, created_at: latestRelease.created_at } : undefined,
        awaiting_approval: awaitingApproval,
        releasing: false,
      }
    })
    return clone({
      projects: overviewProjects,
      totals: {
        projects: overviewProjects.length,
        configured: overviewProjects.filter((item) => item.configured).length,
        releasing: 0,
        awaiting_approval: overviewProjects.filter((item) => item.awaiting_approval).length,
        drifted: overviewProjects.filter((item) => item.drifted).length,
        healthy: overviewProjects.filter((item) => item.runtime_healthy && !item.drifted).length,
      },
    }) as T
  }

  if (pathname === '/tasks') {
    const scope = url.searchParams.get('scope') || 'control_plane'
    const rows = scope === 'all' ? tasks : tasks.filter((item) => item.scope === scope)
    return clone(url.searchParams.get('view') === 'summary' ? rows.map(({ params: _params, result: _result, ...row }) => row) : rows) as T
  }
  if (/^\/tasks\/[^/]+\/logs$/.test(pathname)) {
    const taskID = pathname.split('/')[2]
    const task = tasks.find((item) => item.id === taskID)
    const startedAt = task?.created_at ?? earlier
    const finishedAt = task?.finished_at ?? task?.created_at ?? now
    return clone([{ id: 1, level: 'info', message: `Task accepted: ${task?.name ?? taskID}`, created_at: startedAt }, { id: 2, level: 'info', message: task?.message || 'Operation completed successfully', created_at: finishedAt }]) as T
  }
  if (/^\/tasks\/[^/]+\/steps$/.test(pathname)) {
    const taskID = pathname.split('/')[2]
    const task = tasks.find((item) => item.id === taskID)
    if (task?.type.startsWith('image.pull') || task?.type === 'image_pull') {
      return clone([{ id: 'download', status: 'success', current: 1, total: 1, progress: 100 }, { id: 'extract', status: 'success', current: 1, total: 1, progress: 100 }]) as T
    }
    return clone([{ id: 'prepare', status: 'success', current: 1, total: 1, progress: 100 }, { id: 'execute', status: 'success', current: 1, total: 1, progress: 100 }]) as T
  }
  if (/^\/tasks\/[^/]+\/cancel$/.test(pathname)) return {} as T
  if (pathname === '/audit-logs') {
    const scope = url.searchParams.get('scope') || 'all'
    const entries = audits
    return clone(scope === 'all' ? entries : entries.filter((item) => item.scope === scope)) as T
  }

  if (pathname === '/git-providers/connections' && method === 'GET') return clone(gitProviderConnections) as T
  if (pathname === '/git-providers/connections' && method === 'POST') {
    const nextID = Math.max(0, ...gitProviderConnections.map((c) => c.id)) + 1
    const created: GitProviderConnection = {
      id: nextID,
      provider_type: (body.provider_type as 'gitlab' | 'cnb') || 'gitlab',
      name: String(body.name || `Provider #${nextID}`),
      base_url: String(body.base_url || 'https://gitlab.com'),
      allow_private: Boolean(body.allow_private),
      external_account_login: body.provider_type === 'cnb' ? 'cnb-demo' : 'gitlab-demo',
      external_account_type: 'user',
      status: 'connected',
      last_verified_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : [],
      used_by: 0,
      has_custom_ca: Boolean(body.custom_ca),
    }
    gitProviderConnections.push(created)
    demoProviderRepos[created.id] = []
    return clone(created) as T
  }
  if (pathname === '/git-providers/connections/node-grants' && method === 'POST') {
    const grants = (body.grants as { connection_id: number; node_ids: string[] }[]) || []
    for (const { connection_id, node_ids } of grants) {
      const conn = gitProviderConnections.find((row) => row.id === connection_id)
      if (conn) conn.authorized_node_ids = [...new Set([...conn.authorized_node_ids, ...node_ids])]
    }
    return {} as T
  }
  const providerVerify = pathname.match(/^\/git-providers\/connections\/(\d+)\/verify$/)
  if (providerVerify && method === 'POST') {
    const conn = gitProviderConnections.find((row) => row.id === Number(providerVerify[1]))
    if (!conn) throw new ApiError('Git provider connection not found', 404, 23007)
    conn.status = 'connected'
    conn.last_error = ''
    conn.last_verified_at = new Date().toISOString()
    return clone(conn) as T
  }
  const providerRepos = pathname.match(/^\/git-providers\/connections\/(\d+)\/repositories$/)
  if (providerRepos && method === 'GET') {
    const id = Number(providerRepos[1])
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const items = (demoProviderRepos[id] || []).filter((item) => !q || `${item.full_name} ${item.description || ''}`.toLowerCase().includes(q))
    return clone({ items, page: 1, per_page: 30, has_more: false, total: items.length }) as T
  }
  const providerRefs = pathname.match(/^\/git-providers\/connections\/(\d+)\/refs$/)
  if (providerRefs && method === 'GET') {
    return clone({
      default_branch: 'main',
      branches: ['main', 'staging', 'release/v2'],
      tags: ['v1.2.0', 'v1.1.0'],
      commits: [
        { sha: '7a31f0c87aa1b2c3d4e5f60718293a4b5c6d7e8f', short_sha: '7a31f0c8', title: 'feat: tune compose healthcheck intervals', author: 'yuwei', authored_at: now },
        { sha: 'c4e91b20a1f8e7d6c5b4a39281706f5e4d3c2b1a', short_sha: 'c4e91b20', title: 'fix: pin redis image digest for staging', author: 'yuwei', authored_at: earlier },
        { sha: '9b204d7ef1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6', short_sha: '9b204d7e', title: 'chore: add production env template', author: 'ops-bot', authored_at: earlier },
      ],
    }) as T
  }
  const providerCompose = pathname.match(/^\/git-providers\/connections\/(\d+)\/compose-files$/)
  if (providerCompose && method === 'GET') {
    return clone({ compose_files: ['compose.yml', 'deploy/compose.prod.yaml'], environment_files: ['.env.example', 'deploy/.env.staging'], truncated: false }) as T
  }
  const providerFile = pathname.match(/^\/git-providers\/connections\/(\d+)\/file$/)
  if (providerFile && method === 'GET') {
    const filePath = (url.searchParams.get('path') || '').trim()
    const ref = (url.searchParams.get('ref') || 'main').trim()
    const samples: Record<string, string> = {
      'compose.yml': `services:\n  gateway:\n    image: ghcr.io/suma-demo/gateway:\${APP_TAG:-1.2.0}\n    restart: unless-stopped\n    ports:\n      - "8080:8080"\n    environment:\n      APP_ENV: \${APP_ENV:-production}\n      DATABASE_PASSWORD: \${DATABASE_PASSWORD}\n    healthcheck:\n      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/healthz"]\n      interval: 15s\n      timeout: 3s\n      retries: 3\n`,
      'deploy/compose.prod.yaml': `services:\n  gateway:\n    deploy:\n      replicas: 2\n    environment:\n      LOG_LEVEL: warn\n      METRICS_ENABLED: "true"\n`,
      '.env.example': `APP_ENV=production\nAPP_TAG=1.2.0\nDATABASE_PASSWORD=replace-me-secret\nREDIS_URL=redis://redis:6379/0\n`,
      'deploy/.env.staging': `APP_ENV=staging\nAPP_TAG=staging-latest\nDATABASE_PASSWORD=staging-secret-value\n`,
    }
    const content = samples[filePath]
    if (!content) throw new ApiError('file not found in repository', 404, 23019)
    return clone({ path: filePath, ref, content, truncated: false }) as T
  }
  const providerItem = pathname.match(/^\/git-providers\/connections\/(\d+)$/)
  if (providerItem && method === 'PUT') {
    const conn = gitProviderConnections.find((row) => row.id === Number(providerItem[1]))
    if (!conn) throw new ApiError('Git provider connection not found', 404, 23005)
    if (typeof body.name === 'string' && body.name.trim()) conn.name = body.name.trim()
    if (typeof body.base_url === 'string' && body.base_url.trim()) conn.base_url = body.base_url.trim()
    if (typeof body.allow_private === 'boolean') conn.allow_private = body.allow_private
    if (Array.isArray(body.authorized_node_ids)) conn.authorized_node_ids = body.authorized_node_ids as string[]
    conn.updated_at = new Date().toISOString()
    return clone(conn) as T
  }
  if (providerItem && method === 'DELETE') {
    const idx = gitProviderConnections.findIndex((row) => row.id === Number(providerItem[1]))
    if (idx >= 0) gitProviderConnections.splice(idx, 1)
    return { id: Number(providerItem[1]) } as T
  }
  if (pathname === '/git-providers/github/manifest/start' && method === 'POST') {
    return { action_url: 'https://github.com/settings/apps/new?state=demo', manifest: '{"name":"SUMA-GitOps-demo","public":false,"hook_attributes":{"active":false}}' } as T
  }

  if (pathname === '/credentials/git' && method === 'GET') return clone(gitCredentials) as T
  if (pathname === '/credentials/git/node-grants' && method === 'POST') {
    const grants = body.grants as {credential_id: number; node_ids: string[]}[]
    for (const {credential_id, node_ids} of grants) {
      const credential = gitCredentials.find(row => row.id === credential_id)
      if (credential) credential.authorized_node_ids = [...new Set([...credential.authorized_node_ids, ...node_ids])]
    }
    return {} as T
  }
  if (pathname === '/credentials/registries' && method === 'GET') return clone(registryCredentials) as T
  if (pathname === '/credentials/registries/node-grants' && method === 'POST') {
    const grants = body.grants as {credential_id: number; node_ids: string[]}[]
    for (const {credential_id, node_ids} of grants) {
      const credential = registryCredentials.find(row => row.id === credential_id)
      if (credential) credential.authorized_node_ids = [...new Set([...credential.authorized_node_ids, ...node_ids])]
    }
    return {} as T
  }
  if (pathname === '/credentials/docker-tls' && method === 'GET') return clone(tlsCredentials) as T
  const gitCredItem = pathname.match(/^\/credentials\/git(?:\/(\d+))?$/)
  if (gitCredItem) {
    const id = gitCredItem[1] ? Number(gitCredItem[1]) : 0
    if (method === 'POST') {
      const created: GitCredential = { id: Math.max(0, ...gitCredentials.map(r => r.id)) + 1, name: String(body.name || 'Git credential'), auth_type: (body.auth_type as GitCredential['auth_type']) || 'http_token', username: typeof body.username === 'string' ? body.username : undefined, fingerprint: `sha256:demo…${Math.random().toString(16).slice(2, 6)}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), used_by: 0, authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : [] }
      gitCredentials.push(created)
      return clone(created) as T
    }
    const idx = gitCredentials.findIndex(r => r.id === id)
    if (method === 'PUT' && idx >= 0) {
      gitCredentials[idx] = { ...gitCredentials[idx], name: String(body.name || gitCredentials[idx].name), auth_type: (body.auth_type as GitCredential['auth_type']) || gitCredentials[idx].auth_type, username: typeof body.username === 'string' ? body.username : gitCredentials[idx].username, authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : gitCredentials[idx].authorized_node_ids, updated_at: new Date().toISOString() }
      return clone(gitCredentials[idx]) as T
    }
    if (method === 'DELETE' && idx >= 0) { gitCredentials.splice(idx, 1); return { id } as T }
    return clone(gitCredentials[idx] ?? gitCredentials[0]) as T
  }
  const regCredItem = pathname.match(/^\/credentials\/registries(?:\/(\d+))?$/)
  if (regCredItem) {
    const id = regCredItem[1] ? Number(regCredItem[1]) : 0
    if (method === 'POST') {
      const created = { id: Math.max(0, ...registryCredentials.map(r => r.id)) + 1, name: String(body.name || 'Registry'), server_address: String(body.server_address || 'ghcr.io'), auth_type: String(body.auth_type || 'token'), username: String(body.username || ''), fingerprint: `sha256:demo…${Math.random().toString(16).slice(2, 6)}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), last_used_at: now, authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : [] }
      registryCredentials.push(created)
      return clone(created) as T
    }
    const idx = registryCredentials.findIndex(r => r.id === id)
    if (method === 'PUT' && idx >= 0) {
      registryCredentials[idx] = { ...registryCredentials[idx], name: String(body.name || registryCredentials[idx].name), server_address: String(body.server_address || registryCredentials[idx].server_address), auth_type: String(body.auth_type || registryCredentials[idx].auth_type), username: typeof body.username === 'string' ? body.username : registryCredentials[idx].username, authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : registryCredentials[idx].authorized_node_ids, updated_at: new Date().toISOString() }
      return clone(registryCredentials[idx]) as T
    }
    if (method === 'DELETE' && idx >= 0) { registryCredentials.splice(idx, 1); return { id } as T }
    return clone(registryCredentials[idx] ?? registryCredentials[0]) as T
  }
  const tlsCredItem = pathname.match(/^\/credentials\/docker-tls(?:\/(\d+))?$/)
  if (tlsCredItem) {
    const id = tlsCredItem[1] ? Number(tlsCredItem[1]) : 0
    if (method === 'POST') {
      const created = { id: Math.max(0, ...tlsCredentials.map(r => r.id)) + 1, name: String(body.name || 'Docker TLS'), fingerprint: `SHA256:DE:MO:${Math.random().toString(16).slice(2, 4).toUpperCase()}:99`, authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      tlsCredentials.push(created)
      return clone(created) as T
    }
    const idx = tlsCredentials.findIndex(r => r.id === id)
    if (method === 'PUT' && idx >= 0) {
      tlsCredentials[idx] = { ...tlsCredentials[idx], name: String(body.name || tlsCredentials[idx].name), authorized_node_ids: Array.isArray(body.authorized_node_ids) ? (body.authorized_node_ids as string[]) : tlsCredentials[idx].authorized_node_ids, updated_at: new Date().toISOString() }
      return clone(tlsCredentials[idx]) as T
    }
    if (method === 'DELETE' && idx >= 0) { tlsCredentials.splice(idx, 1); return { id } as T }
    return clone(tlsCredentials[idx] ?? tlsCredentials[0]) as T
  }
  if (pathname === '/settings' && method === 'GET') return clone(settings) as T
  if (pathname === '/settings' && method === 'PUT') {
    if ('general.timezone' in body && (typeof body['general.timezone'] !== 'string' || (body['general.timezone'] !== 'system' && !validTimeZone(body['general.timezone'])))) throw new ApiError('Invalid timezone', 400, 400)
    if ('security.browser_origin' in body) {
      const origin = typeof body['security.browser_origin'] === 'string' ? body['security.browser_origin'].trim() : ''
      if (origin && typeof location !== 'undefined' && origin !== location.origin) throw new ApiError('Browser origin must match the current page origin', 19004, 400)
      body['security.browser_origin'] = origin
    }
    for (const [key, value] of Object.entries(body)) {
      if (key in settings && typeof value === 'string') (settings as Record<string, string>)[key] = value
    }
    sessionStorage.setItem('suma-demo-timezone', settings['general.timezone'])
    sessionStorage.setItem('suma-demo-browser-origin', settings['security.browser_origin'])
    return clone(settings) as T
  }

  const taskEvidence = pathname.match(/^\/delivery-records\/by-task\/([^/]+)$/)
  if (taskEvidence) {
    const task = tasks.find(task => task.id === taskEvidence[1])
    const releaseID = task?.type.startsWith('cd.') ? taskReference(task, 'release_id') : undefined
    const history = demoDeliveryHistory().filter(row => matchesTaskEvidence(row, taskEvidence[1]))
    return clone({ records: { items: history.slice(0, 20), total: history.length, page: 1, page_size: 20 }, releases: releases.filter(row => row.task_id === taskEvidence[1] || row.id === releaseID).map(row => ({ id: row.id, project_id: row.project_id, project_name: deliveryProjects.find(project => project.id === row.project_id)?.name ?? '', status: row.status, commit_sha: row.commit_sha, commit_message: row.commit_message, created_at: row.created_at })) }) as T
  }
  if (pathname === '/delivery-records' && method === 'GET') {
    const history = demoDeliveryHistory()
    const search=(url.searchParams.get('search')||'').toLowerCase()
    const filtered=history.filter(row=>(!url.searchParams.has('task_id')||matchesTaskEvidence(row,url.searchParams.get('task_id')!))&&(!url.searchParams.has('source')||row.source===url.searchParams.get('source'))&&(!url.searchParams.has('operation')||row.operation===url.searchParams.get('operation'))&&(!url.searchParams.has('status')||row.status===url.searchParams.get('status'))&&(!search||[row.project_name,row.node_name||'',row.node_id||''].some(value=>value.toLowerCase().includes(search)))).sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id))
    const page=Number(url.searchParams.get('page')||1),pageSize=Number(url.searchParams.get('page_size')||20)
    return clone({items:filtered.slice((page-1)*pageSize,page*pageSize),total:filtered.length,page,page_size:pageSize}) as T
  }
  if (pathname === '/delivery-projects' && method === 'GET') return clone(deliveryProjects.map(project => ({ ...project, latest_publication: latestDemoPublication(project) }))) as T
  if (pathname === '/delivery-projects' && method === 'POST') {
    const name = String(body.name || '')
    if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(name)) throw new ApiError('Invalid delivery project name', 17713, 409)
    if (deliveryProjects.some(project => project.name === name)) throw new ApiError('Delivery project already exists', 17713, 409)
    const input = body.configuration as CDConfigureInput | undefined
    const targetIDs = input?.node_ids || body.node_ids as string[] || ['local']
    if (!targetIDs.length || targetIDs.some(id => !nodes.some(node => node.id === id && node.enabled))) throw new ApiError('Select enabled target nodes', 17713, 409)
    if (input && (!input.repository?.clone_url || !input.repository.compose_files?.length || input.repository.compose_files.some(file => !file || file.startsWith('/') || file.split('/').includes('..')))) throw new ApiError('Invalid repository or Compose file path', 17713, 409)
    let configuration: CDConfiguration | undefined
    let generatedSecret = ''
    if (input) {
      const authentication = input.repository.authentication
      const material = authentication.credential
      let sanitizedAuthentication = authentication.source === 'project' && material
        ? { source: 'project' as const, summary: { name: material.name, auth_type: material.auth_type, username: material.username, fingerprint: 'demo-project-credential' } }
        : { source: authentication.source, credential_id: authentication.credential_id }
      if (authentication.source === 'project' && material && authentication.save_to_center) {
        const credential = { ...gitCredentials[0], id: Math.max(...gitCredentials.map(row => row.id), 0) + 1, name: material.name, auth_type: material.auth_type, username: material.username, authorized_node_ids: [...targetIDs], used_by: 1 }
        gitCredentials.push(credential)
        sanitizedAuthentication = { source: 'center', credential_id: credential.id }
      }
      if (input.webhook_enabled && !input.webhook_secret) generatedSecret = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
      configuration = { ...input, initial_application_required: true, environment: (input.environment ?? []).map(variable => ({ name: variable.name, has_value: true })), automation_enabled: input.automation_enabled !== false, repository: { ...input.repository, authentication: sanitizedAuthentication }, configured: true, webhook_secret: '', webhook_id: input.webhook_enabled ? `demo-${name}` : undefined, desired_commit: '', observed_commit: '' }
      deliveryConfigurations.set(name, configuration)
      deliveryEnvironments.set(name, Object.fromEntries((input.environment ?? []).map(variable => [variable.name, variable.value ?? ''])))
    }
    const project: DeliveryProject = { id: Math.max(...deliveryProjects.map(row => row.id), 0) + 1, name, deployment_name: name, configured: !!input, automation_enabled: input?.automation_enabled !== false, repository_url: input?.repository.clone_url, git_ref: input?.repository.ref, node_ids: [...targetIDs], created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
    deliveryProjects.push(project)
    if (configuration) syncDeliveryRule(name, configuration, input?.timer_enabled)
    return clone({ ...project, ...(configuration ? { configuration: { ...configuration, webhook_secret: generatedSecret } } : {}) }) as T
  }
  if ((pathname === '/delivery-projects/test-connection' || /^\/delivery-projects\/[^/]+\/test-connection$/.test(pathname)) && method === 'POST') {
    const repository = body.repository as { clone_url: string; ref: string; ref_type: string }
    if (!repository?.clone_url || !repository.ref) throw new ApiError('Invalid Git connection configuration', 17714, 422)
    if (repository.clone_url.includes('missing')) throw new ApiError('git ls-remote failed: repository not found (HTTP 404)', 17715, 422)
    if (repository.ref === 'missing') throw new ApiError('remote branch "missing" was not found; check the reference name and credential access', 17715, 422)
    return { ref_checked: repository.ref_type !== 'commit', ...(repository.ref_type !== 'commit' ? { commit_sha: '7a31f0c87aa1b239536f00223344556677889900' } : {}) } as T
  }
  const deliveryMatch = pathname.match(/^\/delivery-projects\/([^/]+)(\/.*)?$/)
  if (deliveryMatch) {
    const name = deliveryMatch[1]
    const suffix = deliveryMatch[2] || ''
    const project = deliveryProjects.find((item) => item.name === name)
    if (!project) throw new ApiError('Delivery project not found', 17701, 404)
    if (suffix === '/environment' && method === 'GET') return clone(deliveryEnvironments.get(name) ?? {}) as T
    if (suffix === '/preview' && method === 'GET') {
      const config = deliveryConfigurations.get(name) || cdConfiguration(name)
      const compose = name === 'edge-portal'
        ? `services:\n  web:\n    image: ghcr.io/suma-demo/edge-portal:2.3.0\n    ports:\n      - "8090:8080"\n    restart: unless-stopped\n  api:\n    image: ghcr.io/suma-demo/edge-portal-api:2.3.0\n    environment:\n      - PORTAL_DOMAIN=\${PORTAL_DOMAIN}\n    restart: unless-stopped\n`
        : `services:\n  app:\n    image: ghcr.io/example/${name}:latest\n    restart: unless-stopped\n`
      const prodOverride = `services:\n  web:\n    deploy:\n      replicas: 1\n  api:\n    healthcheck:\n      test: ["CMD", "curl", "-f", "http://localhost:3000/health"]\n`
      return clone({
        record_id: project.active_release_id ? project.active_release_id + 1000 : 1,
        release_id: project.active_release_id ?? 1,
        commit_sha: project.observed_commit || project.desired_commit || '7a31f0c87aa1b239536f00223344556677889900',
        applied: Boolean(project.active_release_id || project.observed_commit),
        compose,
        files: config.repository.compose_files.map((path, index) => ({ path, content: index === 0 ? compose : prodOverride })),
        repository_environment: name === 'edge-portal' ? 'APP_ENV=production\nLOG_LEVEL=info\n' : 'APP_ENV=production\n',
        environment: config.environment ?? []
      }) as T
    }
    if (!suffix && method === 'GET') return clone(project) as T
    if (suffix === '/sync' && method === 'POST') { const run = taskCenter.dispatch('cd.sync', undefined, { project: name }, 'check'); return clone(tasks.find(task => task.id === run.task_id)) as T }
    if (!suffix && method === 'DELETE') { taskCenter.archive('cd.sync', undefined, name); deliveryProjects.splice(deliveryProjects.indexOf(project), 1); deliveryConfigurations.delete(name); return { name } as T }
    if (suffix === '/automation' && method === 'PUT') {
      if (body.expected_automation_version !== project.automation_version && body.enabled !== project.automation_enabled) throw new ApiError('Schedule changed concurrently; reload and retry', 22003, 409)
      project.automation_enabled = body.enabled === true
      const configuration = deliveryConfigurations.get(name) || cdConfiguration(name)
      configuration.automation_enabled = project.automation_enabled
      deliveryConfigurations.set(name, configuration)
      syncDeliveryRule(name, configuration)
      return clone(project) as T
    }
    if (suffix === '/configuration') {
      if (method === 'PUT') {
        const input = body as unknown as CDConfigureInput
        const current = deliveryConfigurations.get(name)
        if (current && (input.expected_automation_version !== undefined ? input.expected_automation_version !== current.automation_version : input.automation_enabled !== current.automation_enabled || input.sync_interval_seconds !== current.sync_interval_seconds || input.webhook_enabled !== current.webhook_enabled)) throw new ApiError('Schedule changed concurrently; reload and retry', 22003, 409)
        if (input.environment) {
          const current = deliveryEnvironments.get(name) ?? {}
          deliveryEnvironments.set(name, Object.fromEntries(input.environment.map(variable => [variable.name, variable.value ?? current[variable.name] ?? ''])))
        }
        const saved = { ...deliveryConfigurations.get(name) || cdConfiguration(name), ...input, environment: input.environment?.map(variable => ({ name: variable.name, has_value: true })) ?? deliveryConfigurations.get(name)?.environment ?? [], configured: true, repository: { ...input.repository, authentication: input.repository.authentication.source === 'project' ? { source: 'project' as const, summary: { name: input.repository.authentication.credential?.name || 'Project credential', auth_type: input.repository.authentication.credential?.auth_type || 'http_token' as const } } : { source: input.repository.authentication.source, credential_id: input.repository.authentication.credential_id } }, webhook_secret: '' }
        deliveryConfigurations.set(name, saved)
        project.configured = true
        project.automation_enabled = saved.automation_enabled
        project.repository_url = saved.repository.clone_url
        project.git_ref = saved.repository.ref
        project.node_ids = [...saved.node_ids]
        syncDeliveryRule(name, saved, input.timer_enabled)
      }
      return clone(deliveryConfigurations.get(name) || cdConfiguration(name)) as T
    }
    if (suffix === '/drift') {
      const drifted = Boolean(project.desired_commit && project.observed_commit && project.desired_commit !== project.observed_commit)
      const driftNodes = project.node_ids.map((nodeID) => {
        const node = nodes.find((item) => item.id === nodeID)
        const online = Boolean(node && node.enabled && node.status === 'online')
        const deployed = Boolean(project.observed_commit)
        return {
          node_id: nodeID,
          node_name: node?.name ?? nodeID,
          runtime_available: online,
          runtime_healthy: online && deployed,
          health_checks: online && deployed ? 2 : 0,
          runtime_containers: online && deployed ? 2 : 0,
          status: (!online ? 'unknown' : !deployed || drifted ? 'degraded' : 'healthy') as 'healthy' | 'degraded' | 'unknown',
          drifted: !deployed || drifted,
          active_release_id: project.active_release_id,
          active_commit: project.observed_commit || undefined,
          reason: !online ? 'Node is offline' : !deployed ? 'Not yet published' : undefined,
          health_summary: online && deployed ? '[{"State":"running","Health":"healthy"}]' : '[]',
          checked_at: now,
        }
      })
      return clone({
        drifted,
        status: !project.observed_commit || drifted ? 'degraded' : 'healthy',
        desired_commit: project.desired_commit ?? '',
        observed_commit: project.observed_commit ?? '',
        active_commit: project.observed_commit ?? '',
        active_release_id: project.active_release_id,
        runtime_healthy: driftNodes.every((item) => item.runtime_healthy),
        checked_at: now,
        nodes: driftNodes,
      } satisfies CDDrift) as T
    }
    const projectRecords = demoPublicationRecords(project)
    if (suffix.startsWith('/release-plans') || suffix === '/release-activity') {
      const config = clone(deliveryConfigurations.get(name) || cdConfiguration(name))
      return clone(mockReleasePlans(`batch/${name}`, suffix, method, body, url.searchParams.get('task_id'), JSON.stringify(config), result => completedDemoTask({type: 'cd.prepare', name: `Prepare ${name}`, params: {project: name}, result}), request => {
        const source = request.source_record_id ? projectRecords.find(record => record.id === request.source_record_id) : undefined
        const releaseID = source?.release_id ?? request.release_id
        let selectedRelease = releaseID ? releases.find(release => release.project_id === project.id && release.id === releaseID) : releases.find(release => release.project_id === project.id)
        if (!selectedRelease && releaseID) throw new ApiError('Git version not found', 17730, 404)
        if (!selectedRelease) {
          selectedRelease = {...structuredClone(releases[0]), id: Math.max(0, ...releases.map(release => release.id)) + 1, project_id: project.id, repository_url: config.repository.clone_url, git_ref: config.repository.ref, commit_sha: 'd'.repeat(40), commit_message: 'Demo candidate prepared', status: 'awaiting_approval', latest_record_id: undefined, deployments: [], task_id: undefined, approved_by: undefined, approved_at: undefined, created_at: new Date().toISOString()}
          releases.unshift(selectedRelease)
        }
        const release = selectedRelease
        if (request.operation !== 'deploy' && !source) throw new ApiError('Publication record not found', 17730, 404)
        if (source && !source.images_pinned && request.operation !== 'reapply') throw new ApiError('Historical image identity unavailable; reapply configuration explicitly', 17730, 422)
        const targetIDs = request.operation === 'retry' || request.operation === 'restore-failed' ? source?.attempts.filter(attempt => ['failed', 'interrupted'].includes(attempt.status)).map(attempt => attempt.node_id) ?? [] : source?.node_ids ?? config.node_ids
        return {view: {operation: request.operation ?? 'deploy', source_record_id: source?.id, release_id: release.id, commit_sha: release.commit_sha, commit_message: release.commit_message, compose_files: config.repository.compose_files, images_pinned: true, auto_rollback: config.auto_rollback, deployment_timeout: config.deployment_timeout, nodes: targetIDs.map(id => mockPlanNode(id, nodes.find(node => node.id === id)?.name ?? id, project.observed_commit || '', projectRecords.find(record => record.status === 'succeeded')?.id))}, execute: selected => {
          if ((deliveryConfigurations.get(name) || config).reconcile_mode === 'observe') throw new ApiError('Observe mode does not allow publishing', 17730, 422)
          const recordID = Math.max(1000, ...projectRecords.map(record => record.id)) + 1
          const operation = request.operation === 'retry' ? 'retry' as const : request.operation === 'restore-failed' ? 'rollback_failed' as const : request.operation === 'restore' || request.operation === 'reapply' ? 'manual_rollback' as const : 'deploy' as const
          const evidence = {project: name, record_id: recordID, release_id: release.id, operation}
          const task = completedDemoTask({type: `cd.${operation}`, name: `Publish ${name}`, params: evidence, result: evidence})
          const record: DeliveryRecord = {id: recordID, project_id: project.id, release_id: release.id, source_record_id: source?.id, operation, actor_name: user.username, trigger_type: 'manual', task_id: task.id, status: 'succeeded', snapshot_complete: true, images_pinned: true, config_hash: release.config_hash, image_references: JSON.stringify([`docker.io/library/busybox@sha256:${'7'.repeat(64)}`]), compose_files: JSON.stringify(config.repository.compose_files), environment_file: config.repository.environment_file, environment: config.environment ?? [], node_ids: selected, registry_credential_ids: config.registry_credential_ids, deployment_timeout: config.deployment_timeout, auto_rollback: config.auto_rollback, commit_sha: release.commit_sha, commit_message: release.commit_message, created_at: new Date().toISOString(), attempts: selected.map((id, index) => ({id: recordID * 100 + index, deployment_id: index + 1, operation, target_release_id: release.id, node_id: id, node_name: nodes.find(node => node.id === id)?.name ?? id, status: 'succeeded', created_at: new Date().toISOString()}))}
          selected.forEach(id => completedDemoTask({type: 'cd.deploy.node', name: `Publish to ${id}`, node_id: id, parent_task_id: task.id, params: evidence, result: evidence}))
          const liveConfig = deliveryConfigurations.get(name); if (liveConfig) { liveConfig.initial_application_required = false; liveConfig.observed_commit = release.commit_sha }
          projectRecords.unshift(record); release.latest_record_id = record.id; release.status = 'succeeded'; release.task_id = task.id; project.active_release_id = release.id; project.observed_commit = release.commit_sha
          if (operation === 'manual_rollback' || operation === 'rollback_failed') {const current = deliveryConfigurations.get(name); if (current) current.reconcile_mode = 'manual'}
          return task
        }}
      })) as T
    }
    if (suffix === '/records') {
      const filtered = projectRecords.filter(record => (!url.searchParams.has('release_id') || record.release_id === Number(url.searchParams.get('release_id'))) && (!url.searchParams.has('operation') || record.operation === url.searchParams.get('operation')) && (!url.searchParams.has('status') || record.status === url.searchParams.get('status')))
      const page = Number(url.searchParams.get('page') || 1), pageSize = Number(url.searchParams.get('page_size') || 20)
      return clone({ items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, page_size: pageSize, counts: Object.fromEntries(['deploy', 'retry', 'manual_rollback', 'auto_rollback', 'rollback_failed'].map(operation => [operation, projectRecords.filter(record => record.operation === operation).length])) }) as T
    }
    const recordMatch = suffix.match(/^\/records\/(\d+)(\/environment)?$/)
    if (recordMatch) return clone(recordMatch[2] ? (deliveryEnvironments.get(name) ?? {}) : projectRecords.find(record => record.id === Number(recordMatch[1]))) as T
    const actionMatch = suffix.match(/^\/releases\/(\d+)\/(deploy|rollback|reject)$/)
    if (actionMatch && method === 'POST') {
      const release = releases.find(release => release.id === Number(actionMatch[1]) && release.project_id === project.id)
      if (!release) throw new ApiError('Release not found', 17706, 404)
      if (actionMatch[2] === 'reject') { release.status = 'rejected'; return clone(release) as T }
      const source = actionMatch[2] === 'rollback' ? projectRecords.find(record => record.id === body.record_id && record.release_id === release.id) : undefined
      if (actionMatch[2] === 'rollback' && !source) throw new ApiError('Configuration record not found', 17706, 404)
      const baseRecord = source || demoRecordForRelease(project, release)
      if (!baseRecord) throw new ApiError('Configuration record not found', 17706, 404)
      const overrideNodes = Array.isArray(body.node_ids) && body.node_ids.every((node): node is string => typeof node === 'string') ? body.node_ids : undefined
      const record: DeliveryRecord = { ...baseRecord, id: Math.max(...projectRecords.map(record => record.id), 1000) + 1, operation: source ? 'manual_rollback' : 'deploy', source_record_id: source?.id, status: 'succeeded', actor_name: user.username, node_ids: overrideNodes || source?.node_ids || cdConfiguration(name).node_ids, created_at: new Date().toISOString() }
      const evidence = { project: name, operation: record.operation, record_id: record.id, release_id: release.id }
      const task = completedDemoTask({ type: `cd.${record.operation}`, name: `Deliver ${name}`, params: evidence, result: evidence })
      for (const nodeID of record.node_ids) completedDemoTask({ type: 'cd.deploy.node', name: `Deliver ${name} to ${nodeID}`, node_id: nodeID, parent_task_id: task.id, params: evidence, result: evidence })
      record.task_id = task.id; release.task_id = task.id
      projectRecords.unshift(record); release.latest_record_id = record.id; release.status = 'succeeded'; project.active_release_id = release.id
      return clone({ task, record_id: record.id }) as T
    }
    if (suffix === '/releases') return clone(releases.filter(release => release.project_id === project.id)) as T
    return {} as T
  }

  const nodeMatch = pathname.match(/^\/nodes\/([^/]+)(\/.*)?$/)
  if (nodeMatch) {
    const nodeID = nodeMatch[1]
    const suffix = nodeMatch[2] || ''
    const containers = nodeContainers(nodeID)
    if (suffix === '/containers' && method === 'POST') {
      const node = nodes.find(node => node.id === nodeID && node.enabled && node.status !== 'offline')
      if (!node) throw new ApiError('Docker node is unavailable', 20008, 503)
      const raw = body as unknown as CreateContainerRequest
      const input = containerCreateRequest({ ...raw, command: raw.command.join('\n'), entrypoint: raw.entrypoint.join('\n'), memory_mb: String(raw.memory_mb), cpus: String(raw.cpus) } satisfies ContainerCreateDraft, false)
      if (containers.some(row => row.name === input.name)) throw new ApiError('Container name is already in use', 20262, 409)
      const id = [...crypto.getRandomValues(new Uint8Array(32))].map(value => value.toString(16).padStart(2, '0')).join('')
      const created = new Date().toISOString()
      const row: ContainerSummary = { id, name: input.name, image: input.image, command: input.command.join(' '), created, state: input.start ? 'running' : 'created', status: input.start ? 'Up' : 'Created', ports: input.ports.map(port => ({ private_port: port.container_port, public_port: port.host_port || 32768, type: port.protocol, ip: port.host_ip })), networks: input.network === 'none' ? [] : [{ name: input.network }], labels: {}, cpu_percent: 0, memory_bytes: 0, uptime_seconds: 0 }
      containers.push(row)
      containerSets[nodeID] = containers
      createdContainerDetails.set(nodeID + ':' + id, { ...row, pid: input.start ? 1 : 0, entrypoint: input.entrypoint, working_directory: input.working_directory, restart_policy: input.restart_policy, read_only_rootfs: input.read_only_rootfs, network_mode: input.network, environment: input.environment.map(variable => ({ key: variable.key, sensitive: true })), mounts: input.mounts.map(mount => ({ type: mount.type, name: mount.type === 'volume' ? mount.source : undefined, source: mount.source, destination: mount.target, read_write: !mount.read_only })), networks: (row.networks ?? []).map(network => ({ name: network.name, ip_address: '', gateway: '', mac_address: '' })) })
      const task: TaskRecord = { id: crypto.randomUUID(), scope: 'node', node_id: nodeID, node_name: node.name, type: 'container.create', name: 'Create ' + input.name, status: 'success', progress: 100, message: 'Container ready: ' + id, created_at: created }
      createdContainerIDs.set(task.id, id)
      tasks.unshift(task)
      audits.unshift({ id: Math.max(...audits.map(row => row.id)) + 1, scope: 'node', node_id: nodeID, node_name: node.name, user_id: 1, action: 'container.create', resource_type: 'container', resource_name: id, task_id: task.id, ip: '127.0.0.1', result: 'success', created_at: created })
      return clone(task) as T
    }
    const creationSteps = suffix.match(/^\/tasks\/([^/]+)\/steps$/)
    if (creationSteps && createdContainerIDs.has(creationSteps[1])) return clone([{ id: 'container:' + createdContainerIDs.get(creationSteps[1]), status: 'Created', current: 1, total: 1, progress: 100 }]) as T
    if (['/overview/info', '/overview/metrics', '/overview/resources', '/overview/disk'].includes(suffix)) {
      const fleet = await demoApi<{ nodes: import('../features/overview/types').FleetNode[] }>('/fleet/overview')
      const node = fleet.nodes.find((item) => item.id === nodeID)
      if (!node || !node.enabled || node.status !== 'online') throw new Error('Docker node is unavailable')
      if (suffix === '/overview/info') return clone({ name: node.hostname, server_version: node.engine_version, operating_system: node.os, os_version: node.os_version, architecture: node.architecture, kernel_version: node.kernel_version, containers_running: node.containers_running, containers_paused: node.containers_paused, containers_stopped: node.containers_stopped, images: node.images, cpus: node.cpus, memory_bytes: node.memory_total_bytes, storage_driver: node.storage_driver, logging_driver: node.logging_driver, cgroup_driver: node.cgroup_driver, cgroup_version: node.cgroup_version, default_runtime: node.default_runtime, live_restore: node.live_restore, security_options: node.security_options }) as T
      if (suffix === '/overview/resources') return clone({ networks: node.networks, volumes: node.volumes }) as T
      if (suffix === '/overview/disk') return clone({ docker_disk_usage_bytes: node.docker_disk_usage_bytes }) as T
      const size = url.searchParams.get('size') || 'medium'
      if (!['small', 'medium', 'large'].includes(size)) throw new Error('Invalid overview card size')
      const metrics = { metrics_available: node.metrics_available, container_cpu_percent: node.container_cpu_percent, container_memory_bytes: node.container_memory_bytes }
      if (size === 'small') return clone(metrics) as T
      return clone({ ...metrics, container_network_rx_bytes: node.container_network_rx_bytes, container_network_tx_bytes: node.container_network_tx_bytes, container_block_read_bytes: node.container_block_read_bytes, container_block_write_bytes: node.container_block_write_bytes, longest_container_uptime_seconds: node.longest_container_uptime_seconds, containers: size === 'large' ? node.containers : node.containers.map(({ id, name, image, state, available, cpu_percent, memory_bytes }) => ({ id, name, image, state, available, cpu_percent, memory_bytes })) }) as T
    }
    const operation = operationsDemo(suffix, url)
    if (operation.handled) return clone(operation.value) as T
    if (suffix === '/tasks') {
      const rows = tasks.filter(item => item.scope === 'node' && item.node_id === nodeID)
      return clone(url.searchParams.get('view') === 'summary' ? rows.map(({ params: _params, result: _result, ...row }) => row) : rows) as T
    }
    if (/^\/tasks\/[^/]+\/logs$/.test(suffix)) return clone([{ id: 1, level: 'info', message: 'Task accepted by SUMA task service', created_at: earlier }, { id: 2, level: 'info', message: 'Docker operation completed successfully', created_at: now }]) as T
    if (/^\/tasks\/[^/]+\/steps$/.test(suffix)) return clone([{ id: 'download', status: 'success', current: 1, total: 1, progress: 100 }, { id: 'extract', status: 'success', current: 1, total: 1, progress: 100 }]) as T
    if (/^\/tasks\/[^/]+\/cancel$/.test(suffix)) return {} as T
    if (/^\/tasks\/[^/]+$/.test(suffix)) return clone(tasks.find((item) => suffix.endsWith(item.id)) ?? { id: suffix.split('/').pop(), scope: 'node', node_id: nodeID, node_name: nodes.find((item) => item.id === nodeID)?.name ?? nodeID, type: 'compose.pull', name: 'Compose operation', status: 'success', progress: 100, message: 'Operation completed', created_at: now }) as T
    if (suffix === '/audit-logs') return clone(audits.filter((item) => item.scope === 'node' && item.node_id === nodeID)) as T
    if (suffix === '/overview') {
      const running = containers.filter((item) => item.state === 'running')
      return clone({ host: { hostname: nodes.find((item) => item.id === nodeID)?.name ?? nodeID, os: 'Ubuntu 24.04.3 LTS', kernel: '6.8.0-71-generic', architecture: 'x86_64', cpus: 8, uptime_seconds: 1_284_220, cpu_percent: 31.4, memory_used: 6_978_321_408, memory_total: 17_179_869_184, disk_used: 184_683_593_728, disk_total: 512_110_190_592 }, containers: { cpu_percent: running.reduce((sum, item) => sum + item.cpu_percent, 0), memory_bytes: running.reduce((sum, item) => sum + item.memory_bytes, 0) }, docker: { server_version: nodes.find((item) => item.id === nodeID)?.engine_version ?? '28.3.3', containers_running: running.length, containers_stopped: containers.length - running.length, images: images.length }, docker_disk_usage_bytes: 14_495_514_624 }) as T
    }
    if (suffix === '/containers' && method === 'GET') return clone(containers) as T
    if (suffix === '/containers/runtime') return clone(containers.map((row, index) => ({ ...demoContainerDiagnostics(row).runtime, memory_limit_bytes: index % 2 ? 0 : 2 ** 30 }))) as T
    if (suffix === '/containers/metrics') {
      const sampled = Date.now()
      return clone(containers.filter(row => row.state === 'running').map(({ id, cpu_percent, memory_bytes, uptime_seconds }, index) => ({ id, available: true, cpu_percent, memory_bytes, uptime_seconds, sampled_at: new Date(sampled).toISOString(), started_at: earlier, network_rx_bytes: 2 ** 20 + Math.floor((sampled - containerMetricsEpoch) / 1000 * (index + 1) * 2048), network_tx_bytes: 2 ** 19 + Math.floor((sampled - containerMetricsEpoch) / 1000 * (index + 1) * 1024) } satisfies ContainerMetrics))) as T
    }
    if (suffix === '/containers/batch') return clone({ results: (body.ids as string[] || []).map((id) => ({ id, success: true })) }) as T
    const fileMatch = suffix.match(/^\/containers\/([^/]+)\/files(?:\/(content|history|history\/\d+|restore|actions))?$/)
    if (fileMatch) {
      const treeKey = `${nodeID}:${fileMatch[1]}`
      if (!demoFileTrees.has(treeKey)) demoFileTrees.set(treeKey, new Map([['/', { type: 'directory', content: '' }], ['/data', { type: 'directory', content: '' }], ['/data/config.yaml', { type: 'file', content: 'server:\n  port: 8080\n  mode: production\n' }], ['/data/notes.md', { type: 'file', content: '# Persistent files\n\nEdit this file to preview version history.\n' }], ['/etc', { type: 'directory', content: '' }], ['/etc/suma-demo.conf', { type: 'file', content: 'mode=container-layer\n' }]]))
      const tree = demoFileTrees.get(treeKey)!
      const section = fileMatch[2] || ''
      const filePath = String(url.searchParams.get('path') || body.path || '/')
      const mount = { type: 'volume', name: 'gateway-prod_data', source: '/var/lib/docker/volumes/gateway-prod_data/_data', destination: '/data', read_write: true, is_directory: true }
      const contentView = (name: string) => ({ path: name, content: tree.get(name)?.content ?? '', etag: demoFileHash(tree.get(name)?.content ?? ''), persistent: name.startsWith('/data/'), read_only: false, single_file_bind: false })
      if (!section && method === 'GET') {
        const folder = filePath.replace(/\/$/, '') || '/'
        const entries = [...tree.entries()].filter(([name]) => name !== folder && (name.slice(0, name.lastIndexOf('/')) || '/') === folder).map(([name, value]) => ({ name: name.split('/').pop(), path: name, type: value.type, size: value.content.length, modified_at: 1780020000, mount: name.startsWith('/data') ? mount : undefined }))
        return clone({ path: folder, entries, mounts: [mount], current_mount: folder.startsWith('/data') ? mount : undefined }) as T
      }
      if (section === 'content' && method === 'GET') return clone(contentView(filePath)) as T
      if (section === 'content' && method === 'PUT') {
        const name = String(body.path)
        const before = tree.get(name)?.content ?? ''
        if (body.etag !== demoFileHash(before)) throw new ApiError('File changed since it was opened', 20400, 409)
        const key = `${treeKey}:${name}`
        const rows = demoFileHistory.get(key) ?? []
        if (!rows.length) rows.push({ id: 1, content: before, created_at: earlier, baseline: true })
        rows.push({ id: rows.length + 1, content: String(body.content ?? ''), created_at: new Date().toISOString(), baseline: false })
        demoFileHistory.set(key, rows)
        tree.set(name, { type: 'file', content: String(body.content ?? '') })
        return clone(contentView(name)) as T
      }
      if (section === 'history') return clone((demoFileHistory.get(`${treeKey}:${filePath}`) ?? []).slice().reverse().map((item) => ({ id: item.id, hash: demoFileHash(item.content), created_at: item.created_at, baseline: item.baseline }))) as T
      if (section.startsWith('history/')) {
        const item = (demoFileHistory.get(`${treeKey}:${filePath}`) ?? []).find((row) => row.id === Number(section.split('/')[1]))
        return clone({ path: filePath, content: item?.content ?? '', etag: demoFileHash(item?.content ?? ''), persistent: true }) as T
      }
      if (section === 'restore') {
        const name = String(body.path)
        const item = (demoFileHistory.get(`${treeKey}:${name}`) ?? []).find((row) => row.id === Number(body.revision_id))
        if (!item) throw new ApiError('Revision not found', 20400, 404)
        const before = tree.get(name)?.content ?? ''
        if (body.etag !== demoFileHash(before)) throw new ApiError('File changed since it was opened', 20400, 409)
        const rows = demoFileHistory.get(`${treeKey}:${name}`) ?? []
        rows.push({ id: rows.length + 1, content: item.content, created_at: new Date().toISOString(), baseline: false })
        demoFileHistory.set(`${treeKey}:${name}`, rows)
        tree.set(name, { type: 'file', content: item.content })
        return clone(contentView(name)) as T
      }
      if (section === 'actions') {
        const name = String(body.path)
        const target = String(body.target || '')
        if (body.action === 'create_file' || body.action === 'create_directory') tree.set(name, { type: body.action === 'create_file' ? 'file' : 'directory', content: '' })
        if (body.action === 'delete') for (const key of tree.keys()) if (key === name || key.startsWith(`${name}/`)) tree.delete(key)
        if (body.action === 'copy' || body.action === 'move' || body.action === 'rename') {
          for (const [key, value] of [...tree.entries()]) if (key === name || key.startsWith(`${name}/`)) { tree.set(target + key.slice(name.length), { ...value }); if (body.action !== 'copy') tree.delete(key) }
        }
        return clone(['copy', 'move', 'delete'].includes(String(body.action)) ? completedDemoTask({ type: 'container.files', name: `File ${String(body.action)} ${name}`, node_id: nodeID, params: { action: body.action, path: name, target }, result: { path: name, target } }) : { path: name, target }) as T
      }
    }
    const observationMatch = suffix.match(/^\/containers\/([^/]+)\/(runtime|events)$/)
    if (observationMatch) {
      const row = containers.find(item => item.id === observationMatch[1])
      if (!row) throw new ApiError('Container not found', 20212, 404)
      if (observationMatch[2] === 'runtime') return clone(demoContainerDiagnostics(row)) as T
      const actions = ['create', 'start', 'health_status', 'restart', 'health_status']
      return clone({ source: 'docker', coverage: 'engine_retained', requested_since: url.searchParams.get('since'), requested_until: url.searchParams.get('until'), truncated: false, events: actions.map((action, i) => { const time = Date.now() - (actions.length - i) * 60_000; return { id: `demo-${row.id}-${i}`, node_id: nodeID, container_id: row.id, time: new Date(time).toISOString(), time_nano: String(BigInt(time) * 1000000n), action, exit_code: null, health_status: action === 'health_status' ? i === 2 ? 'unhealthy' : 'healthy' : undefined } }) }) as T
    }
    const containerMatch = suffix.match(/^\/containers\/([^/]+)(?:\/(start|stop|restart|pause|unpause|kill))?$/)
    if (containerMatch) {
      const idx = containers.findIndex(item => item.id === containerMatch[1])
      if (idx < 0) throw new ApiError('Container not found', 20212, 404)
      const row = containers[idx]
      const action = containerMatch[2]
      const nodeName = nodes.find((item) => item.id === nodeID)?.name ?? nodeID
      if (method === 'DELETE') {
        if (row.state === 'running' && url.searchParams.get('force') !== 'true') throw new ApiError('Stop the container before removing it', 20215, 409)
        containers.splice(idx, 1)
        audits.unshift({ id: Math.max(...audits.map(item => item.id), 0) + 1, scope: 'node', node_id: nodeID, node_name: nodeName, user_id: 1, action: 'container.remove', resource_type: 'container', resource_name: row.id, ip: '127.0.0.1', result: 'success', created_at: new Date().toISOString() })
        return {} as T
      }
      if (action) {
        row.state = action === 'stop' || action === 'kill' ? 'exited' : action === 'pause' ? 'paused' : 'running'
        row.status = row.state === 'running' ? 'Up a few seconds' : row.state
        audits.unshift({ id: Math.max(...audits.map(item => item.id), 0) + 1, scope: 'node', node_id: nodeID, node_name: nodeName, user_id: 1, action: `container.${action}`, resource_type: 'container', resource_name: row.id, ip: '127.0.0.1', result: 'success', created_at: new Date().toISOString() })
      }
      if (method === 'PATCH' && typeof body.name === 'string') row.name = body.name
      const detail: ContainerDetail = createdContainerDetails.get(nodeID + ':' + row.id) ?? { ...row, pid: row.state === 'running' ? 12984 : 0, entrypoint: ['/docker-entrypoint.sh'], working_directory: '/app', restart_policy: 'unless-stopped', read_only_rootfs: false, network_mode: 'bridge', environment: [{ key: 'APP_ENV', value: 'production', sensitive: false }, { key: 'DATABASE_PASSWORD', sensitive: true }], mounts: [{ type: 'volume', name: 'gateway-prod_data', source: '/var/lib/docker/volumes/gateway-prod_data/_data', destination: '/data', read_write: true }], networks: (row.networks ?? []).map(network => ({ ...network, ip_address: network.ip_address ?? '', gateway: '172.22.0.1', mac_address: '02:42:ac:16:00:03' })) }
      return clone(detail) as T
    }

    if (suffix === '/images' && method === 'GET') return clone(images) as T
    if (suffix === '/images/pull') {
      const reference = String(body.reference ?? body.image ?? 'demo image').trim()
      if (reference && !images.some((item) => item.tags.includes(reference))) {
        images.unshift({ id: `sha256:${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`, tags: [reference], digests: [`sha256:${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`], size: 42_500_000, created: new Date().toISOString(), containers: 0, architecture: 'amd64', os: 'linux', author: 'SUMA Demo', docker_version: '28.3.3', layers: ['sha256:base', 'sha256:layer1'] })
      }
      const nodeName = nodes.find((item) => item.id === nodeID)?.name ?? nodeID
      const task = completedDemoTask({ type: 'image.pull', name: `Pull ${reference}`, node_id: nodeID, params: { reference }, result: { reference } })
      audits.unshift({ id: Math.max(...audits.map(item => item.id), 0) + 1, scope: 'node', node_id: nodeID, node_name: nodeName, user_id: 1, action: 'image.pull', resource_type: 'image', resource_name: reference, task_id: task.id, ip: '127.0.0.1', result: 'success', created_at: new Date().toISOString() })
      return clone(task) as T
    }
    const imageTagMatch = suffix.match(/^\/images\/([^/]+)\/tag$/)
    if (imageTagMatch && method === 'POST') {
      const target = images.find((item) => item.id === imageTagMatch[1])
      const ref = String(body.reference ?? '').trim()
      if (target && ref && !target.tags.includes(ref)) target.tags.push(ref)
      return {} as T
    }
    if (suffix.startsWith('/images/') && method === 'GET') return clone(images.find((item) => suffix.includes(item.id)) ?? images[0]) as T
    if (suffix.startsWith('/images/') && method === 'DELETE') {
      const targetID = suffix.slice('/images/'.length)
      const idx = images.findIndex((item) => item.id === targetID)
      if (idx >= 0 && images[idx].containers === 0) images.splice(idx, 1)
      return {} as T
    }
    if (suffix.startsWith('/images/')) return {} as T

    if (suffix === '/networks' && method === 'GET') return clone(networks) as T
    if (suffix === '/networks' && method === 'POST') {
      const name = String(body.name ?? '').trim()
      const created = { id: `network-${crypto.randomUUID().slice(0, 8)}`, name, driver: String(body.driver || 'bridge'), scope: 'local', ipv6: Boolean(body.ipv6), internal: false, ipam: body.subnet || body.gateway ? [{ subnet: String(body.subnet || ''), gateway: String(body.gateway || '') }] : [{ subnet: '172.26.0.0/16', gateway: '172.26.0.1' }], containers: 0, attached_containers: [] }
      networks.push(created)
      return clone(created) as T
    }
    if (suffix.startsWith('/networks/') && method === 'GET') return clone(networks.find((item) => item.id === suffix.slice('/networks/'.length)) ?? networks[0]) as T
    if (suffix.startsWith('/networks/') && method === 'DELETE') {
      const id = suffix.slice('/networks/'.length)
      const idx = networks.findIndex((item) => item.id === id)
      if (idx >= 0 && networks[idx].containers === 0) networks.splice(idx, 1)
      return {} as T
    }
    if (suffix.startsWith('/networks')) return {} as T
    if (suffix === '/volumes' && method === 'GET') return clone(volumes) as T
    if (suffix === '/volumes' && method === 'POST') {
      const name = String(body.name ?? '').trim()
      const created = { name, driver: String(body.driver || 'local'), mountpoint: `/var/lib/docker/volumes/${name}/_data`, created_at: new Date().toISOString(), used_by: [], size: 0 }
      volumes.push(created)
      return clone(created) as T
    }
    if (suffix.startsWith('/volumes/') && method === 'DELETE') {
      const name = suffix.slice('/volumes/'.length)
      const idx = volumes.findIndex((item) => item.name === name)
      if (idx >= 0 && volumes[idx].used_by.length === 0) volumes.splice(idx, 1)
      return {} as T
    }
    if (suffix.startsWith('/volumes')) return {} as T

    if (suffix === '/projects' && method === 'GET') return clone(projects.map((item) => ({ ...item, declared_service_names: projectConfigurations.get(`${nodeID}/${item.name}`)?.declared_service_names ?? item.declared_service_names, node_id: nodeID, scope: { kind: 'engine', id: nodeID }, ref: { ...item.ref, scope: { kind: 'engine', id: nodeID } } }))) as T
    if (suffix === '/projects/validate') {
      const content = String(body.compose ?? '')
      if (composeProblems(content).length || !configKeys(content, ['services']).length || configKeys(content, ['services']).some((service) => !configValue(content, ['services', service, 'image']) && !configValue(content, ['services', service, 'build']))) throw new ApiError('Compose validation failed', 20412, 422)
      return { valid: true } as T
    }
    if (suffix === '/projects' && method === 'POST') {
      const name = String(body.name ?? '')
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(name) || composeProblems(String(body.compose)).length) throw new ApiError('Invalid Project configuration', 20403, 422)
      if (projects.some((row) => row.name === name)) throw new ApiError('Project already exists', 20405, 409)
      const summary: ProjectSummary = { ...clone(projects[0]), name, native_name: name, node_id: nodeID, managed: true, source: 'managed', declared_service_names: configKeys(String(body.compose), ['services']), service_count: 0, instance_count: 0, status: 'stopped', scope: { kind: 'engine', id: nodeID }, ref: { backend: 'compose', scope: { kind: 'engine', id: nodeID }, native_name: name }, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      projects.push(summary)
      const detail: Project = { ...projectDetail(summary), compose: String(body.compose), environment: String(body.environment ?? ''), revision: `demo-config-${++projectRevision}` }
      projectConfigurations.set(`${nodeID}/${name}`, detail)
      return clone(detail) as T
    }
    if (suffix === '/projects/batch') return {} as T
    const projectMatch = suffix.match(/^\/projects\/compose\/([^/]+)(\/.*)?$/)
    if (projectMatch) {
      const name = projectMatch[1]
      const rest = projectMatch[2] || ''
      const row = projects.find((item) => item.name === name) ?? projects[0]
      const configurationKey = `${nodeID}/${name}`
      const detail = projectConfigurations.get(configurationKey) ?? { ...projectDetail(row), revision: 'demo-config-0' }
      const cd=projectCDConfigurations.get(configurationKey) ?? {configured:false,enabled:false,revision:0,repository:{clone_url:'',ref_type:'branch',ref:'main',compose_files:['compose.yml'],environment_file:'',authentication:{source:'none'}},environment:[],registry_credential_ids:[],deployment_timeout:120,sync_interval_seconds:300,automation_enabled:false,reconcile_mode:'manual',auto_rollback:false,initial_application_required:true,webhook_enabled:false} satisfies ProjectCDConfiguration
      const records=projectCDRecords.get(configurationKey) ?? []
      if(rest.startsWith('/gitops')){
        const action=rest.slice('/gitops'.length)
        if(action==='' && method==='GET')return clone(cd) as T
        if(action.startsWith('/release-plans') || action === '/release-activity') return clone(mockReleasePlans(`project/${configurationKey}`, action, method, body, url.searchParams.get('task_id'), JSON.stringify(cd), result => completedDemoTask({type: 'project.cd.prepare', name: `Prepare ${name}`, node_id: nodeID, params: {project: name}, result}), request => {
          const source = request.source_record_id ? records.find(record => record.id === request.source_record_id) : undefined
          if (request.operation !== 'deploy' && !source) throw new ApiError('Publication record not found', 17730, 404)
          if (source && !source.images_pinned && request.operation !== 'reapply') throw new ApiError('Historical images are not pinned', 17730, 422)
          return {view: {operation: request.operation ?? 'deploy', source_record_id: source?.id, commit_sha: source?.commit_sha ?? 'd'.repeat(40), commit_message: source?.commit_message ?? 'Demo Git configuration', compose_files: cd.repository.compose_files, images_pinned: true, auto_rollback: cd.auto_rollback, deployment_timeout: cd.deployment_timeout, nodes: [mockPlanNode(nodeID, nodes.find(node => node.id === nodeID)?.name ?? nodeID, cd.applied?.commit_sha ?? '', cd.applied?.id)]}, execute: () => {
            if (cd.reconcile_mode === 'observe') throw new ApiError('Observe mode does not allow publishing', 17730, 422)
            const recordID = Math.max(0, ...records.map(record => record.id)) + 1
            const operation = request.operation === 'retry' ? 'retry' : request.operation === 'restore' || request.operation === 'reapply' ? 'rollback' : 'apply'
            const task = completedDemoTask({type: `project.cd.${operation}`, name: `Publish ${name}`, node_id: nodeID, params: {project: name}, result: {project: name, record_id: recordID, operation}})
            const record: ProjectCDRecord = {id: recordID, operation, status: 'succeeded', task_id: task.id, actor: user.username, revision: cd.revision, commit_sha: source?.commit_sha ?? 'd'.repeat(40), commit_message: 'Demo Git configuration', config_hash: 'e'.repeat(64), created_at: new Date().toISOString(), failure_reason: '', images_pinned: true}
            records.unshift(record); projectCDRecords.set(configurationKey, records); cd.applied = record; cd.initial_application_required = false
            if (operation === 'rollback') cd.reconcile_mode = 'manual'
            projectCDConfigurations.set(configurationKey, cd)
            return task
          }}
        })) as T
        if(action==='/test-connection')return {ref_checked:true,commit_sha:'d'.repeat(40)} as T
        if(action==='/drift')return clone({status: cd.applied ? 'healthy' : 'unknown', reason: cd.applied ? 'hash_and_health_match' : 'pending_application', checked_at: now}) as T
        if(action==='/records'){const history=url.searchParams.get('include_checks')==='true'?records:records.filter(record=>!['check','prepare'].includes(record.operation));return clone({items:history.slice((Number(url.searchParams.get('page')||1)-1)*20,Number(url.searchParams.get('page')||1)*20),total:history.length}) as T}
        if(action==='/preview')return clone({record_id:cd.candidate?.id ?? cd.applied?.id,commit_sha:'d'.repeat(40),applied:!!cd.applied,compose:detail.compose,files:cd.repository.compose_files.map(path=>({path,content:detail.compose})),repository_environment:'APP_ENV=production\n'}) as T
        if(action==='/environment/values')return clone(projectCDValues.get(configurationKey) ?? {}) as T
        if(action==='/environment' && method==='GET')return clone(cd.environment) as T
        if(body.expected_revision!==undefined && body.expected_revision!==cd.revision)throw new ApiError('CD configuration changed',20902,409)
        if(action==='' && method==='PUT'){
          const next:ProjectCDConfiguration={...cd,...body,configured:true,enabled:true,revision:cd.revision+1,repository:{...cd.repository,...(typeof body.repository==='object'&&body.repository!==null?body.repository:{})}}
          next.repository.authentication={...next.repository.authentication,credential:undefined}
          if(Array.isArray(body.environment)){const values:Record<string,string>={};for(const variable of body.environment)if(typeof variable.name==='string' && typeof variable.value==='string')values[variable.name]=variable.value;projectCDValues.set(configurationKey,values);next.environment=Object.keys(values).map(name=>({name,has_value:true}))}
          projectCDConfigurations.set(configurationKey,next);syncProjectRule(nodeID,name,next,typeof body.timer_enabled==='boolean'?body.timer_enabled:undefined);return clone(next) as T
        }
        if(action==='/environment' && method==='PUT'){
          const values=projectCDValues.get(configurationKey) ?? {};const nextValues:Record<string,string>={}
          if(Array.isArray(body.environment))for(const variable of body.environment)if(typeof variable.name==='string')nextValues[variable.name]=typeof variable.value==='string'?variable.value:values[variable.name]??''
          projectCDValues.set(configurationKey,nextValues);cd.environment=Object.keys(nextValues).map(name=>({name,has_value:true}));cd.revision++;cd.candidate=undefined;projectCDConfigurations.set(configurationKey,cd);return clone(cd) as T
        }
        if(action==='/check'){const run=taskCenter.dispatch('project.cd.check',nodeID,{project:name},'check');return clone(tasks.find(task=>task.id===run.task_id)) as T}
        if(action==='/automation'){if(body.enabled===true && cd.initial_application_required)throw new ApiError('Confirm first application',20902,422);cd.automation_enabled=body.enabled===true;cd.revision++;projectCDConfigurations.set(configurationKey,cd);syncProjectRule(nodeID,name,cd);return clone(cd) as T}
        if(action==='/detach' || action==='/apply' || action.includes('/rollback')){
          const operation=action==='/detach'?'detach':action==='/apply'?'apply':'rollback'
          const recordID = Math.max(...records.map(record => record.id), 0) + 1
          const task = completedDemoTask({ type: `project.cd.${operation}`, name: `${operation} ${name}`, node_id: nodeID, params: { project: name }, result: { project: name, operation, record_id: recordID } })
          const record:ProjectCDRecord={id:recordID,operation,status:'succeeded',task_id:task.id,actor:'Demo admin',revision:cd.revision,commit_sha:'d'.repeat(40),commit_message:'Demo Git configuration',config_hash:'e'.repeat(64),created_at:new Date().toISOString(),failure_reason:''}
          records.unshift(record);projectCDRecords.set(configurationKey,records)
          if(operation==='detach'){cd.enabled=false;cd.automation_enabled=false}
          else {cd.applied=record;cd.initial_application_required=false;if(operation==='rollback')cd.automation_enabled=false}
          projectCDConfigurations.set(configurationKey,cd);syncProjectRule(nodeID,name,cd);return clone(task) as T
        }
        throw new ApiError('Unknown project CD operation', 20901, 400)
      }
      if (!rest && method === 'GET') return clone({...detail,deployment_mode:cd.enabled?'cd':'manual'}) as T
      if (!rest && method === 'PUT') {
        if(cd.enabled)throw new ApiError('Project uses CD deployment mode',20902,409)
        if (body.expected_revision && body.expected_revision !== detail.revision) throw new ApiError('Project configuration changed', 20411, 409)
        if (composeProblems(String(body.compose)).length) throw new ApiError('Compose YAML cannot be parsed', 20404, 422)
        const saved = { ...detail, declared_service_names: configKeys(String(body.compose), ['services']), compose: String(body.compose), environment: String(body.environment ?? ''), revision: `demo-config-${++projectRevision}` }
        projectConfigurations.set(configurationKey, saved)
        return clone(saved) as T
      }
      if (rest === '/validate') {
        const content = String(body.compose)
        if (composeProblems(content).length || !configKeys(content, ['services']).length || configKeys(content, ['services']).some((service) => !configValue(content, ['services', service, 'image']) && !configValue(content, ['services', service, 'build']))) throw new ApiError('Compose validation failed', 20412, 422)
        return { valid: true } as T
      }
      if (!rest && method === 'DELETE') {
        taskCenter.archive('image.update', nodeID, name); taskCenter.archive('project.cd.check', nodeID, name)
        projectConfigurations.delete(configurationKey)
        const index = projects.findIndex((item) => item.name === name)
        if (index >= 0) projects.splice(index, 1)
        return clone({ name }) as T
      }
      if (rest === '/services') return clone(containers.filter((item) => item.labels['com.docker.compose.project'] === name)) as T
      if (rest === '/logs') return clone({ logs: 'gateway  | SUMA demo service ready\ngateway  | GET /health 200 1ms\ndatabase | checkpoint complete' }) as T
      if (rest === '/takeover' && method === 'POST') {
        row.managed = true
        row.source = 'managed'
        row.capabilities = projectCapabilities
        const saved: Project = { ...projectDetail(row), managed: true, can_manage: true, source: 'managed', capabilities: projectCapabilities, compose: String(body.compose ?? detail.compose), environment: String(body.environment ?? detail.environment), revision: `demo-config-${++projectRevision}` }
        projectConfigurations.set(configurationKey, saved)
        return clone(saved) as T
      }
      if (rest === '/takeover/preview' || rest === '/takeover/render') {
        const draft: ProjectTakeoverDraft = { project_name: name, backend: 'compose', source: 'runtime', confidence: 'high', fingerprint: 'demo-fingerprint', compose: projectDetail(row).compose, environment: 'APP_ENV=production\n', variables: [], warnings: ['演示数据：配置由 Docker 运行态重建。'], blockers: [], capabilities: projectCapabilities, observation: { name, services: [], one_off_containers: [], orphan_containers: [], fingerprint: 'demo-fingerprint' } }
        return clone(draft) as T
      }
      if (rest === '/takeover/shadow/assess') return clone({ eligible: true, reasons: [], warnings: [] } satisfies ShadowAssessment) as T
      if (rest === '/takeover/shadow' && method === 'POST') return clone({ session_id: 'shadow-demo', preview_project: `${name}-preview`, expires_at: now, task: completedDemoTask({ type: 'compose.shadow.preview', name: `Preview ${name}`, node_id: nodeID, params: { project: name }, result: { session_id: 'shadow-demo' } }) } satisfies ShadowPreviewSession) as T
      if (rest.startsWith('/takeover/shadow/')) return clone({ session_id: 'shadow-demo', preview_project: `${name}-preview`, expires_at: now, containers: '1 running', logs: 'Preview service is healthy' } satisfies ShadowPreviewStatus) as T
      if (rest.startsWith('/actions/')) {
        if (body.expected_revision && body.expected_revision !== detail.revision) throw new ApiError('Project configuration changed', 20416, 409)
        const task = completedDemoTask({ type: `compose.${rest.slice('/actions/'.length)}`, name: `Compose ${name}`, node_id: nodeID, params: { project: name }, result: { project: name } })
        return clone(task) as T
      }
      if (rest === '/cleanup' && method === 'POST') return clone(completedDemoTask({ type: 'project.cleanup', name: `Clean ${name}`, node_id: nodeID, params: { project: name }, result: { project: name } })) as T
      return {} as T
    }
    if (suffix === '/system/prune') return clone(completedDemoTask({ type: 'system.prune', name: 'Docker system prune', node_id: nodeID, params: {}, result: { reclaimed_bytes: 512 * 1024 * 1024 } })) as T
  }

  return {} as T
}

function demoContainerDiagnostics(row: ContainerSummary): ContainerDiagnostics {
  const now = new Date().toISOString(), started = earlier
  const unhealthy = row.name === 'immich-server', configured = unhealthy || row.name === 'gateway'
  return { runtime: { id: row.id, state: row.state, health_status: configured ? unhealthy ? 'unhealthy' : 'healthy' : 'none', restart_count: unhealthy ? 3 : 0, memory_limit_bytes: 2 ** 30, started_at: started, finished_at: row.state === 'exited' ? now : null, exit_code: row.state === 'exited' ? 0 : null, oom_killed: false, state_error: '', observed_at: now }, restart_policy: 'unless-stopped', health: { configured, failing_streak: unhealthy ? 3 : 0, last_checked_at: configured ? now : null, command: configured ? 'CMD curl -f http://localhost/health' : null, interval_ms: 30000, timeout_ms: 3000, start_period_ms: 10000, start_interval_ms: 5000, retries: 3, logs: configured ? [{ started_at: new Date(Date.now() - 120).toISOString(), finished_at: now, exit_code: unhealthy ? 1 : 0, output: unhealthy ? 'Connection refused; token=[REDACTED]' : 'HTTP 200', output_redacted: unhealthy, output_truncated: false }] : [] } }
}

export function subscribeDemoStream(stream: DemoStream, onMessage: (value: string) => void): () => void {
  if (stream === 'logs') {
    const lines = ['2026-08-29T16:30:01Z INFO  SUMA demo container started', '2026-08-29T16:30:03Z INFO  connected to gateway-prod_default', '2026-08-29T16:30:05Z INFO  GET /health 200 1ms']
    lines.forEach((line, index) => setTimeout(() => onMessage(line), index * 120))
    const timer = window.setInterval(() => onMessage(`${new Date().toISOString()} INFO  GET /api/health 200 2ms`), 4_000)
    return () => window.clearInterval(timer)
  }
  if (stream === 'normalized-stats') {
    let tick = 0
    const started = new Date(Date.now() - 3600_000).toISOString()
    const emit = () => { tick++; onMessage(JSON.stringify({ id: 'demo', available: true, cpu_percent: 18 + Math.sin(tick) * 5, memory_bytes: 188_743_680 + tick * 32768, network_rx_bytes: 12000000 + tick * 4096, network_tx_bytes: 8000000 + tick * 2048, block_read_bytes: 84000000, block_write_bytes: 31000000, pids: 14, uptime_seconds: 3600 + tick, sampled_at: new Date().toISOString(), started_at: started })) }
    emit(); const timer = setInterval(emit, 1000); return () => clearInterval(timer)
  }
  if (stream === 'stats') {
    let tick = 0
    const emit = () => {
      tick += 1
      onMessage(JSON.stringify({ cpu_stats: { cpu_usage: { total_usage: 2_000_000 + tick * 45_000 }, system_cpu_usage: 20_000_000 + tick * 1_000_000, online_cpus: 4 }, precpu_stats: { cpu_usage: { total_usage: 2_000_000 + (tick - 1) * 45_000 }, system_cpu_usage: 20_000_000 + (tick - 1) * 1_000_000 }, memory_stats: { usage: 188_743_680 + tick * 32_768 }, networks: { eth0: { rx_bytes: 12_000_000 + tick * 4_096, tx_bytes: 8_000_000 + tick * 2_048 } }, blkio_stats: { io_service_bytes_recursive: [{ op: 'read', value: 84_000_000 }, { op: 'write', value: 31_000_000 }] }, pids_stats: { current: 14 } }))
    }
    emit()
    const timer = window.setInterval(emit, 1_500)
    return () => window.clearInterval(timer)
  }
  onMessage('\r\n\x1b[1;36mSUMA demo terminal\x1b[0m\r\nContainer: gateway · Node: homelab-01\r\n\r\n$ ')
  return () => undefined
}

export function subscribeProjectLogs(_nodeID: string, projectName: string, onEvent: (event: LogEvent) => void, tail: number): () => void { return demoProjectLogStream(projectName, onEvent, tail) }
