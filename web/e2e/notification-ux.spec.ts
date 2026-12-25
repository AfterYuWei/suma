import { expect, test } from '@playwright/test'

test('top-bar inbox popover previews unread items, marks read inline, and navigates to inbox', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('suma-demo-session', '1')
    localStorage.setItem('suma-language', 'zh-CN')
    localStorage.setItem('suma-theme', 'dark')
    localStorage.setItem('suma-node', 'local')
    if (sessionStorage.getItem('suma-demo-notifications-v2')) return
    const now = new Date().toISOString()
    sessionStorage.setItem('suma-demo-notifications-v2', JSON.stringify({
      serial: 10,
      channels: [],
      rules: [],
      deliveries: [],
      inbox: {
        unread: 2,
        items: [
          { id: 'pop-1', type: 'container.exited', severity: 'warning', time: now, node_id: 'local', node_name: 'prod-hk', resource_id: 'c'.repeat(64), title: 'api-gateway', message: 'die exit=137', task_id: '', read: false, occurrences: 3, last_occurred_at: now },
          { id: 'pop-2', type: 'auth.new_ip', severity: 'warning', time: now, node_id: '', node_name: '', resource_id: '', title: 'New IP', message: 'Login completed from 203.0.113.10', task_id: '', read: false },
        ],
      },
    }))
  })
  await page.goto('/')
  const bell = page.getByRole('button', { name: '站内消息', exact: true })
  await expect(bell).toContainText('2')
  await bell.click()
  await expect(page.getByText('2 未读', { exact: true })).toBeVisible()
  await expect(page.getByText('1 项持续异常', { exact: true })).toBeVisible()
  await expect(page.getByText('容器异常退出', { exact: true })).toBeVisible()
  await expect(page.getByText('新的登录 IP', { exact: true })).toBeVisible()

  // Mark one item read inline without leaving the current page.
  await page.getByRole('button', { name: '标为已读 新的登录 IP', exact: true }).click()
  await expect(bell).toContainText('1')
  await expect(page).toHaveURL(/\/$/)

  // Click remaining item to navigate straight to /notifications#pop-1 and show diagnostic advice.
  await page.getByRole('button', { name: /^容器异常退出/ }).click()
  await expect(page).toHaveURL(/\/notifications#pop-1$/)
  // Top-bar Bell badge clears immediately after clicking the last unread item.
  await expect(bell).not.toContainText('1')
  const article = page.locator('article[data-event-id="pop-1"]')
  await expect(article).toContainText('SIGKILL')
  await expect(article).toContainText('查看容器日志和退出前的资源用量')
  // Switching to unread tab clears the URL hash so the read item does not stay pinned above empty state.
  await page.getByRole('tab', { name: /未读/ }).click()
  await expect(page).toHaveURL(/\/notifications$/)
  await expect(page.getByText('没有未读消息', { exact: true })).toBeVisible()
})

test('inbox category and search filter across full server dataset with accurate pagination', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('suma-demo-session', '1')
    localStorage.setItem('suma-language', 'zh-CN')
    localStorage.setItem('suma-theme', 'dark')
    localStorage.setItem('suma-node', 'local')
    if (sessionStorage.getItem('suma-demo-notifications-v2')) return
    const items = Array.from({ length: 24 }, (_, idx) => ({
      id: `evt-${idx}`,
      type: idx === 23 ? 'auth.new_ip' : 'container.oom',
      severity: idx === 23 ? 'warning' : 'error',
      time: new Date(Date.now() - idx * 60_000).toISOString(),
      node_id: 'local',
      node_name: idx === 23 ? '' : 'prod-hk',
      resource_id: `res-${idx}`,
      title: idx === 23 ? 'New IP' : `worker-${idx}`,
      message: idx === 23 ? 'Login from 198.51.100.7' : 'oom exit=',
      task_id: '',
      read: idx > 2,
    }))
    sessionStorage.setItem('suma-demo-notifications-v2', JSON.stringify({
      serial: 30,
      channels: [],
      rules: [],
      deliveries: [],
      inbox: { unread: 3, items },
    }))
  })
  await page.goto('/notifications')
  // evt-23 is on page 2 initially, not visible on page 1.
  await expect(page.locator('article[data-event-id="evt-23"]')).toHaveCount(0)

  // Filter by security category -> finds evt-23 from page 2 and updates pagination total to 1.
  await page.getByRole('combobox', { name: '消息类别', exact: true }).click()
  await page.getByRole('option', { name: '账户与安全', exact: true }).click()
  await expect(page.locator('article[data-event-id="evt-23"]')).toBeVisible()
  await expect(page.getByText('共 1 条', { exact: true })).toBeVisible()

  // Reset and search by IP across pages.
  await page.getByRole('combobox', { name: '消息类别', exact: true }).click()
  await page.getByRole('option', { name: '全部类别', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索站内消息', exact: true }).fill('198.51.100.7')
  await expect(page.locator('article[data-event-id="evt-23"]')).toBeVisible()
  await expect(page.locator('article')).toHaveCount(1)
})

