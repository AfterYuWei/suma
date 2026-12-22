import { expect, test } from '@playwright/test'
import type { DockerNode } from '../src/lib/nodes'

for (const language of ['en-US', 'zh-CN']) for (const theme of ['dark', 'light']) for (const width of [390, 1440]) {
  test(`seamless Agent server replacement and cancel pairing ${language} ${theme} ${width}`, async ({ page }, testInfo) => {
    const zh = language === 'zh-CN'
    const past = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
    const nodes: DockerNode[] = [
      {
        id: 'cloud-node', name: 'HuaWeiCloud', connection_type: 'agent', endpoint: 'agent://cloud-node',
        tls_mode: 'disabled', enabled: true, engine_id: 'original-engine', status: 'offline',
        created_at: past, updated_at: past, group_ids: [7], agent_connected_at: past,
        last_error: 'Agent disconnected',
      },
      {
        id: 'draft-node', name: 'DraftVPS', connection_type: 'agent', endpoint: 'agent://draft-node',
        tls_mode: 'disabled', enabled: false, status: 'pairing',
        created_at: past, updated_at: past, group_ids: [7],
        agent_enrollment: { node_id: 'draft-node', expires_at: new Date(Date.now() + 9 * 60_000).toISOString() },
      },
    ]
    const writes: { method: string; path: string }[] = []
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height: 1000 })
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('suma-language', language)
      localStorage.setItem('suma-theme', theme)
      localStorage.setItem('suma-node', 'cloud-node')
    }, { language, theme })
    await page.route('**/api/v1/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname.replace('/api/v1', '')
      if (request.method() !== 'GET') writes.push({ method: request.method(), path })
      let data: unknown = []
      if (path === '/auth/status') data = { needs_setup: false }
      else if (path === '/auth/session') data = { id: 1, username: 'admin', has_avatar: false }
      else if (path === '/settings') data = { 'general.timezone': 'Asia/Shanghai' }
      else if (path === '/nodes') data = nodes
      else if (path === '/node-groups') data = [{ id: 7, name: 'Cloud', description: '', node_count: nodes.length }]
      else if (path === '/notifications/inbox') data = { items: [], unread: 0 }
      else if (path === '/agent-enrollments/cloud-node/reissue') {
        const target = nodes.find(item => item.id === 'cloud-node')!
        const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
        target.last_error = ''
        target.agent_enrollment = { node_id: target.id, expires_at: expiresAt }
        data = { node_id: target.id, token: 'c'.repeat(64), expires_at: expiresAt, public_url: 'https://suma.example.com' }
      } else if (request.method() === 'DELETE' && path === '/agent-enrollments/draft-node') {
        const idx = nodes.findIndex(item => item.id === 'draft-node')
        if (idx >= 0) nodes.splice(idx, 1)
        data = { node_id: 'draft-node' }
      }
      await route.fulfill({ json: { code: 0, message: '', data } })
    })

    await page.goto('/nodes')
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width)
    await expect(page.getByText(/迁移服务器 \/ 更换 Docker Engine|Migrate server \/ replace Docker Engine/)).toHaveCount(0)

    const container = width < 768
      ? page.locator('article').filter({ hasText: 'HuaWeiCloud' })
      : page.getByRole('row', { name: /HuaWeiCloud/ })
    await expect(container).toBeVisible()
    await container.getByRole('button', { name: zh ? '换机重连' : 'Re-pair', exact: true }).click()

    const confirm = page.getByRole('dialog', { name: zh ? '重新配对 / 换机重连 HuaWeiCloud？' : 'Re-pair / replace host for HuaWeiCloud?' })
    await expect(confirm).toContainText(zh ? '其他机器再次调用无效' : 'other hosts cannot reuse it')
    await confirm.getByRole('button', { name: zh ? '生成新令牌' : 'Generate new token', exact: true }).click()

    const pairing = page.getByRole('dialog', { name: zh ? 'Agent 配对与重连' : 'Agent pairing', exact: true })
    await expect(pairing).toBeVisible()
    await expect(pairing).toContainText('cloud-node')
    await expect(pairing).toContainText('docker run -d --name suma-agent')
    await pairing.screenshot({ path: testInfo.outputPath('pairing.png') })

    // Simulate the new replacement host consuming the token and going online with a brand-new Engine ID (no confirmation needed).
    const cloud = nodes.find(item => item.id === 'cloud-node')!
    cloud.engine_id = 'brand-new-server-engine'
    cloud.status = 'online'
    cloud.last_error = ''
    cloud.agent_connected_at = new Date().toISOString()
    cloud.agent_enrollment!.consumed_at = new Date().toISOString()

    await expect(pairing).toContainText(zh ? 'Agent 已无感上线' : 'Agent is online')
    await expect(pairing).toContainText(zh ? '查看此节点项目' : 'View projects')
    await pairing.getByRole('button', { name: zh ? '完成' : 'Done', exact: true }).click()
    await expect(pairing).toBeHidden()
    await expect(container.getByText(zh ? '在线' : 'Online', { exact: true })).toBeVisible()

    // Cancel pairing for the unpaired draft Agent node.
    const draftContainer = width < 768
      ? page.locator('article').filter({ hasText: 'DraftVPS' })
      : page.getByRole('row', { name: /DraftVPS/ })
    await draftContainer.getByRole('button', { name: zh ? '取消配对' : 'Cancel pairing', exact: true }).click()
    const cancelDialog = page.getByRole('dialog', { name: zh ? '取消配对并移除 DraftVPS？' : 'Cancel pairing and remove DraftVPS?' })
    await cancelDialog.getByRole('button', { name: zh ? '取消配对' : 'Cancel pairing', exact: true }).click()
    await expect(page.getByText('DraftVPS')).toHaveCount(0)

    expect(writes).toEqual([
      { method: 'POST', path: '/agent-enrollments/cloud-node/reissue' },
      { method: 'DELETE', path: '/agent-enrollments/draft-node' },
    ])
    expect(errors).toEqual([])
  })
}
