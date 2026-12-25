import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Copy, Eye, EyeOff, KeyRound, Plus, Rocket, Save, Trash2 } from 'lucide-react'
import { Children, cloneElement, isValidElement, type ComponentProps, type Dispatch, type FormEvent, type ReactElement, type ReactNode, type SetStateAction, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { NodeMultiSelect } from '../../components/docker/node-multi-select'
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert'
import { Button } from '../../components/ui/button'
import { Card, CardContent } from '../../components/ui/card'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { InlineHelp } from '../../components/ui/inline-help'
import { Label } from '../../components/ui/label'
import { RadioGroup, RadioGroupItem } from '../../components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'
import { Spinner } from '../../components/ui/spinner'
import { Switch } from '../../components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { Textarea } from '../../components/ui/textarea'
import { api, ApiError } from '../../lib/api'
import { cn } from '../../lib/utils'
import { gitCredentialsQuery, prepareCDSettingsInput } from './settings-input'
import type { DockerNode } from '../../lib/nodes'
import { useUIStore } from '../../stores/ui'
import { GitConnectionTest } from './connection-test'
import { PollIntervalInput } from './poll-interval-input'
import { EnvironmentFields } from './environment-fields'
import { RegistryCredentialSelector } from './registry-credential-select'
import { ProviderRefPicker, ProviderRepoPicker } from '../git-providers/repo-picker'
import { ProviderFilePreviewDialog, type PreviewFileTarget } from '../git-providers/file-preview-dialog'
import { EnvPriorityChain, ProviderComposeFileTags, ProviderEnvFileTags } from '../git-providers/repo-file-tags'
import { gitProviderConnectionsQuery, providerComposeFilesQuery } from '../git-providers/queries'
import { formatProviderConnectionLabel } from '../git-providers/types'
import {
  type CDConfiguration,
  type CDConfigureInput,
  type GitAuthType,
  type GitAuthentication,
  type GitCredentialInput,
  normalizedCDConfiguration,
  repositoryEnvironmentFiles,
} from './types'

function toDraft(value: CDConfiguration): CDConfigureInput {
  const configuration = normalizedCDConfiguration(value)
  return {
    expected_automation_version: configuration.automation_version,
    repository: { ...configuration.repository },
    environment: configuration.environment?.map(variable => ({ ...variable })),
    automation_enabled: configuration.automation_enabled,
    timer_enabled: configuration.timer_enabled !== false,
    reconcile_mode: configuration.reconcile_mode,
    sync_interval_seconds: configuration.sync_interval_seconds,
    auto_rollback: configuration.auto_rollback,
    deployment_timeout: configuration.deployment_timeout,
    webhook_enabled: configuration.webhook_enabled,
    webhook_secret: '',
    node_ids: configuration.node_ids,
    registry_credential_ids: configuration.registry_credential_ids,
  }
}

interface CreationOptions {
  prepareAfterSave: boolean
  onPrepareChange: (prepare: boolean) => void
  name: string
  onNameChange: (name: string) => void
  submit: (input: CDConfigureInput) => Promise<CDConfiguration>
  created: boolean
  onDone: () => void
  onCancel: () => void
}

export function CDSettings({ projectName, configuration, zh, onSaved, creation, onDirtyChange, showTaskCenterLink = false }: {
  projectName: string
  configuration: CDConfiguration
  zh: boolean
  onSaved: (value: CDConfiguration) => void
  creation?: CreationOptions
  onDirtyChange?: (dirty: boolean) => void
  showTaskCenterLink?: boolean
}) {
  const initial = normalizedCDConfiguration(configuration)
  const client = useQueryClient()
  const draftProject = useRef(projectName)
  const [draft, setDraft] = useState<CDConfigureInput>(() => toDraft(initial))
  const [composeFiles, setComposeFiles] = useState<string[]>(initial.repository.compose_files.length ? initial.repository.compose_files : ['compose.yml'])
  const [notice, setNotice] = useState('')
  const [showEnvironment, setShowEnvironment] = useState(false)
  // Revealed values are a temporary input buffer; only edits enter the draft.
  const [environmentValues, setEnvironmentValues] = useState<Record<string, string> | null>(null)
  const [environmentLoading, setEnvironmentLoading] = useState(false)
  const [environmentError, setEnvironmentError] = useState('')
  const environmentRequest = useRef<AbortController | null>(null)
  const [revealedWebhookSecret, setRevealedWebhookSecret] = useState('')
  const configurationSignature = useRef(JSON.stringify(toDraft(initial)))
  const initialFiles = useRef(JSON.stringify(composeFiles))
  const completionRef = useRef<HTMLDivElement>(null)

  const resetDraft = useCallback((configuration: CDConfiguration) => {
    const value = normalizedCDConfiguration(configuration)
    const files = value.repository.compose_files.length ? value.repository.compose_files : ['compose.yml']
    configurationSignature.current = JSON.stringify(toDraft(value))
    initialFiles.current = JSON.stringify(files)
    setDraft(toDraft(value))
    setComposeFiles(files)
    environmentRequest.current?.abort()
    setEnvironmentValues(null)
    setShowEnvironment(false)
    setEnvironmentLoading(false)
    setEnvironmentError('')
  }, [])

  const isCreation = Boolean(creation)
  useEffect(() => {
    if (isCreation || draftProject.current === projectName) return
    draftProject.current = projectName
    resetDraft(configuration)
  }, [configuration, isCreation, projectName, resetDraft])

  useEffect(() => {
    if (isCreation) return
    setEnvironmentValues(null)
    setShowEnvironment(false)
    setEnvironmentError('')
    setEnvironmentLoading(false)
    return () => environmentRequest.current?.abort()
  }, [isCreation, projectName])

  useEffect(() => {
    if (creation?.created && revealedWebhookSecret) {
      completionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      completionRef.current?.focus()
    }
  }, [creation?.created, revealedWebhookSecret])

  const toggleEnvironment = async () => {
    if (showEnvironment) {
      setShowEnvironment(false)
      setEnvironmentValues(null)
      return
    }
    setEnvironmentError('')
    if (!creation && draft.environment?.some(variable => variable.has_value && variable.value === undefined)) {
      const controller = new AbortController()
      environmentRequest.current?.abort()
      environmentRequest.current = controller
      setEnvironmentLoading(true)
      try {
        const values = await api<Record<string, string>>(`/delivery-projects/${encodeURIComponent(projectName)}/environment`, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        setEnvironmentValues(values)
      } catch {
        if (!controller.signal.aborted) setEnvironmentError(zh ? '无法读取已保存的变量值，请重试。' : 'Unable to read saved values. Try again.')
        return
      } finally {
        if (!controller.signal.aborted) setEnvironmentLoading(false)
      }
    }
    setShowEnvironment(true)
  }

  const save = useMutation({
    mutationFn: async () => {
      const input = await prepareCDSettingsInput(draft, composeFiles, zh, client, !!creation)
      if (!input) return null
      if (creation) return creation.submit(input)
      const { automation_enabled, ...settings } = input
      return api<CDConfiguration>(`/delivery-projects/${encodeURIComponent(projectName)}/configuration`, { method: 'PUT', body: JSON.stringify(configuration.configured ? settings : { ...settings, automation_enabled }) })
    },
    onMutate: () => setNotice(''),
    onSuccess: (value) => {
      if (!value) return
      resetDraft(value)
      setRevealedWebhookSecret(value.webhook_secret || '')
      setNotice(creation ? (zh ? '交付项目已创建，配置已保存。' : 'Delivery project created and configured.') : (zh ? '持续交付配置已保存。' : 'Continuous delivery configuration saved.'))
      onSaved(value)
    },
    onError: (error) => {
      setNotice(error.message)
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ['delivery-configuration', projectName] })
    },
  })

  const changedElsewhere = !creation && configuration.automation_version !== undefined && configuration.automation_version !== draft.expected_automation_version
  const reload = async () => {
    try {
      const current = await api<CDConfiguration>(`/delivery-projects/${encodeURIComponent(projectName)}/configuration`)
      resetDraft(current)
      client.setQueryData(['delivery-configuration', projectName], current)
      save.reset()
      setNotice('')
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)) }
  }

  const draftSignature = JSON.stringify(draft)
  const filesSignature = JSON.stringify(composeFiles)
  useEffect(() => {
    onDirtyChange?.(!creation?.created && (!!creation?.name || draftSignature !== configurationSignature.current || filesSignature !== initialFiles.current))
  }, [creation?.name, creation?.created, draftSignature, filesSignature, onDirtyChange])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (save.isPending || creation?.created) return
    if (creation && !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(creation.name.trim())) {
      setNotice(zh ? '项目名称须为 1–128 个小写字母、数字、短横线或下划线，以字母或数字开头。' : 'Use 1–128 lowercase letters, numbers, hyphens or underscores, starting with a letter or number.')
      return
    }
    if (draft.node_ids.length === 0) {
      setNotice(zh ? '请至少选择一个目标节点。' : 'Select at least one target node.')
      return
    }
    save.mutate()
  }

  const webhookURL = configuration.webhook_id
    ? `${window.location.origin}/api/v1/webhooks/git/${configuration.webhook_id}`
    : ''

  if (creation?.created && revealedWebhookSecret) {
    return (
      <div ref={completionRef} tabIndex={-1} className="flex w-full min-w-0 flex-col gap-5 outline-none" data-testid="cd-create-webhook-complete">
        <section className="section-surface space-y-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold">{zh ? `交付项目 ${projectName} 已创建` : `Delivery project ${projectName} created`}</h3>
            <p className="text-xs text-muted-foreground">{zh ? '请妥善保存 Webhook Secret，离开此页后不再显示。' : 'Save the webhook details now. The secret will not be shown again after leaving this page.'}</p>
          </div>
          <CDWebhookSecretNotice secret={revealedWebhookSecret} webhookURL={webhookURL} zh={zh} />
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" onClick={creation.onDone}>
              <Rocket />
              {creation.prepareAfterSave
                ? (zh ? '已保存，准备首次发布' : 'Saved, prepare first release')
                : (zh ? '打开交付项目' : 'Open delivery project')}
            </Button>
          </div>
        </section>
      </div>
    )
  }

  return <form onSubmit={submit} className="flex w-full min-w-0 flex-col gap-5" aria-label={creation ? (zh ? '新建交付项目配置' : 'New delivery project configuration') : (zh ? '交付项目配置' : 'Delivery project configuration')}>
    {(changedElsewhere || (save.error instanceof ApiError && save.error.status === 409)) && <div className="section-surface flex flex-wrap items-center gap-3"><p className="text-sm text-muted-foreground">{zh ? '配置已在其他入口更新；当前草稿与起始版本已保留。' : 'Configuration changed elsewhere. Your draft and its starting version are preserved.'}</p><Button type="button" variant="outline" onClick={() => void reload()}>{zh ? '重新加载配置' : 'Reload configuration'}</Button></div>}
    {!configuration.configured && !creation && <Alert>
      <AlertTitle>{zh ? '连接 Git 持续交付' : 'Connect Git continuous delivery'}</AlertTitle>
      <AlertDescription>{zh ? '保存后 Git 将成为部署期望状态来源，SUMA 中的 Compose 文件会切换为只读。' : 'After saving, Git becomes the deployment source of truth and Compose files become read-only in SUMA.'}</AlertDescription>
    </Alert>}

    <fieldset disabled={save.isPending || creation?.created} className="flex min-w-0 flex-col gap-5">
      <CDSettingsFields
        projectName={projectName}
        configuration={configuration}
        draft={draft}
        setDraft={setDraft}
        composeFiles={composeFiles}
        setComposeFiles={setComposeFiles}
        zh={zh}
        creating={!!creation}
        created={!!creation?.created}
        showAutomationToggle={!!creation || !configuration.configured}
        showTaskCenterLink={showTaskCenterLink && !creation}
        webhookURL={webhookURL}
        environmentValues={{ environmentValues, showEnvironment, environmentLoading, environmentError, toggleEnvironment }}
        basicsField={creation ? (
          <Field label={zh ? '项目名称' : 'Project name'} hint={zh ? '同时用作节点上的 Compose 项目名；小写字母、数字、短横线或下划线，最多 128 字符' : 'Also used as the Compose project name on each node; lowercase letters, numbers, hyphens or underscores, up to 128 characters'}>
            <Input required maxLength={128} pattern="[a-z0-9][a-z0-9_\-]{0,127}" value={creation.name} onChange={event => creation.onNameChange(event.target.value)} placeholder="gateway-prod" autoComplete="off" />
          </Field>
        ) : undefined}
        onSuggestProjectName={creation ? (suggested) => { if (!creation.name.trim()) creation.onNameChange(suggested) } : undefined}
      />
    </fieldset>

    <CDWebhookSecretNotice secret={revealedWebhookSecret} webhookURL={creation?.created ? webhookURL : undefined} zh={zh} />

    <div className="flex flex-wrap items-center gap-3">
      {creation && !creation.created && <label className="flex items-start gap-2 text-xs text-muted-foreground"><Checkbox checked={creation.prepareAfterSave} onCheckedChange={checked => creation.onPrepareChange(!!checked)} /><span>{zh ? '保存后准备首次发布，确认前不改变容器' : 'Prepare the first release after saving; containers change only after confirmation'}</span></label>}
      {notice && <p role={save.isError ? 'alert' : 'status'} aria-label={save.isError ? undefined : (zh ? '保存状态' : 'Save status')} className={cn('text-sm', save.isError ? 'text-destructive' : 'text-muted-foreground')}>{notice}</p>}
      {creation?.created ? <Button type="button" onClick={creation.onDone}>{zh ? '打开交付项目' : 'Open delivery project'}</Button> : <>
        {creation && <Button type="button" variant="outline" className="ml-auto" disabled={save.isPending} onClick={creation.onCancel}>{zh ? '取消' : 'Cancel'}</Button>}
        <Button type="submit" disabled={save.isPending || (creation && (!creation.name.trim() || !draft.node_ids.length))} className={!creation ? 'ml-auto' : ''}>{save.isPending && <Spinner />}<Save data-icon="inline-end" />{creation ? (creation.prepareAfterSave ? (zh ? '保存并准备首次发布' : 'Save and prepare first release') : (zh ? '仅创建并保存' : 'Create and save only')) : !configuration.configured ? (zh ? '连接并保存' : 'Connect and save') : (zh ? '保存发布设置' : 'Save release settings')}</Button>
      </>}
    </div>
  </form>
}

