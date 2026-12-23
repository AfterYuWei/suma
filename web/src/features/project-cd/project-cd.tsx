import { prepareCDSettingsInput } from '../delivery/settings-input'
import { gitOpsPath, type ProjectCDConfiguration, type ProjectCDRecord } from './queries'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Switch } from '../../components/ui/switch'
import { InlineStatus } from '../../components/ui/inline-status'
import { api } from '../../lib/api'
import { confirmDialog } from '../../stores/dialog'
import { CDSettingsFields, CDEnvironmentSettings, CDWebhookSecretNotice } from '../delivery/settings'
import { DeliveryPipelineSummary, DeliveryUpdatePanel, type PendingCandidateInfo } from '../delivery/pipeline-summary'
import { ReleaseStatus } from '../delivery/releases'
import { useReleaseFlow } from '../delivery/release-flow'
import type { ProjectCDEnvironmentDraft } from './environment'
import { parseEnvironmentInput } from '../delivery/environment-input'
import { shortCommit, type CDConfigureInput, type CDEnvironmentVariable } from '../delivery/types'
import { maskEnvironment } from '../compose/document'

function toDraft(configuration: ProjectCDConfiguration, nodeID: string): CDConfigureInput {
  return {repository: configuration.repository, environment: [], automation_enabled: configuration.automation_enabled, timer_enabled: configuration.timer_enabled !== false, reconcile_mode: configuration.reconcile_mode, sync_interval_seconds: configuration.sync_interval_seconds, auto_rollback: configuration.auto_rollback, deployment_timeout: configuration.deployment_timeout, webhook_enabled: configuration.webhook_enabled, webhook_secret: '', node_ids: [nodeID], registry_credential_ids: configuration.registry_credential_ids}
}

