import { promptWithCheckboxDialog } from '../../stores/dialog'

export function confirmExternalProjectCleanup(projectName: string, zh: boolean) {
  return promptWithCheckboxDialog({
    title: zh ? `清理外部项目 ${projectName}？` : `Clean external project ${projectName}?`,
    description: zh ? '强制清理项目资源，不可回滚。' : 'Force-cleans project resources; cannot be rolled back.',
    details: zh
      ? ['移除：该项目的全部容器与归属网络', '保留：宿主机绑定目录及被其他容器占用的资源']
      : ['Removed: project containers and project-owned networks', 'Preserved: host bind-mount directories and resources used elsewhere'],
    confirmLabel: zh ? '开始清理' : 'Start cleanup',
    danger: true,
    input: { label: zh ? `输入项目名 ${projectName}` : `Type project name ${projectName}`, requiredValue: projectName },
    checkbox: {
      label: zh ? '同时永久删除项目命名卷' : 'Also permanently delete project-owned named volumes',
      description: zh ? '卷内数据不可恢复。' : 'Volume data cannot be recovered.',
    },
  })
}
