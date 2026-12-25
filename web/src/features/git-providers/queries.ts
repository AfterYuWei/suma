import { queryOptions } from '@tanstack/react-query'
import { api } from '../../lib/api'
import type { ComposeDiscovery, GitProviderConnection, RemoteFileContent, RepoPage, RepoRefList } from './types'

export const gitProviderConnectionsQuery = queryOptions({
  queryKey: ['git-provider-connections'],
  queryFn: ({ signal }) => api<GitProviderConnection[]>('/git-providers/connections', { signal }),
})

export function providerRepositoriesQuery(connectionID: number, search: string, page: number, refreshToken: number) {
  const params = new URLSearchParams({
    page: String(page),
    per_page: '30',
  })
  if (search.trim()) params.set('q', search.trim())
  if (refreshToken > 0) params.set('refresh', '1')
  return queryOptions({
    queryKey: ['git-provider-repos', connectionID, search.trim(), page, refreshToken],
    queryFn: ({ signal }) => api<RepoPage>(`/git-providers/connections/${connectionID}/repositories?${params.toString()}`, { signal }),
    enabled: connectionID > 0,
    staleTime: 30_000,
  })
}

export function providerRefsQuery(connectionID: number, repoFullName: string, repoID: string) {
  const params = new URLSearchParams()
  if (repoFullName) params.set('repo', repoFullName)
  if (repoID) params.set('repo_id', repoID)
  return queryOptions({
    queryKey: ['git-provider-refs', connectionID, repoFullName, repoID],
    queryFn: ({ signal }) => api<RepoRefList>(`/git-providers/connections/${connectionID}/refs?${params.toString()}`, { signal }),
    enabled: connectionID > 0 && Boolean(repoFullName || repoID),
    staleTime: 30_000,
  })
}

export function providerComposeFilesQuery(connectionID: number, repoFullName: string, repoID: string, ref: string) {
  const params = new URLSearchParams()
  if (repoFullName) params.set('repo', repoFullName)
  if (repoID) params.set('repo_id', repoID)
  if (ref) params.set('ref', ref)
  return queryOptions({
    queryKey: ['git-provider-compose-files', connectionID, repoFullName, repoID, ref],
    queryFn: ({ signal }) => api<ComposeDiscovery>(`/git-providers/connections/${connectionID}/compose-files?${params.toString()}`, { signal }),
    enabled: connectionID > 0 && Boolean(repoFullName || repoID) && Boolean(ref),
    staleTime: 30_000,
  })
}

export function providerFileQuery(connectionID: number, repoFullName: string, repoID: string, ref: string, filePath: string) {
  const params = new URLSearchParams()
  if (repoFullName) params.set('repo', repoFullName)
  if (repoID) params.set('repo_id', repoID)
  if (ref) params.set('ref', ref)
  if (filePath) params.set('path', filePath)
  return queryOptions({
    queryKey: ['git-provider-file', connectionID, repoFullName, repoID, ref, filePath],
    queryFn: ({ signal }) => api<RemoteFileContent>(`/git-providers/connections/${connectionID}/file?${params.toString()}`, { signal }),
    enabled: connectionID > 0 && Boolean(repoFullName || repoID) && Boolean(filePath),
    staleTime: 30_000,
  })
}
