import { describe, expect, it } from 'vitest'
import { buildUnifiedDiff, formatComposeForReview, groupNodeConfigDiffs } from './compose-diff'

describe('compose-diff', () => {
  it('converts rendered compose JSON to readable YAML', () => {
    const yaml = formatComposeForReview('{"services":{"web":{"image":"nginx:1.27","ports":["80:80"]}}}')
    expect(yaml).toContain('services:')
    expect(yaml).toContain('image: nginx:1.27')
    expect(yaml).not.toContain('{')
  })

  it('preserves raw YAML input unchanged', () => {
    const input = 'services:\n  api:\n    image: app:v1'
    expect(formatComposeForReview(input)).toBe(input)
  })

  it('computes line-level additions and removals with context', () => {
    const before = JSON.stringify({ services: { app: { image: 'app:v1', restart: 'always' } } })
    const after = JSON.stringify({ services: { app: { image: 'app:v2', restart: 'always' } } })
    const diff = buildUnifiedDiff(before, after)
    expect(diff.hasChanges).toBe(true)
    expect(diff.added).toBe(1)
    expect(diff.removed).toBe(1)
    expect(diff.lines.some(line => line.type === 'remove' && line.text.includes('app:v1'))).toBe(true)
    expect(diff.lines.some(line => line.type === 'add' && line.text.includes('app:v2'))).toBe(true)
  })

  it('marks initial config as all additions when before is empty', () => {
    const diff = buildUnifiedDiff('', '{"services":{"app":{"image":"busybox:stable"}}}')
    expect(diff.hasChanges).toBe(true)
    expect(diff.removed).toBe(0)
    expect(diff.added).toBeGreaterThan(0)
    expect(diff.lines.every(line => line.type === 'add')).toBe(true)
  })

  it('reports no changes when snapshots are identical', () => {
    const snapshot = '{"services":{"app":{"image":"busybox:stable"}}}'
    const diff = buildUnifiedDiff(snapshot, snapshot)
    expect(diff.hasChanges).toBe(false)
    expect(diff.added).toBe(0)
    expect(diff.removed).toBe(0)
  })

  it('deduplicates identical multi-node snapshots into one shared diff', () => {
    const before = '{"services":{"app":{"image":"app:v1"}}}'
    const after = '{"services":{"app":{"image":"app:v2"}}}'
    const grouped = groupNodeConfigDiffs([
      { node_id: 'n1', node_name: 'homelab-01', compose_before: before, compose_after: after },
      { node_id: 'n2', node_name: 'edge-hk', compose_before: before, compose_after: after },
    ])
    expect(grouped).toHaveLength(1)
    expect(grouped[0].shared).toBe(true)
    expect(grouped[0].nodeNames).toEqual(['homelab-01', 'edge-hk'])
  })

  it('keeps distinct multi-node configs separated', () => {
    const grouped = groupNodeConfigDiffs([
      { node_id: 'n1', node_name: 'homelab-01', compose_before: '', compose_after: '{"services":{"app":{"image":"app:v1"}}}' },
      { node_id: 'n2', node_name: 'edge-hk', compose_before: '', compose_after: '{"services":{"app":{"image":"app:v2"}}}' },
    ])
    expect(grouped).toHaveLength(2)
    expect(grouped[0].shared).toBe(false)
    expect(grouped[1].shared).toBe(false)
  })
})
