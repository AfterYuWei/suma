import { expect, test } from '@playwright/test'
import { setupReleaseFlow } from './release-flow-fixture'

for (const zh of [true, false]) {
  test(`delivery registry grant confirmation ${zh ? 'zh mobile' : 'en desktop'}`, async ({ page }, testInfo) => {
    const {configuration, errors} = await setupReleaseFlow(page, {language: zh ? 'zh-CN' : 'en-US', theme: zh ? 'light' : 'dark', width: zh ? 390 : 1440})
    configuration.registry_credential_ids = [1]
    const credentials = [
      {id: 1, name: 'Private Registry', server_address: 'registry.example.test', authorized_node_ids: ['local', 'unrelated']},
      {id: 2, name: 'Another Registry', server_address: 'other.example.test', authorized_node_ids: null},
    ]
    const grantsPath = '/credentials/registries/node-grants'
    const configurationPath = '/delivery-projects/app/configuration'
    const writes: {path: string; body: unknown}[] = []
    let failGrant = true
    await page.route('**/api/v1/credentials/registries', route => route.fulfill({json: {code: 0, data: credentials}}))
    await page.route(`**/api/v1${grantsPath}`, async route => {
      const body = route.request().postDataJSON()
      writes.push({path: grantsPath, body})
      if (failGrant) return route.fulfill({status: 422, json: {code: 17808, message: 'Registry grant failed'}})
      credentials[0].authorized_node_ids?.push('other')
      await route.fulfill({json: {code: 0, data: {}}})
    })
    await page.route(`**/api/v1${configurationPath}`, async route => {
      if (route.request().method() !== 'PUT') return route.fallback()
      const body = route.request().postDataJSON()
      writes.push({path: configurationPath, body})
      Object.assign(configuration, body)
      await route.fulfill({json: {code: 0, data: configuration}})
    })

    await page.reload()
    await page.getByRole('tab', {name: zh ? '设置' : 'Settings', exact: true}).click()
    const save = page.getByRole('button', {name: zh ? '保存发布设置' : 'Save release settings', exact: true})
    const registryTag = page.locator('[data-slot="registry-credential-select"] span').filter({hasText: 'Private Registry'}).first()
    const targetTrigger = page.getByRole('button', {name: zh ? '目标节点' : 'Target nodes', exact: true})
    const cloneURL = page.getByRole('textbox', {name: 'Git Clone URL'})
    const editedURL = 'https://git.example.test/updated.git'
    const grantHint = zh ? '目标节点待授权' : 'Target node access needed'
    await expect(registryTag).toBeVisible()
    await expect(registryTag).toHaveAttribute('title', new RegExp(grantHint))
    await targetTrigger.click()
    await page.getByRole('checkbox', {name: /^Other/}).uncheck()
    await page.getByRole('button', {name: zh ? '完成' : 'Done', exact: true}).click()
    await expect(registryTag).toBeVisible()
    await expect(registryTag).not.toHaveAttribute('title', new RegExp(grantHint))
    await targetTrigger.click()
    await page.getByRole('checkbox', {name: /^Other/}).check()
    await page.getByRole('button', {name: zh ? '完成' : 'Done', exact: true}).click()
    await expect(registryTag).toBeVisible()
    await cloneURL.fill(editedURL)
    await save.click()

    const dialog = page.getByRole('dialog', {name: zh ? '为目标节点补充授权？' : 'Grant access to target nodes?'})
    const grant = dialog.getByRole('button', {name: zh ? '授权并保存' : 'Grant and save'})
    await expect(dialog.getByRole('listitem')).toHaveText(['Private Registry (registry.example.test) → Other'])
    await dialog.screenshot({path: testInfo.outputPath('registry-grant-dialog.png')})
    const bounds = await dialog.boundingBox()
    expect(bounds?.width).toBeLessThanOrEqual(page.viewportSize()!.width - 30)
    await dialog.getByRole('button', {name: zh ? '取消' : 'Cancel'}).click()
    await expect(dialog).toBeHidden()
    expect(writes).toEqual([])
    await expect(cloneURL).toHaveValue(editedURL)

    const expectedGrant = {path: grantsPath, body: {grants: [{credential_id: 1, node_ids: ['other']}]}}
    await save.click()
    await grant.click()
    await expect(page.getByRole('alert').filter({hasText: 'Registry grant failed'})).toBeVisible()
    expect(writes).toEqual([expectedGrant])
    await expect(cloneURL).toHaveValue(editedURL)

    failGrant = false
    await save.click()
    await grant.click()
    await expect(page.getByText(zh ? '持续交付配置已保存。' : 'Continuous delivery configuration saved.')).toBeVisible()
    await expect(registryTag).not.toHaveAttribute('title', new RegExp(grantHint))
    expect(writes).toEqual([expectedGrant, expectedGrant, {path: configurationPath, body: expect.objectContaining({
      node_ids: ['local', 'other'],
      registry_credential_ids: [1],
      repository: expect.objectContaining({clone_url: editedURL}),
    })}])

    await save.click()
    await expect.poll(() => writes.length).toBe(4)
    await expect(dialog).toBeHidden()
    expect(writes[3].path).toBe(configurationPath)
    await expect(page).toHaveURL(/\/continuous-delivery\/app$/)
    expect(errors).toEqual([])
  })
}
