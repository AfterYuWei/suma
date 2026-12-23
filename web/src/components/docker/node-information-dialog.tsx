import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { FactGrid, FactRowList } from '../ui/detail-facts'
import { InlineHelp } from '../ui/inline-help'
import { Spinner } from '../ui/spinner'
import { useNodeOverviewDetails } from '../../features/overview/use-node-overview'
import { overviewBytes } from '../../features/overview/observation'
import type { FleetNode } from '../../features/overview/types'
import type { DockerNode } from '../../lib/nodes'
import { useDateTime } from '../../lib/time-zone'

function InfoSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-lg bg-surface p-3">
    <div className="flex items-center gap-1">
      <h4 className="text-xs font-medium">{title}</h4>
      {hint && <InlineHelp label={title}>{hint}</InlineHelp>}
    </div>
    {children}
  </section>
}

/** Avoid "Ubuntu 24.04 · 24.04" when the OS name already carries its version. */
const osLabel = (os?: string, version?: string) => !os ? version : !version || os.includes(version) ? os : `${os} ${version}`

export function NodeInformationDialog({ metadata, node, zh, onClose }: { metadata: DockerNode; node: FleetNode; zh: boolean; onClose: () => void }) {
  const available = node.enabled && node.status === 'online'
  const { resources, disk } = useNodeOverviewDetails(metadata, available)
  const { formatDateTime } = useDateTime()
  const engineValue = (value: ReactNode) => available ? value : '—'
  const queryValue = (value: ReactNode, pending: boolean, failed: boolean, retry: () => void, label: string) => {
    if (!available) return '—'
    if (pending) return <span role="status" aria-label={label} className="inline-flex"><Spinner className="size-3.5" /></span>
    if (failed) return <button type="button" className="cursor-pointer text-destructive underline decoration-destructive/45 underline-offset-4 hover:decoration-destructive" aria-label={`${zh ? '重试：' : 'Retry: '}${label}`} onClick={retry}>{zh ? '加载失败，重试' : 'Failed, retry'}</button>
    return value ?? '—'
  }
  const resourceCount = (value: number | undefined) => queryValue(value, resources.isPending, resources.isError, () => void resources.refetch(), zh ? '资源数量' : 'Resource counts')
  const transport = node.connection_type === 'unix' ? (zh ? '本地套接字' : 'Local socket') : node.connection_type === 'agent' ? 'HTTPS / WSS' : node.tls_mode === 'required' ? 'mTLS' : (zh ? '明文 TCP' : 'Plain TCP')
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
      <DialogHeader className="shrink-0 px-4 py-4 pr-12 sm:px-6 sm:pr-12"><DialogTitle className="break-words [overflow-wrap:anywhere]">{node.name} · {zh ? '节点信息' : 'Node information'}</DialogTitle></DialogHeader>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-6">
        <InfoSection title={zh ? '核心规格' : 'Specifications'} hint={zh ? '资源数量每 10 秒刷新，Docker 占用每 60 秒刷新。' : 'Resource counts refresh every 10 seconds. Docker disk usage refreshes every 60 seconds.'}>
          <FactGrid columns={2} entries={[
            { label: 'CPU', value: engineValue(node.cpus > 0 ? `${node.cpus} vCPU` : '—') },
            { label: zh ? '内存容量' : 'Memory capacity', value: engineValue(node.memory_total_bytes > 0 ? overviewBytes(node.memory_total_bytes) : '—') },
            { label: 'Engine', value: engineValue([node.engine_version, node.architecture].filter(Boolean).join(' · ')) },
            { label: zh ? 'Docker 磁盘占用' : 'Docker disk', value: queryValue(disk.data ? overviewBytes(disk.data.docker_disk_usage_bytes) : null, disk.isPending, disk.isError, () => void disk.refetch(), zh ? '磁盘占用' : 'Disk usage') },
          ]} />
          <dl className="grid grid-cols-3 gap-2 rounded-md bg-background/40 p-2 text-xs">
            {([[zh ? '镜像' : 'Images', engineValue(node.images)], [zh ? '网络' : 'Networks', resourceCount(resources.data?.networks)], [zh ? '存储卷' : 'Volumes', resourceCount(resources.data?.volumes)]] as [string, ReactNode][]).map(([label, value]) => <div key={label} className="min-w-0 px-1"><dt className="text-muted-foreground">{label}</dt><dd className="mt-0.5 font-medium tabular-nums [overflow-wrap:anywhere]">{value ?? '—'}</dd></div>)}
          </dl>
        </InfoSection>
        <InfoSection title={zh ? '连接信息' : 'Connection'}>
          <FactRowList entries={[
            { label: zh ? '类型' : 'Type', value: `${node.connection_type.toUpperCase()} · ${transport}` },
            { label: zh ? '端点' : 'Endpoint', value: metadata.endpoint, mono: true },
            { label: zh ? '延迟' : 'Latency', value: available && node.last_latency_ms != null ? `${node.last_latency_ms} ms` : '—' },
            { label: zh ? '最后检查' : 'Last checked', value: node.last_checked_at ? formatDateTime(node.last_checked_at) : '—' },
          ]} />
        </InfoSection>
        <InfoSection title={zh ? '主机与运行配置' : 'Host and runtime'}>
          <FactGrid columns={2} entries={[
            { label: zh ? '主机名' : 'Hostname', value: engineValue(node.hostname) },
            { label: zh ? '系统' : 'OS', value: engineValue(osLabel(node.os, node.os_version)) },
            { label: zh ? '内核' : 'Kernel', value: engineValue(node.kernel_version) },
            { label: zh ? '存储驱动' : 'Storage driver', value: engineValue(node.storage_driver) },
            { label: zh ? '日志驱动' : 'Logging driver', value: engineValue(node.logging_driver) },
            { label: 'Cgroup', value: engineValue([node.cgroup_driver, node.cgroup_version].filter(Boolean).join(' · ')) },
            { label: 'Runtime', value: engineValue(node.default_runtime) },
            { label: 'Live restore', value: engineValue(node.live_restore ? (zh ? '已启用' : 'Enabled') : (zh ? '未启用' : 'Disabled')) },
            { label: zh ? '安全选项' : 'Security options', value: engineValue(node.security_options?.join(' · ')), span: 'full' },
          ]} />
        </InfoSection>
      </div>
    </DialogContent>
  </Dialog>
}
