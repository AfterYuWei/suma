import { expect, test, type Page } from '@playwright/test'
import type { NotificationEvent } from '../src/features/notifications/types'

const at = '2026-11-15T10:00:00Z'
const containerID = 'a'.repeat(64)
const node = (id: string, status = 'online', enabled = true) => ({ id, name: `Node ${id}`, enabled, connection_type: 'unix', status, group_ids: id === 'local' ? [1] : [2], last_checked_at: at, last_error: status === 'offline' ? 'Engine unavailable' : '' })
const message = (id: string, type: string, extra: Partial<NotificationEvent> = {}): NotificationEvent => ({ id, type, time: at, node_id: 'edge', node_name: 'Node edge', resource_id: '', title: id, message: '', severity: 'error', task_id: '', read: false, ...extra })

async function setup(page: Page, language = 'en-US', theme = 'dark') {
  const nodes: (ReturnType<typeof node> & { agent_connected_at?: string })[] = [node('local'), node('edge'), node('offline', 'offline'), node('disabled', 'offline', false)]
  const messages = [
    message('offline-alert', 'node.offline', { node_id: 'offline', node_name: 'Node offline', occurrences: 1 }),
    message('publish-alert', 'task.failed', { task_id: 'publication-task', delivery_task_id: 'publication-task' }),
    ...Array.from({ length: 205 }, (_, index) => message(`other-${index}`, 'task.completed', { read: true })),
    message('old-oom', 'container.oom', { resource_id: containerID, title: 'edge-app', occurrences: 2 }),
  ]
  const calls: string[] = []
  const state = { calls, overviewError: false }
  await page.addInitScript(({ language, theme }) => {
    localStorage.setItem('suma-language', language)
    localStorage.setItem('suma-theme', theme)
    localStorage.setItem('suma-node-group', 'group:1')
    if (!localStorage.getItem('suma-node')) localStorage.setItem('suma-node', 'local')
  }, { language, theme })
  await page.routeWebSocket('**/ws/**', () => {})
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    const target = path.split('/')[2]
    const container = { id: containerID, name: `${target}-app`, image: 'app:one', command: '', state: 'running', status: 'Up', created: at, labels: {}, ports: [], environment: [], mounts: [], networks: [], entrypoint: [], health: null }
    let data: unknown = []
    let status = 200
    calls.push(path + url.search)
    if (path === '/auth/status') data = { needs_setup: false }
    else if (path === '/auth/session') data = { id: 1, username: 'admin' }
    else if (path === '/settings') data = { 'general.timezone': 'UTC' }
    else if (path === '/nodes') data = nodes
    else if (path === '/node-groups') data = [{ id: 1, name: 'Local', is_default: true }, { id: 2, name: 'Remote', is_default: false }]
    else if (path === '/notifications/inbox') {
      const unread = messages.filter(item => !item.read).length
      const filter = url.searchParams.get('filter')
      const rows = filter === 'unread' ? messages.filter(item => !item.read) : filter === 'ongoing' ? messages.filter(item => item.occurrences && !item.resolved_at) : messages
      const current = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('page_size') ?? 20)
      data = { items: rows.slice((current - 1) * size, current * size), total: rows.length, unread, page: current, page_size: size }
    } else if (path.startsWith('/notifications/inbox/')) {
      const item = messages.find(item => item.id === path.split('/')[3])
      if (!item) status = 404
      else if (route.request().method() === 'POST') { item.read = true; data = { read: true } }
      else data = item
    } else if (path.endsWith(`/containers/${containerID}`)) {
      status = target === 'offline' ? 503 : 200
      data = container
    } else if (path.endsWith(`/containers/${containerID}/events`)) {
      data = { source: 'docker', coverage: 'engine_retained', truncated: false, events: [] }
    } else if (path.endsWith('/containers')) data = target === 'agent-new' ? [] : [container]
    else if (path.endsWith('/projects/compose/shared')) data = { name: 'shared', native_name: 'shared', node_id: target, deployment_project_name: undefined, backend: 'compose', managed: false, status: 'running', revision: 'r1', capabilities: ['services'], declared_service_names: [] }
    else if (path.endsWith('/projects/compose/shared/services')) data = [container]
    else if (path === '/delivery-records') data = { items: [{ id: 'project_cd:42', source: 'project_cd', record_id: 42, project_name: 'shared', node_id: 'edge', node_ids: ['edge'], node_exists: true, operation: 'deploy', status: 'failed', failure_reason: 'Health gate failed', config_hash: 'hash', commit_sha: 'a'.repeat(40), task_id: 'publication-task', created_at: at }], total: 1, page: 1, page_size: 20 }
    else if (path === '/cd/overview') {
      status = state.overviewError ? 503 : 200
      const base = { configured: true, automation_enabled: true, reconcile_mode: 'manual', node_ids: ['local'], drifted: false, awaiting_approval: false, releasing: false, runtime: { known: 1, healthy: 1, total: 1, unpublished: 0, degraded: false } }
      data = { projects: [
        { ...base, name: 'failure', awaiting_approval: true, runtime: { ...base.runtime, degraded: true }, latest_publication: { id: 42, status: 'failed', commit_sha: 'b'.repeat(40) } },
        { ...base, name: 'active', releasing: true, latest_publication: { id: 43, status: 'deploying', commit_sha: 'c'.repeat(40) } },
        { ...base, name: 'unknown', runtime: { ...base.runtime, known: 0, healthy: 0 } },
      ] }
    } else if (path === '/agent-enrollments' && route.request().method() === 'POST') {
      const connected = new Date().toISOString(), expires = new Date(Date.now() + 600_000).toISOString()
      nodes.push({ ...node('agent-new'), connection_type: 'agent', agent_connected_at: connected })
      data = { node_id: 'agent-new', token: 'fixture-token', public_url: 'https://suma.example.test', expires_at: expires }
    }
    await route.fulfill({ status, json: { code: status === 200 ? 0 : 20801, message: status === 404 ? 'Missing' : 'Unavailable', data } }).catch(() => undefined)
  })
  return state
}

