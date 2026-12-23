import { describe, expect, it } from 'vitest'
import type { DockerNode } from '@/lib/nodes'
import {
  filterSelectableNodes,
  mergeSelectedNodeIDs,
  subtractSelectedNodeIDs,
} from './node-multi-select-utils'

const makeNode = (overrides: Partial<DockerNode> & { id: string; name: string }): DockerNode => ({
  connection_type: 'unix',
  endpoint: 'unix:///var/run/docker.sock',
  tls_mode: 'disabled',
  enabled: true,
  status: 'online',
  created_at: '',
  updated_at: '',
  group_ids: [],
  ...overrides,
})

const sampleNodes: DockerNode[] = [
  makeNode({ id: 'local', name: 'homelab-01', connection_type: 'unix', group_ids: [1] }),
  makeNode({ id: 'edge-hk', name: 'edge-hk', connection_type: 'tcp', group_ids: [1, 2] }),
  makeNode({ id: 'nas-prod', name: 'nas-prod', connection_type: 'agent', group_ids: [2] }),
  makeNode({ id: 'retired', name: 'old-box', connection_type: 'tcp', enabled: false, status: 'offline', group_ids: [2] }),
]

describe('node-multi-select helpers', () => {
  it('filters by query across name, id, and connection type', () => {
    const byType = filterSelectableNodes({
      nodes: sampleNodes,
      selectedIDs: [],
      query: 'agent',
      scope: 'all',
    })
    expect(byType.visible.map((node) => node.id)).toEqual(['nas-prod'])

    const byName = filterSelectableNodes({
      nodes: sampleNodes,
      selectedIDs: [],
      query: 'HK',
      scope: 'all',
    })
    expect(byName.visible.map((node) => node.id)).toEqual(['edge-hk'])
  })

  it('scopes candidates by group and selected-only view', () => {
    const inGroup2 = filterSelectableNodes({
      nodes: sampleNodes,
      selectedIDs: ['local'],
      query: '',
      scope: 'group:2',
      enabledOnly: true,
    })
    expect(inGroup2.visible.map((node) => node.id)).toEqual(['edge-hk', 'nas-prod'])

    const selectedOnly = filterSelectableNodes({
      nodes: sampleNodes,
      selectedIDs: ['local', 'retired'],
      query: '',
      scope: 'selected',
      enabledOnly: true,
    })
    expect(selectedOnly.visible.map((node) => node.id)).toEqual(['retired', 'local'])
    expect(selectedOnly.visiblePreserved).toEqual([])
  })

  it('preserves already-selected disabled or outside-group targets when enabledOnly/externalGroupFilter apply', () => {
    const result = filterSelectableNodes({
      nodes: sampleNodes,
      selectedIDs: ['local', 'retired'],
      query: '',
      scope: 'all',
      enabledOnly: true,
      externalGroupFilter: 'group:2',
    })
    expect(result.selectable.map((node) => node.id)).toEqual(['edge-hk', 'nas-prod'])
    expect(result.preservedSelected.map((node) => node.id)).toEqual(['local', 'retired'])
    expect(result.visiblePreserved.map((node) => node.id)).toEqual(['local', 'retired'])
  })

  it('merges and subtracts visible selections without dropping selections outside the current filter', () => {
    const merged = mergeSelectedNodeIDs(['local'], ['edge-hk', 'local', 'nas-prod'])
    expect(merged).toEqual(['local', 'edge-hk', 'nas-prod'])

    const subtracted = subtractSelectedNodeIDs(merged, ['edge-hk', 'nas-prod'])
    expect(subtracted).toEqual(['local'])
  })
})