export function ProjectCD({nodeID, projectName, configuration, initialEnvironment, zh, onDirtyChange, environment}: {onDirtyChange: (value: boolean) => void; nodeID: string; projectName: string; configuration: ProjectCDConfiguration; initialEnvironment: string; zh: boolean; environment: ProjectCDEnvironmentDraft}) {
  const path = gitOpsPath(nodeID, projectName), client = useQueryClient()
  const flow = useReleaseFlow({base: path, projectName, zh, singleNode: true, inline: true, enabled: configuration.enabled, canPublish: configuration.reconcile_mode !== 'observe'})
  const [draft, setDraft] = useState(() => toDraft(configuration, nodeID))
  const [composeFiles, setComposeFiles] = useState(configuration.repository.compose_files)
  const [baseline, setBaseline] = useState(() => JSON.stringify([toDraft(configuration, nodeID), configuration.repository.compose_files]))
  const [expectedRevision, setExpectedRevision] = useState(configuration.revision)
  const [showSettings, setShowSettings] = useState(!configuration.enabled)
  const [reviewed, setReviewed] = useState(false), [secret, setSecret] = useState(''), [importError, setImportError] = useState('')
  const [page, setPage] = useState(1), [includeChecks, setIncludeChecks] = useState(false), [checkTaskID, setCheckTaskID] = useState('')
  const settingsID = useId()
  const settingsHeading = useRef<HTMLHeadingElement>(null)
  const settingsVisible = showSettings && !flow.isOpen
  const overviewVisible = !settingsVisible && !flow.isOpen
  useEffect(() => {
    if (settingsVisible) settingsHeading.current?.focus()
  }, [settingsVisible])
  const settingsDirty = JSON.stringify([draft, composeFiles]) !== baseline
  const dirty = settingsDirty || environment.dirty
  useEffect(() => { onDirtyChange(settingsDirty); return () => onDirtyChange(false) }, [settingsDirty, onDirtyChange])
  useEffect(() => {
    if (!settingsDirty) { const next = toDraft(configuration, nodeID); setDraft(next); setComposeFiles(configuration.repository.compose_files); setBaseline(JSON.stringify([next, configuration.repository.compose_files])); setExpectedRevision(configuration.revision) }
  }, [configuration, nodeID, settingsDirty])
  const drift = useQuery({queryKey: ['project-cd-drift', nodeID, projectName], queryFn: () => api<{status: string; reason: string; checked_at: string}>(`${path}/drift`), enabled: configuration.enabled && !!configuration.applied, refetchInterval: 5000})
  const records = useQuery({queryKey: ['project-gitops-records', nodeID, projectName, page, includeChecks], queryFn: () => api<{items: ProjectCDRecord[]; total: number}>(`${path}/records?page=${page}${includeChecks ? '&include_checks=true' : ''}`), enabled: configuration.configured, refetchInterval: configuration.enabled ? 3000 : false})
  const summaryRecords = useQuery({queryKey: ['project-gitops-records', nodeID, projectName, 1, false], queryFn: () => api<{items: ProjectCDRecord[]; total: number}>(`${path}/records?page=1`), enabled: configuration.configured, refetchInterval: 3000})
  const checkTask = useQuery({queryKey: ['project-gitops-check-task', checkTaskID], queryFn: () => api<{status: string; message: string}>(`/tasks/${encodeURIComponent(checkTaskID)}`), enabled: !!checkTaskID, refetchInterval: query => ['success', 'failed', 'canceled'].includes(query.state.data?.status ?? '') ? false : 1000})
  const refresh = useCallback(async () => { await Promise.all([client.invalidateQueries({queryKey: ['project-gitops', nodeID, projectName]}), client.invalidateQueries({queryKey: ['task-schedules']}), client.invalidateQueries({queryKey: ['project', nodeID, 'compose', projectName]}), client.invalidateQueries({queryKey: ['projects', nodeID]}), client.invalidateQueries({queryKey: ['project-gitops-records', nodeID, projectName]})]) }, [client, nodeID, projectName])
  useEffect(() => { if (checkTask.data && ['success', 'failed', 'canceled'].includes(checkTask.data.status)) void refresh() }, [checkTask.data, refresh])
  const action = useMutation({mutationFn: async (route: string) => { const result = await api<{id?: string}>(`${path}${route}`, {method: 'POST', ...(route === '/detach' ? {body: JSON.stringify({expected_revision: configuration.revision})} : {})}); if (route === '/check' && result.id) setCheckTaskID(result.id); if (route === '/detach') setShowSettings(false); await refresh(); return result }})
  const automation = useMutation({mutationFn: (enabled: boolean) => api<ProjectCDConfiguration>(`${path}/automation`, {method: 'PUT', body: JSON.stringify({enabled, expected_revision: configuration.revision})}), onSuccess: async value => { client.setQueryData(['project-gitops', nodeID, projectName], value); await refresh() }, onError: () => { void refresh() }})
  const save = useMutation({mutationFn: async () => {
    const input = await prepareCDSettingsInput({...draft, environment: environment.variables}, composeFiles, zh, client)
    if (!input) return null
    const {automation_enabled, ...settings} = input
    return api<ProjectCDConfiguration>(path, {method: 'PUT', body: JSON.stringify({...settings, ...(!configuration.enabled ? {automation_enabled} : {}), expected_revision: environment.dirty ? Math.min(expectedRevision, environment.expectedRevision) : expectedRevision, reviewed_environment: reviewed})})
  }, onSuccess: async value => { if (!value) return; const next = toDraft(value, nodeID); setDraft(next); setComposeFiles(value.repository.compose_files); setBaseline(JSON.stringify([next, value.repository.compose_files])); setExpectedRevision(value.revision); environment.accept(value); setSecret(value.webhook_secret || ''); if (!value.webhook_secret) setShowSettings(false); await refresh() }})
  const checkBusy = !!checkTaskID && !['success', 'failed', 'canceled'].includes(checkTask.data?.status ?? '')
  const busy = action.isPending || save.isPending || flow.pending || checkBusy
  const canPublish = configuration.reconcile_mode !== 'observe'
  const settingsTitle = zh ? '发布设置' : 'Release settings'
  const prepareRelease = async () => {
    if (dirty || !configuration.enabled) { const value = await save.mutateAsync(); if (!value) return }
    setShowSettings(false); flow.start()
  }
  const latest = summaryRecords.data?.items.find(record => record.operation !== 'auto_rollback')
  const activeCommit = configuration.applied?.commit_sha || ''
  const pendingCandidate: PendingCandidateInfo | null = configuration.candidate && configuration.candidate.commit_sha && configuration.candidate.commit_sha !== activeCommit
    ? { commitSHA: configuration.candidate.commit_sha, commitMessage: configuration.candidate.commit_message }
    : null
  const checkState = checkBusy
    ? { running: true, message: checkTask.data?.message }
    : checkTaskID && checkTask.data
      ? { running: false, status: checkTask.data.status, message: checkTask.data.message }
      : null

  const initialEnvPreview = useMemo(() => {
    if (!initialEnvironment) return ''
    return maskEnvironment(initialEnvironment)
  }, [initialEnvironment])

  return <div className="w-full min-w-0 space-y-4" data-testid="project-gitops">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-medium">{zh ? '项目发布' : 'Project releases'}</h3>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant={settingsVisible ? 'secondary' : 'outline'} size="sm" aria-expanded={settingsVisible} aria-controls={settingsVisible ? settingsID : undefined} onClick={() => {
          if (flow.isOpen) flow.close()
          setShowSettings(!settingsVisible)
        }}>{settingsTitle}</Button>
        {configuration.enabled && <>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">{zh ? '自动触发' : 'Automatic triggers'}<Switch size="sm" checked={configuration.automation_enabled} disabled={dirty || automation.isPending || flow.isOpen} onCheckedChange={enabled => automation.mutate(enabled)} /></label>
          {overviewVisible && <Button size="sm" disabled={!canPublish && !flow.pending && !flow.ready || action.isPending || save.isPending} onClick={() => {
            if (dirty && !flow.pending && !flow.ready) setShowSettings(true)
            else flow.open()
          }}>{flow.pending ? (zh ? '查看发布进度' : 'View release progress') : flow.ready ? (zh ? '继续发布' : 'Continue release') : (zh ? '发布' : 'Publish')}</Button>}
        </>}
      </div>
    </div>
    {settingsVisible ? <section id={settingsID} aria-labelledby={`${settingsID}-heading`} className="w-full min-w-0 space-y-4">
      <header className="flex items-center gap-1">
        <h3 id={`${settingsID}-heading`} ref={settingsHeading} tabIndex={-1} className="text-sm font-semibold outline-none">{settingsTitle}</h3>
        <InlineHelp label={settingsTitle}>{zh ? '仅部署预构建镜像。首次发布和更改 Git 来源后的发布均需人工确认。' : 'Deploys prebuilt images only. The first release and releases after changing the Git source require confirmation.'}</InlineHelp>
      </header>
      <form
        onSubmit={event => { event.preventDefault(); if (!busy) save.mutate() }}
        className="flex min-w-0 flex-col gap-5"
        aria-label={zh ? '交付项目配置' : 'Delivery project configuration'}
      >
        {(save.error || action.error || automation.error) && <InlineStatus tone="error">{(save.error || action.error || automation.error)?.message}</InlineStatus>}
        <CDWebhookSecretNotice secret={secret} zh={zh} />
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
          <CDSettingsFields
            projectName={projectName}
            configuration={configuration}
            draft={{...draft, environment: environment.variables}}
            setDraft={update => {
              const next = typeof update === 'function' ? update({...draft, environment: environment.variables}) : update
              environment.setVariables(next.environment ?? [])
              setDraft({...next, environment: []})
            }}
            composeFiles={composeFiles}
            setComposeFiles={setComposeFiles}
            zh={zh}
            creating={!configuration.enabled}
            showAutomationToggle={!configuration.enabled}
            showTaskCenterLink={configuration.enabled}
            fixedNodeID={nodeID}
            connectionEndpoint={`${path}/test-connection`}
            webhookURL={configuration.webhook_id ? `${window.location.origin}/api/v1/webhooks/gitops/${configuration.webhook_id}` : ''}
            environmentValues={environment.values}
            deploymentExtra={!configuration.enabled && initialEnvironment ? (
              <div className="space-y-2.5 rounded-lg bg-muted/25 p-3" data-testid="project-cd-env-review">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-medium text-foreground">{zh ? '导入原项目 .env（可选）' : 'Import original .env (optional)'}</span>
                    <InlineHelp label={zh ? '导入原项目 .env' : 'import original .env'}>
                      {zh
                        ? '以下为原项目 .env 的脱敏预览（复杂表达式需先在手动模式整理）。导入后将填入下方手动环境变量，不导入也可直接保存。'
                        : 'Masked preview of the current .env (resolve complex expressions in manual mode first). Importing fills the manual variables below; you can also save without importing.'}
                    </InlineHelp>
                  </div>
                  {reviewed && <span className="text-xs text-emerald-600 dark:text-emerald-400">{zh ? '已导入原 .env' : 'Original .env imported'}</span>}
                </div>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background/60 p-2 font-mono text-[11px]">{initialEnvPreview}</pre>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      try {
                        if (initialEnvironment.includes('$') || initialEnvironment.includes('\\')) throw new Error(zh ? '原 .env 含插值或转义，请先整理为实际值。' : 'Resolve interpolation and escapes first.')
                        environment.setVariables(parseEnvironmentInput(initialEnvironment, zh))
                        setReviewed(true)
                        setImportError('')
                      } catch (error) {
                        setImportError(error instanceof Error ? error.message : String(error))
                      }
                    }}
                  >
                    {reviewed
                      ? (zh ? '重新导入原 .env' : 'Re-import original .env')
                      : (zh ? '审阅并导入原 .env' : 'Review and import original .env')}
                  </Button>
                  {!!environment.variables.length && <p className="text-xs text-muted-foreground">{environment.variables.map(variable => variable.name).join(' · ')}</p>}
                </div>
                {importError && <InlineStatus tone="error">{importError}</InlineStatus>}
              </div>
            ) : undefined}
          />
        </fieldset>
        <div className="flex flex-wrap items-center gap-2">
          {configuration.enabled && <Button type="button" variant="outline" className="text-muted-foreground hover:text-destructive sm:mr-auto" disabled={busy || dirty} onClick={async () => {
            if (await confirmDialog({title: zh ? '切回手动模式？' : 'Return to manual mode?', description: zh ? '导出最近成功配置，未应用草稿不保留。运行容器不变，原镜像自动更新策略将恢复。' : 'Export the last successful configuration. Unapplied drafts are discarded. Containers stay running and the original image update policy resumes.', danger: true})) action.mutate('/detach')
          }}>{zh ? '切回手动配置模式' : 'Return to manual configuration'}</Button>}
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <Button variant="outline" type="submit" disabled={busy}>{zh ? '仅保存设置' : 'Save settings only'}</Button>
            <Button type="button" disabled={busy || draft.reconcile_mode === 'observe'} onClick={() => void prepareRelease().catch(() => setShowSettings(true))}>
              {configuration.enabled ? (zh ? '保存并准备发布' : 'Save and prepare release') : (zh ? '保存并准备首次发布' : 'Save and prepare first release')}
            </Button>
          </div>
        </div>
      </form>
    </section> : <>
      {(action.error || save.error || automation.error) && <InlineStatus tone="error">{(action.error || save.error || automation.error)?.message}</InlineStatus>}
      <CDWebhookSecretNotice secret={secret} zh={zh} />
    </>}
    {flow.panel}
    <div hidden={!overviewVisible} className="space-y-4">
      {configuration.enabled && <>
        <DeliveryPipelineSummary
          zh={zh}
          reconcileMode={configuration.reconcile_mode}
          automationEnabled={configuration.automation_enabled}
          timerEnabled={configuration.timer_enabled !== false}
          syncIntervalSeconds={configuration.sync_interval_seconds}
          webhookEnabled={configuration.webhook_enabled}
          initialApplicationRequired={configuration.initial_application_required}
          lastRunAt={configuration.last_run_at}
          nextRunAt={configuration.next_run_at}
          lastTriggerError={configuration.last_trigger_error}
          onOpenSettings={() => setShowSettings(true)}
        />
        <DeliveryUpdatePanel
          zh={zh}
          canPublish={canPublish}
          busy={busy || dirty}
          flowPending={flow.pending}
          flowReady={flow.ready}
          initialRequired={configuration.initial_application_required}
          hasSuccessfulRelease={!!configuration.applied}
          activeCommit={activeCommit}
          candidate={pendingCandidate}
          checkTask={checkState}
          onCheck={() => action.mutate('/check')}
          onPublish={() => flow.start()}
          onContinueReview={flow.open}
          onOpenSettings={() => setShowSettings(true)}
        />
        <section className="section-surface space-y-2.5">
          <h3 className="text-sm font-medium">{zh ? '当前运行' : 'Current runtime'}</h3>
          <p className="text-xs text-muted-foreground">{zh ? '最近成功发布' : 'Last successful publication'} <span className="font-mono">{configuration.applied ? `#${configuration.applied.id} · ${shortCommit(configuration.applied.commit_sha)}` : '—'}</span></p>
          <p className="text-sm">{!configuration.applied ? (zh ? '首次发布待确认，原有容器保持运行。' : 'First release awaits confirmation. Existing containers are unchanged.') : drift.data?.status === 'healthy' ? (zh ? 'Docker 运行与最近成功配置一致' : 'Docker runtime matches the last successful configuration') : drift.data?.status === 'drifted' ? (zh ? '运行偏离成功配置，请检查当前容器。' : 'Runtime differs from the successful configuration. Inspect current containers.') : (zh ? '运行状态尚未确认' : 'Runtime state is unconfirmed')}</p>
          {drift.error && <InlineStatus tone="error">{drift.error.message}</InlineStatus>}
        </section>
        {latest && ['failed', 'interrupted'].includes(latest.status) && <section className="section-surface space-y-3"><InlineStatus tone="error">{zh ? `发布 #${latest.id} 失败` : `Publication #${latest.id} failed`}: {latest.failure_reason}</InlineStatus><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !canPublish || !latest.images_pinned} onClick={() => flow.start({operation: 'retry', source_record_id: latest.id})}>{zh ? '重试失败节点' : 'Retry failed node'}</Button><Button variant="outline" size="sm" onClick={() => flow.resume(latest.task_id)}>{zh ? '查看本次结果' : 'Inspect publication'}</Button></div></section>}
      </>}
      {configuration.configured && <details className="section-surface"><summary className="cursor-pointer text-sm font-medium">{zh ? '发布记录' : 'Publication history'}</summary><div className="mt-4 space-y-3"><Button variant="outline" size="sm" onClick={() => {setIncludeChecks(value => !value); setPage(1)}}>{includeChecks ? (zh ? '隐藏纯检查记录' : 'Hide checks') : (zh ? '包含检查历史' : 'Include checks')}</Button>{records.data?.items.map(record => <details key={record.id} className="rounded-md bg-muted/30 p-3 text-xs"><summary className="flex cursor-pointer flex-wrap items-center gap-2"><span className="font-medium">#{record.id} · {projectOperation(record.operation, zh)}</span><ReleaseStatus status={record.status} zh={zh} /><span className="font-mono text-muted-foreground">{record.commit_sha.slice(0, 8)}</span><span className="ml-auto text-muted-foreground">{record.actor} · {new Date(record.created_at).toLocaleString()}</span></summary><div className="mt-3 space-y-3"><p className="break-words">{record.commit_message}</p>{record.failure_reason && <InlineStatus tone="error">{record.failure_reason}</InlineStatus>}<div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => flow.resume(record.task_id)}>{zh ? '任务与日志' : 'Task and logs'}</Button>{record.status === 'succeeded' && ['apply', 'retry', 'rollback', 'auto_rollback'].includes(record.operation) && <Button variant="outline" size="sm" disabled={busy || dirty || !canPublish} onClick={() => flow.start({operation: record.images_pinned ? 'restore' : 'reapply', source_record_id: record.id})}>{record.images_pinned ? (zh ? '恢复到此版本' : 'Restore this version') : (zh ? '重新应用历史配置' : 'Reapply historical configuration')}</Button>}</div></div></details>)}{records.error && <InlineStatus tone="error">{records.error.message}</InlineStatus>}<div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(value => value - 1)}>{zh ? '上一页' : 'Previous'}</Button><span className="text-xs">{page}</span><Button size="sm" variant="outline" disabled={page * 20 >= (records.data?.total ?? 0)} onClick={() => setPage(value => value + 1)}>{zh ? '下一页' : 'Next'}</Button></div></div></details>}
    </div>
  </div>
}

function projectOperation(value: string, zh: boolean) { if (!zh) return value; const labels: Record<string, string> = {check: '检查更新', prepare: '准备发布', apply: '发布', retry: '重试', rollback: '恢复版本', auto_rollback: '自动恢复'}; return labels[value] ?? value }

export function ProjectCDEnvironment({repositoryEnvironment,zh,environment}:{repositoryEnvironment:string;zh:boolean;environment:ProjectCDEnvironmentDraft}){
 const [showRepository,setShowRepository]=useState(false)
 return <div className="min-w-0 space-y-4" data-testid="gitops-environment">
  <section className="section-surface space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{zh?'仓库环境文件（只读）':'Repository environment (read only)'}</h3><Button size="sm" variant="outline" onClick={()=>setShowRepository(!showRepository)}>{showRepository?(zh?'隐藏仓库变量值':'Hide repository values'):(zh?'显示仓库变量值':'Reveal repository values')}</Button></div><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{(showRepository?repositoryEnvironment:maskEnvironment(repositoryEnvironment)) || (zh?'未配置仓库变量':'No repository variables')}</pre></section>
  <fieldset disabled={environment.save.isPending} className="min-w-0"><CDEnvironmentSettings variables={environment.variables} onChange={environment.setVariables} zh={zh} values={environment.values}>
   <div className="flex flex-wrap items-center gap-3"><Button className="self-start" disabled={!environment.dirty||environment.save.isPending} onClick={()=>environment.save.mutate()}>{zh?'保存变量':'Save variables'}</Button>{environment.save.error&&<InlineStatus tone="error">{environment.save.error.message}</InlineStatus>}</div>
  </CDEnvironmentSettings></fieldset>
 </div>
}

export function DeliveryCDEnvironment({
  deliveryProjectName,
  recordID,
  repositoryEnvironment,
  variables,
  zh,
  onOpenDelivery
}: {
  deliveryProjectName: string
  recordID?: number
  repositoryEnvironment: string
  variables: CDEnvironmentVariable[]
  zh: boolean
  onOpenDelivery: () => void
}) {
  const [showRepository, setShowRepository] = useState(false)
  const [showValues, setShowValues] = useState(false)
  const [values, setValues] = useState<Record<string, string> | null>(null)
  const revealValues = useMutation({
    mutationFn: () =>
      api<Record<string, string>>(
        recordID && recordID > 0
          ? `/delivery-projects/${encodeURIComponent(deliveryProjectName)}/records/${recordID}/environment`
          : `/delivery-projects/${encodeURIComponent(deliveryProjectName)}/environment`
      ),
    onSuccess: (loaded) => {
      setValues(loaded)
      setShowValues(true)
    }
  })

  return (
    <div className="min-w-0 space-y-4" data-testid="delivery-cd-environment">
      <section className="section-surface space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {zh ? '仓库环境文件（只读）' : 'Repository environment (read only)'}
          </h3>
          <Button size="sm" variant="outline" onClick={() => setShowRepository(!showRepository)}>
            {showRepository
              ? zh
                ? '隐藏仓库变量值'
                : 'Hide repository values'
              : zh
                ? '显示仓库变量值'
                : 'Reveal repository values'}
          </Button>
        </div>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">
          {(showRepository ? repositoryEnvironment : maskEnvironment(repositoryEnvironment)) ||
            (zh ? '未配置仓库变量' : 'No repository variables')}
        </pre>
      </section>
      <section className="section-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {zh ? '持续交付环境变量（只读）' : 'Continuous Delivery environment (read only)'}
          </h3>
          {variables.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={revealValues.isPending}
              onClick={() => {
                if (showValues) {
                  setShowValues(false)
                  return
                }
                if (values) {
                  setShowValues(true)
                  return
                }
                revealValues.mutate()
              }}
            >
              {showValues
                ? zh
                  ? '隐藏变量值'
                  : 'Hide values'
                : zh
                  ? '显示变量值'
                  : 'Reveal values'}
            </Button>
          )}
        </div>
        {revealValues.error && (
          <InlineStatus tone="error">{revealValues.error.message}</InlineStatus>
        )}
        {variables.length > 0 ? (
          <div className="space-y-1.5">
            {variables.map((variable) => (
              <div
                key={variable.name}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md bg-muted/30 px-3 py-2 text-xs"
              >
                <span className="font-mono font-medium">{variable.name}</span>
                <span className="break-all font-mono text-muted-foreground">
                  {showValues && values
                    ? values[variable.name] ?? ''
                    : variable.has_value
                      ? '••••••••'
                      : '—'}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {zh ? '未配置持续交付手动环境变量' : 'No Continuous Delivery environment variables configured'}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {zh
              ? '由全局持续交付托管，如需修改请前往持续交付。'
              : 'Managed by global Continuous Delivery. Open Continuous Delivery to edit.'}
          </span>
          <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={onOpenDelivery}>
            {zh ? '打开持续交付' : 'Open Continuous Delivery'}
          </Button>
        </div>
      </section>
    </div>
  )
}
