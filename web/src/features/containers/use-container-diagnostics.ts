import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { nodePath } from '../../lib/nodes'
import type { ContainerDiagnostics } from './types'
import { useFreshness } from './use-freshness'

/** One shared query for every diagnostics surface; panels on the same page reuse the cache. */
export function useContainerDiagnostics(nodeID: string, containerID: string) {
  const query = useQuery({ queryKey: ['container-diagnostics', nodeID, containerID], queryFn: ({ signal }) => api<ContainerDiagnostics>(nodePath(nodeID, `/containers/${containerID}/runtime`), { signal }), refetchInterval: 10_000, retry: false, staleTime: 0 })
  const fresh = useFreshness(query.dataUpdatedAt)
  return { query, fresh, data: !query.isError && fresh ? query.data : undefined }
}