for (const language of ['en-US', 'zh-CN']) for (const theme of ['light', 'dark']) for (const width of [390, 1440]) {
  test(`old OOM link reaches the source node ${language} ${theme} ${width}`, async ({ page }) => {
    const zh = language === 'zh-CN'
    await page.setViewportSize({ width, height: 900 })
    const { calls } = await setup(page, language, theme)
    await page.goto('/notifications#old-oom')
    const event = page.locator('[data-event-id="old-oom"]')
    await expect(event.getByRole('button', { name: zh ? '标为已读' : 'Mark read' })).toBeVisible()
    await event.getByRole('link', { name: zh ? '查看容器事件' : 'View container events' }).click()
    await expect(page).toHaveURL(`/containers/${containerID}?node=edge#events`)
    await expect(page.getByRole('heading', { name: 'edge-app', exact: true })).toBeVisible()
    await expect.poll(() => calls.some(path => path.startsWith(`/nodes/edge/containers/${containerID}/events`))).toBe(true)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('suma-node'))).toBe('edge')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'edge-app', exact: true })).toBeVisible()
    expect(calls.some(path => path === `/nodes/local/containers/${containerID}`)).toBe(false)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    if (width === 1440) {
      await page.getByRole('navigation', { name: zh ? '主导航' : 'Primary navigation' }).getByRole('button', { name: zh ? '容器' : 'Containers', exact: true }).click()
      await expect(page).toHaveURL('/containers')
      await expect(page.getByRole('link', { name: 'edge-app', exact: true })).toBeVisible()
    }
  })
}

