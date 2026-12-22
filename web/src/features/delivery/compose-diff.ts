import { stringify } from 'yaml'

export interface DiffLine {
  type: 'context' | 'add' | 'remove' | 'skip'
  text: string
  beforeLine?: number
  afterLine?: number
  skipped?: number
}

export interface UnifiedDiffResult {
  beforeText: string
  afterText: string
  lines: DiffLine[]
  added: number
  removed: number
  hasChanges: boolean
}

/**
 * Converts Docker Compose rendered JSON snapshots to clean, readable YAML.
 * Preserves already-YAML or unparseable text verbatim without losing content.
 */
export function formatComposeForReview(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return stringify(parsed, { indent: 2, lineWidth: 0 }).trimEnd()
    } catch {
      return raw
    }
  }
  return raw.trimEnd()
}

function splitLines(text: string): string[] {
  if (!text) return []
  return text.replace(/\r\n/g, '\n').split('\n')
}

/**
 * Builds a compact line-level unified diff between two Compose snapshots.
 * Uses bounded LCS with a safe fallback for very large files so the modal never stalls.
 */
export function buildUnifiedDiff(beforeRaw: string, afterRaw: string, contextLines = 3): UnifiedDiffResult {
  const beforeText = formatComposeForReview(beforeRaw)
  const afterText = formatComposeForReview(afterRaw)
  const before = splitLines(beforeText)
  const after = splitLines(afterText)

  if (!before.length && !after.length) {
    return { beforeText, afterText, lines: [], added: 0, removed: 0, hasChanges: false }
  }
  if (!before.length) {
    return {
      beforeText,
      afterText,
      lines: after.map((text, index) => ({ type: 'add', text, afterLine: index + 1 })),
      added: after.length,
      removed: 0,
      hasChanges: true,
    }
  }
  if (beforeText === afterText) {
    return {
      beforeText,
      afterText,
      lines: after.map((text, index) => ({ type: 'context', text, beforeLine: index + 1, afterLine: index + 1 })),
      added: 0,
      removed: 0,
      hasChanges: false,
    }
  }

  // Trim identical prefix/suffix first to keep the DP table tiny on real Compose files.
  let prefix = 0
  const maxPrefix = Math.min(before.length, after.length)
  while (prefix < maxPrefix && before[prefix] === after[prefix]) prefix++

  let suffix = 0
  const maxSuffix = Math.min(before.length - prefix, after.length - prefix)
  while (suffix < maxSuffix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++

  const midBefore = before.slice(prefix, before.length - suffix)
  const midAfter = after.slice(prefix, after.length - suffix)

  const ops: DiffLine[] = []
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'context', text: before[i], beforeLine: i + 1, afterLine: i + 1 })
  }

  const MAX_CELLS = 250_000
  if (midBefore.length * midAfter.length <= MAX_CELLS) {
    const m = midBefore.length
    const n = midAfter.length
    const width = n + 1
    const dp = new Uint32Array((m + 1) * width)
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * width + j] = midBefore[i] === midAfter[j]
          ? dp[(i + 1) * width + (j + 1)] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + (j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        ops.push({ type: 'context', text: midBefore[i], beforeLine: prefix + i + 1, afterLine: prefix + j + 1 })
        i++
        j++
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        ops.push({ type: 'remove', text: midBefore[i], beforeLine: prefix + i + 1 })
        i++
      } else {
        ops.push({ type: 'add', text: midAfter[j], afterLine: prefix + j + 1 })
        j++
      }
    }
    while (i < m) {
      ops.push({ type: 'remove', text: midBefore[i], beforeLine: prefix + i + 1 })
      i++
    }
    while (j < n) {
      ops.push({ type: 'add', text: midAfter[j], afterLine: prefix + j + 1 })
      j++
    }
  } else {
    for (let i = 0; i < midBefore.length; i++) {
      ops.push({ type: 'remove', text: midBefore[i], beforeLine: prefix + i + 1 })
    }
    for (let j = 0; j < midAfter.length; j++) {
      ops.push({ type: 'add', text: midAfter[j], afterLine: prefix + j + 1 })
    }
  }

  for (let i = 0; i < suffix; i++) {
    const beforeIdx = before.length - suffix + i
    const afterIdx = after.length - suffix + i
    ops.push({ type: 'context', text: before[beforeIdx], beforeLine: beforeIdx + 1, afterLine: afterIdx + 1 })
  }

  let added = 0
  let removed = 0
  const keep = new Array<boolean>(ops.length).fill(false)
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].type === 'add') added++
    if (ops[idx].type === 'remove') removed++
    if (ops[idx].type !== 'context') {
      const start = Math.max(0, idx - contextLines)
      const end = Math.min(ops.length - 1, idx + contextLines)
      for (let k = start; k <= end; k++) keep[k] = true
    }
  }

  const compact: DiffLine[] = []
  let idx = 0
  while (idx < ops.length) {
    if (keep[idx]) {
      compact.push(ops[idx])
      idx++
    } else {
      let skipped = 0
      while (idx < ops.length && !keep[idx]) {
        skipped++
        idx++
      }
      compact.push({ type: 'skip', text: '', skipped })
    }
  }

  return { beforeText, afterText, lines: compact, added, removed, hasChanges: added > 0 || removed > 0 }
}

export interface NodeConfigInput {
  node_id: string
  node_name: string
  compose_before: string
  compose_after: string
}

export interface GroupedConfigDiff {
  shared: boolean
  nodeNames: string[]
  diff: UnifiedDiffResult
}

/**
 * Deduplicates identical configuration snapshots across multi-node release plans.
 */
export function groupNodeConfigDiffs(nodes: NodeConfigInput[]): GroupedConfigDiff[] {
  if (!nodes.length) return []
  const groups = new Map<string, { nodeNames: string[]; before: string; after: string }>()
  for (const node of nodes) {
    const key = `${node.compose_before}\u0000${node.compose_after}`
    const existing = groups.get(key)
    const label = node.node_name || node.node_id
    if (existing) existing.nodeNames.push(label)
    else groups.set(key, { nodeNames: [label], before: node.compose_before, after: node.compose_after })
  }
  const shared = groups.size === 1 && nodes.length > 1
  return [...groups.values()].map(group => ({
    shared,
    nodeNames: group.nodeNames,
    diff: buildUnifiedDiff(group.before, group.after),
  }))
}
