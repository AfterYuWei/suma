import { useMutation } from '@tanstack/react-query'
import { PlugZap } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert'
import { Button } from '../../components/ui/button'
import { InlineHelp } from '../../components/ui/inline-help'
import { Spinner } from '../../components/ui/spinner'
import { InlineStatus } from '../../components/ui/inline-status'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import type { GitConnectionInput, GitConnectionResult, GitRepositoryConfiguration } from './types'

export function GitConnectionTest({ repository, nodeIDs, projectName, creating, zh, endpoint, leading }: {
  endpoint?: string
  repository: GitRepositoryConfiguration
  nodeIDs: string[]
  projectName: string
  creating: boolean
  zh: boolean
  leading?: ReactNode
}) {
  const descriptionID = useId()
  const controller = useRef<AbortController | null>(null)
  const scope = creating ? '' : projectName
  useEffect(() => () => controller.current?.abort(), [scope])
  const { summary: _summary, provider_summary: _providerSummary, save_to_center: _save, ...authentication } = repository.authentication
  const input: GitConnectionInput = { repository: { clone_url: repository.clone_url, ref_type: repository.ref_type, ref: repository.ref, authentication }, node_ids: nodeIDs }
  const signature = JSON.stringify({ scope, input })
  const test = useMutation({
    mutationFn: ({ input }: { input: GitConnectionInput; signature: string }) => {
      controller.current?.abort()
      controller.current = new AbortController()
      return api<GitConnectionResult>(endpoint ?? (creating ? '/delivery-projects/test-connection' : `/delivery-projects/${encodeURIComponent(projectName)}/test-connection`), { method: 'POST', body: JSON.stringify(input), signal: controller.current.signal })
    },
  })
  const current = test.variables?.signature === signature
  const missingCredential = (authentication.source === 'center' && !authentication.credential_id) || (authentication.source === 'provider' && !authentication.connection_id)
  return <div className="flex min-w-0 flex-col gap-2.5">
    <div className={cn('flex flex-wrap items-center gap-2', leading && 'justify-between')}>
      {leading}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size={leading ? 'xs' : 'sm'} aria-busy={test.isPending} disabled={test.isPending || !input.repository.clone_url || !input.repository.ref || missingCredential} onClick={() => test.mutate({ input, signature })}>
          {test.isPending ? <Spinner aria-hidden="true" /> : <PlugZap />}{test.isPending ? (zh ? '测试中…' : 'Testing…') : (zh ? '测试连接' : 'Test connection')}
        </Button>
        {current && test.isSuccess ? <Tooltip>
          <TooltipTrigger render={<InlineStatus aria-describedby={descriptionID} tone="success" tabIndex={0} className="rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-ring" />}>{zh ? '连接成功' : 'Connection successful'}{test.data.ref_checked && test.data.commit_sha && ` · ${test.data.commit_sha.slice(0, 8)}`}</TooltipTrigger>
          <TooltipContent id={descriptionID} role="tooltip" className="whitespace-pre-wrap">{test.data.ref_checked
            ? `${input.repository.ref_type}:${input.repository.ref} · ${test.data.commit_sha ?? '—'}\n${zh ? '已验证仓库访问及引用；Compose 文件将在同步时检查。' : 'Repository access and ref verified; Compose files are checked during sync.'}`
            : (zh ? '仓库可访问。指定 Commit 将在同步时验证；本次测试未检查 Compose 文件。' : 'Repository is accessible. The specified commit will be verified during sync; Compose files were not checked.')}</TooltipContent>
        </Tooltip> : !leading && <InlineHelp label={zh ? '测试连接' : 'the connection test'}>{zh ? '使用当前填写的配置，只读取远端引用。' : 'Reads the remote ref using the current draft, without saving it.'}</InlineHelp>}
      </div>
    </div>
    {current && test.isError && <Alert variant="destructive" className="min-w-0">
      <AlertTitle>{zh ? '连接失败' : 'Connection failed'}</AlertTitle>
      <AlertDescription className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{test.error.message}
        <span className="mt-1 block">{zh ? '请检查仓库地址、引用、凭据及令牌权限。404 也可能表示私有仓库无访问权限；超时请检查控制端网络。' : 'Check the URL, ref, credential and token permissions. A 404 can also mean a private repository is inaccessible. For timeouts, check control-plane connectivity.'}</span>
      </AlertDescription>
    </Alert>}
  </div>
}