export function CDWebhookSecretNotice({ secret, webhookURL, zh }: { secret: string; webhookURL?: string; zh: boolean }) {
  const [copiedSecret, setCopiedSecret] = useState(false)
  const [copiedURL, setCopiedURL] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setCopiedSecret(false); setCopiedURL(false); setRevealed(false); setError('') }, [secret])
  if (!secret) return null
  const copyText = async (text: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(text)
      onSuccess()
      setError('')
    } catch {
      setError(zh ? '无法复制，请检查剪贴板权限。' : 'Cannot copy; check clipboard permissions.')
    }
  }
  return <Alert>
    <AlertTitle>{zh ? '请保存 Webhook Secret' : 'Save the webhook secret'}</AlertTitle>
    <AlertDescription>{zh ? '离开此页后不会再次显示。' : 'It will not be shown again after leaving this page.'}
      {webhookURL && <div className="mt-2 space-y-1.5">
        <Label>Webhook URL</Label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input readOnly aria-label="Webhook URL" value={webhookURL} className="font-mono text-xs" />
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => void copyText(webhookURL, () => setCopiedURL(true))}>{copiedURL ? <Check /> : <Copy />}{copiedURL ? (zh ? '已复制' : 'Copied') : (zh ? '复制 URL' : 'Copy URL')}</Button>
        </div>
      </div>}
      <div className="mt-2 space-y-1.5">
        <Label>Webhook Secret</Label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input readOnly type={revealed ? 'text' : 'password'} aria-label="Webhook Secret" value={secret} className="font-mono text-xs" />
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setRevealed(value => !value)}>{revealed ? <EyeOff /> : <Eye />}{revealed ? (zh ? '隐藏' : 'Hide') : (zh ? '显示' : 'Show')}</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyText(secret, () => setCopiedSecret(true))}>{copiedSecret ? <Check /> : <Copy />}{copiedSecret ? (zh ? '已复制' : 'Copied') : (zh ? '复制 Secret' : 'Copy secret')}</Button>
          </div>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </AlertDescription>
  </Alert>
}

