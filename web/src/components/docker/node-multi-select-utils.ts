import type { DockerNode, NodeGroupFilter } from '@/lib/nodes'

export type NodeSelectScope = 'all' | 'selected' | `group:${number}`

function parseGroupFilterID(filter: NodeGroupFilter | NodeSelectScope): number | null {
  if (!filter.startsWith('group:')) return null
  const id = Number(filter.slice(6))
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function applyGroupFilter(nodes: DockerNode[], filter: NodeGroupFilter): DockerNode[] {
  if (filter === 'all' || filter === 'default') return nodes
  const id = parseGroupFilterID(filter)
  return id == null ? nodes : nodes.filter((node) => (node.group_ids || []).includes(id))
}

export function filterSelectableNodes({
  nodes,
  selectedIDs,
  query,
  scope,
  enabledOnly = false,
  externalGroupFilter,
}: {
  nodes: DockerNode[]
  selectedIDs: string[]
  query: string
  scope: NodeSelectScope
  enabledOnly?: boolean
  externalGroupFilter?: NodeGroupFilter
}) {
  const selectedSet = new Set(selectedIDs)
  const baseNodes = externalGroupFilter ? applyGroupFilter(nodes, externalGroupFilter) : nodes
  const baseIDs = new Set(baseNodes.map((node) => node.id))

  const selectable = enabledOnly ? baseNodes.filter((node) => node.enabled) : baseNodes
  const preservedSelected = nodes.filter(
    (node) => selectedSet.has(node.id) && (!baseIDs.has(node.id) || (enabledOnly && !node.enabled))
  )

  const term = query.trim().toLowerCase()
  const matchesTerm = (node: DockerNode) => {
    if (!term) return true
    return `${node.name} ${node.id} ${node.connection_type} ${node.endpoint || ''}`.toLowerCase().includes(term)
  }

  let scoped: DockerNode[]
  if (scope === 'selected') {
    scoped = [...preservedSelected, ...selectable.filter((node) => selectedSet.has(node.id))]
  } else if (scope.startsWith('group:')) {
    const groupID = parseGroupFilterID(scope)
    scoped = groupID == null ? selectable : selectable.filter((node) => (node.group_ids || []).includes(groupID))
  } else {
    scoped = selectable
  }

  const visible = scoped.filter(matchesTerm)
  const visiblePreserved = scope === 'selected' ? [] : preservedSelected.filter(matchesTerm)

  return {
    selectable,
    preservedSelected,
    visible,
    visiblePreserved,
  }
}

export function mergeSelectedNodeIDs(current: string[], toAdd: string[]): string[] {
  const seen = new Set(current)
  const next = [...current]
  for (const id of toAdd) {
    if (!seen.has(id)) {
      seen.add(id)
      next.push(id)
    }
  }
  return next
}

export function subtractSelectedNodeIDs(current: string[], toRemove: string[]): string[] {
  const removeSet = new Set(toRemove)
  return current.filter((id) => !removeSet.has(id))
}
