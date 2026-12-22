import { useResourceNode } from '../lib/node-resource-context'
import { NodeResourceError } from '../components/shell/node-resource-route'
import {useProjectCDEnvironment, useProjectCDDraftGuard} from '../features/project-cd/environment'
import {useProjectCD} from '../features/project-cd/queries'
import { DeliveryCDEnvironment, ProjectCD, ProjectCDEnvironment } from '../features/project-cd/project-cd'
import type { CDEnvironmentVariable } from '../features/delivery/types'
import { useContainerWorkspace } from '../features/containers/use-container-workspace'
import { useProjectObservation } from '../features/compose/use-project-observation'
import { ContainerWorkspaceDialog } from '../components/docker/container-workspace-dialog'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  useBlocker,
  useNavigate,
  useParams,
  useSearch
} from '@tanstack/react-router'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  Download,
  FileCheck2,
  Rocket,
  Save,
  Trash2
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle
} from '../components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../components/ui/dialog'
import { ErrorState } from '../components/ui/error-state'
import { LoadingState } from '../components/ui/loading-state'
import { Spinner } from '../components/ui/spinner'
import { InlineStatus } from '../components/ui/inline-status'
import { StatusBadge } from '../components/ui/status-badge'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { confirmExternalProjectCleanup } from '../features/compose/external-project-cleanup'
import {
  confirmDockerSocketMount,
  dockerSocketHeaders
} from '../features/compose/docker-socket-confirmation'
import { confirmManagedProjectRemoval } from '../features/compose/managed-project-removal'
import { TakeoverWarningDialog } from '../features/compose/takeover-warning-dialog'
import type { Project } from '../features/compose/types'
import { isSumaManagedProject, projectDisplayName } from '../features/compose/types'
import { ProjectLogs } from '../features/project-logs/project-logs'
import { ProjectServices } from '../components/docker/project-services'
import type {
  ContainerSummary
} from '../features/containers/types'
import { ComposeActionDialog } from '../features/compose/compose-action-dialog'
import { composeActionLabel, type ComposeTask, type ComposeTaskLog as TaskLog, type ComposeOperation } from '../features/compose/action-progress'
import { api } from '../lib/api'
import { nodePath } from '../lib/nodes'
import { useI18n } from '../lib/i18n'
import { confirmDialog } from '../stores/dialog'
import { ResourceFrame } from './images'

import {
  ConfigurationDiff,
  ConfigurationOverview,
  ProjectConfiguration
} from '../components/docker/project-configuration'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../components/ui/dropdown-menu'
import { registerProjectNavigationGuard } from '../lib/project-navigation-guard'
import { ApiError } from '../lib/api'
import { configKeys, type ConfigPath } from '../features/compose/document'
type View = 'Files' | 'Services' | 'Logs' | 'CD'
interface DeliveryProjectPreview {
  record_id: number
  release_id: number
  commit_sha: string
  applied: boolean
  compose: string
  files: { path: string; content: string }[]
  repository_environment: string
  environment: CDEnvironmentVariable[]
}
const statusTone = (status: string) =>
  status === 'running'
    ? 'success'
    : status === 'degraded'
      ? 'warning'
      : 'neutral'