test('notification settings highlight unsubscribed channels, group rule events, and filter deliveries by status', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('suma-demo-session', '1')
    localStorage.setItem('suma-language', 'zh-CN')
    localStorage.setItem('suma-theme', 'dark')
    localStorage.setItem('suma-node', 'local')
    if (sessionStorage.getItem('suma-demo-notifications-v2')) return
    sessionStorage.setItem('suma-demo-notifications-v2', JSON.stringify({
      serial: 5,
      channels: [{
        id: 'ch-1',
        name: '运维飞书',
        provider: 'feishu_app',
        enabled: true,
        version: 1,
        has_secrets: true,
        config: {
          app_id: 'cli_ux',
          endpoint: '',
          chat_id: '',
          targets: [{ chat_id: 'oc_ops', name: '运维群' }],
          language: 'zh-CN',
          subscription: { rule_ids: [], policy: { mode: 'immediate', timezone: 'Asia/Shanghai', digest_hour: 9, quiet_start: '', quiet_end: '', template: '', fallback_id: '', fallback_chat_id: '' } },
          allow_private: false,
          auto_discover: false,
          public_url: '',
        },
      }],
      rules: [],
      deliveries: [
        { id: 'd-fail', channel_id: 'ch-1', chat_id: 'oc_ops', matched_rules: [], event_count: 1, source: 'event', status: 'failed', reason: 'timeout', attempts: 3, due_at: '2026-10-11T04:00:00Z', created_at: '2026-10-11T03:00:00Z' },
        { id: 'd-sent', channel_id: 'ch-1', chat_id: 'oc_ops', matched_rules: [], event_count: 1, source: 'test', status: 'sent', reason: '', attempts: 1, due_at: '2026-10-11T04:00:00Z', created_at: '2026-10-11T03:00:00Z' },
      ],
      inbox: { unread: 0, items: [] },
    }))
  })
  await page.goto('/settings#notifications')
  // Unsubscribed reminder banner and table badge are both visible.
  await expect(page.getByText('尚未订阅通知规则', { exact: false })).toBeVisible()
  await expect(page.getByText('未订阅规则', { exact: true })).toBeVisible()

  // Jump straight to subscriptions via banner CTA, create a rule with Chinese preset name.
  await page.getByRole('button', { name: '去订阅规则', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '配置通知渠道', exact: true })
  await expect(dialog.getByRole('tab', { name: '通知订阅', exact: true })).toHaveAttribute('aria-selected', 'true')
  await dialog.getByRole('button', { name: '新建规则', exact: true }).click()
  await dialog.getByRole('combobox', { name: '使用预设', exact: true }).click()
  await page.getByRole('option', { name: '重要异常', exact: true }).click()
  // Localized preset name is filled automatically instead of raw "important".
  await expect(dialog.getByLabel('规则名称', { exact: true })).toHaveValue('重要异常')
  // Events are grouped by category.
  await expect(dialog.getByText('容器与项目', { exact: true })).toBeVisible()
  await expect(dialog.getByText('节点与证书', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '保存规则', exact: true }).click()
  await dialog.getByRole('button', { name: '保存并完成', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('1 条规则', { exact: true })).toBeVisible()

  // Switch to deliveries and filter by failed status pill.
  await page.getByRole('tab', { name: '发送记录', exact: true }).click()
  const filterGroup = page.getByRole('group', { name: '按状态筛选发送记录', exact: true })
  await filterGroup.getByRole('button', { name: /发送失败/ }).click()
  await expect(page.getByRole('table', { name: '发送记录列表', exact: true }).locator('tbody tr')).toHaveCount(1)
})
