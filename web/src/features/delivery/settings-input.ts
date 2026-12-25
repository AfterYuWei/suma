import {queryOptions, type QueryClient} from '@tanstack/react-query'
import {api} from '../../lib/api'
import type {DockerNode} from '../../lib/nodes'
import {choiceDialog, confirmDialog} from '../../stores/dialog'
import {gitProviderConnectionsQuery} from '../git-providers/queries'
import {repositoryEnvironmentFiles, type CDConfigureInput, type GitCredential} from './types'

interface RegistryCredential {
  id: number
  name: string
  server_address: string
  authorized_node_ids?: string[] | null
}

export const gitCredentialsQuery = queryOptions({
  queryKey: ['git-credentials'],
  queryFn: ({signal}) => api<GitCredential[]>('/credentials/git', {signal}),
})

export const registryCredentialsQuery = queryOptions({
  queryKey: ['registry-credentials'],
  queryFn: ({signal}) => api<RegistryCredential[]>('/credentials/registries', {signal}),
})

export async function prepareCDSettingsInput(draft: CDConfigureInput, composeFiles: string[], zh: boolean, client: QueryClient, creating = false): Promise<CDConfigureInput | null> {
  const files = composeFiles.map((file) => file.trim())
  if (!files.length || files.some((file) => !file)) {
    throw new Error(zh ? '请填写所有 Compose 文件路径。' : 'Complete every Compose file path.')
  }
  const envFiles = repositoryEnvironmentFiles(draft.repository)
  if (new Set(envFiles).size !== envFiles.length) {
    throw new Error(zh ? '环境变量文件路径不能重复。' : 'Environment file paths must be unique.')
  }
  const variables = draft.environment ?? []
  if (variables.length > 100 || variables.some(variable => !/^[A-Za-z_][A-Za-z0-9_]{0,255}$/.test(variable.name)) || new Set(variables.map(variable => variable.name)).size !== variables.length) {
    throw new Error(zh ? '环境变量名称须为字母、数字或下划线，不能以数字开头或重复，最多 100 项。' : 'Use unique variable names with letters, numbers and underscores, starting with a letter or underscore; at most 100 variables.')
  }
  let authentication = draft.repository.authentication
  if (authentication.source === 'project' && authentication.credential) {
    const material = authentication.credential
    const summary = authentication.summary
    const changed = !!(material.secret || material.private_key || material.passphrase || material.known_hosts || material.custom_ca || !summary || material.name !== summary.name || material.auth_type !== summary.auth_type || material.username !== (summary.username || ''))
    if (changed) {
      const choice = creating ? (authentication.save_to_center ? 'center' : 'project') : await choiceDialog({ title: zh ? '保存项目认证凭据' : 'Save project credential', description: zh ? '可仅用于当前项目，或保存至认证中心供多项目复用。' : 'Keep this credential private to the current project, or save it to the Authentication Center for reuse.', choices: [{ value: 'project', label: zh ? '仅保存到此项目' : 'Only this project' }, { value: 'center', label: zh ? '保存到认证中心并使用' : 'Save to center and use', primary: true }] })
      if (!choice) return null
      authentication = { ...authentication, save_to_center: choice === 'center', credential: choice === 'center' ? { ...material, authorized_node_ids: draft.node_ids } : material }
    } else {
      authentication = { source: 'project' }
    }
  } else if (authentication.source === 'project') {
    authentication = { source: 'project' }
  }
  const nodes = client.getQueryData<DockerNode[]>(['nodes'])
  const gitGrants: {credential_id: number; node_ids: string[]}[] = []
  const providerGrants: {connection_id: number; node_ids: string[]}[] = []
  const registryGrants: {credential_id: number; node_ids: string[]}[] = []
  const details: string[] = []
  const nodeName = (nodeID: string) => nodes?.find(node => node.id === nodeID)?.name || nodeID

  if (authentication.source === 'provider') {
    if (!authentication.connection_id || !draft.repository.clone_url.trim()) {
      throw new Error(zh ? '请先选择一个 Git 平台连接及仓库。' : 'Select a Git platform connection and repository first.')
    }
    const connections = await client.fetchQuery({...gitProviderConnectionsQuery, staleTime: 0})
    const connection = connections.find(row => row.id === authentication.connection_id)
    if (!connection) throw new Error(zh ? `Git 平台连接 #${authentication.connection_id} 不可用，请重新选择。` : `Git provider connection #${authentication.connection_id} is unavailable. Select another connection.`)
    const missingNodes = draft.node_ids.filter(nodeID => !connection.authorized_node_ids?.includes(nodeID))
    if (missingNodes.length) {
      providerGrants.push({connection_id: connection.id, node_ids: missingNodes})
      details.push(`${zh ? 'Git 平台连接' : 'Git platform connection'} ${connection.name} → ${missingNodes.map(nodeName).join(zh ? '、' : ', ')}`)
    }
    authentication = { source: 'provider', connection_id: authentication.connection_id }
  }

  if (authentication.source === 'center' && authentication.credential_id) {
    const credentials = await client.fetchQuery({...gitCredentialsQuery, staleTime: 0})
    const credential = credentials.find(row => row.id === authentication.credential_id)
    if (!credential) throw new Error(zh ? `Git 凭据 #${authentication.credential_id} 不可用，请重新选择。` : `Git credential #${authentication.credential_id} is unavailable. Select another credential.`)
    const missingNodes = draft.node_ids.filter(nodeID => !credential.authorized_node_ids?.includes(nodeID))
    if (missingNodes.length) {
      gitGrants.push({credential_id: credential.id, node_ids: missingNodes})
      details.push(`${zh ? 'Git 凭据' : 'Git credential'} ${credential.name} → ${missingNodes.map(nodeName).join(zh ? '、' : ', ')}`)
    }
  }

  if (draft.registry_credential_ids.length) {
    const credentials = await client.fetchQuery({...registryCredentialsQuery, staleTime: 0})
    for (const id of draft.registry_credential_ids) {
      const credential = credentials.find(row => row.id === id)
      if (!credential) throw new Error(zh ? `镜像仓库凭据 #${id} 不可用，请取消选择后重试。` : `Registry credential #${id} is unavailable. Deselect it and try again.`)
      const nodeIDs = draft.node_ids.filter(nodeID => !credential.authorized_node_ids?.includes(nodeID))
      if (nodeIDs.length) {
        registryGrants.push({credential_id: id, node_ids: nodeIDs})
        details.push(`${credential.name} (${credential.server_address}) → ${nodeIDs.map(nodeName).join(zh ? '、' : ', ')}`)
      }
    }
  }

  if (gitGrants.length || providerGrants.length || registryGrants.length) {
    const confirmed = await confirmDialog({
      title: zh ? '为目标节点补充授权？' : 'Grant access to target nodes?',
      description: zh ? '以下凭据缺少目标节点授权。确认后授权立即生效，这些节点上的其他项目也可使用凭据。' : 'The listed nodes need access to these credentials. Grants take effect immediately and also make the credentials available to other projects on those nodes.',
      confirmLabel: zh ? '授权并保存' : 'Grant and save',
      details,
    })
    if (!confirmed) return null
    if (gitGrants.length) {
      await api('/credentials/git/node-grants', {method: 'POST', body: JSON.stringify({grants: gitGrants})})
      void client.invalidateQueries({queryKey: gitCredentialsQuery.queryKey})
    }
    if (providerGrants.length) {
      await api('/git-providers/connections/node-grants', {method: 'POST', body: JSON.stringify({grants: providerGrants})})
      void client.invalidateQueries({queryKey: gitProviderConnectionsQuery.queryKey})
    }
    if (registryGrants.length) {
      await api('/credentials/registries/node-grants', {method: 'POST', body: JSON.stringify({grants: registryGrants})})
      void client.invalidateQueries({queryKey: registryCredentialsQuery.queryKey})
    }
  }
  return {
    ...draft,
    environment: variables.map(variable => variable.has_value || variable.value !== undefined ? variable : { ...variable, value: '' }),
    repository: {
      ...draft.repository,
      authentication,
      compose_files: files,
      environment_file: envFiles[0] ?? '',
      environment_files: envFiles,
    },
  }
}

