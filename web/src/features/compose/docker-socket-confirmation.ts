import { confirmDialog } from '../../stores/dialog'

export const dockerSocketConfirmationHeader = 'X-SUMA-Allow-Docker-Socket'

export function composeMountsDockerSocket(compose: string) {
  return compose.includes('/var/run/docker.sock')
}

export function dockerSocketHeaders(allowed: boolean): HeadersInit | undefined {
  return allowed ? { [dockerSocketConfirmationHeader]: 'true' } : undefined
}

// Returns false when no privileged mount is present, true after both warnings,
// and null when the operator cancels either confirmation.
export async function confirmDockerSocketMount(compose: string, zh: boolean): Promise<boolean | null> {
  if (!composeMountsDockerSocket(compose)) return false
  const first = await confirmDialog({
    title: zh ? '允许挂载 Docker Socket？' : 'Allow Docker socket mount?',
    description: zh ? '容器将获得该 Docker 节点的完整控制权（等同宿主机 root 级风险）。' : 'The container will gain full control of this Docker node.',
    confirmLabel: zh ? '继续' : 'Continue',
    danger: true,
  })
  if (!first) return null
  const second = await confirmDialog({
    title: zh ? '再次确认 Docker Socket 挂载' : 'Confirm Docker socket mount again',
    description: zh ? '仅在完全信任该镜像及其运行代码时允许。' : 'Allow only if you fully trust this image and its code.',
    confirmLabel: zh ? '允许挂载' : 'Allow mount',
    danger: true,
  })
  return second ? true : null
}
