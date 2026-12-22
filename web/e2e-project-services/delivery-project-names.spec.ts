import { expect, test } from '@playwright/test'

const created = '2026-10-26T06:00:00Z'
for (const language of ['zh-CN', 'en-US']) for (const theme of ['light', 'dark']) for (const width of [390, 1440]) {
  test(`CD project names ${language} ${theme} ${width}`, async ({ page }, testInfo) => {
    const zh = language === 'zh-CN'
    await page.setViewportSize({ width, height: 1000 })
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('suma-language', language)
      localStorage.setItem('suma-theme', theme)
      if (!localStorage.getItem('suma-node')) localStorage.setItem('suma-node', 'local')
    }, { language, theme })
    const writes: string[] = [], errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/v1/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname.replace('/api/v1', '')
      if (request.method() !== 'GET') writes.push(path)
      const other = path.startsWith('/nodes/other/')
      const project = { ref: { backend: 'compose', scope: { kind: 'engine', id: other ? 'other' : 'local' }, native_name: 'suma-cd-1' }, backend: 'compose', scope: { kind: 'engine', id: other ? 'other' : 'local' }, node_id: other ? 'other' : 'local', name: 'suma-cd-1', native_name: 'suma-cd-1', delivery_project_name: other ? undefined : 'eizhu_admin', deployment_mode: other ? 'manual' : 'cd', managed: false, source: other ? 'external' : 'managed', capabilities: ['view', 'services', 'logs'], service_count: 1, instance_count: 1, status: 'stopped', created_at: created, updated_at: created }
      const source = 'services:\n  app:\n    image: app:v1\n    ports:\n      - "8080:80"\n    environment:\n      API_TOKEN: ${API_TOKEN}\n'
      let data: unknown = []
      if (path === '/auth/status') data = { needs_setup: false }
      else if (path === '/auth/session') data = { id: 1, username: 'admin', has_avatar: false }
      else if (path === '/settings') data = { 'general.timezone': 'Asia/Shanghai' }
      else if (path === '/nodes') data = ['local', 'other'].map(id => ({ id, name: id === 'local' ? 'Aliyun' : 'Other', enabled: true, connection_type: 'unix', status: 'online', group_ids: [] }))
      else if (path === '/notifications/inbox') data = { items: [], unread: 0 }
      else if (path.endsWith('/projects')) data = [project]
      else if (path.endsWith('/projects/compose/suma-cd-1')) data = { ...project, path: '', can_manage: false, config_files: [], services: 1, containers: 1, compose: '', environment: '' }
      else if (path === '/delivery-projects/eizhu_admin/preview') data = { record_id: 7, release_id: 3, commit_sha: 'a'.repeat(40), applied: true, compose: source, files: [{ path: 'compose.yml', content: source }, { path: 'override.yml', content: 'services:\n  app:\n    restart: unless-stopped\n' }], repository_environment: 'APP_ENV=production\nPASSWORD=repo-secret\n', environment: [{ name: 'API_TOKEN', has_value: true }] }
      else if (path === '/delivery-projects/eizhu_admin/records/7/environment') data = { API_TOKEN: 'delivery-secret-value' }
      else if (path.endsWith('/containers')) data = [{ id: 'a'.repeat(64), name: 'suma-cd-1-app-1', image: 'app:v1', command: '', state: 'exited', status: 'Exited', created, ports: [], labels: { 'com.docker.compose.project': 'suma-cd-1', 'com.docker.compose.service': 'app' }, cpu_percent: 0, memory_bytes: 0, uptime_seconds: 0 }]
      await route.fulfill({ json: { code: 0, message: '', data } })
    })
    await page.goto('/projects')
    const row = page.getByTestId('project-row')
    await expect(row.getByRole('link', { name: 'eizhu_admin', exact: true })).toBeVisible()
    await expect(row).toContainText('CD')
    await expect(row).toHaveAttribute('data-project', 'suma-cd-1')
    const search = page.getByRole('textbox', { name: zh ? '搜索项目、服务或镜像' : 'Search projects, services or images' })
    await search.fill('eizhu')
    await expect(row).toHaveCount(1)
    await search.fill('suma-cd-1')
    await expect(row).toHaveCount(1)
    await search.fill('')
    await page.getByRole('button', { name: zh ? '全部来源' : 'All sources', exact: true }).click()
    await page.getByRole('menuitem', { name: zh ? '托管' : 'Managed', exact: true }).click()
    await expect(row).toHaveCount(1)
    await page.getByRole('button', { name: zh ? '托管' : 'Managed', exact: true }).click()
    await page.getByRole('menuitem', { name: zh ? '外部' : 'External', exact: true }).click()
    await expect(row).toHaveCount(0)
    await page.getByRole('button', { name: zh ? '外部' : 'External', exact: true }).click()
    await page.getByRole('menuitem', { name: zh ? '全部来源' : 'All sources', exact: true }).click()
    await expect(row).toHaveCount(1)
    await page.screenshot({ path: testInfo.outputPath(`suma-cd-names-${language}-${theme}-${width}.png`) })
    await row.getByRole('link', { name: 'eizhu_admin', exact: true }).click()
    await expect(page).toHaveURL('/projects/compose/suma-cd-1?node=local')
    await expect(page.getByRole('heading', { name: 'eizhu_admin', exact: true })).toBeVisible()
    await expect(page.getByText(zh ? 'SUMA 托管 · CD · suma-cd-1' : 'SUMA managed · CD · suma-cd-1', { exact: true })).toBeVisible()
    await expect(page.getByText(zh ? '外部 Compose 项目' : 'External Compose project', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: zh ? '接管' : 'Take over', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: zh ? '打开持续交付' : 'Open Continuous Delivery', exact: true })).toBeVisible()
    const configTab = page.getByRole('tab', { name: zh ? '配置' : 'Configuration', exact: true })
    await expect(configTab).toBeVisible()
    await expect(configTab).toHaveAttribute('aria-selected', 'true')
    const workspace = page.getByTestId('project-configuration')
    await expect(workspace).toBeVisible()
    await expect(workspace.getByRole('button', { name: zh ? '添加服务' : 'Add service', exact: true })).toBeHidden()
    await expect(page.getByRole('button', { name: zh ? '保存' : 'Save', exact: true })).toHaveCount(0)
    await workspace.getByRole('tab', { name: zh ? '源码' : 'Compose', exact: true }).click()
    await expect(workspace.getByLabel(zh ? '源码文件' : 'Source file')).toBeVisible()
    await workspace.getByRole('tab', { name: '.env', exact: true }).click()
    const envPanel = page.getByTestId('delivery-cd-environment')
    await expect(envPanel).toBeVisible()
    await expect(envPanel).toContainText('API_TOKEN')
    await expect(envPanel).not.toContainText('delivery-secret-value')
    await envPanel.getByRole('button', { name: zh ? '显示变量值' : 'Reveal values', exact: true }).click()
    await expect(envPanel).toContainText('delivery-secret-value')
    await page.evaluate(() => localStorage.setItem('suma-node', 'other'))
    await page.goto('/projects')
    await page.reload()
    await expect(page.getByTestId('project-row').getByRole('link', { name: 'suma-cd-1', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'eizhu_admin', exact: true })).toHaveCount(0)
    await page.goto('/continuous-delivery/new/project')
    const name = page.getByLabel(zh ? '项目名称' : 'Project name', { exact: true })
    await name.fill('App.Prod')
    expect(await name.evaluate(element => (element as HTMLInputElement).checkValidity())).toBe(false)
    await name.fill('eizhu_admin')
    expect(await name.evaluate(element => (element as HTMLInputElement).checkValidity())).toBe(true)
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })
}