export function ComposeDetailPage() {
  const { backend, projectName } = useParams({
    from: '/projects/$backend/$projectName'
  })
  const initialOperation = useSearch({
    from: '/projects/$backend/$projectName'
  })
  const encodedName = encodeURIComponent(projectName)
  const navigate = useNavigate()
  const client = useQueryClient()
  const { t, language } = useI18n()
  const zh = language === 'zh-CN'
  const node = useResourceNode()
  const nodeID = node.id
  const query = useQuery({
    queryKey: ['project', nodeID, backend, projectName],
    queryFn: () =>
      api<Project>(
        nodePath(
          nodeID,
          `/projects/${encodeURIComponent(backend)}/${encodedName}`
        )
      ),
    enabled: backend === 'compose'
  })
  const [view, setView] = useState<View>(initialOperation.view === 'cd' ? 'CD' : 'Files')
  const [gitOpsDirty,setGitOpsDirty]=useState(false)
  const gitops = useProjectCD(nodeID, projectName, !!query.data?.managed && !query.data?.delivery_project_name && (view === 'CD' || query.data?.deployment_mode === 'cd'))
  const deliveryProjectName = query.data?.delivery_project_name
  const deliveryPreview = useQuery({
    queryKey: ['delivery-project-preview', deliveryProjectName, nodeID],
    queryFn: () =>
      api<DeliveryProjectPreview>(
        `/delivery-projects/${encodeURIComponent(deliveryProjectName!)}/preview?node_id=${encodeURIComponent(nodeID)}`
      ),
    enabled: Boolean(deliveryProjectName)
  })
  const gitOpsEnvironment = useProjectCDEnvironment(nodeID, projectName, gitops.configuration.data, view)
  useProjectCDDraftGuard(gitOpsDirty || gitOpsEnvironment.dirty, zh)
  const [compose, setCompose] = useState('')
  const [environment, setEnvironment] = useState('')
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'error' | 'pending' } | null>(null)
  const [baseline, setBaseline] = useState<Project | null>(null)
  const [validated, setValidated] = useState('')
  const [pendingConfiguration, setPendingConfiguration] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [review, setReview] = useState<{
    compose: string
    environment: string
    revision?: string
    action: string
    socket: boolean
  } | null>(null)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [location, setLocation] = useState<ConfigPath>()
  const [reviewSubmitting, setReviewSubmitting] = useState(false)
  const [takeoverOpen, setTakeoverOpen] = useState(false)
  const [operation, setOperation] = useState<ComposeOperation | null>(
    initialOperation.task
      ? {
          action: initialOperation.action || 'update',
          taskID: initialOperation.task
        }
      : null
  )
  const [operationOpen, setOperationOpen] = useState(!!initialOperation.task)
  const bypassNavigationPrompt = useRef(false)
  const dirty =
    !!baseline &&
    (pendingConfiguration || compose !== baseline.compose || environment !== baseline.environment)
  const baselineRef = useRef(baseline)
  baselineRef.current = baseline
  const signature = JSON.stringify([compose, environment])
  const draftRef = useRef({ dirty, compose, environment })
  draftRef.current = { dirty, compose, environment }
  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: dirty,
    shouldBlockFn: async () =>
      bypassNavigationPrompt.current
        ? false
        : !(await confirmDialog({
            title: zh
              ? '放弃未保存的项目配置？'
              : 'Discard unsaved project configuration?',
            confirmLabel: zh ? '放弃' : 'Discard',
            danger: true
          }))
  })

  useEffect(() => {
    if (!query.data) return
    if (
      draftRef.current.dirty &&
      baselineRef.current?.name === projectName &&
      baselineRef.current.node_id === nodeID
    ) {
      if (query.data.revision !== baselineRef.current.revision)
        setConflict(true)
      return
    }
    setBaseline(query.data)
    setCompose(query.data.compose)
    setEnvironment(query.data.environment)
    setConflict(false)
    if (!isSumaManagedProject(query.data) && (baselineRef.current?.name !== projectName || baselineRef.current?.node_id !== nodeID)) setView('Services')
  }, [query.data, nodeID, projectName])
  useEffect(
    () =>
      registerProjectNavigationGuard(
        async () =>
          !draftRef.current.dirty ||
          (await confirmDialog({
            title: zh
              ? '放弃未保存的项目配置并切换节点？'
              : 'Discard unsaved project configuration and change node?',
            danger: true
          }))
      ),
    [zh]
  )

  const services = useQuery({
    queryKey: ['project-services', nodeID, projectName],
    queryFn: ({ signal }) => api<ContainerSummary[]>(nodePath(nodeID, `/projects/compose/${encodedName}/services`), { signal }),
    enabled: view === 'Services',
    refetchInterval: 5_000
  })
  const observation = useProjectObservation(nodeID, services.data ?? [], view === 'Services')
  const workspace = useContainerWorkspace(nodeID, zh, projectName)
  const save = useMutation({
    mutationFn: (allowDockerSocket: boolean) =>
      api<Project>(nodePath(nodeID, `/projects/compose/${encodedName}`), {
        method: 'PUT',
        headers: dockerSocketHeaders(allowDockerSocket),
        body: JSON.stringify({
          compose,
          environment,
          expected_revision: baseline?.revision
        })
      }),
    onSuccess: (row) => {
      client.setQueryData(['project', nodeID, backend, projectName], row)
      setBaseline(row)
      setConflict(false)
      setNotice({ message: zh ? '已保存。' : 'Saved.', tone: 'success' })
    },
    onError: (error) => {
      setNotice({ message: error.message, tone: 'error' })
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true)
        void query.refetch()
      }
    }
  })
  const validate = useMutation({
    mutationFn: (allowDockerSocket: boolean) =>
      api(nodePath(nodeID, `/projects/compose/${encodedName}/validate`), {
        method: 'POST',
        headers: dockerSocketHeaders(allowDockerSocket),
        body: JSON.stringify({ compose, environment })
      }),
    onSuccess: () => {
      setValidated(signature)
      setNotice({ message: zh ? 'Compose 配置有效。' : 'Compose configuration is valid.', tone: 'success' })
    },
    onError: (error) => setNotice({ message: error.message, tone: 'error' })
  })
  const action = useMutation({
    mutationFn: (name: string) =>
      api<ComposeTask>(
        nodePath(nodeID, `/projects/compose/${encodedName}/actions/${name}`),
        {
          method: 'POST',
          body: JSON.stringify({ expected_revision: baseline?.revision })
        }
      ),
    onMutate: (name) => {
      setNotice(null)
      setOperation({ action: name, taskID: '' })
      setOperationOpen(true)
    },
    onSuccess: (task, name) => {
      setOperation({ action: name, taskID: task.id })
      client.setQueryData(['compose-action-task', nodeID, task.id], task)
      setNotice({
        message: zh ? `${composeActionLabel(name, zh)}任务已启动。` : `${composeActionLabel(name, zh)} task started.`,
        tone: 'pending',
      })
      void client.invalidateQueries({ queryKey: ['tasks', 'current', nodeID] })
    },
    onError: (error) => setNotice({ message: error.message, tone: 'error' })
  })
  const trackedTask = useQuery({
    queryKey: ['compose-action-task', nodeID, operation?.taskID],
    queryFn: () =>
      api<ComposeTask>(
        nodePath(
          nodeID,
          `/tasks/${encodeURIComponent(operation?.taskID || '')}`
        )
      ),
    enabled: !!operation?.taskID,
    refetchInterval: (result) => {
      const status = result.state.data?.status
      return !status || status === 'pending' || status === 'running'
        ? 1_000
        : false
    }
  })
  const taskRunning =
    trackedTask.data?.status === 'pending' ||
    trackedTask.data?.status === 'running'
  const taskLogs = useQuery({
    queryKey: ['compose-action-logs', nodeID, operation?.taskID],
    queryFn: () =>
      api<TaskLog[]>(
        nodePath(
          nodeID,
          `/tasks/${encodeURIComponent(operation?.taskID || '')}/logs`
        )
      ),
    enabled: !!operation?.taskID,
    refetchInterval: taskRunning ? 1_000 : false
  })
  const cancelAction = useMutation({
    mutationFn: (taskID: string) =>
      api(nodePath(nodeID, `/tasks/${encodeURIComponent(taskID)}/cancel`), {
        method: 'POST'
      }),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: ['compose-action-task', nodeID, operation?.taskID]
      })
      void client.invalidateQueries({ queryKey: ['tasks', 'current', nodeID] })
    }
  })
  const cleanup = useMutation({
    mutationFn: (removeVolumes: boolean) =>
      api<ComposeTask>(
        nodePath(nodeID, `/projects/compose/${encodedName}/cleanup`),
        {
          method: 'POST',
          body: JSON.stringify({
            confirmation_name: projectName,
            remove_volumes: removeVolumes
          })
        }
      ),
    onSuccess: (task) => {
      client.setQueryData(['compose-action-task', nodeID, task.id], task)
      void client.invalidateQueries({ queryKey: ['projects', nodeID] })
      void client.invalidateQueries({ queryKey: ['tasks', 'current', nodeID] })
      bypassNavigationPrompt.current = true
      void navigate({ to: '/tasks' })
    },
    onError: (error) => setNotice({ message: error.message, tone: 'error' })
  })
  const authorizeDockerSocket = () => confirmDockerSocketMount(compose, zh)
  const saveFiles = async () => {
    const allowed = await authorizeDockerSocket()
    if (allowed === null) return false
    try {
      await save.mutateAsync(allowed)
      return true
    } catch {
      return false
    }
  }
  const validateFiles = async () => {
    const allowed = await authorizeDockerSocket()
    if (allowed !== null) validate.mutate(allowed)
  }
  useEffect(() => {
    const task = trackedTask.data
    if (!task || task.status === 'pending' || task.status === 'running') return
    setNotice({
      tone: task.status === 'success' ? 'success' : 'error',
      message: task.status === 'success'
        ? zh
          ? `${composeActionLabel(operation?.action || '', zh)}完成。`
          : `${composeActionLabel(operation?.action || '', zh)} completed.`
        : zh
          ? `${composeActionLabel(operation?.action || '', zh)}${task.status === 'canceled' ? '已取消' : '失败'}：${task.message}`
          : `${composeActionLabel(operation?.action || '', zh)} ${task.status}: ${task.message}`,
    })
    void Promise.all([
      client.invalidateQueries({
        queryKey: ['project', nodeID, backend, projectName]
      }),
      client.invalidateQueries({
        queryKey: ['project-services', nodeID, projectName]
      }),
      client.invalidateQueries({
        queryKey: ['project-logs', nodeID, projectName]
      }),
      client.invalidateQueries({ queryKey: ['projects', nodeID] }),
      client.invalidateQueries({ queryKey: ['tasks', 'current', nodeID] }),
      client.invalidateQueries({
        queryKey: ['compose-action-logs', nodeID, operation?.taskID]
      })
    ])
  }, [
    backend,
    client,
    nodeID,
    operation?.action,
    operation?.taskID,
    projectName,
    trackedTask.data,
    zh
  ])
  const deploy = async (deployAction = 'update') => {
    if (action.isPending || taskRunning) {
      setOperationOpen(true)
      return
    }
    const allowed = await authorizeDockerSocket()
    if (allowed === null) return
    try {
      await validate.mutateAsync(allowed)
      setReview({
        compose,
        environment,
        revision: baseline?.revision,
        action: deployAction,
        socket: allowed
      })
    } catch {
      /* mutation displays the diagnostic */
    }
  }
  const confirmDeployment = async () => {
    if (!review || reviewSubmitting) return
    setReviewSubmitting(true)
    try {
      let revision = review.revision
      if (dirty) {
        const row = await api<Project>(
          nodePath(nodeID, `/projects/compose/${encodedName}`),
          {
            method: 'PUT',
            headers: dockerSocketHeaders(review.socket),
            body: JSON.stringify({
              compose: review.compose,
              environment: review.environment,
              expected_revision: review.revision
            })
          }
        )
        setBaseline(row)
        client.setQueryData(['project', nodeID, backend, projectName], row)
        revision = row.revision
      }
      const task = await api<ComposeTask>(
        nodePath(
          nodeID,
          `/projects/compose/${encodedName}/actions/${review.action}`
        ),
        {
          method: 'POST',
          headers: dockerSocketHeaders(review.socket),
          body: JSON.stringify({ expected_revision: revision })
        }
      )
      setOperation({ action: review.action, taskID: task.id })
      setOperationOpen(true)
      setReview(null)
      client.setQueryData(['compose-action-task', nodeID, task.id], task)
    } catch (error) {
      setReview(null)
      setNotice({ message: error instanceof Error ? error.message : String(error), tone: 'error' })
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true)
        void query.refetch()
      }
    } finally {
      setReviewSubmitting(false)
    }
  }

  const remove = async () => {
    const result = await confirmManagedProjectRemoval(projectName, zh)
    if (!result) return
    await api(
      nodePath(
        nodeID,
        `/projects/compose/${encodedName}?confirm=${encodedName}&force=true&preserve_volumes=${!result.checked}`
      ),
      { method: 'DELETE' }
    )
    bypassNavigationPrompt.current = true
    void navigate({ to: '/projects', search: { node: nodeID } })
  }
  const cleanupExternal = async () => {
    if (cleanup.isPending) return
    const result = await confirmExternalProjectCleanup(projectName, zh)
    if (result) cleanup.mutate(result.checked)
  }
  const run = async (name: string) => {
    if (action.isPending || taskRunning) {
      setOperationOpen(true)
      return
    }
    if (
      name === 'down' &&
      !(await confirmDialog({
        title: t('composeDown'),
        description: t('composeDownDescription', { name: projectName }),
        confirmLabel: 'Down',
        danger: true
      }))
    )
      return
    action.reset()
    cancelAction.reset()
    action.mutate(name)
  }

  if (backend !== 'compose')
    return (
      <ErrorState
        title={zh ? '后端尚不可用' : 'Backend unavailable'}
        description={
          zh
            ? '当前版本只实现 Docker Compose Project；Swarm Stack 仅预留领域模型。'
            : 'This version implements Docker Compose Projects only; Swarm Stack remains a model extension point.'
        }
      />
    )
  if (query.isPending)
    return (
      <LoadingState
        label={zh ? '正在加载 Project' : 'Loading Project'}
        rows={6}
      />
    )
  if (!query.data)
    return <NodeResourceError node={node} error={query.error} missing={zh ? '此节点上已找不到该 Compose 项目。' : 'This Compose project was not found on this node.'} retry={() => void query.refetch()} />

  const project = query.data
  const sumaManaged = isSumaManagedProject(project)
  const taskActive = action.isPending || taskRunning
  const operationActive = taskActive || reviewSubmitting

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {project.managed && project.deployment_mode !== 'cd' && (
        <>
          {view === 'Files' && (
            <>
              <Button
                variant="outline"
                disabled={pendingConfiguration || operationActive || validate.isPending || !!review}
                onClick={() => void validateFiles()}
              >
                {validate.isPending ? <Spinner /> : <FileCheck2 />}
                {zh ? '校验' : 'Validate'}
              </Button>
              <Button
                variant="outline"
                disabled={pendingConfiguration || operationActive || save.isPending || !dirty || !!review}
                onClick={() => void saveFiles()}
              >
                {save.isPending ? <Spinner /> : <Save />}
                {zh ? '保存' : 'Save'}
              </Button>
            </>
          )}
          <Button
            disabled={!taskActive && (pendingConfiguration || operationActive || validate.isPending || !!review)}
            onClick={() => void deploy()}
          >
            {taskActive ? <Spinner aria-hidden="true" className="motion-reduce:animate-none" /> : <Rocket />}
            {taskActive ? zh ? '查看任务进度' : 'View task progress' : zh ? '拉取并重建' : 'Pull & recreate'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={zh ? '项目操作' : 'Project actions'}
                />
              }
            >
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={pendingConfiguration || operationActive || !!review}
                onClick={() => void deploy('up')}
              >
                {zh ? '应用当前配置' : 'Apply current configuration'}
              </DropdownMenuItem>
              {['stop', 'restart', 'pull', 'build', 'down'].map((name) => (
                <DropdownMenuItem
                  key={name}
                  disabled={operationActive}
                  onClick={() => void run(name)}
                >
                  {composeActionLabel(name, zh)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                disabled={operationActive}
                onClick={() => void remove()}
              >
                {zh ? '删除项目' : 'Remove Project'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {project.delivery_project_name && (
        <Button
          variant="outline"
          onClick={() =>
            void navigate({
              to: '/continuous-delivery/$projectName',
              params: { projectName: project.delivery_project_name! }
            })
          }
        >
          <ArrowUpRight />
          {zh ? '打开持续交付' : 'Open Continuous Delivery'}
        </Button>
      )}
      {!sumaManaged && project.capabilities.includes('cleanup') && (
        <Button
          variant="destructive"
          disabled={cleanup.isPending}
          onClick={() => void cleanupExternal()}
        >
          <Trash2 />
          {zh ? '删除项目' : 'Delete Project'}
        </Button>
      )}
      {!sumaManaged && (
        <Button onClick={() => setTakeoverOpen(true)}>
          <Download />
          {zh ? '接管' : 'Take over'}
        </Button>
      )}
    </div>
  )

  return (
    <div className="flex w-full flex-col items-start gap-4">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 text-muted-foreground"
        onClick={() => void navigate({ to: '/projects', search: { node: nodeID } })}
      >
        <ChevronLeft />
        {zh ? '项目' : 'Projects'}
      </Button>
      <ResourceFrame
        title={projectDisplayName(project)}
        lead={<StatusBadge tone={statusTone(project.status)}>{zh ? ({ running: '运行中', stopped: '已停止', degraded: '部分异常' }[project.status] ?? project.status) : project.status}</StatusBadge>}
        detail={
          project.delivery_project_name
            ? zh
              ? `SUMA 托管 · CD · ${project.native_name}`
              : `SUMA managed · CD · ${project.native_name}`
            : project.managed
            ? project.deployment_mode === 'cd'
              ? zh
                ? 'SUMA 托管 · CD'
                : 'SUMA managed · CD'
              : dirty
                ? zh
                  ? 'SUMA 托管 · 有未保存更改'
                  : 'SUMA managed · Unsaved changes'
                : zh
                  ? 'SUMA 托管 · 已保存'
                  : 'SUMA managed · Saved'
            : zh
              ? '从 Docker Compose 标签发现 · 外部'
              : 'Discovered from Docker Compose labels · External'
        }
        action={<div className="flex flex-wrap gap-2">{headerActions}</div>}
      >
        <div className="flex w-full flex-col items-start gap-3">
          {!sumaManaged && (
            <Alert className="w-full pr-28">
              <AlertTitle>
                {zh ? '外部 Compose 项目' : 'External Compose project'}
              </AlertTitle>
              <AlertDescription>
                {zh
                  ? '接管仅分析并生成配置草稿，不会立即重启容器。'
                  : 'Takeover analyzes the project and creates a reviewable draft without deploying immediately.'}
              </AlertDescription>
              <AlertAction>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setTakeoverOpen(true)}
                >
                  <Download />
                  {zh ? '接管' : 'Take over'}
                </Button>
              </AlertAction>
            </Alert>
          )}
          {project.managed &&
            project.metadata?.origin === 'takeover' && !(project.deployment_mode === 'cd' && gitops.configuration.data?.applied) &&
            !project.metadata.last_deployed_at && (
              <Alert className="w-full">
                <AlertTitle>
                  {zh ? '尚未由 SUMA 部署' : 'Not deployed by SUMA yet'}
                </AlertTitle>
                <AlertDescription>
                  {zh
                    ? '接管未改动现有容器；首次部署时将按当前配置同步容器与网络，请先复核。'
                    : 'Takeover left existing containers unchanged. Review before the first deployment reconciles them.'}
                </AlertDescription>
              </Alert>
            )}
          <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <Tabs value={view} onValueChange={async(value)=>{if(!gitOpsDirty || await confirmDialog({title:zh?'放弃未保存的 CD 配置？':'Discard unsaved CD settings?',danger:true})){setView(value as View)}}}>
              <TabsList>
                {(sumaManaged
                  ? ['Files', 'Services', 'Logs', 'CD']
                  : ['Services', 'Logs', 'CD']
                ).map((name) => (
                  <TabsTrigger key={name} value={name}>
                    {name === 'Files'
                      ? zh
                        ? '配置'
                        : 'Configuration'
                      : name === 'Services'
                        ? zh
                          ? '服务'
                          : 'Services'
                        : name === 'CD' ? (zh ? '发布' : 'Publish') : zh
                          ? '日志'
                          : 'Logs'}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {notice && <InlineStatus tone={notice.tone} className="flex-1">{notice.message}</InlineStatus>}
          </div>
          {conflict && (
            <Alert className="w-full">
              <AlertTitle>
                {zh ? '配置版本已变化' : 'Configuration changed'}
              </AlertTitle>
              <AlertDescription>
                {zh
                  ? '本地草稿已保留，请比较服务端配置后重新加载。'
                  : 'Your local draft is preserved. Compare the saved configuration before reloading.'}
              </AlertDescription>
              <div className="mt-2 flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConflictOpen(true)}
                >
                  {zh ? '比较差异' : 'Compare'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    if (
                      await confirmDialog({
                        title: zh
                          ? '放弃本地草稿并重新加载？'
                          : 'Discard local draft and reload?',
                        danger: true
                      })
                    ) {
                      const latest = await query.refetch()
                      if (latest.data) {
                        setBaseline(latest.data)
                        setCompose(latest.data.compose)
                        setEnvironment(latest.data.environment)
                        setValidated('')
                        setConflict(false)
                      }
                    }
                  }}
                >
                  {zh ? '重新加载' : 'Reload'}
                </Button>
              </div>
            </Alert>
          )}
          {view === 'Files' && project.delivery_project_name && (
            deliveryPreview.isPending ? (
              <LoadingState label={zh ? '正在加载项目配置' : 'Loading project configuration'} rows={5} />
            ) : deliveryPreview.isError ? (
              <div className="w-full space-y-3">
                <InlineStatus tone="error">
                  {deliveryPreview.error instanceof ApiError && deliveryPreview.error.status === 404
                    ? zh
                      ? '该持续交付项目尚未生成可读取的发布配置快照。'
                      : 'No release configuration snapshot is available for this Continuous Delivery project yet.'
                    : deliveryPreview.error.message}
                </InlineStatus>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void navigate({
                      to: '/continuous-delivery/$projectName',
                      params: { projectName: project.delivery_project_name! }
                    })
                  }
                >
                  <ArrowUpRight />
                  {zh ? '打开持续交付' : 'Open Continuous Delivery'}
                </Button>
              </div>
            ) : (
              <>
                <ProjectConfiguration
                  key={`${nodeID}:${projectName}:delivery:${deliveryPreview.data?.record_id ?? 0}:${deliveryPreview.data?.release_id ?? 0}`}
                  nodeID={nodeID}
                  readOnly
                  sourceFiles={deliveryPreview.data?.files}
                  environmentPanel={
                    <DeliveryCDEnvironment
                      key={`${nodeID}:${projectName}:${deliveryPreview.data?.record_id ?? 0}`}
                      deliveryProjectName={project.delivery_project_name}
                      recordID={deliveryPreview.data?.record_id}
                      repositoryEnvironment={deliveryPreview.data?.repository_environment ?? ''}
                      variables={deliveryPreview.data?.environment ?? []}
                      zh={zh}
                      onOpenDelivery={() =>
                        void navigate({
                          to: '/continuous-delivery/$projectName',
                          params: { projectName: project.delivery_project_name! }
                        })
                      }
                    />
                  }
                  compose={deliveryPreview.data?.compose ?? ''}
                  environment=""
                  onCompose={() => {}}
                  onEnvironment={() => {}}
                  zh={zh}
                  location={location}
                  disabled={false}
                />
                <p className="text-xs text-muted-foreground">
                  {zh ? '持续交付托管 · 配置只读' : 'Continuous Delivery managed · read only'} ·{' '}
                  {deliveryPreview.data?.commit_sha ? deliveryPreview.data.commit_sha.slice(0, 8) : '—'} ·{' '}
                  {deliveryPreview.data?.applied ? (zh ? '已应用' : 'Applied') : zh ? '待应用' : 'Not applied'}
                </p>
              </>
            )
          )}
          {view === 'Files' && project.managed && (
            <>
              <ProjectConfiguration
                key={`${nodeID}:${projectName}`}
                nodeID={nodeID}
                onPendingChange={setPendingConfiguration}
                readOnly={project.deployment_mode === 'cd'}
                sourceFiles={project.deployment_mode === 'cd' ? gitops.preview.data?.files : undefined}
                environmentPanel={project.deployment_mode === 'cd' && gitops.configuration.data ? <ProjectCDEnvironment environment={gitOpsEnvironment} key={`${nodeID}/${projectName}`} repositoryEnvironment={gitops.preview.data?.repository_environment ?? ''} zh={zh} /> : undefined}
                compose={project.deployment_mode === 'cd' ? gitops.preview.data?.compose ?? compose : compose}
                environment={environment}
                onCompose={(value) => {
                  if(project.deployment_mode === 'cd') return
                  setCompose(value)
                  setValidated('')
                }}
                onEnvironment={(value) => {
                  if(project.deployment_mode === 'cd') return
                  setEnvironment(value)
                  setValidated('')
                }}
                zh={zh}
                location={location}
                disabled={
                  operationActive ||
                  save.isPending ||
                  validate.isPending ||
                  !!review
                }
              />
              {project.deployment_mode === 'cd' && gitops.preview.isError && <InlineStatus tone="error">{gitops.preview.error.message}</InlineStatus>}
              {project.deployment_mode === 'cd' && <p className="text-xs text-muted-foreground">{zh?'Git 管理 · 配置只读':'Git managed · read only'} · {gitops.preview.data?.commit_sha.slice(0,8) ?? '—'} · {gitops.preview.data?.applied ? (zh?'已应用':'Applied') : (zh?'待应用':'Not applied')}</p>}
              <p className="text-xs text-muted-foreground" hidden={project.deployment_mode === 'cd'}>
                {dirty ? (zh ? '未保存' : 'Unsaved') : zh ? '已保存' : 'Saved'}{' '}
                ·{' '}
                {validated === signature
                  ? zh
                    ? '校验通过'
                    : 'Validated'
                  : zh
                    ? '尚未校验当前配置'
                    : 'Current configuration not validated'}
              </p>
            </>
          )}

          {view === 'Services' && (<>
              <ProjectServices
              key={`${nodeID}/${projectName}`}
              nodeID={nodeID}
              projectName={projectName}
              rows={services.data}
              declared={
                project.managed
                  ? project.declared_service_names ?? configKeys(project.compose, ['services'])
                  : project.delivery_project_name
                    ? project.declared_service_names ?? configKeys(deliveryPreview.data?.compose ?? '', ['services'])
                    : []
              }
              observation={observation}
              onOpenContainer={(row, tab, opener) => void workspace.open(row, tab, opener)}
              loading={services.isPending}
              error={services.error?.message}
              zh={zh}
            />
          </>)}
          {view === 'Logs' && <ProjectLogs key={`${nodeID}/${projectName}`} nodeID={nodeID} projectName={projectName} />}
          {view === 'CD' && (project.delivery_project_name ? <p className="text-sm">{zh?'此项目由全局持续交付管理。':'This project is managed by global Continuous Delivery.'}<Button variant="link" onClick={()=>void navigate({to:'/continuous-delivery/$projectName',params:{projectName:project.delivery_project_name!}})}>{zh?'打开持续交付':'Open Continuous Delivery'}</Button></p> : !project.managed ? <p className="text-sm text-muted-foreground">{zh?'请先接管此项目，再关联 Git 仓库。':'Take over this project before connecting a Git repository.'}</p> : gitops.configuration.data ? <ProjectCD key={`${nodeID}:${projectName}`} environment={gitOpsEnvironment} onDirtyChange={setGitOpsDirty} nodeID={nodeID} projectName={projectName} configuration={gitops.configuration.data} initialEnvironment={project.environment} zh={zh}/> : gitops.configuration.isError ? <ErrorState description={gitops.configuration.error.message}/> : <LoadingState label={zh?'正在加载 CD 配置':'Loading CD settings'}/>)}

        </div>
      </ResourceFrame>
      <ContainerWorkspaceDialog workspace={workspace} rows={services.data ?? []} available={!!services.data && !services.isError} zh={zh} />
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !reviewSubmitting) setReview(null)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {zh ? '审阅部署配置' : 'Review deployment'}
            </DialogTitle>
            <DialogDescription>
              {projectName} · {node.name} ·{' '}
              {review?.action === 'up'
                ? zh
                  ? '应用当前配置'
                  : 'Apply current configuration'
                : zh
                  ? '拉取并重建'
                  : 'Pull & recreate'}
            </DialogDescription>
          </DialogHeader>
          {review && (
            <>
              <p className="text-xs text-muted-foreground">
                {zh
                  ? '差异对比当前草稿与已保存文件；实际重建范围由 Compose 决定。'
                  : 'Compares the draft with saved files. Compose determines actual runtime changes.'}
              </p>
              {project.metadata?.origin === 'takeover' &&
                !project.metadata.last_deployed_at && (
                  <Alert>
                    <AlertDescription>
                      {zh
                        ? '这是首次由 SUMA 部署，可能重建容器、调整网络或处理孤立容器。'
                        : 'First SUMA deployment may recreate containers, change networks or handle orphans.'}
                    </AlertDescription>
                  </Alert>
                )}
              <ConfigurationOverview
                compose={review.compose}
                before={baseline?.compose}
                zh={zh}
                onLocate={(path) => {
                  setLocation(path)
                  setReview(null)
                }}
              />
              <ConfigurationDiff
                beforeCompose={baseline?.compose ?? ''}
                beforeEnvironment={baseline?.environment ?? ''}
                compose={review.compose}
                environment={review.environment}
                zh={zh}
              />
            </>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={reviewSubmitting}
              onClick={() => setReview(null)}
            >
              {zh ? '返回编辑' : 'Back to editing'}
            </Button>
            <Button
              disabled={reviewSubmitting}
              onClick={() => void confirmDeployment()}
            >
              {zh ? '确认部署' : 'Confirm deployment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={conflictOpen} onOpenChange={setConflictOpen}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {zh
                ? '服务端配置与本地草稿'
                : 'Saved configuration and local draft'}
            </DialogTitle>
          </DialogHeader>
          <ConfigurationDiff
            beforeCompose={query.data?.compose ?? ''}
            beforeEnvironment={query.data?.environment ?? ''}
            compose={compose}
            environment={environment}
            zh={zh}
          />
        </DialogContent>
      </Dialog>
      <TakeoverWarningDialog
        open={takeoverOpen}
        projectName={projectName}
        zh={zh}
        onOpenChange={setTakeoverOpen}
        onContinue={() => {
          setTakeoverOpen(false)
          void navigate({
            to: '/projects/$backend/$projectName/takeover',
            params: { backend: 'compose', projectName },
            search: { node: nodeID }
          })
        }}
      />
      <ComposeActionDialog
        open={operationOpen}
        operation={operation}
        task={trackedTask.data}
        logs={taskLogs.data ?? []}
        submitting={action.isPending}
        loading={trackedTask.isPending && !!operation?.taskID}
        error={
          action.error?.message ||
          trackedTask.error?.message ||
          taskLogs.error?.message ||
          cancelAction.error?.message
        }
        canceling={cancelAction.isPending}
        zh={zh}
        projectName={projectName}
        onOpenChange={setOperationOpen}
        onCancel={() => {
          if (operation?.taskID) cancelAction.mutate(operation.taskID)
        }}
        onViewTasks={() => {
          setOperationOpen(false)
          void navigate({ to: '/tasks' })
        }}
      />
    </div>
  )
}
