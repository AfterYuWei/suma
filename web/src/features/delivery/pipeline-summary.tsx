import { Link } from '@tanstack/react-router'
import { CheckCircle2, Clock, GitCommitHorizontal, RefreshCw, Rocket, Settings2, ShieldAlert, Webhook } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { InlineStatus } from '../../components/ui/inline-status'
import { Spinner } from '../../components/ui/spinner'
import { StatusBadge } from '../../components/ui/status-badge'
import { TooltipHint } from '../../components/ui/tooltip-hint'
import { useDateTime } from '../../lib/time-zone'
import { formatPollInterval, reconcileModeLabel, shortCommit, type ReconcileMode } from './types'

export interface DeliveryPipelineSummaryProps {
  zh: boolean
  reconcileMode: ReconcileMode
  automationEnabled: boolean
  timerEnabled: boolean
  syncIntervalSeconds: number
  webhookEnabled: boolean
  initialApplicationRequired?: boolean
  lastRunAt?: string
  nextRunAt?: string
  lastTriggerError?: string
  onOpenSettings?: () => void
  showTaskCenterLink?: boolean
}

export function DeliveryPipelineSummary({
  zh,
  reconcileMode,
  automationEnabled,
  timerEnabled,
  syncIntervalSeconds,
  webhookEnabled,
  initialApplicationRequired,
  lastRunAt,
  nextRunAt,
  lastTriggerError,
  onOpenSettings,
  showTaskCenterLink = true,
}: DeliveryPipelineSummaryProps) {
  const { formatDateTime } = useDateTime()
  const triggerText = !automationEnabled
    ? (zh ? '已暂停（仅手动）' : 'Paused (manual only)')
    : timerEnabled && webhookEnabled
      ? (zh ? `${formatPollInterval(syncIntervalSeconds, zh)}轮询 + Webhook` : `${formatPollInterval(syncIntervalSeconds, zh)} poll + Webhook`)
      : timerEnabled
        ? (zh ? `${formatPollInterval(syncIntervalSeconds, zh)}轮询` : `${formatPollInterval(syncIntervalSeconds, zh)} poll`)
        : webhookEnabled
          ? (zh ? '仅 Webhook 触发' : 'Webhook only')
          : (zh ? '轮询与 Webhook 均已关闭' : 'Polling and webhook off')

  return (
    <section className="section-surface space-y-2.5" data-testid="cd-pipeline-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-foreground">{zh ? '持续交付规则' : 'Delivery pipeline'}</span>
          <StatusBadge tone={reconcileMode === 'observe' ? 'neutral' : reconcileMode === 'auto' ? 'success' : 'neutral'}>
            {reconcileModeLabel(reconcileMode, zh)}
          </StatusBadge>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            {webhookEnabled && !timerEnabled ? <Webhook className="size-3.5" /> : <Clock className="size-3.5" />}
            {triggerText}
          </span>
          {initialApplicationRequired && (
            <StatusBadge tone="warning">
              <ShieldAlert className="size-3" />
              {zh ? '首次发布需人工确认' : 'First release requires confirmation'}
            </StatusBadge>
          )}
          {lastTriggerError && (
            <TooltipHint content={lastTriggerError}>
              <StatusBadge tone="critical" className="cursor-help">
                {zh ? '触发异常' : 'Trigger error'}
              </StatusBadge>
            </TooltipHint>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onOpenSettings && (
            <Button type="button" size="xs" variant="outline" onClick={onOpenSettings}>
              <Settings2 className="size-3.5" />
              {zh ? '调整规则' : 'Adjust rules'}
            </Button>
          )}
          {showTaskCenterLink && (
            <Button size="xs" variant="outline" nativeButton={false} render={<Link to="/tasks" search={{ tab: 'schedules' }} />}>
              {zh ? '任务中心' : 'Task center'}
            </Button>
          )}
        </div>
      </div>

      {(lastRunAt || (automationEnabled && timerEnabled && nextRunAt)) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {lastRunAt && <span>{zh ? '上次自动检查' : 'Last automatic check'} · {formatDateTime(lastRunAt)}</span>}
          {automationEnabled && timerEnabled && nextRunAt && <span>{zh ? '下次计划检查' : 'Next scheduled check'} · {formatDateTime(nextRunAt)}</span>}
        </div>
      )}
    </section>
  )
}

export interface PendingCandidateInfo {
  commitSHA: string
  commitMessage?: string
  triggerLabel?: string
  releaseID?: number
}

export interface CheckTaskState {
  running: boolean
  status?: string
  message?: string
}

export interface DeliveryUpdatePanelProps {
  zh: boolean
  canPublish: boolean
  busy: boolean
  flowPending: boolean
  flowReady: boolean
  initialRequired: boolean
  hasSuccessfulRelease: boolean
  activeCommit?: string
  candidate?: PendingCandidateInfo | null
  checkTask?: CheckTaskState | null
  onCheck: () => void
  onPublish: (releaseID?: number) => void
  onContinueReview: () => void
  onOpenSettings?: () => void
}

