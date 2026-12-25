import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareCDSettingsInput } from '../delivery/settings-input'
import type { CDConfigureInput } from '../delivery/types'
import { formatProviderConnectionLabel, gitlabTokenPrefillURL, providerErrorText, suggestDeliveryProjectName } from './types'

const confirmMock = vi.fn()
vi.mock('../../stores/dialog', () => ({
  confirmDialog: (...args: unknown[]) => confirmMock(...args),
  choiceDialog: vi.fn(),
}))

const apiMock = vi.fn()
vi.mock('../../lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}))

describe('git-providers helpers and CD node grants', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('builds prefilled read-only GitLab PAT creation URL for both cloud and self-hosted HTTP', () => {
    expect(gitlabTokenPrefillURL('https://gitlab.com/')).toBe(
      'https://gitlab.com/-/user_settings/personal_access_tokens?name=SUMA+GitOps&scopes=read_api,read_repository'
    )
    expect(gitlabTokenPrefillURL('http://10.0.0.12:8929/')).toBe(
      'http://10.0.0.12:8929/-/user_settings/personal_access_tokens?name=SUMA+GitOps&scopes=read_api,read_repository'
    )
  })

  it('normalizes repository names into valid delivery project names', () => {
    expect(suggestDeliveryProjectName('My.Gateway_Stack')).toBe('my-gateway_stack')
    expect(suggestDeliveryProjectName('---EdgeApp---')).toBe('edgeapp')
  })

  it('formats provider connection labels without repeating the platform name', () => {
    expect(formatProviderConnectionLabel({ name: 'GitLab', provider_type: 'gitlab', external_account_login: 'yuwei' }, true)).toBe('GitLab · @yuwei')
    expect(formatProviderConnectionLabel({ name: 'CNB Workspace', provider_type: 'cnb', external_account_login: '' }, true)).toBe('CNB Workspace')
  })

  it('maps GitHub callback error codes to localized messages', () => {
    expect(providerErrorText('state_invalid', true)).toContain('过期')
    expect(providerErrorText('auth_required', false)).toContain('session expired')
  })

  it('prompts and grants missing nodes for provider-backed CD configurations before saving', async () => {
    const client = new QueryClient()
    client.setQueryData(['nodes'], [
      { id: 'local', name: 'Local Node' },
      { id: 'edge-hk', name: 'Edge HK' },
    ])
    apiMock.mockImplementation((path: string) => {
      if (path === '/git-providers/connections') {
        return Promise.resolve([
          {
            id: 7,
            provider_type: 'github',
            name: 'GitHub (octocat)',
            base_url: 'https://github.com',
            allow_private: false,
            status: 'connected',
            authorized_node_ids: ['local'],
            used_by: 0,
            has_custom_ca: false,
            created_at: '',
            updated_at: '',
          },
        ])
      }
      if (path === '/git-providers/connections/node-grants') {
        return Promise.resolve({})
      }
      return Promise.resolve([])
    })
    confirmMock.mockResolvedValue(true)

    const draft: CDConfigureInput = {
      automation_enabled: true,
      timer_enabled: true,
      reconcile_mode: 'manual',
      sync_interval_seconds: 300,
      auto_rollback: false,
      deployment_timeout: 120,
      webhook_enabled: false,
      webhook_secret: '',
      node_ids: ['local', 'edge-hk'],
      registry_credential_ids: [],
      repository: {
        clone_url: 'https://github.com/octocat/infra.git',
        ref_type: 'branch',
        ref: 'main',
        remote_repo_id: '501',
        remote_repo_full_name: 'octocat/infra',
        authentication: { source: 'provider', connection_id: 7 },
        compose_files: ['compose.yaml'],
        environment_file: '',
      },
    }

    const result = await prepareCDSettingsInput(draft, ['compose.yaml'], true, client, true)
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(apiMock).toHaveBeenCalledWith('/git-providers/connections/node-grants', {
      method: 'POST',
      body: JSON.stringify({ grants: [{ connection_id: 7, node_ids: ['edge-hk'] }] }),
    })
    expect(result?.repository.authentication).toEqual({ source: 'provider', connection_id: 7 })
  })
})
