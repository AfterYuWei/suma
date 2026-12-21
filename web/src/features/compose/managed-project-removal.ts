import { promptWithCheckboxDialog } from '../../stores/dialog'

export function confirmManagedProjectRemoval(projectName: string, zh: boolean) {
  return promptWithCheckboxDialog({
    title: zh ? `删除项目 ${projectName}？` : `Delete project ${projectName}?`,
    description: zh ? '此操作不可撤销（不是取消接管）。' : 'This cannot be undone (not an undo-takeover action).',
    details: zh
      ? ['移除：项目容器、网络、孤立容器及托管 Compose 文件', '保留：宿主机绑定目录及命名卷（除非下方勾选）']
      : ['Removed: project containers, networks, orphans, and managed Compose files', 'Preserved: host bind-mount directories and named volumes (unless checked below)'],
    confirmLabel: zh ? '删除项目' : 'Delete project',
    danger: true,
    input: { label: zh ? `输入项目名 ${projectName}` : `Type project name ${projectName}`, requiredValue: projectName },
    checkbox: {
      label: zh ? '同时永久删除项目命名卷' : 'Also permanently delete project named volumes',
      description: zh ? '卷内数据不可恢复。' : 'Volume data cannot be recovered.',
    },
  })
}
