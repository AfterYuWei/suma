import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores/ui', () => ({
  useUIStore: { getState: () => ({ currentNodeID: 'local' }) },
}))

import { formatNodeError, isAllowedPlaintextTCPHost } from './nodes'

describe('isAllowedPlaintextTCPHost', () => {
  it('accepts loopback, RFC1918 private, and Tailscale IP ranges', () => {
    expect(isAllowedPlaintextTCPHost('localhost')).toBe(true)
    expect(isAllowedPlaintextTCPHost('127.0.0.1')).toBe(true)
    expect(isAllowedPlaintextTCPHost('::1')).toBe(true)
    expect(isAllowedPlaintextTCPHost('10.20.0.8')).toBe(true)
    expect(isAllowedPlaintextTCPHost('172.16.1.10')).toBe(true)
    expect(isAllowedPlaintextTCPHost('172.31.255.1')).toBe(true)
    expect(isAllowedPlaintextTCPHost('192.168.1.10')).toBe(true)
    expect(isAllowedPlaintextTCPHost('100.100.10.20')).toBe(true)
    expect(isAllowedPlaintextTCPHost('[fd7a:115c:a1e0::1]')).toBe(true)
  })

  it('rejects hostnames, public IPs, and out-of-range Tailscale IPs', () => {
    expect(isAllowedPlaintextTCPHost('docker.example.com')).toBe(false)
    expect(isAllowedPlaintextTCPHost('203.0.113.10')).toBe(false)
    expect(isAllowedPlaintextTCPHost('100.128.0.1')).toBe(false)
    expect(isAllowedPlaintextTCPHost('172.32.0.1')).toBe(false)
    expect(isAllowedPlaintextTCPHost('')).toBe(false)
  })
})

describe('formatNodeError', () => {
  it('translates common backend node errors to Chinese and preserves English', () => {
    expect(formatNodeError('Agent disconnected', true)).toBe('Agent 已断开连接')
    expect(formatNodeError('Agent credential revoked', true)).toBe('Agent 凭据已撤销，请重新配对')
    expect(formatNodeError('Agent protocol version is incompatible', true)).toContain('版本不兼容')
    expect(formatNodeError('Agent disconnected', false)).toBe('Agent disconnected')
    expect(formatNodeError('', true)).toBe('')
  })
})
