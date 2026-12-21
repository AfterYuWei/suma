import { useUIStore, type Language } from '../stores/ui'

const zh = {
  overview: '概览', containers: '容器', compose: 'Compose', projects: '项目', continuousDelivery: '持续交付', images: '镜像', networks: '网络', volumes: '存储卷',
  operations: '运维', monitoringHistory: '监控历史', tasks: '任务中心', auditLogs: '审计日志', system: '系统', authenticationCenter: '认证中心', settings: '设置', nodes: '节点', dockerConnected: 'Docker 已连接',
  searchCommand: '搜索或执行命令', signOut: '退出登录', cancel: '取消', confirm: '确认', remove: '删除', create: '创建', save: '保存',
  language: '语言', chinese: '中文', english: 'English', appearance: '外观', chooseTheme: '界面主题',
  dark: '深色', light: '浅色', systemTheme: '跟随系统', loading: '加载中…', retry: '重试',
  signOutTitle: '退出 SUMA？', signOutDescription: '当前浏览器会话将被注销。',
  dangerWarning: '此操作可能无法撤销，请确认后继续。', typeToConfirm: '输入 {value} 以确认',
  newImageTag: '新镜像标签', tagDescription: '输入 repository:tag 格式的新标签。', tag: '添加标签',
  removeImage: '删除镜像', removeImageDescription: '删除镜像 {name}？使用中的镜像不会受影响。',
  deleteNetwork: '删除网络', deleteNetworkDescription: '删除网络 {name}？此操作不可撤销。',
  deleteVolume: '删除存储卷', deleteVolumeDescription: '永久清空并删除 {name} 中的全部数据，不可恢复。',
  newProject: '新建项目', projectName: '项目名称', projectNameDescription: '输入 Compose 项目名称。',
  systemPrune: '系统清理', systemPruneDescription: '清理未使用的容器、网络、悬空镜像和匿名卷。',
  renameContainer: '重命名容器', newContainerName: '新容器名称',
  removeContainer: '删除容器', removeContainerDescription: '删除容器 {name}？已挂载的存储卷会保留。',
  killContainer: '强制终止容器', killContainerDescription: '立即终止 {name}，不等待优雅退出。',
  deployChanges: '保存并部署', deployChangesDescription: '更新 {files} 并重新部署。',
  removeProject: '删除 Compose 项目', removeProjectDescription: '移除项目容器、网络和托管文件，保留命名卷。',
  composeDown: '停止并移除项目资源', composeDownDescription: '移除 {name} 的容器和网络，保留托管文件与命名卷。',
  general: '常规', storage: '存储', security: '安全', registry: '镜像仓库', serverName: '服务器名称', timezone: '时区',
  dockerSocket: 'Docker Socket', composeCommand: 'Compose 命令', composeRoot: 'Compose 根目录', dataRoot: '数据目录', backupRoot: '备份目录',
  secureCookies: '安全 Cookie', browserOrigin: '浏览器来源', trustedProxies: '可信代理', automaticSecurity: 'Cookie 与来源随当前访问地址自动适配；如需获取反代后的客户端 IP，请在部署环境配置可信代理。', defaultRegistry: '默认镜像仓库', localConfiguration: 'SUMA 本地配置', saveChanges: '保存更改', settingsSaved: '设置已保存',
} as const

export type TranslationKey = keyof typeof zh
type Variables = Record<string, string | number>

export function translate(language: Language, key: TranslationKey, variables: Variables = {}) {
  const template = language === 'zh-CN' ? zh[key] : english[key]
  return Object.entries(variables).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), template)
}

const english: Record<TranslationKey, string> = {
  overview: 'Overview', containers: 'Containers', compose: 'Compose', projects: 'Projects', continuousDelivery: 'Continuous Delivery', images: 'Images', networks: 'Networks', volumes: 'Volumes',
  operations: 'Operations', monitoringHistory: 'Monitoring history', tasks: 'Task Center', auditLogs: 'Audit logs', system: 'System', authenticationCenter: 'Authentication Center', settings: 'Settings', nodes: 'Nodes', dockerConnected: 'Docker connected',
  searchCommand: 'Search or run a command', signOut: 'Sign out', cancel: 'Cancel', confirm: 'Confirm', remove: 'Remove', create: 'Create', save: 'Save',
  language: 'Language', chinese: '中文', english: 'English', appearance: 'Appearance', chooseTheme: 'Interface theme',
  dark: 'Dark', light: 'Light', systemTheme: 'System', loading: 'Loading…', retry: 'Retry',
  signOutTitle: 'Sign out of SUMA?', signOutDescription: 'The current browser session will be signed out.',
  dangerWarning: 'This action may not be reversible. Confirm before continuing.', typeToConfirm: 'Type {value} to confirm',
  newImageTag: 'New image tag', tagDescription: 'Enter a new tag in repository:tag format.', tag: 'Tag image',
  removeImage: 'Remove image', removeImageDescription: 'Remove image {name}? Images in use are skipped.',
  deleteNetwork: 'Delete network', deleteNetworkDescription: 'Delete network {name}? This cannot be undone.',
  deleteVolume: 'Delete volume', deleteVolumeDescription: 'Permanently delete all data in {name}. Cannot be undone.',
  newProject: 'New project', projectName: 'Project name', projectNameDescription: 'Enter a Compose project name.',
  systemPrune: 'System prune', systemPruneDescription: 'Remove unused containers, networks, dangling images, and anonymous volumes.',
  renameContainer: 'Rename container', newContainerName: 'New container name',
  removeContainer: 'Remove container', removeContainerDescription: 'Remove {name}? Attached volumes are preserved.',
  killContainer: 'Force kill container', killContainerDescription: 'Kill {name} immediately without graceful shutdown.',
  deployChanges: 'Save and deploy', deployChangesDescription: 'Update {files} and redeploy.',
  removeProject: 'Remove Compose project', removeProjectDescription: 'Removes project containers, networks, and managed files; named volumes stay.',
  composeDown: 'Stop and remove resources', composeDownDescription: 'Remove containers and networks for {name}; managed files and volumes stay.',
  general: 'General', storage: 'Storage', security: 'Security', registry: 'Registry', serverName: 'Server name', timezone: 'Timezone',
  dockerSocket: 'Docker socket', composeCommand: 'Compose command', composeRoot: 'Compose root', dataRoot: 'Data root', backupRoot: 'Backup root',
  secureCookies: 'Secure cookies', browserOrigin: 'Browser origin', trustedProxies: 'Trusted proxies', automaticSecurity: 'Cookies and origin follow the current URL automatically. Set trusted proxies in the deployment env to read proxied client IPs.', defaultRegistry: 'Default registry', localConfiguration: 'Local SUMA configuration', saveChanges: 'Save changes', settingsSaved: 'Settings saved',
}

export function useI18n() {
  const language = useUIStore((state) => state.language)
  return { language, t: (key: TranslationKey, variables?: Variables) => translate(language, key, variables) }
}