export function DeliveryUpdatePanel({
  zh,
  canPublish,
  busy,
  flowPending,
  flowReady,
  initialRequired,
  hasSuccessfulRelease,
  activeCommit,
  candidate,
  checkTask,
  onCheck,
  onPublish,
  onContinueReview,
  onOpenSettings,
}: DeliveryUpdatePanelProps) {
  const needsInitial = !hasSuccessfulRelease || initialRequired
  const hasNewCandidate = !!candidate && (!activeCommit || candidate.commitSHA !== activeCommit)

  return (
    <section className="section-surface space-y-3" data-testid="cd-update-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{zh ? '更新状态与待发布' : 'Updates & next release'}</h3>
            {flowReady && <StatusBadge tone="warning">{zh ? '有待确认方案' : 'Plan ready for review'}</StatusBadge>}
            {!flowReady && needsInitial && <StatusBadge tone="warning">{zh ? '待首次发布' : 'Initial release pending'}</StatusBadge>}
            {!flowReady && !needsInitial && hasNewCandidate && <StatusBadge tone="warning">{zh ? '发现新版本' : 'Update available'}</StatusBadge>}
            {!flowReady && !needsInitial && !hasNewCandidate && hasSuccessfulRelease && (
              <StatusBadge tone="success">
                <CheckCircle2 className="size-3" />
                {zh ? '已与远端同步' : 'Up to date'}
              </StatusBadge>
            )}
          </div>

          {flowReady ? (
            <p className="text-xs text-muted-foreground">
              {zh ? '已准备好固定发布方案，确认前不会改变运行容器。' : 'A frozen release plan is ready. Containers stay unchanged until confirmed.'}
            </p>
          ) : needsInitial ? (
            <p className="text-xs text-muted-foreground">
              {hasSuccessfulRelease
                ? (zh ? 'Git 来源已变更，需人工审阅并完成一次确认发布后，自动发布才会恢复。' : 'Git source changed. Review and confirm one release before automatic publishing resumes.')
                : (zh ? '尚未完成首次发布。点击下方按钮拉取配置、核对镜像变更并确认上线。' : 'No release published yet. Prepare a plan to review configuration and image changes before deploying.')}
            </p>
          ) : hasNewCandidate && candidate ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-mono font-medium text-foreground">
                <GitCommitHorizontal className="size-3.5 text-muted-foreground" />
                {shortCommit(activeCommit)} → {shortCommit(candidate.commitSHA)}
              </span>
              {candidate.commitMessage && <span className="break-words text-foreground">{candidate.commitMessage}</span>}
              {candidate.triggerLabel && <span className="text-muted-foreground">· {candidate.triggerLabel}</span>}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {zh
                ? `当前运行版本 ${shortCommit(activeCommit)} 与最近一次检查一致。`
                : `Running commit ${shortCommit(activeCommit)} matches the latest checked revision.`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || flowPending || checkTask?.running} onClick={onCheck}>
            {checkTask?.running ? <Spinner aria-hidden="true" /> : <RefreshCw />}
            {checkTask?.running ? (zh ? '检查中…' : 'Checking…') : (zh ? '检查更新' : 'Check for updates')}
          </Button>
          {flowReady ? (
            <Button type="button" size="sm" disabled={!canPublish && !flowPending} onClick={onContinueReview}>
              <Rocket />
              {zh ? '继续审阅发布' : 'Continue review'}
            </Button>
          ) : (needsInitial || hasNewCandidate) && canPublish ? (
            <Button type="button" size="sm" disabled={busy || flowPending} onClick={() => onPublish(hasNewCandidate ? candidate?.releaseID : undefined)}>
              <Rocket />
              {needsInitial && !hasSuccessfulRelease ? (zh ? '准备首次发布' : 'Prepare first release') : (zh ? '审阅并发布此版本' : 'Review & publish')}
            </Button>
          ) : !canPublish && onOpenSettings ? (
            <Button type="button" size="sm" variant="outline" onClick={onOpenSettings}>
              {zh ? '切换发布策略' : 'Change policy'}
            </Button>
          ) : null}
        </div>
      </div>

      {checkTask && (
        <InlineStatus tone={checkTask.running ? 'pending' : checkTask.status === 'failed' ? 'error' : 'success'}>
          {checkTask.running
            ? (checkTask.message || (zh ? '正在检查远端 Git 引用与提交…' : 'Checking remote Git reference…'))
            : checkTask.status === 'failed'
              ? (checkTask.message || (zh ? '检查更新失败。' : 'Update check failed.'))
              : hasNewCandidate && candidate
                ? (zh ? `检查完成：发现新提交 ${shortCommit(candidate.commitSHA)}${candidate.commitMessage ? ` · ${candidate.commitMessage}` : ''}，运行容器未受影响。` : `Check complete: found new commit ${shortCommit(candidate.commitSHA)}${candidate.commitMessage ? ` · ${candidate.commitMessage}` : ''}. Running containers are unchanged.`)
                : (zh ? '检查完成：远端已是最新版本，运行容器未受影响。' : 'Check complete: already up to date. Running containers are unchanged.')}
        </InlineStatus>
      )}
    </section>
  )
}
