import { expect, test } from '@playwright/test'
import type { DockerNode } from '../src/lib/nodes'

for (const language of ['en-US', 'zh-CN']) {
  test(`persistent Agent pairing and revocation ${language}`, async ({ page }) => {
    const zh = language === 'zh-CN'
    const now = Date.now()
    const past = new Date(now - 24 * 60 * 60_000).toISOString()
    const node: DockerNode = {
      id: 'local', name: 'paired-edge', connection_type: 'agent', endpoint: 'agent://local',
      tls_mode: 'disabled', enabled: true, engine_id: 'engine-edge', status: 'online',
      created_at: past, updated_at: past, group_ids: [], agent_connected_at: past,
      agent_enrollment: { node_id: 'local', expires_at: past, consumed_at: past },
    }
    const writes: string[] = []
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(language => {
      localStorage.setItem('suma-language', language)
      localStorage.setItem('suma-theme', 'dark')
      localStorage.setItem('suma-node', 'local')
    }, language)
    await page.route('**/api/v1/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname.replace('/api/v1', '')
      if (request.method() !== 'GET') writes.push(path)
      let data: unknown = []
      if (path === '/auth/status') data = { needs_setup: false }
      else if (path === '/auth/session') data = { id: 1, username: 'admin', has_avatar: false }
      else if (path === '/settings') data = { 'general.timezone': 'Asia/Shanghai' }
      else if (path === '/nodes') data = [node]
      else if (path === '/notifications/inbox') data = { items: [], unread: 0 }
      else if (path.endsWith('/reissue')) {
        node.status = 'offline'
        node.last_error = ''
        node.agent_enrollment = { node_id: node.id, expires_at: new Date(now + 10 * 60_000).toISOString() }
        data = { ...node.agent_enrollment, token: 'a'.repeat(64), public_url: 'https://suma.example.com' }
      } else if (path.endsWith('/agent/revoke')) {
        node.status = 'offline'
        node.last_error = 'Agent credential revoked'
        node.agent_enrollment = undefined
        data = { node_id: node.id }
      }
      await route.fulfill({ json: { code: 0, message: '', data } })
    })
    await page.goto('/nodes')
    await expect(page.getByRole('cell', { name: /paired-edge/ }).first()).toBeVisible()
    await expect(page.getByText(/配对令牌已过期|Pairing token expired/)).toHaveCount(0)

    const more = page.getByRole('button', { name: zh ? '更多操作：paired-edge' : 'More actions for paired-edge', exact: true })
    await more.click()
    await page.getByRole('menuitem', { name: zh ? '重新配对 / 更换主机' : 'Re-pair / replace host', exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: zh ? '重新配对 / 更换主机：paired-edge？' : 'Re-pair / replace host for paired-edge?' })
    await expect(confirmation).toContainText(zh ? '旧 Agent 凭据将立即吊销并断开' : 'old Agent credential is revoked immediately')
    await confirmation.getByRole('button', { name: zh ? '取消' : 'Cancel', exact: true }).click()
    expect(writes).toEqual([])

    await more.click()
    await page.getByRole('menuitem', { name: zh ? '重新配对 / 更换主机' : 'Re-pair / replace host', exact: true }).click()
    await confirmation.getByRole('button', { name: zh ? '生成新令牌' : 'Generate new token', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: zh ? 'Agent 配对与重连' : 'Agent pairing', exact: true })
    await expect(dialog).toContainText('docker run -d --name suma-agent')
    await expect(dialog).toContainText(zh ? '凭据长期保存在数据卷中' : 'Persistent credentials stay in the data volume')
    await dialog.getByRole('tab', { name: 'docker-compose.yml' }).click()
    await expect(dialog).toContainText('restart: unless-stopped')

    node.agent_enrollment!.consumed_at = new Date(now).toISOString()
    await page.clock.setSystemTime(now + 11 * 60_000)
    await expect(dialog).toContainText(zh ? '令牌已被使用，等待 Agent 完成连接' : 'Token used; waiting for the Agent to finish connecting')
    await expect(dialog.getByText(/配对令牌已过期|Pairing token expired/)).toHaveCount(0)

    node.status = 'online'
    node.engine_id = 'new-reinstalled-engine'
    node.agent_connected_at = new Date(now + 11 * 60_000).toISOString()
    await expect(dialog).toContainText(zh ? 'Agent 已上线' : 'Agent is online')
    await expect(dialog).toContainText(zh ? '移除 SUMA_AGENT_TOKEN' : 'remove SUMA_AGENT_TOKEN')
    await expect(dialog.getByRole('button', { name: zh ? '重新生成令牌' : 'Regenerate token', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: zh ? '完成' : 'Done', exact: true }).click()

    await more.click()
    await page.getByRole('menuitem', { name: zh ? '撤销 Agent 凭据' : 'Revoke Agent credential', exact: true }).click()
    const revoke = page.getByRole('dialog', { name: zh ? '撤销 paired-edge 的 Agent 凭据？' : 'Revoke Agent for paired-edge?' })
    await revoke.getByRole('button', { name: zh ? '撤销凭据' : 'Revoke credential', exact: true }).click()
    const revokedRow = page.getByRole('row', { name: /paired-edge/ })
    const offlineBadge = revokedRow.getByText(zh ? '离线' : 'Offline', { exact: true })
    await expect(offlineBadge).toBeVisible()
    await offlineBadge.hover()
    await expect(page.getByRole('tooltip')).toContainText(zh ? 'Agent 凭据已撤销，请重新配对' : 'Agent credential revoked')
    await expect(page.getByText(/等待新主机接入|Waiting for Agent/)).toHaveCount(0)
    expect(writes).toEqual(['/agent-enrollments/local/reissue', '/nodes/local/agent/revoke'])
    expect(errors).toEqual([])
  })
}