type EnvironmentValues = Omit<ComponentProps<typeof EnvironmentFields>, 'variables' | 'onChange' | 'zh'>

export function CDEnvironmentSettings({ variables, onChange, zh, values, children }: Pick<ComponentProps<typeof EnvironmentFields>, 'variables' | 'onChange' | 'zh'> & { values: EnvironmentValues; children?: ReactNode }) {
  return (
    <SettingsSection title={zh ? '手动环境变量' : 'Manual environment variables'} description={zh
      ? '用于 Compose ${VARIABLE} 插值，覆盖环境文件中的同名值；加密保存并默认隐藏，保存后同步发布生效。'
      : 'Overrides matching values from the environment file for Compose ${VARIABLE} interpolation. Encrypted and hidden by default; sync and deploy after saving.'}>
      <EnvironmentFields variables={variables} onChange={onChange} zh={zh} {...values} />
      {children}
    </SettingsSection>
  )
}

export function CDSettingsFields({ projectName, configuration, draft, setDraft, composeFiles, setComposeFiles, zh, creating = false, created = false, showAutomationToggle = true, showTaskCenterLink = false, fixedNodeID, connectionEndpoint, webhookURL, environmentValues, basicsField, deploymentExtra, onSuggestProjectName }: {
  projectName: string
  configuration: Pick<CDConfiguration, 'webhook_id' | 'webhook_secret'>
  draft: CDConfigureInput
  setDraft: Dispatch<SetStateAction<CDConfigureInput>>
  composeFiles: string[]
  setComposeFiles: Dispatch<SetStateAction<string[]>>
  zh: boolean
  creating?: boolean
  created?: boolean
  showAutomationToggle?: boolean
  showTaskCenterLink?: boolean
  fixedNodeID?: string
  connectionEndpoint?: string
  webhookURL: string
  environmentValues: EnvironmentValues
  basicsField?: ReactNode
  deploymentExtra?: ReactNode
  onSuggestProjectName?: (suggested: string) => void
}) {
  const automationID = useId()
  const timerID = useId()
  const automationHelp = zh ? '关闭后暂停轮询和 Webhook。仍可手动同步、发布和回滚，进行中的任务会继续。' : 'Turning this off pauses polling and webhooks. Manual sync, deploy and rollback remain available, and running tasks continue.'
  const nodes = useQuery({ queryKey: ['nodes'], queryFn: () => api<DockerNode[]>('/nodes'), enabled: !fixedNodeID })
  const providerConnections = useQuery(gitProviderConnectionsQuery)
  const [urlCopied, setUrlCopied] = useState(false)
  const nonDefaultAdvanced = draft.deployment_timeout !== 120 || draft.auto_rollback
  const [advancedOpen, setAdvancedOpen] = useState(() => !creating && nonDefaultAdvanced)
  const sourceMode: 'provider' | 'manual' =
    draft.repository.authentication.source === 'provider' ? 'provider' : 'manual'
  const manualRepositoryRef = useRef<CDConfigureInput['repository'] | null>(
    sourceMode === 'provider' ? null : draft.repository
  )

  useEffect(() => {
    if (draft.repository.authentication.source !== 'provider') {
      manualRepositoryRef.current = draft.repository
    }
  }, [draft.repository])

  const updateRepository = <K extends keyof CDConfigureInput['repository']>(key: K, value: CDConfigureInput['repository'][K]) => {
    setDraft(current => ({ ...current, repository: { ...current.repository, [key]: value } }))
  }

  const switchSourceMode = (mode: 'provider' | 'manual') => {
    if (mode === 'manual' && draft.repository.authentication.source === 'provider') {
      const savedManual = manualRepositoryRef.current
      if (!draft.repository.clone_url && savedManual) {
        setDraft(current => ({ ...current, repository: savedManual }))
        return
      }
      setDraft(current => ({
        ...current,
        repository: {
          ...current.repository,
          remote_repo_id: undefined,
          remote_repo_full_name: undefined,
          authentication: { source: 'none' },
        },
      }))
    } else if (mode === 'provider' && draft.repository.authentication.source !== 'provider') {
      manualRepositoryRef.current = draft.repository
      const firstID = providerConnections.data?.[0]?.id
      setDraft(current => ({
        ...current,
        repository: {
          ...current.repository,
          clone_url: '',
          remote_repo_id: undefined,
          remote_repo_full_name: undefined,
          authentication: { source: 'provider', connection_id: firstID },
        },
      }))
    }
  }

  const providerConnID =
    draft.repository.authentication.source === 'provider' && draft.repository.authentication.connection_id
      ? draft.repository.authentication.connection_id
      : 0

  const hasProviderRepo =
    sourceMode === 'provider' &&
    providerConnID > 0 &&
    Boolean(draft.repository.clone_url)

  const activeProviderConnection = providerConnections.data?.find((item) => item.id === providerConnID)

  const discovery = useQuery(
    providerComposeFilesQuery(
      providerConnID,
      draft.repository.remote_repo_full_name || '',
      draft.repository.remote_repo_id || '',
      hasProviderRepo ? draft.repository.ref : '',
    )
  )

  const composeFilesTouchedRef = useRef(!creating)
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null)
  const discoveredComposeFiles = useMemo(() => discovery.data?.compose_files ?? [], [discovery.data?.compose_files])
  const discoveredEnvFiles = useMemo(() => discovery.data?.environment_files ?? [], [discovery.data?.environment_files])

  useEffect(() => {
    if (!hasProviderRepo || composeFilesTouchedRef.current || discoveredComposeFiles.length === 0) return
    const first = discoveredComposeFiles[0]
    setComposeFiles((current) => {
      if (current.length === 1 && current[0] === first) return current
      return [first]
    })
  }, [hasProviderRepo, discoveredComposeFiles, setComposeFiles])

  const addProviderComposeFile = (filePath: string) => {
    const trimmed = filePath.trim()
    if (!trimmed) return
    composeFilesTouchedRef.current = true
    setComposeFiles((current) => {
      const cleaned = current.map((item) => item.trim()).filter(Boolean)
      if (cleaned.includes(trimmed)) return cleaned
      return [...cleaned, trimmed]
    })
  }

  const removeProviderComposeFile = (filePath: string) => {
    composeFilesTouchedRef.current = true
    setComposeFiles((current) => current.filter((item) => item.trim() !== filePath.trim()))
  }

  const reorderProviderComposeFiles = (next: string[]) => {
    composeFilesTouchedRef.current = true
    setComposeFiles(next)
  }

  const currentEnvFiles = useMemo(() => repositoryEnvironmentFiles(draft.repository), [draft.repository])
  const manualEnvInputs = useMemo(() => {
    const raw = Array.isArray(draft.repository.environment_files) && draft.repository.environment_files.length > 0
      ? draft.repository.environment_files
      : [draft.repository.environment_file || '']
    return raw
  }, [draft.repository.environment_file, draft.repository.environment_files])

  const setEnvironmentFiles = (next: string[]) => {
    const firstNonEmpty = next.map((item) => item.trim()).find(Boolean) ?? ''
    setDraft((current) => ({
      ...current,
      repository: {
        ...current.repository,
        environment_file: firstNonEmpty,
        environment_files: next,
      },
    }))
  }

  const timerEnabled = draft.timer_enabled !== false
  const triggersDimmed = showAutomationToggle && !draft.automation_enabled

  return <div className="grid w-full min-w-0 gap-5 xl:grid-cols-2 xl:items-start">
    <div className="flex min-w-0 flex-col gap-5">
      {/* 1. Source & connectivity */}
      <SettingsSection
      title={creating ? (zh ? '项目与 Git 来源' : 'Project & Git source') : (zh ? 'Git 来源与连通性' : 'Git source & connectivity')}
      description={sourceMode === 'provider'
        ? (zh ? '从已连接的 Git 平台直接选择仓库、引用与探测到的配置文件。' : 'Pick repository, ref, and detected files directly from a connected Git platform.')
        : (zh ? '手动填写仓库地址、目标引用与认证凭据。' : 'Manually configure repository URL, reference, and credentials.')}
    >
      {basicsField}
      <Tabs value={sourceMode} onValueChange={(value) => switchSourceMode(value as 'provider' | 'manual')}>
        <TabsList className="bg-muted/60" aria-label={zh ? '仓库来源方式' : 'Repository source mode'}>
          <TabsTrigger value="provider" className="flex-none text-xs">
            {zh ? 'Git 平台' : 'Git platform'}
            {(providerConnections.data?.length ?? 0) > 0 && ` (${providerConnections.data?.length})`}
          </TabsTrigger>
          <TabsTrigger value="manual" className="flex-none text-xs">
            {zh ? '通用 Git 仓库' : 'Generic Git repository'}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {sourceMode === 'provider' ? (
        <>
          <ProviderRepoPicker
            zh={zh}
            repository={draft.repository}
            onSuggestProjectName={onSuggestProjectName}
            onSelectRepository={(connID, repo) => {
              composeFilesTouchedRef.current = false
              setDraft((current) => ({
                ...current,
                repository: {
                  ...current.repository,
                  clone_url: repo.clone_url,
                  ref_type: 'branch',
                  ref: repo.default_branch || 'main',
                  environment_file: current.repository.clone_url === repo.clone_url ? current.repository.environment_file : '',
                  environment_files: current.repository.clone_url === repo.clone_url ? current.repository.environment_files : [],
                  remote_repo_id: repo.id,
                  remote_repo_full_name: repo.full_name,
                  authentication: { source: 'provider', connection_id: connID },
                },
              }))
            }}
          />
          {hasProviderRepo && (
            <>
              <ProviderRefPicker
                zh={zh}
                connectionID={providerConnID}
                repoFullName={draft.repository.remote_repo_full_name || ''}
                repoID={draft.repository.remote_repo_id || ''}
                refType={draft.repository.ref_type}
                refValue={draft.repository.ref}
                onChange={(refType, ref) => {
                  setDraft((current) => ({
                    ...current,
                    repository: { ...current.repository, ref_type: refType, ref },
                  }))
                }}
              />
              <div className="rounded-lg bg-muted/25 px-3 py-2.5">
                <GitConnectionTest
                  repository={draft.repository}
                  nodeIDs={draft.node_ids}
                  projectName={projectName}
                  creating={creating}
                  zh={zh}
                  endpoint={connectionEndpoint}
                  leading={
                    <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <KeyRound className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {activeProviderConnection
                          ? (zh
                            ? `只读凭据：${formatProviderConnectionLabel(activeProviderConnection, zh)}`
                            : `Read-only: ${formatProviderConnectionLabel(activeProviderConnection, zh)}`)
                          : (zh ? '使用平台只读凭据' : 'Uses platform read-only credential')}
                      </span>
                      <InlineHelp label={zh ? '平台认证' : 'Platform authentication'}>
                        {zh
                          ? '拉取代码时自动使用此连接的只读凭据；若目标节点尚未授权，保存前会提示确认补充授权。'
                          : 'Clones use this connection’s read-only credentials; missing node grants are confirmed before saving.'}
                      </InlineHelp>
                    </div>
                  }
                />
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <Field label="Git Clone URL" hint={zh ? '支持 HTTPS、ssh:// 和 git@host:path；私有仓库需配置 Git 认证。' : 'Supports HTTPS, ssh:// and git@host:path. Configure Git authentication for private repositories.'}>
            <Input
              required
              value={draft.repository.clone_url}
              onChange={(event) => updateRepository('clone_url', event.target.value)}
              placeholder="https://git.example.com/team/deploy.git"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[150px_1fr]">
            <Field label={zh ? '引用类型' : 'Reference type'} hint={zh ? '同步时将引用解析为具体 Commit。' : 'Sync resolves the reference to a specific commit.'}>
              <Select items={[{ value: 'branch', label: 'Branch' }, { value: 'tag', label: 'Tag' }, { value: 'commit', label: 'Commit' }]} value={draft.repository.ref_type} onValueChange={(value) => updateRepository('ref_type', value as CDConfigureInput['repository']['ref_type'])}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="branch">Branch</SelectItem>
                  <SelectItem value="tag">Tag</SelectItem>
                  <SelectItem value="commit">Commit</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={draft.repository.ref_type === 'commit' ? 'Commit SHA' : (zh ? '引用名称' : 'Reference')}>
              <Input required value={draft.repository.ref} onChange={(event) => updateRepository('ref', event.target.value)} placeholder={draft.repository.ref_type === 'branch' ? 'main' : draft.repository.ref_type === 'tag' ? 'v1.0.0' : '40-character commit SHA'} />
            </Field>
          </div>
          <div className="space-y-3 rounded-lg bg-muted/25 p-3">
            <div className="flex items-center gap-1">
              <h4 className="text-xs font-medium text-foreground">{zh ? 'Git 认证' : 'Git authentication'}</h4>
              <InlineHelp label={zh ? 'Git 认证' : 'Git authentication'}>{zh ? '凭据独立加密保存。公开仓库可选「无需认证」；目标节点缺少授权时，保存前将提示确认。' : 'Credentials are stored separately and encrypted. Choose no authentication for public repos; missing node grants can be confirmed on save.'}</InlineHelp>
            </div>
            <CredentialSelector zh={zh} nodeIDs={draft.node_ids} value={draft.repository.authentication} onChange={(value) => updateRepository('authentication', value)} creating={creating} />
            <GitConnectionTest repository={draft.repository} nodeIDs={draft.node_ids} projectName={projectName} creating={creating} zh={zh} endpoint={connectionEndpoint} />
          </div>
        </>
      )}
    </SettingsSection>

    {/* 2. Deployment definition (Compose + env files + manual env overrides) */}
    <SettingsSection
      title={zh ? '部署配置' : 'Deployment configuration'}
      description={zh ? '指定仓库内的 Compose 文件、环境文件及需要加密覆盖的变量。' : 'Specify repository Compose files, optional environment file, and encrypted variable overrides.'}
    >
      <Field
        label={hasProviderRepo ? (zh ? 'Compose 文件' : 'Compose files') : (zh ? 'Compose 文件（仓库根目录相对路径）' : 'Compose files (relative to repository root)')}
        hint={hasProviderRepo
          ? (zh ? '点击已选标签可预览文件内容；多个文件按先后顺序合并，后面的覆盖前面的配置。' : 'Click a tag to preview its content; multiple files merge in order, with later files overriding earlier ones.')
          : (zh ? '可位于不同目录；按从上到下的顺序合并，后面的文件覆盖前面的配置。' : 'Files may live in different directories and are merged top to bottom, with later files overriding earlier configuration.')}
      >
        {hasProviderRepo ? (
          <ProviderComposeFileTags
            zh={zh}
            files={composeFiles}
            detected={discoveredComposeFiles}
            loading={discovery.isFetching}
            onAdd={addProviderComposeFile}
            onRemove={removeProviderComposeFile}
            onReorder={reorderProviderComposeFiles}
            onPreview={(filePath) => setPreviewFile({ path: filePath, kind: 'compose' })}
          />
        ) : (
          <>
            <div className="flex flex-col gap-2">
              {composeFiles.map((file, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    required
                    aria-label={`${zh ? 'Compose 文件' : 'Compose file'} ${index + 1}`}
                    value={file}
                    onChange={(event) => {
                      composeFilesTouchedRef.current = true
                      setComposeFiles((current) => current.map((currentFile, fileIndex) => fileIndex === index ? event.target.value : currentFile))
                    }}
                    placeholder={index === 0 ? 'compose.yml' : 'environments/production.yml'}
                  />
                  {composeFiles.length > 1 && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="icon"
                      onClick={() => {
                        composeFilesTouchedRef.current = true
                        setComposeFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))
                      }}
                      aria-label={zh ? '删除 Compose 文件' : 'Remove Compose file'}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                composeFilesTouchedRef.current = true
                setComposeFiles((current) => [...current, ''])
              }}
            >
              <Plus data-icon="inline-start" />
              {zh ? '添加 Compose 文件' : 'Add Compose file'}
            </Button>
          </>
        )}
      </Field>
      <Field
        label={hasProviderRepo ? (zh ? '环境变量文件' : 'Environment files') : (zh ? '环境变量文件（仓库根目录相对路径）' : 'Environment file (relative to repository root)')}
        hint={zh
          ? '可选（支持多文件），用于解析 Compose 中的 ${VARIABLE} 插值；按先后顺序加载，后者覆盖前者，手动环境变量优先级最高。若要覆盖容器内变量，需在 Compose 的 environment 中引用。'
          : 'Optional (multiple files supported) for ${VARIABLE} interpolation in Compose. Later files override earlier ones; manual variables have the highest priority. Reference variables in Compose environment to override container values.'}
      >
        {hasProviderRepo ? (
          <ProviderEnvFileTags
            zh={zh}
            files={currentEnvFiles}
            detected={discoveredEnvFiles}
            onChange={setEnvironmentFiles}
            onPreview={(filePath) => setPreviewFile({ path: filePath, kind: 'env' })}
          />
        ) : (
          <>
            <div className="flex flex-col gap-2">
              {manualEnvInputs.map((file, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    aria-label={index === 0 ? (zh ? '环境变量文件（仓库根目录相对路径）' : 'Environment file (relative to repository root)') : `${zh ? '环境变量文件' : 'Environment file'} ${index + 1}`}
                    value={file}
                    onChange={(event) => {
                      const next = manualEnvInputs.map((item, itemIndex) => (itemIndex === index ? event.target.value : item))
                      setEnvironmentFiles(next)
                    }}
                    placeholder={index === 0 ? 'env/production.env' : 'env/production.override.env'}
                  />
                  {manualEnvInputs.length > 1 && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="icon"
                      onClick={() => setEnvironmentFiles(manualEnvInputs.filter((_, itemIndex) => itemIndex !== index))}
                      aria-label={zh ? '删除环境变量文件' : 'Remove environment file'}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <EnvPriorityChain files={manualEnvInputs} zh={zh} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setEnvironmentFiles([...manualEnvInputs, ''])}
            >
              <Plus data-icon="inline-start" />
              {zh ? '添加环境变量文件' : 'Add environment file'}
            </Button>
          </>
        )}
      </Field>
      {hasProviderRepo && (
        <ProviderFilePreviewDialog
          zh={zh}
          connectionID={providerConnID}
          repoFullName={draft.repository.remote_repo_full_name || ''}
          repoID={draft.repository.remote_repo_id || ''}
          refValue={draft.repository.ref}
          file={previewFile}
          onClose={() => setPreviewFile(null)}
        />
      )}
      {deploymentExtra}
      <div className="space-y-2.5 rounded-lg bg-muted/25 p-3">
        <div className="flex items-center gap-1">
          <h4 className="text-xs font-medium text-foreground">{zh ? '手动环境变量' : 'Manual environment variables'}</h4>
          <InlineHelp label={zh ? '手动环境变量' : 'manual environment variables'}>{zh ? '用于 Compose ${VARIABLE} 插值，覆盖环境文件中的同名值；加密保存并默认隐藏，保存后同步发布生效。' : 'Overrides matching values from the environment file for Compose ${VARIABLE} interpolation. Encrypted and hidden by default; sync and deploy after saving.'}</InlineHelp>
        </div>
        <EnvironmentFields variables={draft.environment ?? []} onChange={environment => setDraft(current => ({ ...current, environment }))} zh={zh} {...environmentValues} />
      </div>
      </SettingsSection>
    </div>

    <div className="flex min-w-0 flex-col gap-5">
      {/* 3. Targets & registry access */}
      <SettingsSection
      title={fixedNodeID ? (zh ? '镜像仓库凭据' : 'Registry credentials') : (zh ? '发布目标与镜像访问' : 'Targets & registry access')}
      description={fixedNodeID
        ? (zh ? '选择发布需要的凭据。目标节点缺少授权时，保存前将提示确认。' : 'Select credentials needed for publishing. You can confirm missing node grants before saving.')
        : (zh ? '后续发布仅作用于已选节点，取消勾选不影响现有容器；缺少凭据授权的节点将在保存前提示确认。' : 'Future releases target only selected nodes; unchecking does not stop running containers. Missing node grants prompt before saving.')}
    >
      {!fixedNodeID && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium leading-none">{zh ? '目标节点' : 'Target nodes'}</h4>
          {nodes.isError && <p role="alert" className="text-xs text-destructive">{nodes.error.message}</p>}
          <TargetSelector nodes={nodes.data || []} value={draft.node_ids} zh={zh} onChange={(node_ids) => setDraft((current) => ({ ...current, node_ids }))} />
        </div>
      )}
      <div className="space-y-2">
        {!fixedNodeID && <Label>{zh ? '镜像仓库凭据' : 'Registry credentials'}</Label>}
        <RegistryCredentialSelector nodeIDs={draft.node_ids} value={draft.registry_credential_ids} zh={zh} onChange={(registry_credential_ids) => setDraft((current) => ({ ...current, registry_credential_ids }))} />
      </div>
    </SettingsSection>

    {/* 4. Continuous delivery rules */}
    <SettingsSection
      title={zh ? '持续交付规则' : 'Continuous delivery rules'}
      description={zh ? '定义发现新提交后的发布动作，以及自动检查的触发方式（周期轮询 / Webhook）。' : 'Control what happens when new commits are found and how automatic checks are triggered.'}
      headerAction={showTaskCenterLink ? (
        <Button size="xs" variant="outline" nativeButton={false} render={<Link to="/tasks" search={{ tab: 'schedules' }} />}>
          {zh ? '任务中心管理' : 'Manage in task center'}
        </Button>
      ) : undefined}
    >
      <div className="space-y-2">
        <Label>{zh ? '发现更新后的动作' : 'Action on new updates'}</Label>
        <RadioGroup value={draft.reconcile_mode} onValueChange={(value) => setDraft((current) => ({ ...current, reconcile_mode: value as CDConfigureInput['reconcile_mode'] }))} className="grid gap-2 sm:grid-cols-3">
          {([
            ['observe', zh ? '仅检查' : 'Checks only', zh ? '只检查更新，禁止人工及自动发布' : 'Check updates; disable manual and automatic publishing'],
            ['manual', zh ? '手动确认' : 'Manual confirmation', zh ? '有更新等待用户审阅并确认发布' : 'Updates await review and confirmation'],
            ['auto', zh ? '自动发布' : 'Automatic publishing', zh ? '验证通过后自动发布；首次发布仍需确认' : 'Publish after validation; first release requires confirmation'],
          ] as [CDConfigureInput['reconcile_mode'], string, string][]).map(([value, label, detail]) => (
            <label key={value} className={cn('selection-card flex cursor-pointer items-start gap-2.5 rounded-lg p-3', draft.reconcile_mode === value && 'selection-card-active')}>
              <RadioGroupItem value={value} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>

      {showAutomationToggle && <div className="flex items-start justify-between gap-4 rounded-lg bg-muted/40 p-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1">
            <Label htmlFor={automationID}>{zh ? '允许自动触发' : 'Allow automatic triggers'}</Label>
            <InlineHelp label={zh ? '自动触发' : 'automatic triggers'}>{automationHelp}</InlineHelp>
            <span id={`${automationID}-description`} className="sr-only">{automationHelp}</span>
          </div>
          {triggersDimmed && <p className="text-xs text-muted-foreground">{zh ? '已暂停：下方周期轮询与 Webhook 均不会自动触发，仍可手动检查与发布。' : 'Paused: polling and webhooks will not trigger automatically; manual checks and releases remain available.'}</p>}
        </div>
        <Switch id={automationID} checked={draft.automation_enabled} onCheckedChange={(automation_enabled) => setDraft((current) => ({ ...current, automation_enabled }))} aria-describedby={`${automationID}-description`} />
      </div>}

      <div className={cn('space-y-3 rounded-lg bg-muted/25 p-3 transition-opacity', triggersDimmed && 'opacity-60')}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <Label htmlFor={timerID}>{zh ? '周期轮询检查' : 'Scheduled polling'}</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">{zh ? '关闭后可仅通过 Webhook 或手动检查触发更新。' : 'Turn off to rely on webhooks or manual checks only.'}</p>
          </div>
          <Switch id={timerID} checked={timerEnabled} onCheckedChange={(checked) => setDraft(current => ({ ...current, timer_enabled: checked }))} />
        </div>
        {timerEnabled && (
          <div className="max-w-xs">
            <PollIntervalInput value={draft.sync_interval_seconds} onChange={sync_interval_seconds => setDraft(current => ({ ...current, sync_interval_seconds }))} zh={zh} />
          </div>
        )}

        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-1">
            <label className="flex w-fit cursor-pointer items-center gap-2">
              <Checkbox checked={draft.webhook_enabled} onCheckedChange={(checked) => setDraft((current) => ({ ...current, webhook_enabled: !!checked }))} />
              <span className="text-sm font-medium">{zh ? '启用仓库 Webhook' : 'Enable repository webhook'}</span>
            </label>
            <InlineHelp label="Webhook">{zh ? '收到推送时立即触发 Git 检查（支持 GitHub、GitLab 与通用 JSON Bearer Secret）。' : 'Triggers an immediate Git check on push (GitHub, GitLab, or generic JSON bearer secret).'}</InlineHelp>
          </div>
          {draft.webhook_enabled && <Card size="sm" className="w-full"><CardContent className="flex flex-col gap-4">
            {webhookURL && !created && (
              <Field label="Webhook URL">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input readOnly value={webhookURL} className="font-mono text-xs" />
                  <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={async () => { try { await navigator.clipboard.writeText(webhookURL); setUrlCopied(true); window.setTimeout(() => setUrlCopied(false), 2000) } catch { /* ignore */ } }}>
                    {urlCopied ? <Check /> : <Copy />}{urlCopied ? (zh ? '已复制' : 'Copied') : (zh ? '复制 URL' : 'Copy URL')}
                  </Button>
                </div>
              </Field>
            )}
            <Field label={zh ? 'Webhook Secret' : 'Webhook secret'} hint={configuration.webhook_id && !configuration.webhook_secret ? (zh ? '留空以保留已保存的 Secret；输入新值可轮换。' : 'Leave empty to keep the stored secret, or enter a new value to rotate it.') : (zh ? '留空时 SUMA 会生成随机 Secret，并只显示一次。' : 'Leave empty and SUMA generates a random secret that is shown once.')}>
              <Input type="password" autoComplete="new-password" value={draft.webhook_secret} onChange={(event) => setDraft((current) => ({ ...current, webhook_secret: event.target.value }))} placeholder={configuration.webhook_id ? '••••••••••••••••' : (zh ? '留空自动生成' : 'Leave empty to generate')} />
            </Field>
          </CardContent></Card>}
        </div>
      </div>

      {/* Collapsible Advanced Execution Options */}
      <details open={advancedOpen} onToggle={event => setAdvancedOpen(event.currentTarget.open)} className="rounded-lg bg-muted/25 p-3">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">{zh ? '高级执行选项' : 'Advanced execution options'}</span>
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span>{zh ? `部署超时 ${draft.deployment_timeout}s · 失败自动回滚：${draft.auto_rollback ? '开启' : '关闭'}` : `Timeout ${draft.deployment_timeout}s · Auto rollback: ${draft.auto_rollback ? 'on' : 'off'}`}</span>
            <ChevronDown className={cn('size-3.5 transition-transform', advancedOpen && 'rotate-180')} />
          </span>
        </summary>
        <div className="mt-4 space-y-4">
          <div className="max-w-xs">
            <Field label={zh ? '部署超时（秒）' : 'Deployment timeout (seconds)'} hint="10–3600">
              <Input required min={10} max={3600} type="number" value={draft.deployment_timeout} onChange={(event) => setDraft((current) => ({ ...current, deployment_timeout: Number(event.target.value) }))} />
            </Field>
          </div>
          <label className="flex max-w-xl cursor-pointer items-start gap-2">
            <Checkbox checked={draft.auto_rollback} onCheckedChange={(checked) => setDraft((current) => ({ ...current, auto_rollback: !!checked }))} className="mt-0.5" />
            <span className="text-sm">{zh ? '部署失败时自动回滚' : 'Automatically roll back failed deployments'}<span className="mt-0.5 block text-xs text-muted-foreground">{zh ? '各节点恢复到部署前的配置快照，不会回滚存储卷中的数据。' : 'Restores each node’s previous configuration snapshot; volume data is never rolled back.'}</span></span>
          </label>
        </div>
      </details>
    </SettingsSection>
    </div>
  </div>
}

export function SettingsSection({ title, description, headerAction, children }: { title: string; description?: string; headerAction?: ReactNode; children: ReactNode }) {
  return <section className="section-surface flex w-full min-w-0 flex-col gap-4">
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <InlineHelp label={title}>{description}</InlineHelp>}
      </div>
      {headerAction && <div className="shrink-0">{headerAction}</div>}
    </header>
    <div className="flex min-w-0 flex-col gap-4">{children}</div>
  </section>
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId()
  const labelID = `${id}-label`
  const controls = Children.map(children, child => {
    if (!isValidElement(child)) return child
    const element = child as ReactElement<{ id?: string; 'aria-labelledby'?: string; children?: ReactNode }>
    if (child.type === Input || child.type === Textarea) return cloneElement(element, { id, 'aria-labelledby': labelID })
    if (child.type === Select) return cloneElement(element, {}, Children.map(element.props.children, part =>
      isValidElement(part) && part.type === SelectTrigger ? cloneElement(part as typeof element, { id, 'aria-labelledby': labelID }) : part
    ))
    return child
  })
  return <div className="flex flex-col gap-1.5">
    <div className="flex min-h-6 flex-wrap items-center gap-x-1">
      <Label id={labelID} htmlFor={id}>{label}</Label>
      {hint && <InlineHelp label={label}>{hint}</InlineHelp>}
    </div>
    <div className="flex min-w-0 flex-col gap-2 [&_input]:w-full">{controls}</div>
  </div>
}

const emptyCredential = (): GitCredentialInput => ({ name: '', auth_type: 'http_token', username: '', secret: '', private_key: '', passphrase: '', known_hosts: '', custom_ca: '' })

export function CredentialSelector({ zh, nodeIDs, value, onChange, creating }: { zh: boolean; nodeIDs: string[]; value: GitAuthentication; onChange: (value: GitAuthentication) => void; creating?: boolean }) {
  const query = useQuery(gitCredentialsQuery)
  const rows = query.data || []
  const input = value.credential || { ...emptyCredential(), ...value.summary }
  const set = <K extends keyof GitCredentialInput>(key: K, next: GitCredentialInput[K]) => onChange({ source: 'project', save_to_center: value.save_to_center, credential: { ...input, [key]: next } })
  const selectSource = (source: GitAuthentication['source']) => onChange(
    source === 'center'
      ? { source, credential_id: rows[0]?.id }
      : source === 'project'
        ? (value.source === 'project' ? value : { source, credential: emptyCredential() })
        : { source },
  )
  const selectedRow = rows.find(row => row.id === value.credential_id)
  const missingNodeGrant = value.source === 'center' && !!selectedRow && nodeIDs.some(id => !selectedRow.authorized_node_ids?.includes(id))

  return <div className="flex w-full flex-col gap-4">
    <Field label={zh ? '认证来源' : 'Authentication source'}>
      <Select items={[{ value: 'none', label: zh ? '无需认证（公开仓库）' : 'No authentication (public repository)' }, { value: 'center', label: zh ? '认证中心凭据' : 'Authentication Center credential' }, { value: 'project', label: zh ? '项目独立凭据' : 'Project-specific credential' }]} value={value.source} onValueChange={(next) => selectSource(next as GitAuthentication['source'])}>
        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{zh ? '无需认证（公开仓库）' : 'No authentication (public repository)'}</SelectItem>
          <SelectItem value="center">{zh ? '认证中心凭据' : 'Authentication Center credential'}</SelectItem>
          <SelectItem value="project">{zh ? '项目独立凭据' : 'Project-specific credential'}</SelectItem>
        </SelectContent>
      </Select>
    </Field>
    {value.source === 'center' && <Field label={zh ? 'Git 凭据' : 'Git credential'}>
      <Select items={rows.map(row => {
        const needsGrant = nodeIDs.some(id => !row.authorized_node_ids?.includes(id))
        return { value: String(row.id), label: `${row.name} · ${authLabel(row.auth_type, zh)}${needsGrant ? (zh ? '（待授权）' : ' (access needed)') : ''}` }
      })} value={value.credential_id ? String(value.credential_id) : undefined} onValueChange={(credentialID) => onChange({ source: 'center', credential_id: Number(credentialID) })} disabled={query.isPending}>
        <SelectTrigger className="w-full"><SelectValue placeholder={query.isPending ? (zh ? '正在加载…' : 'Loading…') : (zh ? '选择 Git 凭据' : 'Choose a Git credential')} /></SelectTrigger>
        <SelectContent>
          {rows.map((row) => {
            const needsGrant = nodeIDs.some(id => !row.authorized_node_ids?.includes(id))
            return <SelectItem key={row.id} value={String(row.id)}>{`${row.name} · ${authLabel(row.auth_type, zh)}${needsGrant ? (zh ? '（待授权）' : ' (access needed)') : ''}`}</SelectItem>
          })}
        </SelectContent>
      </Select>
      {missingNodeGrant && <p className="text-xs text-muted-foreground">{zh ? '所选目标节点尚未获得此凭据授权；保存前将提示确认补充授权。' : 'Selected target nodes are not yet authorized for this credential; you will confirm granting access before saving.'}</p>}
    </Field>}
    {value.source === 'project' && <Card size="sm" className="w-full"><CardContent className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={zh ? '名称' : 'Name'}><Input required={creating} value={input.name} onChange={(event) => set('name', event.target.value)} placeholder={zh ? '当前项目 Git 凭据' : 'Project Git credential'} /></Field>
        <Field label={zh ? '认证类型' : 'Authentication type'}>
          <Select items={(['http_token', 'http_basic', 'ssh_key'] as GitAuthType[]).map(type => ({ value: type, label: authLabel(type, zh) }))} value={input.auth_type} onValueChange={(next) => set('auth_type', next as GitAuthType)}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="http_token">HTTPS token</SelectItem>
              <SelectItem value="http_basic">HTTPS basic</SelectItem>
              <SelectItem value="ssh_key">SSH key</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      {(input.auth_type === 'http_token' || input.auth_type === 'http_basic') && <div className="grid gap-4 sm:grid-cols-2">
        <Field label={input.auth_type === 'http_token' ? (zh ? '用户名（可选）' : 'Username (optional)') : (zh ? '用户名' : 'Username')}><Input value={input.username} onChange={(event) => set('username', event.target.value)} /></Field>
        <Field label={input.auth_type === 'http_token' ? 'Token' : (zh ? '密码' : 'Password')} hint={creating ? undefined : zh ? '已配置时留空可保留原值' : 'Leave empty to keep an existing value'}><Input required={creating} type="password" autoComplete="new-password" value={input.secret} onChange={(event) => set('secret', event.target.value)} /></Field>
      </div>}
      {input.auth_type === 'ssh_key' && <>
        <Field label={zh ? 'SSH 私钥' : 'SSH private key'}><Textarea rows={5} value={input.private_key} onChange={(event) => set('private_key', event.target.value)} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" /></Field>
        <Field label="known_hosts"><Textarea rows={4} value={input.known_hosts} onChange={(event) => set('known_hosts', event.target.value)} placeholder="git.example.com ssh-ed25519 AAAA…" /></Field>
        <Field label={zh ? '私钥密码（可选）' : 'Key passphrase (optional)'}><Input type="password" value={input.passphrase} onChange={(event) => set('passphrase', event.target.value)} /></Field>
      </>}
      <Field label={zh ? '自定义 CA（可选）' : 'Custom CA (optional)'}><Textarea rows={4} value={input.custom_ca} onChange={(event) => set('custom_ca', event.target.value)} placeholder="-----BEGIN CERTIFICATE-----" /></Field>
      {input.fingerprint && <p className="font-mono text-xs text-muted-foreground">{zh ? '已配置' : 'Configured'} · {input.fingerprint}</p>}
      {creating && <label className="flex items-center gap-2"><Checkbox checked={!!value.save_to_center} onCheckedChange={checked => onChange({ ...value, save_to_center: !!checked })} /><span className="text-sm">{zh ? '同时保存到认证中心并授权给所选节点' : 'Also save to Authentication Center and authorize selected nodes'}</span></label>}
    </CardContent></Card>}
  </div>
}

export function TargetSelector({ nodes, value, zh, onChange }: { nodes: DockerNode[]; value: string[]; zh: boolean; onChange: (value: string[]) => void }) {
  const currentGroupFilter = useUIStore((state) => state.currentGroupFilter)
  return (
    <NodeMultiSelect
      nodes={nodes}
      value={value}
      onChange={onChange}
      zh={zh}
      enabledOnly
      externalGroupFilter={currentGroupFilter}
      placeholder={zh ? '选择目标节点…' : 'Select target nodes…'}
      emptyMessage={zh ? '当前 Group 筛选下没有已启用节点' : 'No enabled nodes match the current group filter'}
      triggerAriaLabel={zh ? '目标节点' : 'Target nodes'}
    />
  )
}

function authLabel(value: GitAuthType, zh: boolean) {
  if (value === 'http_token') return 'HTTPS token'
  if (value === 'http_basic') return zh ? 'HTTPS 用户名/密码' : 'HTTPS basic'
  if (value === 'ssh_key') return 'SSH key'
  return zh ? '无需认证' : 'No authentication'
}