test('node links preserve identity for same-name projects and unavailable targets', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto('/projects/compose/shared')
  await expect(page).toHaveURL('/projects/compose/shared?node=local')
  await expect(page.getByRole('heading', { name: 'shared', exact: true })).toBeVisible()
  await page.goto('/projects/compose/shared?node=edge')
  await expect(page.getByRole('heading', { name: 'shared', exact: true })).toBeVisible()
  expect(calls).toContain('/nodes/edge/projects/compose/shared')
  await page.goBack()
  await expect(page).toHaveURL('/projects/compose/shared?node=local')
  await page.goForward()
  await expect(page).toHaveURL('/projects/compose/shared?node=edge')
  await page.goto(`/containers/${containerID}?node=disabled`)
  await expect(page.getByText('Node Node disabled is disabled.')).toBeVisible()
  await page.goto(`/containers/${containerID}?node=missing`)
  await expect(page.getByText('The target Docker node was not found.')).toBeVisible()
  expect(calls.some(path => path.startsWith('/nodes/missing/') || path.startsWith('/nodes/disabled/'))).toBe(false)
  await page.goto(`/containers/${containerID}?node=offline`)
  await expect(page.getByText('Unable to connect to node Node offline.')).toBeVisible()
  await page.getByRole('button', { name: 'View node information' }).click()
  await expect(page.getByRole('dialog', { name: 'Node offline' })).toContainText('Engine unavailable')
  await page.keyboard.press('Escape')
  await page.goto('/notifications')
  await page.locator('[data-event-id="offline-alert"]').getByRole('link', { name: 'View node information' }).click()
  await expect(page).toHaveURL('/nodes?node=offline')
  await expect(page.getByRole('dialog', { name: 'Node offline' })).toContainText('Offline')
})

test('inbox pages all events and opens the original failed publication', async ({ page }) => {
  await setup(page)
  await page.goto('/notifications')
  await expect(page.getByText('208 items')).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('2 / 11')).toBeVisible()
  await page.getByRole('tab', { name: 'Ongoing faults' }).click()
  await expect(page.locator('article[data-event-id]')).toHaveCount(2)
  await page.locator('[data-event-id="old-oom"]').getByRole('button', { name: 'Mark read' }).click()
  await page.getByRole('tab', { name: 'Unread' }).click()
  await expect(page.locator('[data-event-id="old-oom"]')).toHaveCount(0)
  await page.locator('[data-event-id="publish-alert"]').getByRole('link', { name: 'View publication record' }).click()
  await expect(page).toHaveURL(url => url.searchParams.get('task') === 'publication-task')
  await expect(page.getByText('Health gate failed', { exact: true })).toBeVisible()
})

test('overview distinguishes fetch failure, runtime, and publication outcome', async ({ page }) => {
  const state = await setup(page)
  state.overviewError = true
  await page.goto('/')
  await expect(page.getByText('Unable to load continuous delivery')).toBeVisible()
  await expect(page.getByText('No delivery projects', { exact: true })).toHaveCount(0)
  state.overviewError = false
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByText('1 need attention', { exact: true })).toBeVisible()
  await expect(page.getByText('1 in progress', { exact: true })).toBeVisible()
  await expect(page.getByText('1 node states unknown', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '#42 · Needs attention' })).toHaveAttribute('href', /\/continuous-delivery\/failure\?.*record=42/)
})

test('Agent pairing opens the newly connected Docker node', async ({ page }) => {
  const { calls } = await setup(page)
  await page.goto('/nodes')
  await page.getByRole('button', { name: 'Add node' }).click()
  await page.getByLabel('Node name', { exact: true }).fill('New agent')
  await page.getByRole('combobox', { name: 'Connection type' }).click()
  await page.getByRole('option', { name: 'Agent (WSS)' }).click()
  await page.getByRole('button', { name: 'Create pairing token' }).click()
  const pairing = page.getByRole('dialog', { name: 'Agent pairing' })
  await pairing.getByRole('button', { name: 'View containers on this node' }).click()
  await expect(page).toHaveURL('/containers?node=agent-new')
  await expect(page.getByText('No matching containers', { exact: true })).toBeVisible()
  expect(calls).toContain('/nodes/agent-new/containers')
})
