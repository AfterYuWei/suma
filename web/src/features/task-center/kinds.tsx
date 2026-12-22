import { GitBranch, RefreshCw, Trash2, type LucideIcon } from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import type { DockerNode } from '../../lib/nodes'
import { CleanupNodeDialog } from '../cleanup/storage-cleanup'
import type { ImageUpdateSummary, Schedule, TaskRecord } from './types'
import { ImageUpdateResultView } from './image-update-result'
import { ImageUpdateSettingsDialog } from './image-update-settings'
import { CleanupTaskResult, DeliveryTaskResult } from './business-results'
import { CDScheduleEditor } from './cd-schedule-editor'

type BusinessLink =
  | { to: '/projects/$backend/$projectName'; params: { backend: 'compose'; projectName: string }; search: { node: string; view?: 'cd' } }
  | { to: '/continuous-delivery/$projectName'; params: { projectName: string } }

export interface KindEditorProps {
  node?: DockerNode
  subject: string
  initial?: Schedule
  open: boolean
  onOpenChange: (open: boolean) => void
  businessLink?: BusinessLink
  manual?: boolean
}

export interface TaskKindView {
  prefix: string
  label: (zh: boolean) => string
  icon: LucideIcon
  Editor: ComponentType<KindEditorProps>
  requiresSubject?: boolean
  createHref?: string
  businessLink?: (subject: string, node?: string) => BusinessLink | undefined
  manualAction: 'check' | 'run'
  manualViaEditor?: boolean
  resultView?: (task: TaskRecord) => ReactNode
}

const imageUpdateResult = (task: TaskRecord): ReactNode => <ImageUpdateResultView summary={task.result as ImageUpdateSummary | undefined ?? null} />

export const taskKinds: TaskKindView[] = [
  { prefix: 'image.update', label: zh => zh ? '镜像更新' : 'Image update', icon: RefreshCw, Editor: ({ node, subject, open, onOpenChange }) => node ? <ImageUpdateSettingsDialog node={node} project={{ name: subject }} open={open} onOpenChange={onOpenChange} /> : null, requiresSubject: true, businessLink: (projectName, node) => node ? { to: '/projects/$backend/$projectName', params: { backend: 'compose', projectName }, search: { node } } : undefined, manualAction: 'check', resultView: imageUpdateResult },
  { prefix: 'system.cleanup', label: zh => zh ? '存储清理' : 'Storage cleanup', icon: Trash2, Editor: ({ node, open, onOpenChange, manual }) => node ? <CleanupNodeDialog node={node} initialTab={manual ? 'preview' : 'policy'} open={open} onOpenChange={onOpenChange} /> : null, manualAction: 'run', manualViaEditor: true, resultView: task => <CleanupTaskResult task={task} /> },
  { prefix: 'cd.', label: zh => zh ? '全局 CD' : 'Global CD', icon: GitBranch, Editor: CDScheduleEditor, createHref: '/continuous-delivery/new/project', businessLink: projectName => ({ to: '/continuous-delivery/$projectName', params: { projectName } }), manualAction: 'check', resultView: task => <DeliveryTaskResult task={task} /> },
  { prefix: 'project.cd.', label: zh => zh ? '项目 CD' : 'Project CD', icon: GitBranch, Editor: CDScheduleEditor, createHref: '/projects', businessLink: (projectName, node) => node ? { to: '/projects/$backend/$projectName', params: { backend: 'compose', projectName }, search: { node, view: 'cd' } } : undefined, manualAction: 'check', resultView: task => <DeliveryTaskResult task={task} /> },
]

export const taskKindFor = (type: string) => taskKinds.find(kind => type.startsWith(kind.prefix))
